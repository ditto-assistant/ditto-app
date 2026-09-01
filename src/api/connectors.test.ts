import { describe, expect, it } from "vitest"
import {
  ConnectionCapabilitiesSchema,
  ConnectionSchema,
  ConnectorMessageSchema,
  ConnectorMessagesPageSchema,
} from "./connectors"

describe("connector-thread wire schemas (backend#2270)", () => {
  it("parses nextCursor and defaults it when absent", () => {
    const withCursor = ConnectorMessagesPageSchema.parse({
      messages: [],
      hasMore: true,
      nextCursor: "b64-opaque",
    })
    expect(withCursor.nextCursor).toBe("b64-opaque")

    // Older backend: no cursor field at all.
    const withoutCursor = ConnectorMessagesPageSchema.parse({
      messages: null,
      hasMore: false,
    })
    expect(withoutCursor.nextCursor).toBe("")
    expect(withoutCursor.messages).toEqual([])
  })

  it("parses attachments, tolerating absence and unknown types", () => {
    const bare = ConnectorMessageSchema.parse({
      id: "m1",
      sentAt: "2026-08-29T12:00:00Z",
    })
    expect(bare.attachments).toEqual([])
    expect(bare.text).toBe("")

    const attached = ConnectorMessageSchema.parse({
      id: "m2",
      sentAt: "2026-08-29T12:00:00Z",
      text: "",
      attachments: [
        { type: "image", name: "a.png", url: "https://x.test/a.png" },
        // A kind this build predates degrades to a generic file chip
        // instead of failing the whole page parse.
        { type: "hologram", name: "future.holo" },
      ],
    })
    expect(attached.attachments).toHaveLength(2)
    expect(attached.attachments[0].type).toBe("image")
    expect(attached.attachments[1].type).toBe("file")
  })

  it("capabilities.sendMode tolerates absence and unknown values", () => {
    expect(
      ConnectionCapabilitiesSchema.parse({ canSend: true }).sendMode
    ).toBeUndefined()
    expect(
      ConnectionCapabilitiesSchema.parse({ canSend: true, sendMode: "webhook" })
        .sendMode
    ).toBe("webhook")
    expect(
      ConnectionCapabilitiesSchema.parse({
        canSend: false,
        sendMode: "telepathy",
      }).sendMode
    ).toBeUndefined()
  })

  it("parses connection diagnostics without changing older responses", () => {
    const diagnostic = ConnectionSchema.parse({
      id: "connection-1",
      provider: "telegram",
      status: "active",
      lastCheckedAt: "2026-09-01T12:00:00Z",
      lastSyncedAt: "2026-09-01T11:55:00Z",
      isCatchingUp: true,
    })
    expect(diagnostic.lastCheckedAt).toEqual(new Date("2026-09-01T12:00:00Z"))
    expect(diagnostic.isCatchingUp).toBe(true)

    const legacy = ConnectionSchema.parse({
      id: "connection-2",
      provider: "discord",
      status: "active",
    })
    expect(legacy.lastCheckedAt).toBeUndefined()
    expect(legacy.isCatchingUp).toBe(false)
  })
})
