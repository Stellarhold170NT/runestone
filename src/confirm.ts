// Single-use, in-memory confirmation tokens for runestone_prune.
// Deliberately not persisted: a plugin restart, session end, or consumed
// token forces a fresh ask on the next prune. Nothing here stores consent.

import { randomUUID } from "node:crypto"

export interface PendingConfirmation {
  readonly token: string
  readonly through: number
  readonly expiresAt: number
}

const TTL_MS = 5 * 60_000

export class ConfirmRegistry {
  private pending = new Map<string, PendingConfirmation>()

  issue(sessionID: string, through: number): PendingConfirmation {
    const entry: PendingConfirmation = {
      token: randomUUID().replaceAll("-", "").slice(0, 16),
      through,
      expiresAt: Date.now() + TTL_MS,
    }
    this.pending.set(sessionID, entry)
    return entry
  }

  peek(sessionID: string): PendingConfirmation | undefined {
    const entry = this.pending.get(sessionID)
    if (!entry) return undefined
    if (entry.expiresAt < Date.now()) {
      this.pending.delete(sessionID)
      return undefined
    }
    return entry
  }

  // consume validates and clears in one step: a token can settle exactly one
  // prune, and a wrong or stale token also clears the pending entry.
  consume(sessionID: string, token: string): PendingConfirmation | undefined {
    const entry = this.peek(sessionID)
    this.pending.delete(sessionID)
    if (!entry || entry.token !== token) return undefined
    return entry
  }

  clear(sessionID: string): void {
    this.pending.delete(sessionID)
  }
}
