import { describe, expect, it } from "vitest"
import { CursorConnectionSchema, CursorStatusSchema } from "./cursor"

describe("CursorStatusSchema", () => {
  it("parses a disconnected status", () => {
    const result = CursorStatusSchema.parse({ connected: false })
    expect(result.connected).toBe(false)
    expect(result.connection).toBeUndefined()
  })

  it("parses a connected Cursor account", () => {
    const result = CursorStatusSchema.parse({
      connected: true,
      connection: {
        id: "conn_123",
        userId: "user_123",
        cursorUserId: "cur_123",
        cursorEmail: "dev@example.com",
        planTier: "pro",
        keyHint: "crsr_...abcd",
        createdAt: "2026-05-28T03:00:00Z",
        updatedAt: "2026-05-28T03:01:00Z",
      },
    })

    expect(result.connected).toBe(true)
    expect(result.connection?.cursorEmail).toBe("dev@example.com")
    expect(result.connection?.keyHint).toBe("crsr_...abcd")
  })
})

describe("CursorConnectionSchema", () => {
  it("defaults optional profile fields to empty strings", () => {
    const result = CursorConnectionSchema.parse({
      id: "conn_123",
      userId: "user_123",
      createdAt: "2026-05-28T03:00:00Z",
      updatedAt: "2026-05-28T03:01:00Z",
    })

    expect(result.cursorUserId).toBe("")
    expect(result.cursorEmail).toBe("")
    expect(result.planTier).toBe("")
    expect(result.keyHint).toBe("")
  })
})
