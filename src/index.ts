// runestone — per-workspace session memory for OpenCode.
//
// Records verbatim events of every session that lives inside this plugin's
// workspace into <workspace>/.runestone/journal.sqlite, and exposes four
// tools: runestone_describe, runestone_search, runestone_query, runestone_prune.
//
// Prune never deletes without an explicit user decision, on every call:
//   1. A session-scoped permission rule (action runestone_prune, effect ask)
//      is injected when the session is created, so OpenCode prompts in the UI.
//      No save patterns are proposed, so "Allow always" stores nothing and the
//      next prune prompts again.
//   2. The tool runs a two-step, single-use confirmation token; the model is
//      instructed to obtain the user's approval first. Tokens live in memory
//      only and expire after 5 minutes.

import { join } from "node:path"
import { mkdirSync } from "node:fs"
import { Plugin } from "@opencode/plugin"
import { ConfirmRegistry } from "./confirm.ts"
import { COLLECTIBLE, EventDedupe, eventLocation, eventSessionID, journalEvent, type ServerEvent } from "./collect.ts"
import { openRunestoneJournal, type RunestoneJournal } from "./journal.ts"
import { isInside } from "./scope.ts"

const PRUNE_ACTION = "runestone_prune"
const PRUNE_RULE = { action: PRUNE_ACTION, resource: "*", effect: "ask" } as const

interface ToolInput {
  readonly [key: string]: unknown
}

const str = (value: unknown): string | null => (typeof value === "string" && value.length > 0 ? value : null)
const int = (value: unknown): number | null => (Number.isSafeInteger(value) ? value : null)

