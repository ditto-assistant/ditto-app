import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DittoBackendError, isConnectorSendRejected } from "@/types/errors"
import {
  ChallengeSchema,
  ConnectionCapabilitiesSchema,
  ConnectionSchema,
  ConnectorAuthKindSchema,
  connectorAuthMethods,
  ConnectorMessageSchema,
  ConnectorMessagesPageSchema,
  ConnectorSchema,
  deleteConnectorMessage,
  editConnectorMessage,
  ErrorConnectorAvatarMissing,
  fetchConnectorAttachment,
  fetchConnectorAvatar,
  sendConnectorMessage,
  setConnectorThreadMemorySaving,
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

it.each([false, true])(
  "preserves rejected send params and reference through the %s multipart path",
  async (multipart) => {
    const principal = { uid: "send-owner" } as import("firebase/auth").User
    fetchForUserMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          status: 422,
          message: "Nothing was sent. Try again.",
          code: "connector_send_rejected",
          action: "fix_input",
          params: { actionId: "exact-action", sessionId: "exact-session" },
          ref: "body-ref",
        }),
        {
          status: 422,
          headers: {
            "Content-Type": "application/json",
            "Request-Id": "header-ref",
          },
        }
      )
    )
    const result = await sendConnectorMessage(
      "exact-session",
      "Unsent input",
      "exact-action",
      { files: multipart ? [new File(["synthetic"], "test.txt")] : [] },
      principal
    )
    expect(result.err).toBeInstanceOf(DittoBackendError)
    expect(
      isConnectorSendRejected(result.err, "exact-action", "exact-session")
    ).toBe(true)
    expect((result.err as DittoBackendError).referenceId).toBe("body-ref")
    expect(fetchForUserMock.mock.calls[0][2].body instanceof FormData).toBe(
      multipart
    )
  }
)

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

