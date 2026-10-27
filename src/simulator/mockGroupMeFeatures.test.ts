import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"
import { z } from "zod"
import {
  GroupMeAlbumDetailSchema,
  GroupMeAlbumsSchema,
  GroupMeEventSchema,
  GroupMeEventsSchema,
  GroupMePinsSchema,
  GroupMePollSchema,
  GroupMePollsSchema,
} from "@/api/groupme"
import {
  ConnectionListSchema,
  ConnectorMessageEnvelopeSchema,
  ConnectorMessagesPageSchema,
} from "@/api/connectors"
let simulator: typeof import("./mockFetchDittoAPI")
let features: typeof import("./mockGroupMeFeatures")
let chatState: typeof import("./mockChatState")
const originalURL = window.location.href
const network = vi.fn(() => {
  throw new Error(
    "Synthetic GroupMe feature requests must not reach the network"
  )
})
const session = "external:groupme-synthetic-1"
const thread = `/api/v5/users/synthetic-owner/connector-threads/${encodeURIComponent(session)}`
const base = `${thread}/groupme`
const action = () => crypto.randomUUID()
beforeAll(async () => {
  window.history.replaceState({}, "", "/?groupmeQA=1")
  vi.stubGlobal("fetch", network)
  simulator = await import("./mockFetchDittoAPI")
  features = await import("./mockGroupMeFeatures")
  chatState = await import("./mockChatState")
})
beforeEach(() => {
  window.history.replaceState({}, "", "/?groupmeQA=1")
  features.resetMockGroupMeFeatures()
})
afterAll(() => {
  window.history.replaceState({}, "", originalURL)
  expect(network).not.toHaveBeenCalled()
  vi.unstubAllGlobals()
})
const get = <T extends z.ZodType>(route: string, schema: T) =>
  simulator.fetchDittoAPI(`${base}/${route}`, schema)
const post = <T extends z.ZodType>(route: string, schema: T, body: unknown) =>
  simulator.fetchDittoAPI(`${base}/${route}`, schema, { method: "POST", body })

