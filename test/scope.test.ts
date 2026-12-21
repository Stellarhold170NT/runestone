import { describe, test } from "node:test"
import assert from "node:assert/strict"
import { isInside } from "../src/scope.ts"

describe("isInside", () => {
  test("accepts the root itself", () => {
    assert.equal(isInside("E:\\ws", "E:\\ws"), true)
  })
  test("accepts nested directories", () => {
    assert.equal(isInside("E:\\ws", "E:\\ws\\sub\\deep"), true)
  })
  test("rejects siblings that only share a prefix", () => {
    assert.equal(isInside("E:\\ws", "E:\\workspace"), false)
  })
  test("rejects parents and unrelated paths", () => {
    assert.equal(isInside("E:\\ws\\sub", "E:\\ws"), false)
    assert.equal(isInside("E:\\ws", "D:\\other"), false)
  })
  test("normalizes separators, trailing slashes, and case on win32", () => {
    assert.equal(isInside("e:/ws/", "E:\\WS\\Sub"), true)
  })
})
