import { describe, test } from "node:test"
import assert from "node:assert/strict"
import { ConfirmRegistry } from "../src/confirm.ts"

describe("ConfirmRegistry", () => {
  test("issue → peek returns the same pending entry", () => {
    const registry = new ConfirmRegistry()
    const issued = registry.issue("s1", 10)
    assert.equal(registry.peek("s1")?.token, issued.token)
    assert.equal(registry.peek("s1")?.through, 10)
  })

  test("consume with the right token validates once, then the entry is gone", () => {
    const registry = new ConfirmRegistry()
    const issued = registry.issue("s1", 10)
    assert.equal(registry.consume("s1", issued.token)?.through, 10)
    assert.equal(registry.peek("s1"), undefined)
    assert.equal(registry.consume("s1", issued.token), undefined)
  })

  test("a wrong token clears the pending entry (no retry fishing)", () => {
    const registry = new ConfirmRegistry()
    registry.issue("s1", 10)
    assert.equal(registry.consume("s1", "wrong"), undefined)
    assert.equal(registry.peek("s1"), undefined)
  })

  test("sessions are isolated", () => {
    const registry = new ConfirmRegistry()
    const a = registry.issue("s1", 10)
    assert.equal(registry.consume("s2", a.token), undefined)
    assert.equal(registry.consume("s1", a.token)?.token, a.token)
  })

  test("expired entries are refused and cleared", () => {
    const registry = new ConfirmRegistry()
    registry.issue("s1", 10)
    const entry = registry.peek("s1")!
    const internal = registry as unknown as { pending: Map<string, { expiresAt: number; token: string; through: number }> }
    internal.pending.set("s1", { ...entry, expiresAt: Date.now() - 1 })
    assert.equal(registry.peek("s1"), undefined)
    assert.equal(registry.consume("s1", entry.token), undefined)
  })
})
