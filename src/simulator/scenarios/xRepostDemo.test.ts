import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest"
import { ToolApprovalSchema } from "@/api/chatToolApprovals"
import { parseComposioActionProposal } from "@/components/chat-message/ComposioActionApprovalCard"
import { parseToolApprovalProposal } from "@/components/chat-message/toolApprovalCardProtocol"
import type { PromptOptions } from "../streams/simulatePrompt"
import { SIMULATOR_USER_ID } from "../simulatorConfig"
import { resetSimulatorScenarioCache } from "../simulatorScenario"
import {
  resetXRepostDemo,
  runXRepostDemoTurn,
  X_DEMO_CHATS,
  X_DEMO_POST_PROPOSAL_ID,
  X_DEMO_POST_TEXT,
  X_DEMO_POST_URL,
  X_DEMO_PROMPTS,
  xDemoSendApprovalId,
  xDemoSharedChats,
  xRepostDemoCalls,
  xRepostDemoResponse,
  xRepostDemoTurnFor,
} from "./xRepostDemo"

const POST_PATH = `/api/v2/users/${SIMULATOR_USER_ID}/composio/actions/${X_DEMO_POST_PROPOSAL_ID}`

const record = vi.fn((_session, _input, text: string) => ({
  id: "pair-x-repost",
  output: [] as unknown[],
  text,
})) as never

async function runTurn(turn: "post" | "share") {
  const results: { name?: string; output: string }[] = []
  const opts = {
    input: [{ type: "text", content: X_DEMO_PROMPTS[turn] }],
    sessionId: "main",
    textCallback: () => {},
    onToolResult: (r: { originToolName?: string; output: string }) =>
      results.push({ name: r.originToolName, output: r.output }),
  } as unknown as PromptOptions
  const run = runXRepostDemoTurn(opts, turn, record)
  await vi.runAllTimersAsync()
  return { text: await run, results }
}

describe("x-repost-demo scenario", () => {
  beforeAll(() => {
    window.sessionStorage.clear()
    window.history.replaceState(null, "", "/?scenario=x-repost-demo")
    resetSimulatorScenarioCache()
  })
  afterEach(() => {
    vi.useRealTimers()
    resetXRepostDemo()
  })
  afterAll(() => {
    window.sessionStorage.clear()
    window.history.replaceState(null, "", "/")
    resetSimulatorScenarioCache()
  })

  it("keeps fixtures fictional and the post within X's limit", () => {
    expect([...X_DEMO_POST_TEXT].length).toBeLessThanOrEqual(280)
    expect(X_DEMO_POST_URL).toMatch(/^https:\/\/x\.com\/[a-z]+\/status\/\d+$/)
    const copy = [
      X_DEMO_POST_TEXT,
      ...X_DEMO_CHATS.map((chat) => chat.text ?? ""),
    ]
    for (const text of copy) expect(text).not.toMatch(/[—–]/)
    const keys = X_DEMO_CHATS.map((chat) => chat.key)
    expect(new Set(keys).size).toBe(keys.length)
  })

  it("shares to 2 Discord, 2 Telegram, 1 Google Messages and 2 WhatsApp chats", () => {
    const count = (provider: string) =>
      xDemoSharedChats().filter((chat) => chat.provider === provider).length
    expect(count("discord")).toBe(2)
    expect(count("telegram")).toBe(2)
    expect(count("googlemessages")).toBe(1)
    expect(count("whatsapp")).toBe(2)
    for (const chat of xDemoSharedChats())
      expect(chat.text).toContain(X_DEMO_POST_URL)
  })

  it("routes the demo prompts to their turns and nothing else", () => {
    expect(xRepostDemoTurnFor(X_DEMO_PROMPTS.post)).toBe("post")
    expect(xRepostDemoTurnFor(X_DEMO_PROMPTS.share)).toBe("share")
    expect(xRepostDemoTurnFor("What's on my calendar today?")).toBeNull()
  })

  it("emits envelopes the real approval cards parse", () => {
    const [post] = xRepostDemoCalls("post")
    const composio = parseComposioActionProposal(post!.output)
    expect(composio?.spec.toolSlug).toBe("TWITTER_CREATION_OF_A_POST")
    expect(composio?.spec.arguments).toEqual({ text: X_DEMO_POST_TEXT })

    const sends = xRepostDemoCalls("share").filter((call) =>
      call.name.endsWith("_send_message")
    )
    expect(sends).toHaveLength(7)
    for (const call of sends) {
      const proposal = parseToolApprovalProposal(call.output)
      expect(proposal?.spec.toolName).toBe(call.name)
    }
  })

  it("posts to X only after the card is approved", async () => {
    vi.useFakeTimers()
    const { text, results } = await runTurn("post")
    expect(text).toContain(X_DEMO_POST_TEXT)
    expect(results.map((r) => r.name)).toEqual(["TWITTER_CREATION_OF_A_POST"])

    const pending = await xRepostDemoResponse(POST_PATH, "GET")
    expect(pending?.body).toMatchObject({ status: "pending" })

    const approving = xRepostDemoResponse(`${POST_PATH}/approve`, "POST")
    await vi.runAllTimersAsync()
    const approved = await approving
    expect(approved?.body).toMatchObject({
      status: "approved",
      result: { data: { id: expect.any(String) } },
    })
    const again = await xRepostDemoResponse(`${POST_PATH}/approve`, "POST")
    expect(again?.status).toBe(409)

    const { text: share } = await runTurn("share")
    expect(share).toContain(X_DEMO_POST_URL)
  })

  it("sends each chat's message once, with the edited text", async () => {
    vi.useFakeTimers()
    await runTurn("share")
    const [first, second] = xDemoSharedChats()
    const path = `/api/v5/tool-approvals/${xDemoSendApprovalId(first!)}`

    const row = ToolApprovalSchema.parse(
      (await xRepostDemoResponse(path, "GET"))?.body
    )
    expect(row.presentation).toMatchObject({
      provider: "discord",
      recipient: "#announcements",
      channel: "Northstar Community",
    })
    expect(JSON.stringify(row.presentation)).not.toContain("sim-channel")

    const approving = xRepostDemoResponse(
      `${path}/approve`,
      "POST",
      JSON.stringify({ edits: { text: "Edited launch note" } })
    )
    await vi.runAllTimersAsync()
    const applied = ToolApprovalSchema.parse((await approving)?.body)
    expect(applied.status).toBe("applied")
    expect(applied.presentation?.text).toBe("Edited launch note")

    const rejected = await xRepostDemoResponse(
      `/api/v5/tool-approvals/${xDemoSendApprovalId(second!)}/reject`,
      "POST"
    )
    expect(rejected?.body).toMatchObject({ status: "rejected" })
  })

  it("answers only its own ids", async () => {
    expect(
      await xRepostDemoResponse("/api/v5/tool-approvals/other-id", "GET")
    ).toBeUndefined()
    expect(
      (
        await xRepostDemoResponse(
          "/api/v5/tool-approvals/x-repost-send-nope",
          "GET"
        )
      )?.status
    ).toBe(404)
  })
})
