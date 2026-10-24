import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  ChallengeSchema,
  ConnectionCapabilitiesSchema,
  ConnectionSchema,
  ConnectorAuthKindSchema,
  ConnectorMessageSchema,
  ConnectorMessagesPageSchema,
  ConnectorSchema,
  editConnectorMessage,
  fetchConnectorAttachment,
  sendConnectorMessage,
} from "./connectors"

const fetchWithDittoHeadersMock = vi.hoisted(() => vi.fn())
const fetchForUserMock = vi.hoisted(() => vi.fn())

vi.mock("@/lib/fetch", () => ({
  fetchWithDittoHeaders: fetchWithDittoHeadersMock,
  fetchWithDittoHeadersForUser: fetchForUserMock,
}))

beforeEach(() => {
  fetchWithDittoHeadersMock.mockReset()
  fetchForUserMock.mockReset()
})

it("sends edits with the immutable principal rather than ambient account auth", async () => {
  const principal = { uid: "edit-owner" } as import("firebase/auth").User
  fetchForUserMock.mockResolvedValue(
    new Response(
      JSON.stringify({
        message: {
          id: "owned-row",
          messageId: "owned-message",
          text: "Edited text",
          sentAt: "2026-10-23T12:00:00Z",
        },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    )
  )
  const result = await editConnectorMessage(
    "session-a",
    "owned-message",
    "Edited text",
    principal,
    "7f15bfed-e6b5-4b27-a311-c34ea1c2e518"
  )
  expect(result.err).toBeUndefined()
  expect(result.ok?.text).toBe("Edited text")
  expect(fetchWithDittoHeadersMock).not.toHaveBeenCalled()
  expect(fetchForUserMock).toHaveBeenCalledWith(
    principal,
    expect.any(Function),
    expect.objectContaining({
      method: "PATCH",
      body: JSON.stringify({
        text: "Edited text",
        actionId: "7f15bfed-e6b5-4b27-a311-c34ea1c2e518",
      }),
    })
  )
  expect(fetchForUserMock.mock.calls[0][1](principal.uid)).toContain(
    "/users/edit-owner/connector-threads/session-a/messages/owned-message"
  )
})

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

  it("preserves ordered GroupMe inline emoji references with raw placeholders", () => {
    const parsed = ConnectorMessageSchema.parse({
      id: "emoji-row",
      sentAt: "2026-10-23T12:00:00Z",
      text: "A\uFFFD B\uFFFD",
      attachments: [
        {
          type: "emoji",
          sourceId: "groupme:emoji:1:52",
          name: "GroupMe emoji",
        },
        {
          type: "emoji",
          sourceId: "groupme:emoji:1:53",
          name: "GroupMe emoji",
        },
      ],
    })
    expect(parsed.text).toBe("A\uFFFD B\uFFFD")
    expect(
      parsed.attachments.map((attachment) => [
        attachment.type,
        attachment.sourceId,
      ])
    ).toEqual([
      ["emoji", "groupme:emoji:1:52"],
      ["emoji", "groupme:emoji:1:53"],
    ])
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

describe("sending with attachments", () => {
  const message = {
    id: "row-1",
    messageId: "9",
    sentAt: "2026-09-03T18:00:00Z",
    text: "look at this",
  }

  const okResponse = () =>
    new Response(JSON.stringify({ message }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    })

  it("keeps a plain message on the small JSON body", async () => {
    fetchWithDittoHeadersMock.mockResolvedValue(okResponse())

    const result = await sendConnectorMessage("s1", "ship it", "action-1")

    expect(result.err).toBeUndefined()
    const options = fetchWithDittoHeadersMock.mock.calls[0][1] as RequestInit
    // The reply/mention fields ride along empty rather than being omitted:
    // one body shape keeps the server's decoding honest either way.
    expect(options.body).toBe(
      JSON.stringify({
        text: "ship it",
        actionId: "action-1",
        replyToMessageId: "",
        mentions: [],
      })
    )
    expect((options.headers as Record<string, string>)["Content-Type"]).toBe(
      "application/json"
    )
  })

  it("uploads files as multipart, with the filename and no forced content type", async () => {
    fetchWithDittoHeadersMock.mockResolvedValue(okResponse())
    const file = new File([new Uint8Array([1, 2, 3])], "shot.png", {
      type: "image/png",
    })

    const result = await sendConnectorMessage(
      "s1",
      "look at this",
      "action-2",
      {
        files: [file],
      }
    )

    expect(result.err).toBeUndefined()
    const options = fetchWithDittoHeadersMock.mock.calls[0][1] as RequestInit
    expect(options.body).toBeInstanceOf(FormData)
    const form = options.body as FormData
    expect(form.get("text")).toBe("look at this")
    expect(form.get("actionId")).toBe("action-2")
    const uploaded = form.getAll("file")
    expect(uploaded).toHaveLength(1)
    expect((uploaded[0] as File).name).toBe("shot.png")
    // The browser must set multipart's boundary itself — a hand-set
    // Content-Type here makes the whole form unparseable server-side.
    expect(
      (options.headers as Record<string, string>)["Content-Type"]
    ).toBeUndefined()
  })
})
