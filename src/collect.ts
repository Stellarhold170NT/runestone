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
// and tool inputs become searchable.
export function journalEvent(event: ServerEvent): { type: string; sessionID: string | null; data: Record<string, unknown> } {
  return { type: event.type, sessionID: eventSessionID(event), data: event.data ?? {} }
}