describe("opt-in synthetic GroupMe rich features", () => {
  it("stays opt-in and refuses unknown synthetic conversations and operations", () => {
    window.history.replaceState({}, "", "/")
    expect(features.handleMockGroupMeFeatures(`${base}/polls`, {})).toEqual({
      handled: false,
    })
    window.history.replaceState({}, "", "/?groupmeQA=1")
    expect(
      features.handleMockGroupMeFeatures(
        `${base.replace(encodeURIComponent(session), "unknown")}/polls`,
        {}
      )
    ).toMatchObject({ handled: true, status: 404 })
    expect(
      features.handleMockGroupMeFeatures(`${base}/unknown`, {
        method: "POST",
        body: { actionId: action() },
      })
    ).toMatchObject({ handled: true, status: 404 })
  })
  it("provides bounded catalogs with valid backend wire schemas", async () => {
    expect((await get("polls", GroupMePollsSchema)).ok?.items[0].id).toBe("101")
    expect((await get("events", GroupMeEventsSchema)).ok?.items[0].id).toBe(
      "201"
    )
    expect((await get("albums", GroupMeAlbumsSchema)).ok?.items[0].id).toBe(
      "301"
    )
    expect((await get("pins", GroupMePinsSchema)).ok?.items).toEqual([])
    expect(
      (await get("polls?cursor=unsupported", GroupMePollsSchema)).err
    ).toBeDefined()
  })
  it("binds creation retries to one resource, rejects payload conflicts and projects one rich message", async () => {
    const body = {
      actionId: action(),
      title: "Created synthetic poll",
      options: [{ title: "A" }, { title: "B" }],
      multipleChoice: false,
      public: true,
    }
    const first = await post("polls", GroupMePollSchema, body)
    const again = await post("polls", GroupMePollSchema, body)
    expect(first.err).toBeUndefined()
    expect(again.ok?.id).toBe(first.ok?.id)
    expect(
      (await post("polls", GroupMePollSchema, { ...body, title: "Conflict" }))
        .err
    ).toBeDefined()
    const next = await post("polls", GroupMePollSchema, {
      ...body,
      actionId: action(),
    })
    expect(next.ok?.id).not.toBe(first.ok?.id)
    const rows = await simulator.fetchDittoAPI(
      `${thread}/messages`,
      ConnectorMessagesPageSchema
    )
    expect(
      rows.ok?.messages.filter((row) =>
        row.attachments.some(
          (item) => item.type === "poll" && item.sourceId === first.ok?.id
        )
      )
    ).toHaveLength(1)
  })
  it("keeps poll voting consistent with detail and catalog readback", async () => {
    const voted = await post("polls/101/votes", GroupMePollSchema, {
      actionId: action(),
      optionIds: ["2"],
    })
    expect(voted.ok?.totalVotes).toBe(1)
    expect(voted.ok?.options[1].votedByMe).toBe(true)
    expect((await get("polls/101", GroupMePollSchema)).ok).toEqual(voted.ok)
    expect((await get("polls", GroupMePollsSchema)).ok?.items[0]).toEqual(
      voted.ok
    )
    expect(
      (
        await post("polls/101/votes", GroupMePollSchema, {
          actionId: action(),
          optionIds: ["missing"],
        })
      ).err
    ).toBeDefined()
  })
  it("creates an event and reflects RSVP in its canonical detail", async () => {
    const created = await post("events", GroupMeEventSchema, {
      actionId: action(),
      title: "Created synthetic event",
      startsAt: "2026-12-01T12:00:00Z",
      timeZone: "UTC",
      isAllDay: false,
      videoCall: false,
      reminders: [900],
    })
    expect(created.err).toBeUndefined()
    const attended = await post(
      `events/${created.ok!.id}/rsvp`,
      GroupMeEventSchema,
      { actionId: action(), rsvp: "going" }
    )
    expect(attended.ok).toMatchObject({ rsvp: "going", goingCount: 1 })
    expect(
      (await get(`events/${created.ok!.id}`, GroupMeEventSchema)).ok
    ).toEqual(attended.ok)
  })
  it("adds one accepted image batch once and keeps album counts and media readback aligned", async () => {
    const created = await post("albums", GroupMeAlbumDetailSchema, {
      actionId: action(),
      title: "Created synthetic album",
    })
    const body = new FormData()
    body.append("actionId", action())
    body.append(
      "file",
      new File([new Uint8Array([1, 2, 3])], "synthetic.png", {
        type: "image/png",
      })
    )
    const route = `albums/${created.ok!.album.id}/media`
    const first = await post(route, GroupMeAlbumDetailSchema, body)
    expect((await post(route, GroupMeAlbumDetailSchema, body)).ok).toEqual(
      first.ok
    )
    expect(first.ok?.album.mediaCount).toBe(1)
    expect(first.ok?.items).toHaveLength(1)
    expect(
      (await get(`albums/${created.ok!.album.id}`, GroupMeAlbumDetailSchema)).ok
    ).toEqual(first.ok)
    const invalid = new FormData()
    invalid.append("actionId", action())
    invalid.append(
      "file",
      new File(["file"], "synthetic.txt", { type: "text/plain" })
    )
    expect(
      (await post(route, GroupMeAlbumDetailSchema, invalid)).err
    ).toBeDefined()
  })
  it("pins and unpins the same message rather than inventing a detached fixture", async () => {
    const id = "groupme-message-1"
    const schema = z.object({ messageId: z.string(), pinned: z.boolean() })
    expect(
      (await post(`pins/${id}`, schema, { actionId: action() })).ok?.pinned
    ).toBe(true)
    expect((await get("pins", GroupMePinsSchema)).ok?.items[0].messageId).toBe(
      id
    )
    const removed = await simulator.fetchDittoAPI(
      `${base}/pins/${id}`,
      schema,
      { method: "DELETE", body: { actionId: action() } }
    )
    expect(removed.ok?.pinned).toBe(false)
    expect((await get("pins", GroupMePinsSchema)).ok?.items).toEqual([])
  })
  const withOlderMessage = async (
    check: (id: string, addNewerMessages: () => void) => Promise<void>
  ) => {
    const original = chatState.simulatorConnectorThreadMessages.get(session)
    const old = chatState.appendSimulatorConnectorMessage(session, "Older pin")
    old.sentAt = "2000-01-01T00:00:00.000Z"
    try {
      await check(old.messageId, () => {
        for (let index = 0; index < 101; index++)
          chatState.appendSimulatorConnectorMessage(session, `Newer ${index}`)
        const recent = chatState.listSimulatorConnectorMessages(
          session,
          new URLSearchParams({ limit: "100" })
        )
        expect(recent.hasMore).toBe(true)
        expect(
          recent.messages.some((row) => row.messageId === old.messageId)
        ).toBe(false)
      })
    } finally {
      if (original)
        chatState.simulatorConnectorThreadMessages.set(session, original)
      else chatState.simulatorConnectorThreadMessages.delete(session)
    }
  }
  it("retains an existing pin after more than 100 newer messages", async () => {
    await withOlderMessage(async (id, addNewerMessages) => {
      const schema = z.object({ messageId: z.string(), pinned: z.boolean() })
      expect(
        (await post(`pins/${id}`, schema, { actionId: action() })).ok?.pinned
      ).toBe(true)
      addNewerMessages()
      expect((await get("pins", GroupMePinsSchema)).ok?.items).toEqual([
        expect.objectContaining({ messageId: id }),
      ])
      const removed = await simulator.fetchDittoAPI(
        `${base}/pins/${id}`,
        schema,
        { method: "DELETE", body: { actionId: action() } }
      )
      expect(removed.ok?.pinned).toBe(false)
      expect((await get("pins", GroupMePinsSchema)).ok?.items).toEqual([])
    })
  })
  it("pins an older selected row without crossing the simulated thread", async () => {
    await withOlderMessage(async (id, addNewerMessages) => {
      addNewerMessages()
      const schema = z.object({ messageId: z.string(), pinned: z.boolean() })
      const otherThread = base.replace(
        encodeURIComponent(session),
        encodeURIComponent("external:groupme-qa-old")
      )
      const wrongThread = await simulator.fetchDittoAPI(
        `${otherThread}/pins/${id}`,
        schema,
        { method: "POST", body: { actionId: action() } }
      )
      expect(wrongThread.err).toBeDefined()
      expect(
        (await post(`pins/${id}`, schema, { actionId: action() })).ok?.pinned
      ).toBe(true)
      const catalog = await get("pins", GroupMePinsSchema)
      expect(catalog.ok?.items).toEqual([
        expect.objectContaining({ messageId: id }),
      ])
      expect(catalog.ok?.nextCursor).toBe("")
    })
  })
  it("returns a visible synthetic failure without adding a resource", async () => {
    const failed = await post("albums", GroupMeAlbumDetailSchema, {
      actionId: action(),
      title: "[fail] synthetic album",
    })
    expect(failed.err).toBeDefined()
    expect((await get("albums", GroupMeAlbumsSchema)).ok?.items).toHaveLength(1)
  })
  it("enables the public synthetic composer and reconciles send, reply, reaction and files against shared rows", async () => {
    const connections = await simulator.fetchDittoAPI(
      "/api/v5/users/synthetic-owner/connections",
      ConnectionListSchema
    )
    expect(
      connections.ok?.connections.find((row) => row.provider === "groupme")
        ?.capabilities?.canSend
    ).toBe(true)
    const first = await simulator.fetchDittoAPI(
      `${thread}/messages`,
      ConnectorMessageEnvelopeSchema,
      { method: "POST", body: { text: "x".repeat(1001), actionId: action() } }
    )
    expect(first.ok?.message.text).toHaveLength(1001)
    const reply = await simulator.fetchDittoAPI(
      `${thread}/messages`,
      ConnectorMessageEnvelopeSchema,
      {
        method: "POST",
        body: {
          text: "Synthetic reply",
          replyToMessageId: first.ok!.message.messageId,
          actionId: action(),
        },
      }
    )
    expect(reply.ok?.message.replyToMessageId).toBe(first.ok?.message.messageId)
    await simulator.fetchDittoAPI(
      `${thread}/messages/${reply.ok!.message.messageId}/reactions`,
      ConnectorMessageEnvelopeSchema,
      { method: "POST", body: { emoji: "👍" } }
    )
    const media = new FormData()
    media.append("text", "Synthetic file caption")
    media.append("actionId", action())
    media.append(
      "file",
      new File(["synthetic"], "qa.txt", { type: "text/plain" })
    )
    const sent = await simulator.fetchDittoAPI(
      `${thread}/messages`,
      ConnectorMessageEnvelopeSchema,
      { method: "POST", body: media }
    )
    expect(sent.ok?.message.attachments[0]).toMatchObject({
      type: "file",
      name: "qa.txt",
    })
    const rows = await simulator.fetchDittoAPI(
      `${thread}/messages`,
      ConnectorMessagesPageSchema
    )
    expect(
      rows.ok?.messages.find(
        (row) => row.messageId === reply.ok?.message.messageId
      )?.reactions[0]
    ).toMatchObject({ emoji: "👍", byMe: true, count: 1 })
    expect(
      (
        await simulator.fetchDittoAPI(
          `${thread}/messages`,
          ConnectorMessageEnvelopeSchema,
          {
            method: "POST",
            body: { text: "x".repeat(40001), actionId: action() },
          }
        )
      ).err
    ).toBeDefined()
  })

  it("splits long synthetic text into shared rows and replays the same intent without duplicates", async () => {
    const actionId = action()
    const text = "🙂".repeat(4001)
    const body = { text, actionId }
    const first = await simulator.fetchDittoAPI(
      `${thread}/messages`,
      ConnectorMessageEnvelopeSchema,
      { method: "POST", body }
    )
    expect(first.err).toBeUndefined()
    expect(first.ok?.message.clientActionId).toBe(actionId)
    expect(first.ok?.message.text).toBe("🙂")
    const again = await simulator.fetchDittoAPI(
      `${thread}/messages`,
      ConnectorMessageEnvelopeSchema,
      { method: "POST", body }
    )
    expect(again.ok?.message.messageId).toBe(first.ok?.message.messageId)
    const rows = (
      await simulator.fetchDittoAPI(
        `${thread}/messages?limit=1000`,
        ConnectorMessagesPageSchema
      )
    ).ok!.messages
    const sequence = [`${actionId}:part:0`, actionId].map((id) => {
      const matched = rows.filter((row) => row.clientActionId === id)
      expect(matched).toHaveLength(1)
      return matched[0]
    })
    expect(sequence.map((row) => row.text).join("")).toBe(text)
    expect(Array.from(sequence[0].text)).toHaveLength(4000)
    expect(sequence.every((row) => row.attachments.length === 0)).toBe(true)
  })

  it.each([undefined, "", "   "])(
    "rejects repeated long requests with missing action identity %s before appending rows",
    async (actionId) => {
      const route = `${thread}/messages?limit=1000`
      const before = (
        await simulator.fetchDittoAPI(route, ConnectorMessagesPageSchema)
      ).ok!.messages
      for (let attempt = 0; attempt < 2; attempt++) {
        const result = await simulator.fetchDittoAPI(
          `${thread}/messages`,
          ConnectorMessageEnvelopeSchema,
          {
            method: "POST",
            body: {
              text: "x".repeat(4001),
              ...(actionId === undefined ? {} : { actionId }),
            },
          }
        )
        expect(result.err).toBeDefined()
      }
      const after = (
        await simulator.fetchDittoAPI(route, ConnectorMessagesPageSchema)
      ).ok!.messages
      expect(after.map((row) => row.messageId)).toEqual(
        before.map((row) => row.messageId)
      )
    }
  )

  it("keeps identical long messages with distinct caller identities as separate sequences", async () => {
    const text = "Identical synthetic send " + "x".repeat(4001)
    const actions = [action(), action()]
    const receipts = []
    for (const actionId of actions) {
      const sent = await simulator.fetchDittoAPI(
        `${thread}/messages`,
        ConnectorMessageEnvelopeSchema,
        { method: "POST", body: { text, actionId } }
      )
      expect(sent.err).toBeUndefined()
      receipts.push(sent.ok!.message)
    }
    expect(receipts[0].messageId).not.toBe(receipts[1].messageId)
    const rows = (
      await simulator.fetchDittoAPI(
        `${thread}/messages?limit=1000`,
        ConnectorMessagesPageSchema
      )
    ).ok!.messages
    for (const actionId of actions) {
      const parts = [`${actionId}:part:0`, actionId].map((id) => {
        const matched = rows.filter((row) => row.clientActionId === id)
        expect(matched).toHaveLength(1)
        return matched[0]
      })
      expect(parts.map((row) => row.text).join("")).toBe(text)
    }
  })

  it("sends long synthetic files once before text, with the reply only on the first row", async () => {
    const actionId = action()
    const text = "Long upload caption " + "x".repeat(4001)
    const form = new FormData()
    form.append("actionId", actionId)
    form.append("text", text)
    form.append("replyToMessageId", "synthetic-parent")
    form.append(
      "file",
      new File(["fixture bytes"], "sequence.txt", { type: "text/plain" })
    )
    const send = () =>
      simulator.fetchDittoAPI(
        `${thread}/messages`,
        ConnectorMessageEnvelopeSchema,
        { method: "POST", body: form }
      )
    const first = await send()
    expect(first.err).toBeUndefined()
    expect(first.ok?.message.clientActionId).toBe(actionId)
    expect((await send()).ok?.message.messageId).toBe(
      first.ok?.message.messageId
    )
    const rows = (
      await simulator.fetchDittoAPI(
        `${thread}/messages?limit=1000`,
        ConnectorMessagesPageSchema
      )
    ).ok!.messages
    const sequence = [`${actionId}:part:0`, `${actionId}:part:1`, actionId].map(
      (id) => {
        const matched = rows.filter((row) => row.clientActionId === id)
        expect(matched).toHaveLength(1)
        return matched[0]
      }
    )
    expect(sequence.map((row) => row.text).join("")).toBe(text)
    expect(sequence.map((row) => row.attachments.length)).toEqual([1, 0, 0])
    expect(sequence[0]).toMatchObject({
      text: "",
      replyToMessageId: "synthetic-parent",
      attachments: [{ type: "file", name: "sequence.txt" }],
    })
    expect(sequence.slice(1).every((row) => !row.replyToMessageId)).toBe(true)
  })

  it("rejects the synthetic failure hook before adding any long-send rows", async () => {
    const actionId = action()
    expect(
      (
        await simulator.fetchDittoAPI(
          `${thread}/messages`,
          ConnectorMessageEnvelopeSchema,
          {
            method: "POST",
            body: { actionId, text: "x".repeat(4001) + "[fail]" },
          }
        )
      ).err
    ).toBeDefined()
    const rows = (
      await simulator.fetchDittoAPI(
        `${thread}/messages?limit=1000`,
        ConnectorMessagesPageSchema
      )
    ).ok!.messages
    expect(rows.some((row) => row.clientActionId.startsWith(actionId))).toBe(
      false
    )
  })
})
