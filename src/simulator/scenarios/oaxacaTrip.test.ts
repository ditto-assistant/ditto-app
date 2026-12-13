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
import { parseToolApprovalProposal } from "@/components/chat-message/ToolApprovalCard"
import { pageLinkPreview } from "@/components/chat-message/PageLinkApproval"
import type { PromptOptions } from "../streams/simulatePrompt"
import { resetSimulatorScenarioCache } from "../simulatorScenario"
import {
  isOaxacaTripPrompt,
  OAXACA_EMAILS,
  OAXACA_LATEST_EMAIL,
  OAXACA_LINK_APPROVAL_ID,
  OAXACA_MEMORY,
  OAXACA_MESSAGE,
  OAXACA_PAGE,
  OAXACA_PROMPT,
  OAXACA_SEND_APPROVAL_ID,
  OAXACA_SHARE_URL,
  oaxacaLinkArguments,
  oaxacaResearchCalls,
  oaxacaTripResponse,
  resetOaxacaTrip,
  runOaxacaTripTurn,
} from "./oaxacaTrip"

const approval = (id: string, action = "") =>
  `/api/v5/tool-approvals/${id}${action ? `/${action}` : ""}`

const record = vi.fn((_session, _input, text: string) => ({
  id: "pair-oaxaca",
  output: [] as unknown[],
  text,
})) as never

function startTurn() {
  const results: { name?: string; output: string }[] = []
  const seeds: unknown[] = []
  const opts = {
    input: [{ type: "text", content: OAXACA_PROMPT }],
    sessionId: "main",
    textCallback: () => {},
    onSeedMemories: (s: unknown) => seeds.push(s),
    onToolResult: (r: { originToolName?: string; output: string }) =>
      results.push({ name: r.originToolName, output: r.output }),
  } as unknown as PromptOptions
  const run = runOaxacaTripTurn(opts, record)
  return { run, results, seeds }
}

const fakeTimeouts = () =>
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })

/** Runs the turn until `id`'s approval row is open (hashing is real async). */
async function untilOpen(id: string) {
  for (let i = 0; i < 50; i++) {
    await vi.runAllTimersAsync()
    if ((await oaxacaTripResponse(approval(id), "GET"))?.status === 200) return
    await new Promise((resolve) => setImmediate(resolve))
  }
  throw new Error(`${id} never opened`)
}

async function decide(id: string, action: "approve" | "reject") {
  const pending = oaxacaTripResponse(approval(id, action), "POST", {})
  await vi.runAllTimersAsync()
  return pending
}

