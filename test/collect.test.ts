import { describe, test } from "node:test"
import assert from "node:assert/strict"
import { collectible, eventLocation, eventSessionID, journalEvent } from "../src/collect.ts"

describe("collectible", () => {
  test("records lifecycle, text, tool, usage, and permission audit events", () => {
    for (const type of [
      "session.created",
      "session.idle",
      "session.execution.failed",
      "session.inbox.enqueued",
      "session.inbox.delivered",
      "session.text.ended",
      "session.tool.called",
      "session.tool.success",
      "session.usage.recorded",
      "permission.asked",
    ]) assert.equal(collectible({ type }), true)
  })

  test("skips delta noise and unknown events", () => {
    for (const type of [
      "session.text.delta",
      "session.reasoning.delta",
      "session.tool.input.delta",
      "session.compaction.delta",
      "file.watcher.updated",
      "something.else",
    ]) assert.equal(collectible({ type }), false)
  })
})

describe("event extractors", () => {
  test("sessionID comes from data.sessionID or data.info.id", () => {
    assert.equal(eventSessionID({ type: "session.tool.called", data: { sessionID: "ses_a" } }), "ses_a")
    assert.equal(eventSessionID({ type: "session.updated", data: { info: { id: "ses_b" } } }), "ses_b")
    assert.equal(eventSessionID({ type: "session.tool.called", data: {} }), null)
  })

  test("location comes from the top level or data", () => {
    assert.equal(eventLocation({ type: "t", location: { directory: "E:\\ws" } }), "E:\\ws")
    assert.equal(eventLocation({ type: "t", data: { location: { directory: "E:\\ws" } } }), "E:\\ws")
    assert.equal(eventLocation({ type: "t", data: {} }), null)
  })

  test("journalEvent shapes the domain event for the log-search indexer", () => {
    const domain = journalEvent({ type: "session.tool.success", created: 123, data: { sessionID: "ses_a", id: "t1" } })
    assert.deepEqual(domain, { type: "session.tool.success", sessionID: "ses_a", data: { sessionID: "ses_a", id: "t1" } })
  })
})
