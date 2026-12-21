// Which OpenCode V2 server events runestone records, and how to read the
// session/location out of one. Delta events (session.text.delta,
// session.reasoning.delta, session.tool.input.delta, session.compaction.delta)
// are deliberately excluded: each ended counterpart already carries the full
// snapshot, and deltas would flood the journal.

export const COLLECTIBLE: ReadonlySet<string> = new Set([
  "session.created",
  "session.renamed",
  "session.idle",
  "session.execution.started",
  "session.execution.succeeded",
  "session.execution.failed",
  "session.forked",
  // enqueued carries the full inbox item (prompt text, attachments, delivery
  // mode); delivered is the bodyless delivery pointer.
  "session.inbox.enqueued",
  "session.inbox.delivered",
  "session.text.started",
  "session.text.ended",
  "session.reasoning.ended",
  "session.tool.called",
  "session.tool.success",
  "session.tool.failed",
  "session.usage.recorded",
  "permission.asked",
  "permission.replied",
])

export interface ServerEvent {
  readonly id?: string
  readonly type: string
  readonly created?: number
  readonly location?: { readonly directory?: string }
  readonly data?: Record<string, unknown>
}

export function collectible(event: ServerEvent): boolean {
  return COLLECTIBLE.has(event.type)
}

export function eventSessionID(event: ServerEvent): string | null {
  const data = event.data as { sessionID?: unknown; info?: { id?: unknown } } | undefined
  if (typeof data?.sessionID === "string") return data.sessionID
  if (typeof data?.info?.id === "string") return data.info.id
  return null
}

export function eventLocation(event: ServerEvent): string | null {
  if (typeof event.location?.directory === "string") return event.location.directory
  const nested = (event.data as { location?: { directory?: unknown } } | undefined)?.location
  if (typeof nested?.directory === "string") return nested.directory
  return null
}

// journalEvent is the domain event appended to the log-search journal: the
// BFS string indexer in log-search walks `data`, so titles, text, tool names,
// and tool inputs become searchable. The server event id is kept on top so
// duplicates can be recognized later.
export function journalEvent(event: ServerEvent): { type: string; id: string | null; sessionID: string | null; data: Record<string, unknown> } {
  return { type: event.type, id: event.id ?? null, sessionID: eventSessionID(event), data: event.data ?? {} }
}

// Bounded FIFO filter over server event ids. OpenCode can deliver the same
// event twice (for example when the plugin is loaded twice); a duplicate must
// not occupy two journal rows.
export class EventDedupe {
  private readonly seen = new Set<string>()

  constructor(private readonly capacity = 8192) {}

  duplicate(id: string | null): boolean {
    if (id === null) return false
    if (this.seen.has(id)) return true
    if (this.seen.size >= this.capacity) {
      const oldest = this.seen.values().next().value
      if (oldest !== undefined) this.seen.delete(oldest)
    }
    this.seen.add(id)
    return false
  }
}
