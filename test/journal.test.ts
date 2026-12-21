import { describe, test, beforeEach } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, rmSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { openRunestoneJournal } from "../src/journal.ts"

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "runestone-"))
})

describe("RunestoneJournal", () => {
  test("append, search, and query round-trip", () => {
    const journal = openRunestoneJournal(join(dir, "journal.sqlite"))
    journal.append({ type: "session.tool.success", sessionID: "ses_a", data: { tool: "bash", output: "zanzibar corridor" } }, { recordedAt: 1_700_000_000_000 })
    journal.append({ type: "session.text.ended", sessionID: "ses_a", data: { text: "plain message" } }, { recordedAt: 1_700_000_001_000 })

    assert.equal(journal.position(), 2)
    const rows = JSON.parse(journal.query({ sql: "SELECT recorded_at FROM events ORDER BY position" }).text).rows
    assert.deepEqual(rows.map((r: { recorded_at: number }) => r.recorded_at), [1_700_000_000_000, 1_700_000_001_000])

    const hits = journal.search({ query: "zanzibar" })
    assert.equal(hits.hits.length, 1)
    assert.equal(hits.hits[0].position, 0)

    const result = journal.query({ sql: "SELECT type, COUNT(*) AS n FROM events GROUP BY type ORDER BY type" })
    assert.equal(JSON.parse(result.text).rows.length, 2)
    journal.close()
  })

  test("pruneRange deletes a range, renumbers the tail, and search still works after a rebuild", () => {
    const journal = openRunestoneJournal(join(dir, "journal.sqlite"))
    for (const [i, word] of ["alpha", "bravo", "charlie", "delta", "echo"].entries()) {
      journal.append({ type: "tick", sessionID: "s", data: { word, index: i } }, { recordedAt: 1_700_000_000_000 + i * 1000 })
    }
    // warm the index before pruning
    assert.equal(journal.search({ query: "charlie" }).hits.length, 1)

    assert.equal(journal.countRange(1, 3), 2)
    assert.equal(journal.pruneRange(1, 3), 2)

    assert.equal(journal.position(), 3)
    const rows = JSON.parse(journal.query({ sql: "SELECT position, event FROM events ORDER BY position" }).text).rows
    assert.deepEqual(rows.map((r: { event: string }) => JSON.parse(r.event).data.word), ["alpha", "delta", "echo"])
    assert.deepEqual(rows.map((r: { position: number }) => r.position), [0, 1, 2])

    // FTS was dropped; the next search rebuilds over the renumbered journal
    const hits = journal.search({ query: "echo" })
    assert.equal(hits.hits.length, 1)
    assert.equal(hits.hits[0].position, 2)
    assert.equal(journal.search({ query: "charlie" }).hits.length, 0)
    journal.close()
  })

  test("describe with an omitted type returns the inventory, not a type lookup", () => {
    const journal = openRunestoneJournal(join(dir, "journal.sqlite"))
    journal.append({ type: "session.tool.success", sessionID: "s", data: { tool: "bash" } }, 1)
    journal.append({ type: "session.text.ended", sessionID: "s", data: { text: "hi" } }, 2)

    // the tool layer passes null when the caller omits `type`
    const overview = journal.describe({ type: null })
    assert.equal(overview.totalTypes, 2)
    assert.equal(overview.nextCursor, null)
    // omitted entirely behaves the same as null
    assert.equal(journal.describe({}).totalTypes, 2)

    // an explicit unknown type still fails loudly
    assert.throws(() => journal.describe({ type: "no.such.type" }), /Unknown event type/)
    journal.close()
  })

  test("pruning everything leaves an empty, working journal", () => {
    const journal = openRunestoneJournal(join(dir, "journal.sqlite"))
    journal.append({ type: "tick", sessionID: "s", data: { word: "solo" } }, { recordedAt: 1 })
    journal.pruneRange(0, 1)
    assert.equal(journal.position(), 0)
    journal.append({ type: "tick", sessionID: "s", data: { word: "fresh" } }, { recordedAt: 2 })
    assert.equal(journal.search({ query: "fresh" }).hits.length, 1)
    journal.close()
  })
})

test("cleanup removes the last temp dir", () => {
  rmSync(dir, { recursive: true, force: true })
})