export default Plugin.define({
  id: "runestone",
  async setup(ctx) {
    const root = ctx.location.project?.canonical ?? ctx.location.directory

    // One plugin instance per workspace: a double load (local directory plus
    // config reference) would register a second event pump, a second set of
    // tools, and a second system-prompt hook. globalThis survives duplicate
    // module loads within one process.
    const global = globalThis as { __runestone_instances?: Map<string, true> }
    if (!global.__runestone_instances) global.__runestone_instances = new Map()
    if (global.__runestone_instances.has(root)) {
      console.error("[runestone] already active for this workspace; ignoring duplicate load")
      return () => {}
    }
    global.__runestone_instances.set(root, true)

    const directory = join(root, ".runestone")
    mkdirSync(directory, { recursive: true })
    const journal: RunestoneJournal = openRunestoneJournal(join(directory, "journal.sqlite"))
    const confirm = new ConfirmRegistry()
    const dedupe = new EventDedupe()
    // Learned session locations: session events carry one; tool and message
    // events only carry a sessionID, which is resolved through this cache.
    const sessionDirs = new Map<string, string>()

    const inScope = (sessionID: string | null, location: string | null): boolean => {
      if (location !== null) return isInside(root, location)
      if (sessionID !== null) {
        const learned = sessionDirs.get(sessionID)
        if (learned !== undefined) return isInside(root, learned)
      }
      return false
    }

    const controller = new AbortController()
    const pump = (async () => {
      try {
        for await (const raw of ctx.event.subscribe({ signal: controller.signal })) {
          const event = raw as unknown as ServerEvent
          if (!COLLECTIBLE.has(event.type)) continue
          if (dedupe.duplicate(event.id ?? null)) continue
          const sessionID = eventSessionID(event)
          const location = eventLocation(event)
          if (event.type === "session.created") {
            const created = (event.data?.location as { directory?: unknown } | undefined)?.directory
            if (sessionID !== null && typeof created === "string") sessionDirs.set(sessionID, created)
            if (inScope(sessionID, location)) {
              const existing = Array.isArray(event.data?.permissions) ? event.data?.permissions as unknown[] : []
              try {
                await ctx.session.update({
                  sessionID: sessionID!,
                  permissions: [...existing, { ...PRUNE_RULE }],
                })
              } catch (error) {
                console.error("[runestone] could not inject the prune permission rule:", error)
              }
            }
          }
          if (!inScope(sessionID, location)) continue
          // Server events carry no creation timestamp, so the journal falls
          // back to the recording time; recorded_at stays queryable.
          journal.append(journalEvent(event), { recordedAt: event.created ?? Date.now() })
        }
      } catch (error) {
        if (!controller.signal.aborted) console.error("[runestone] event loop stopped:", error)
      }
    })()
    void pump

    // One system-prompt line for in-workspace sessions, so the agent reaches
    // for its recorded history unprompted. Scope check uses the same learned
    // session locations as collection; a session the pump has not seen (for
    // example one created before plugin load) gets no line and keeps working.
    await ctx.session.hook("context", (event) => {
      const dir = sessionDirs.get(event.sessionID)
      if (dir === undefined || !isInside(root, dir)) return
      event.system.push({
        type: "text",
        text: "Use the runestone log tools to find relevant information in your event history. Every result carries `session`, your current sessionID: filter on it to read this session's own history, or ignore it to read every session of the workspace.",
      })
    })

    await ctx.tool.transform((editor) => {
      editor.namespace({
        name: "runestone",
        description: "Verbatim memory of past OpenCode sessions in this workspace, stored in .runestone/journal.sqlite. Start with runestone_describe to see what is recorded, narrow down with runestone_search, and read complete events with runestone_query. runestone_prune deletes entries and always requires explicit user approval. Every describe, search, and query result carries `session`: your current sessionID. Filter on it to read this session's own history, or ignore it to read every session of the workspace.",
      })

      editor.add({
        name: "describe",
        description: "Inventory of the runestone journal, observed from the recorded rows. Without arguments: a paginated list of event types with observed counts — `fields` and `samples` are empty in this mode BY DESIGN; they are only collected when you pass `type`. `declared: false` and empty `schemas` are normal: runestone records raw events and never declares schemas. Never conclude that a field is absent from the overview alone; pass the type to see its field kinds and samples, or read a full event with runestone_query.",
        input: {
          type: "object",
          properties: {
            type: { type: "string", description: "Event type to inspect, e.g. session.tool.success. Omit for the paginated overview (counts only)." },
            cursor: { type: "integer", minimum: 0, description: "Pagination cursor from a previous describe." },
            limit: { type: "integer", minimum: 1, description: "Types per page." },
          },
          additionalProperties: false,
        },
        options: { namespace: "runestone" },
        execute: async (input: ToolInput, context) => {
          const result = journal.describe({
            type: str(input.type),
            cursor: int(input.cursor),
            limit: int(input.limit),
          })
          return { content: JSON.stringify({ session: context.sessionID, ...result }) }
        },
      })

      editor.add({
        name: "search",
        description: "Full-text search over recorded session events with SQLite FTS5 MATCH syntax (phrases, AND, OR, NOT, prefix*). Hits contain journal positions, event types, scores, and snippets. Use runestone_query with a hit position to read the complete event.",
        input: {
          type: "object",
          properties: {
            query: { type: "string", description: "FTS5 MATCH query." },
            type: { type: "string", description: "Filter by recorded event type." },
            from: { type: "integer", minimum: 0, description: "Lower journal position bound (inclusive)." },
            through: { type: "integer", minimum: 0, description: "Upper journal position bound (exclusive)." },
            limit: { type: "integer", minimum: 1, description: "Maximum hits." },
          },
          required: ["query"],
          additionalProperties: false,
        },
        options: { namespace: "runestone" },
        execute: async (input: ToolInput, context) => {
          const query = str(input.query)
          if (query === null) throw new Error("runestone_search requires a non-empty query")
          const result = journal.search({
            query,
            type: str(input.type),
            from: int(input.from),
            through: int(input.through),
            limit: int(input.limit),
          })
          return { content: JSON.stringify({ session: context.sessionID, ...result }) }
        },
      })

      editor.add({
        name: "query",
        description: "Execute one read-only SQLite SELECT over the journal. Columns: position, recorded_at, type, event (the event JSON with .type, .id, .sessionID, .data), record (the envelope). Only the events table is readable; PRAGMAs and writes are rejected. Run runestone_describe first to learn the recorded shapes before building predicates. When checking whether a field exists, select the full event column — do not shorten it with substr: the cut lands exactly where the field you are looking for would be.",
        input: {
          type: "object",
          properties: {
            sql: { type: "string", description: "One read-only SELECT statement." },
            from: { type: "integer", minimum: 0, description: "Lower journal position bound (inclusive)." },
            through: { type: "integer", minimum: 0, description: "Upper journal position bound (exclusive)." },
          },
          required: ["sql"],
          additionalProperties: false,
        },
        options: { namespace: "runestone" },
        execute: async (input: ToolInput, context) => {
          const sql = str(input.sql)
          if (sql === null) throw new Error("runestone_query requires a non-empty sql string")
          const result = journal.query({ sql, from: int(input.from), through: int(input.through) })
          return { content: JSON.stringify({ session: context.sessionID, ...result }) }
        },
      })

      editor.add({
        name: "prune",
        description: "Delete journal events with position in [from, to). ALWAYS two-step: the first call deletes nothing and returns a pending count plus a confirmation token; you MUST ask the user for explicit approval and only then call again with the same from/to and confirm: <token>. The token is single-use and expires in 5 minutes. Every prune — including the first one and every later one — goes through a user permission prompt; never treat a previous approval as consent.",
        input: {
          type: "object",
          properties: {
            from: { type: "integer", minimum: 0, description: "First journal position to delete (inclusive)." },
            to: { type: "integer", minimum: 0, description: "One past the last journal position to delete." },
            confirm: { type: "string", description: "Confirmation token returned by the first call. Omit on the first call." },
          },
          required: ["from", "to"],
          additionalProperties: false,
        },
        options: { namespace: "runestone" },
        execute: async (input: ToolInput, context) => {
          const from = int(input.from)
          const to = int(input.to)
          const head = journal.position()
          if (from === null || to === null) throw new Error("runestone_prune requires integer from and to")
          if (from < 0 || to <= from || to > head) throw new Error(`Invalid prune range [${from}, ${to}); the journal holds positions 0..${head - 1}`)
          const pending = confirm.peek(context.sessionID)
          const token = str(input.confirm)
          if (pending === undefined || pending.through !== to || token === null) {
            const issued = confirm.issue(context.sessionID, to)
            const count = journal.countRange(from, to)
            return {
              content: [
                "PRUNE PENDING — nothing has been deleted.",
                `This will permanently delete ${count} journal events with position in [${from}, ${to}) from .runestone/journal.sqlite.`,
                "You MUST ask the user for explicit approval. Do not confirm on your own.",
                `After the user approves, call runestone_prune again with {"from": ${from}, "to": ${to}, "confirm": "${issued.token}"}.`,
                "The token is single-use and expires in 5 minutes; the next prune requires a new approval regardless of this one.",
              ].join("\n"),
            }
          }
          confirm.consume(context.sessionID, token)
          await ctx.permission.assert({
            sessionID: context.sessionID,
            agent: context.agent,
            source: { type: "tool", messageID: context.messageID, id: context.id },
            action: PRUNE_ACTION,
            resource: `[${from},${to})`,
          })
          const deleted = journal.pruneRange(from, to)
          return {
            content: `Deleted ${deleted} journal events with position in [${from}, ${to}). Journal positions after ${to} were shifted down; the search index will rebuild on the next runestone_search. A new user approval is required for the next prune.`,
          }
        },
      })
    })

    return () => {
      global.__runestone_instances?.delete(root)
      controller.abort()
      journal.close()
    }
  },
})