it("puts memory saving on the encoded connector thread and parses the result", async () => {
  const principal = { uid: "memory-owner" } as import("firebase/auth").User
  fetchForUserMock.mockResolvedValue(
    new Response(
      JSON.stringify({
        sessionId: "external:telegram-ab12cd",
        memorySaving: true,
        catchUpQueued: true,
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    )
  )
  const result = await setConnectorThreadMemorySaving(
    "external:telegram-ab12cd",
    true,
    principal
  )
  expect(result.ok).toEqual({
    sessionId: "external:telegram-ab12cd",
    memorySaving: true,
    catchUpQueued: true,
  })
  expect(fetchForUserMock).toHaveBeenCalledWith(
    principal,
    expect.any(Function),
    expect.objectContaining({
      method: "PUT",
      body: JSON.stringify({ enabled: true }),
    })
  )
  expect(fetchForUserMock.mock.calls[0][1](principal.uid)).toMatch(
    /\/api\/v5\/users\/memory-owner\/connector-threads\/external%3Atelegram-ab12cd\/memory-saving$/
  )
})

it("reports a 404 for a chat that is not connected as an error", async () => {
  const principal = { uid: "memory-owner" } as import("firebase/auth").User
  fetchForUserMock.mockResolvedValue(
    new Response(JSON.stringify({ status: 404, message: "not found" }), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    })
  )
  const result = await setConnectorThreadMemorySaving("main", false, principal)
  expect(result.ok).toBeUndefined()
  expect(result.err).toBeInstanceOf(Error)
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

  it("preserves explicit typing support without inferring it from message sending", () => {
    expect(
      ConnectionCapabilitiesSchema.parse({ canSend: true }).canSendTyping
    ).toBeUndefined()
    for (const canSendTyping of [false, true]) {
      expect(
        ConnectionCapabilitiesSchema.parse({ canSend: true, canSendTyping })
          .canSendTyping
      ).toBe(canSendTyping)
    }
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

  it("parses authMethods in preference order and omits unknown entries", () => {
    const parsed = ConnectorSchema.parse({
      id: "googlemessages",
      name: "Google Messages",
      authKind: "qr",
      authMethods: ["qr", "cookies", "passkey", "qr"],
    })
    expect(connectorAuthMethods(parsed)).toEqual(["qr", "cookies"])
    expect(
      connectorAuthMethods(
        ConnectorSchema.parse({
          id: "whatsapp",
          name: "WhatsApp",
          authKind: "qr",
          authMethods: null,
        })
      )
    ).toEqual(["qr"])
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

describe("connector avatars", () => {
  const avatarURL = "/api/v5/users/u/connectors/whatsapp/avatars/g%40g.us"
  const notFound = (body: unknown) =>
    new Response(JSON.stringify(body), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    })

  it("recognizes the backend's definitive no-avatar answer", async () => {
    fetchWithDittoHeadersMock.mockResolvedValue(
      notFound({ code: "no_avatar", status: 404 })
    )
    expect((await fetchConnectorAvatar(avatarURL)).err).toBe(
      ErrorConnectorAvatarMissing
    )
    fetchWithDittoHeadersMock.mockResolvedValue(
      notFound({ code: "no_avatar", status: 404 })
    )
    expect(
      (await fetchConnectorAvatar((uid) => `/api/v5/users/${uid}/x`)).err
    ).toBe(ErrorConnectorAvatarMissing)
  })

  it("keeps other failures retryable", async () => {
    for (const response of [
      notFound({ code: "not_found", status: 404 }),
      new Response("not json", { status: 404 }),
      new Response("{}", { status: 500 }),
    ]) {
      fetchWithDittoHeadersMock.mockResolvedValue(response)
      const result = await fetchConnectorAvatar(avatarURL)
      expect(result.err).toBeInstanceOf(Error)
      expect(result.err).not.toBe(ErrorConnectorAvatarMissing)
    }
  })
})

describe("sending with attachments", () => {
  afterEach(() => vi.useRealTimers())

  it("bounds a stalled send and aborts the underlying request", async () => {
    vi.useFakeTimers()
    fetchWithDittoHeadersMock.mockImplementation(() => new Promise(() => {}))
    let outcome: Awaited<ReturnType<typeof sendConnectorMessage>> | undefined
    void sendConnectorMessage("s1", "stalled", "action-timeout").then(
      (result) => {
        outcome = result
      }
    )
    await vi.advanceTimersByTimeAsync(30_001)
    expect(outcome?.err?.name).toBe("TimeoutError")
    const options = fetchWithDittoHeadersMock.mock.calls[0][1] as RequestInit
    expect(options.signal?.aborted).toBe(true)
  })

  it("bounds a stalled response body, not just the initial fetch", async () => {
    vi.useFakeTimers()
    fetchWithDittoHeadersMock.mockResolvedValue(
      new Response(new ReadableStream())
    )
    let outcome: Awaited<ReturnType<typeof sendConnectorMessage>> | undefined
    void sendConnectorMessage("s1", "stalled body", "action-body").then(
      (result) => {
        outcome = result
      }
    )
    await vi.advanceTimersByTimeAsync(30_001)
    expect(outcome?.err?.name).toBe("TimeoutError")
  })

  it("gives uploads a bounded longer budget and consumes late responses", async () => {
    vi.useFakeTimers()
    let finish!: (response: Response) => void
    fetchWithDittoHeadersMock.mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          finish = resolve
        })
    )
    let outcome: Awaited<ReturnType<typeof sendConnectorMessage>> | undefined
    void sendConnectorMessage("s1", "upload", "action-upload", {
      files: [new File(["bytes"], "note.txt")],
    }).then((result) => {
      outcome = result
    })
    await vi.advanceTimersByTimeAsync(30_001)
    expect(outcome).toBeUndefined()
    await vi.advanceTimersByTimeAsync(90_000)
    expect(outcome?.err?.name).toBe("TimeoutError")
    finish(okResponse())
    await vi.advanceTimersByTimeAsync(0)
    expect(outcome?.err?.name).toBe("TimeoutError")
    expect(fetchWithDittoHeadersMock).toHaveBeenCalledTimes(1)
  })

  it("releases the deadline when delivery succeeds", async () => {
    vi.useFakeTimers()
    fetchWithDittoHeadersMock.mockResolvedValue(okResponse())
    const result = await sendConnectorMessage("s1", "delivered", "action-ok")
    expect(result.ok?.messageId).toBe("9")
    const signal = fetchWithDittoHeadersMock.mock.calls[0][1]
      .signal as AbortSignal
    await vi.advanceTimersByTimeAsync(120_001)
    expect(signal.aborted).toBe(false)
  })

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

it.each(
  [false, true].flatMap((forEveryone) =>
    [false, true].map((withAction) => [forEveryone, withAction] as const)
  )
)(
  "serializes delete identity without changing the captured owner or visibility (everyone=%s, action=%s)",
  async (forEveryone, withAction) => {
    const principal = { uid: "delete-owner" } as import("firebase/auth").User
    fetchForUserMock.mockResolvedValue(new Response(null, { status: 204 }))
    const actionId = "63fcb34f-9c02-4360-8e1d-c9e07414e8e9"
    const result = await deleteConnectorMessage(
      "external:groupme-space/chat",
      "provider/message",
      forEveryone,
      principal,
      withAction ? actionId : undefined
    )
    expect(result.err).toBeUndefined()
    expect(fetchForUserMock).toHaveBeenCalledOnce()
    expect(fetchWithDittoHeadersMock).not.toHaveBeenCalled()
    const [, makeURL, options] = fetchForUserMock.mock.calls[0]
    const url = new URL(makeURL(principal.uid), "https://synthetic.invalid")
    expect(url.pathname).toBe(
      "/api/v5/users/delete-owner/connector-threads/external%3Agroupme-space%2Fchat/messages/provider%2Fmessage"
    )
    expect(url.searchParams.get("forEveryone")).toBe(
      forEveryone ? "true" : null
    )
    expect(url.searchParams.get("actionId")).toBe(withAction ? actionId : null)
    expect(options.method).toBe("DELETE")
    expect(options.body).toBeUndefined()
  }
)
it("keeps a legacy non-GroupMe delete caller's wire contract unchanged", async () => {
  fetchWithDittoHeadersMock.mockResolvedValue(
    new Response(null, { status: 204 })
  )
  const result = await deleteConnectorMessage(
    "external:telegram-private",
    "native-message",
    false
  )
  expect(result.err).toBeUndefined()
  expect(fetchForUserMock).not.toHaveBeenCalled()
  const [makeURL, options] = fetchWithDittoHeadersMock.mock.calls[0]
  expect(makeURL("legacy-owner")).toBe(
    "/api/v5/users/legacy-owner/connector-threads/external%3Atelegram-private/messages/native-message"
  )
  expect(options.method).toBe("DELETE")
  expect(options.body).toBeUndefined()
})

it("preserves delete identity and visibility when URLSearchParams.size is unavailable", async () => {
  const original = Object.getOwnPropertyDescriptor(
    URLSearchParams.prototype,
    "size"
  )
  Object.defineProperty(URLSearchParams.prototype, "size", {
    configurable: true,
    get: () => undefined,
  })
  try {
    const principal = {
      uid: "compat-delete-owner",
    } as import("firebase/auth").User
    const actionId = "d1111111-1111-4111-8111-111111111111"
    fetchForUserMock.mockResolvedValue(new Response(null, { status: 204 }))
    const result = await deleteConnectorMessage(
      "external:groupme-room",
      "provider-message",
      true,
      principal,
      actionId
    )
    expect(result.err).toBeUndefined()
    expect(fetchForUserMock).toHaveBeenCalledOnce()
    expect(fetchWithDittoHeadersMock).not.toHaveBeenCalled()
    const [owner, makeURL, options] = fetchForUserMock.mock.calls[0]
    expect(owner).toBe(principal)
    const url = new URL(makeURL(principal.uid), "https://synthetic.invalid")
    expect(url.searchParams.get("actionId")).toBe(actionId)
    expect(url.searchParams.get("forEveryone")).toBe("true")
    expect(options.method).toBe("DELETE")
    expect(options.body).toBeUndefined()
  } finally {
    if (original)
      Object.defineProperty(URLSearchParams.prototype, "size", original)
    else Reflect.deleteProperty(URLSearchParams.prototype, "size")
  }
})
