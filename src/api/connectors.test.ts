import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  ChallengeSchema,
  ConnectionCapabilitiesSchema,
  ConnectionSchema,
  ConnectorAuthKindSchema,
  ConnectorMessageSchema,
  ConnectorMessagesPageSchema,
  ConnectorSchema,
  fetchConnectorAttachment,
} from "./connectors"

const fetchWithDittoHeadersMock = vi.hoisted(() => vi.fn())

vi.mock("@/lib/fetch", () => ({
  fetchWithDittoHeaders: fetchWithDittoHeadersMock,
}))

beforeEach(() => fetchWithDittoHeadersMock.mockReset())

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

describe("chat connector pairing schemas", () => {
  it("recognizes Google Messages cookie authentication", () => {
    expect(ConnectorAuthKindSchema.parse("cookies")).toBe("cookies")
    expect(
      ConnectorSchema.parse({
        id: "googlemessages",
        name: "Google Messages",
        authKind: "cookies",
      }).authKind
    ).toBe("cookies")
  })

  it("keeps future auth kinds isolated to their connector", () => {
    expect(ConnectorAuthKindSchema.parse("passkey")).toBe("unknown")
  })

  it("accepts QR and emoji device-pairing challenges", () => {
    for (const kind of ["qr", "emoji"]) {
      expect(
        ChallengeSchema.parse({
          field: "poll",
          kind,
          prompt: kind === "qr" ? "pairing-payload" : "🐢",
          state: "encrypted-state",
        }).kind
      ).toBe(kind)
    }
  })
})

describe("connector attachments", () => {
  it("fetches Ditto media paths with auth and returns a blob", async () => {
    fetchWithDittoHeadersMock.mockResolvedValue(
      new Response("photo", {
        status: 200,
        headers: { "Content-Type": "image/jpeg" },
      })
    )
    const result = await fetchConnectorAttachment(
      "/api/v5/users/u/connector-threads/t/messages/1/attachments/0"
    )
    expect(result.err).toBeUndefined()
    expect(result.ok?.type).toBe("image/jpeg")
    expect(fetchWithDittoHeadersMock).toHaveBeenCalledTimes(1)
    expect(fetchWithDittoHeadersMock.mock.calls[0][0]("u")).toBe(
      "/api/v5/users/u/connector-threads/t/messages/1/attachments/0"
    )
  })

  it("never forwards Ditto auth to an external attachment URL", async () => {
    const result = await fetchConnectorAttachment(
      "https://provider.example/photo.jpg"
    )
    expect(result.err?.message).toBe("Invalid attachment URL")
    expect(fetchWithDittoHeadersMock).not.toHaveBeenCalled()
  })

  it("surfaces the backend's calm attachment error", async () => {
    fetchWithDittoHeadersMock.mockResolvedValue(
      new Response(JSON.stringify({ error: "attachment not found" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      })
    )
    const result = await fetchConnectorAttachment("/api/media/missing")
    expect(result.err?.message).toBe("attachment not found")
  })
})
