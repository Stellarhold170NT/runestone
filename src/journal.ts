// The .runestone journal: a log-search journal over one SQLite file.
// Positions must stay contiguous from 0 (log-search's incremental FTS index
// reads [from, to) and fails explicitly on gaps), so prune deletes a position
// range and shifts the tail to close the gap, then drops the FTS index so the
// next search rebuilds it from the renumbered journal.

import { createLogSearch, openLogJournal, type SearchInput } from "log-search"

export interface RunestoneJournal {
  readonly append: (event: unknown, options?: { readonly recordedAt?: number | null; readonly record?: unknown }) => number
  readonly position: () => number
  readonly describe: ReturnType<typeof createLogSearch>["describe"]
  readonly search: (input: SearchInput) => ReturnType<ReturnType<typeof createLogSearch>["search"]>
  readonly query: ReturnType<typeof createLogSearch>["query"]
  readonly countRange: (from: number, to: number) => number
  readonly pruneRange: (from: number, to: number) => number
  readonly close: () => void
}

export function openRunestoneJournal(path: string): RunestoneJournal {
  const journal = openLogJournal(path)
  const log = createLogSearch(journal)
  const db = journal.db
  return {
    append: journal.append,
    position: journal.position,
    // describe's `type` must be undefined for the overview mode: log-search
    // only maps "" to undefined, so a null (what the tool layer passes when
    // the caller omits the parameter) would be treated as a requested event
    // type and fail with "Unknown event type".
    describe: input => log.describe({ ...input, type: input.type ?? undefined }),
    search: input => log.search(input),
    query: input => log.query(input),
    countRange: (from, to) => {
      const row = db.prepare("SELECT COUNT(*) AS n FROM events WHERE position >= ? AND position < ?").get(from, to) as { n: number }
      return row.n
    },
    pruneRange: (from, to) => {
      const deleted = db.prepare("DELETE FROM events WHERE position >= ? AND position < ?").run(from, to).changes
      if (deleted > 0 && to > from) {
        db.prepare("UPDATE events SET position = position - ? WHERE position >= ?").run(to - from, to)
      }
      db.exec("DROP TABLE IF EXISTS experimental_log_search_index")
      const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'experimental_log_search_v2_%'").all() as Array<{ name: string }>
      for (const table of tables) db.exec(`DROP TABLE IF EXISTS "${table.name}"`)
      return deleted
    },
    close: journal.close,
  }
}