describe("oaxaca-trip scenario", () => {
  beforeAll(() => {
    window.sessionStorage.clear()
    window.history.replaceState(null, "", "/?scenario=oaxaca-trip")
    resetSimulatorScenarioCache()
  })
  afterEach(() => {
    vi.useRealTimers()
    resetOaxacaTrip()
  })
  afterAll(() => {
    window.sessionStorage.clear()
    window.history.replaceState(null, "", "/")
    resetSimulatorScenarioCache()
  })

  it("matches the spoken request and nothing else", () => {
    expect(isOaxacaTripPrompt(OAXACA_PROMPT)).toBe(true)
    expect(isOaxacaTripPrompt("make a page about oaxaca, then share it")).toBe(
      true
    )
    expect(isOaxacaTripPrompt("What's the weather in Oaxaca?")).toBe(false)
  })

  it("keeps each fact in exactly one source", () => {
    // Only the memory knows about the chocolate.
    expect(OAXACA_MEMORY.prompt).toMatch(/hot chocolate after the market/)
    for (const mail of OAXACA_EMAILS) expect(mail.body).not.toMatch(/chocolate/)
    // Only the latest email has the new time.
    expect(OAXACA_LATEST_EMAIL.body).toContain("10:30 AM")
    expect(OAXACA_EMAILS[0]!.body).not.toContain("10:30")
    expect(OAXACA_MESSAGE).not.toContain("http")
    expect(OAXACA_SHARE_URL).toMatch(
      /^https:\/\/share\.heyditto\.ai\/s\/[A-Z2-7]{26}$/
    )
  })

  it("renders a self-contained page with the new time and the tradition", () => {
    const html = OAXACA_PAGE.html
    expect(html).toContain('name="viewport"')
    expect(html).toContain('id="saturday"')
    expect(html).toContain("10:30")
    expect(html).toMatch(/Hot chocolate after the market/)
    // Never the old slot, raw email or anything the preview would block.
    expect(html).not.toMatch(/9:00|Casa Molcajete|<script|https?:\/\//i)
    expect(pageLinkPreview(html)).toContain("Oaxaca")
  })

  it("reads memory, the inbox and the recipient before drafting", () => {
    expect(oaxacaResearchCalls().map((c) => c.name)).toEqual([
      "search_memories",
      "gmail__fetch_emails",
      "gmail__fetch_message_by_message_id",
      "google_messages_resolve_contact",
    ])
  })

  it("asks for a link, then a separate send with that exact URL", async () => {
    fakeTimeouts()
    const { run, results, seeds } = startTurn()
    await untilOpen(OAXACA_LINK_APPROVAL_ID)
    expect(seeds).toHaveLength(1)

    const link = await oaxacaTripResponse(
      approval(OAXACA_LINK_APPROVAL_ID),
      "GET"
    )
    const row = ToolApprovalSchema.parse(link?.body)
    expect(row).toMatchObject({
      status: "pending",
      toolName: "publish_artifact",
      surface: "chat",
    })
    expect(row.arguments).toEqual(await oaxacaLinkArguments())
    expect(row.arguments).toMatchObject({
      recipient: "Theo",
      channel: "Google Messages",
      visibility: "unlisted",
    })
    const proposal = parseToolApprovalProposal(
      JSON.parse(results.at(-1)!.output)
    )
    expect(proposal?.spec.toolName).toBe("publish_artifact")
    // Nothing to send before the link exists.
    expect(
      (await oaxacaTripResponse(approval(OAXACA_SEND_APPROVAL_ID), "GET"))
        ?.status
    ).toBe(404)

    const created = await decide(OAXACA_LINK_APPROVAL_ID, "approve")
    await untilOpen(OAXACA_SEND_APPROVAL_ID)
    expect(created?.body).toMatchObject({
      status: "applied",
      result: { url: OAXACA_SHARE_URL },
    })
    const send = ToolApprovalSchema.parse(
      (await oaxacaTripResponse(approval(OAXACA_SEND_APPROVAL_ID), "GET"))?.body
    )
    expect(send.presentation).toMatchObject({
      kind: "connected_send",
      provider: "googlemessages",
      recipient: "Theo",
      destinationKind: "dm",
    })
    expect(send.arguments?.text).toBe(`${OAXACA_MESSAGE}\n${OAXACA_SHARE_URL}`)

    const sent = await decide(OAXACA_SEND_APPROVAL_ID, "approve")
    await vi.runAllTimersAsync()
    expect(sent?.body).toMatchObject({ status: "applied" })
    expect(
      (
        await oaxacaTripResponse(
          approval(OAXACA_SEND_APPROVAL_ID, "approve"),
          "POST"
        )
      )?.status
    ).toBe(409)
    expect(await run).toMatch(/Sent to Theo in Google Messages\.$/)
  })

  it("refuses an empty send edit and keeps the card pending", async () => {
    fakeTimeouts()
    const { run } = startTurn()
    await untilOpen(OAXACA_LINK_APPROVAL_ID)
    await decide(OAXACA_LINK_APPROVAL_ID, "approve")
    await untilOpen(OAXACA_SEND_APPROVAL_ID)
    const send = approval(OAXACA_SEND_APPROVAL_ID, "approve")
    for (const [body, error] of [
      [{ edits: { text: "   " } }, "approval_edit_empty"],
      [{ edits: { recipient: "Someone else" } }, "approval_edit_not_allowed"],
    ] as const) {
      const refused = await oaxacaTripResponse(send, "POST", body)
      expect(refused).toMatchObject({ status: 400, body: { error } })
    }
    expect(
      (await oaxacaTripResponse(approval(OAXACA_SEND_APPROVAL_ID), "GET"))?.body
    ).toMatchObject({ status: "pending" })
    const edited = oaxacaTripResponse(send, "POST", {
      edits: { text: " See you Saturday! " },
    })
    await vi.runAllTimersAsync()
    expect((await edited)?.body).toMatchObject({
      status: "applied",
      arguments: { text: "See you Saturday!" },
    })
    await vi.runAllTimersAsync()
    await run
  })

  it("sends nothing when the link is declined", async () => {
    fakeTimeouts()
    const { run } = startTurn()
    await untilOpen(OAXACA_LINK_APPROVAL_ID)
    await decide(OAXACA_LINK_APPROVAL_ID, "reject")
    await vi.runAllTimersAsync()
    expect(await run).toMatch(/sent nothing\.$/)
    expect(
      (await oaxacaTripResponse(approval(OAXACA_SEND_APPROVAL_ID), "GET"))
        ?.status
    ).toBe(404)
  })

  it("leaves other approval ids to the rest of the simulator", async () => {
    expect(
      await oaxacaTripResponse(approval("x-repost-post"), "GET")
    ).toBeUndefined()
  })
})
