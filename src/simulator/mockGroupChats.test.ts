import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import {
  type CreateGroupChatInput,
  CreateGroupChatResponseSchema,
  GroupChatMessagesResponseSchema,
  type GroupChatSummary,
  type PostGroupChatMessageInput,
  PostGroupChatMessageResponseSchema,
} from "@/api/groupChats"
import { SIMULATOR_EMAIL, SIMULATOR_USER_ID } from "./simulatorConfig"

let simulator: typeof import("./mockFetchDittoAPI")
const network = vi.fn(() => {
  throw new Error("Simulated group chat requests must not reach the network")
})

beforeAll(async () => {
  vi.stubGlobal("fetch", network)
  simulator = await import("./mockFetchDittoAPI")
})

afterAll(() => {
  expect(network).not.toHaveBeenCalled()
  vi.unstubAllGlobals()
})

const create = async (input: CreateGroupChatInput) => {
  const res = await simulator.fetchDittoAPI(
    "/api/v5/group-chats",
    CreateGroupChatResponseSchema,
    { method: "POST", body: input }
  )
  if (res.err) throw res.err
  return res.ok
}

const post = async (threadId: string, input: PostGroupChatMessageInput) => {
  const res = await simulator.fetchDittoAPI(
    `/api/v5/group-chats/${encodeURIComponent(threadId)}/messages`,
    PostGroupChatMessageResponseSchema,
    { method: "POST", body: input }
  )
  if (res.err) throw res.err
  return res.ok
}

const messages = async (threadId: string) => {
  const res = await simulator.fetchDittoAPI(
    `/api/v5/group-chats/${encodeURIComponent(threadId)}/messages`,
    GroupChatMessagesResponseSchema
  )
  if (res.err) throw res.err
  return res.ok.items
}

const roles = (chat: GroupChatSummary) =>
  Object.fromEntries(
    chat.participants
      .filter((p) => p.participantType === "agent")
      .map((p) => [p.participantId, p.role])
  )

const humans = (chat: GroupChatSummary) =>
  chat.participants.filter((p) => p.participantType === "human")

describe("simulated group chat creation", () => {
  it("makes the requested lead agent the lead", async () => {
    const { groupChat } = await create({
      agents: [{ agent: "sim-a" }, { agent: "sim-b" }, { agent: "sim-c" }],
      leadAgent: "sim-b",
    })

    expect(roles(groupChat)).toEqual({
      "sim-a": "member",
      "sim-b": "lead",
      "sim-c": "member",
    })
  })

  it("falls back to the first agent without a usable lead", async () => {
    for (const leadAgent of [undefined, "", "not-in-this-chat"]) {
      const { groupChat } = await create({
        agents: [{ agent: "sim-a" }, { agent: "sim-b" }],
        leadAgent,
      })

      expect(roles(groupChat)).toEqual({ "sim-a": "lead", "sim-b": "member" })
    }
  })

  it("answers the lead's reply when no agent is mentioned", async () => {
    const { groupChat } = await create({
      agents: [{ agent: "sim-a" }, { agent: "sim-b" }],
      leadAgent: "sim-b",
    })

    await post(groupChat.id, { content: "Who answers?" })

    const reply = (await messages(groupChat.id)).at(-1)
    expect(reply?.authorType).toBe("agent")
    expect(reply?.authorAgentId).toBe("sim-b")
  })

  it("does not invite the creator again by @username, email or uid", async () => {
    const { groupChat } = await create({
      agents: [{ agent: "sim-a" }, { agent: "sim-b" }],
      humans: [
        { ref: `@${simulator.simulatorUser.username}` },
        { ref: simulator.simulatorUser.username.toUpperCase() },
        { ref: SIMULATOR_EMAIL.toUpperCase() },
        { email: SIMULATOR_EMAIL },
        { uid: SIMULATOR_USER_ID },
        { ref: "@friend" },
      ],
    })

    expect(humans(groupChat).map((p) => [p.participantId, p.role])).toEqual([
      [SIMULATOR_USER_ID, "creator"],
      ["sim-user-friend", "member"],
    ])
  })

  it("invites the same person once", async () => {
    const { groupChat } = await create({
      agents: [{ agent: "sim-a" }, { agent: "sim-a" }, { agent: "sim-b" }],
      humans: [{ ref: "@friend" }, { ref: "friend" }],
    })

    expect(humans(groupChat)).toHaveLength(2)
    expect(Object.keys(roles(groupChat))).toEqual(["sim-a", "sim-b"])
  })

  it("returns the first chat when a create is retried", async () => {
    const input: CreateGroupChatInput = {
      agents: [{ agent: "sim-a" }, { agent: "sim-b" }],
      openingMessage: "Kick off",
      clientRequestId: `retry-${crypto.randomUUID()}`,
    }

    const first = await create(input)
    const retry = await create(input)

    expect(retry.groupChat.id).toBe(first.groupChat.id)
    expect(retry.openingMessage?.id).toBe(first.openingMessage?.id)
    expect(await messages(first.groupChat.id)).toHaveLength(1)
    const other = await create({ ...input, clientRequestId: undefined })
    expect(other.groupChat.id).not.toBe(first.groupChat.id)
  })

  it("does not report a later message as a retried create's opener", async () => {
    const input: CreateGroupChatInput = {
      agents: [{ agent: "sim-a" }, { agent: "sim-b" }],
      clientRequestId: `retry-${crypto.randomUUID()}`,
    }
    const first = await create(input)
    await post(first.groupChat.id, { content: "Posted after creating" })

    const retry = await create(input)

    expect(retry.groupChat.id).toBe(first.groupChat.id)
    expect(first.openingMessage ?? null).toBeNull()
    expect(retry.openingMessage ?? null).toBeNull()
  })
})

describe("simulated group chat messages", () => {
  it("stores a retried clientMessageId once and runs the turn once", async () => {
    const { groupChat } = await create({
      agents: [{ agent: "sim-a" }, { agent: "sim-b" }],
    })
    const input = {
      content: "Send me once",
      clientMessageId: `msg-${crypto.randomUUID()}`,
    }

    const first = await post(groupChat.id, input)
    const retry = await post(groupChat.id, input)

    expect(retry.message.id).toBe(first.message.id)
    const list = await messages(groupChat.id)
    expect(list.map((m) => m.authorType)).toEqual(["human", "agent"])
  })

  it("keeps messages without a clientMessageId distinct", async () => {
    const { groupChat } = await create({
      agents: [{ agent: "sim-a" }, { agent: "sim-b" }],
    })

    await post(groupChat.id, { content: "Same words" })
    await post(groupChat.id, { content: "Same words" })

    const list = await messages(groupChat.id)
    expect(list.filter((m) => m.authorType === "human")).toHaveLength(2)
  })
})
