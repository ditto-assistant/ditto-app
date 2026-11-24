import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { type ChatAgent, ChatAgentSchema } from "@/api/chatAgents"
import { consumeComposerPrefill } from "@/lib/pendingComposerPrefill"

const mocks = vi.hoisted(() => ({
  uid: "person-a" as string | undefined,
  kgID: "" as string | undefined,
  activeThreadId: null as string | null,
  message: "",
  setMessage: vi.fn(),
  focusMainInput: vi.fn(),
  openNewChat: vi.fn(),
  agents: [] as unknown[],
  toastSuccess: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => (mocks.uid ? { uid: mocks.uid } : null),
  }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => mocks.kgID,
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: () => mocks.activeThreadId,
    sessions: () => [],
  }),
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({ openNewChat: mocks.openNewChat }),
}))
vi.mock("@/contexts/ComposeContext", () => ({
  useComposeContext: () => ({
    message: () => mocks.message,
    setMessage: mocks.setMessage,
    focusMainInput: mocks.focusMainInput,
  }),
}))
vi.mock("@/hooks/useChatAgents", () => ({
  useChatAgents: () => ({
    isSuccess: true,
    isError: false,
    get data() {
      return { agents: mocks.agents }
    },
  }),
}))
vi.mock("@/lib/toast", () => ({
  toast: { success: mocks.toastSuccess, error: vi.fn() },
}))
vi.mock("@/lib/haptics", () => ({
  HapticPattern: { Light: "light" },
  triggerHaptic: vi.fn(),
}))

import {
  buildHomeHandoffDraft,
  DEFAULT_HOME_HANDOFF_COPY,
  HOME_HANDOFF_MAX_CHARS,
  HomeContinueInChat,
  type HomeContinueTurn,
} from "./HomeContinueInChat"

const agent = (fields: Partial<ChatAgent> & { id: string }): ChatAgent =>
  ChatAgentSchema.parse({ kind: "chat", status: "active", ...fields })

const turns: HomeContinueTurn[] = [
  { question: "What is on today?", answer: "Standup at 10. Lunch with Sam." },
  { question: "Anything urgent?", answer: "Invoice due Friday." },
]

describe("buildHomeHandoffDraft", () => {
  it("says it came from Home, keeps order and ends inviting the next step", () => {
    const draft = buildHomeHandoffDraft(turns)
    expect(draft.startsWith(DEFAULT_HOME_HANDOFF_COPY.intro)).toBe(true)
    expect(draft.endsWith(DEFAULT_HOME_HANDOFF_COPY.next)).toBe(true)
    expect(draft).toContain("I asked: What is on today?")
    expect(draft).toContain("Home showed: Standup at 10. Lunch with Sam.")
    expect(draft.indexOf("What is on today?")).toBeLessThan(
      draft.indexOf("Anything urgent?")
    )
    expect(draft).not.toContain(DEFAULT_HOME_HANDOFF_COPY.omitted)
  })

  it("is empty when there is nothing to hand over", () => {
    expect(buildHomeHandoffDraft([])).toBe("")
    expect(buildHomeHandoffDraft([{ question: "  ", answer: "\n" }])).toBe("")
  })

  it("keeps the newest turns within the bound and notes what was left out", () => {
    const many = Array.from({ length: 40 }, (_, index) => ({
      question: `Question ${index}`,
      answer: `Answer ${index} `.repeat(40),
    }))
    const draft = buildHomeHandoffDraft(many)
    expect(draft.length).toBeLessThanOrEqual(HOME_HANDOFF_MAX_CHARS)
    expect(draft).toContain("Question 39")
    expect(draft).not.toContain("Question 0\n")
    expect(draft).toContain(DEFAULT_HOME_HANDOFF_COPY.omitted)
    expect(draft.endsWith(DEFAULT_HOME_HANDOFF_COPY.next)).toBe(true)
  })

  it("clips one oversized newest turn instead of dropping it", () => {
    const draft = buildHomeHandoffDraft(
      [{ question: "Q".repeat(5000), answer: "A".repeat(9000) }],
      DEFAULT_HOME_HANDOFF_COPY,
      1000
    )
    expect(draft.length).toBeLessThanOrEqual(1000)
    expect(draft).toContain("I asked: QQQ")
    expect(draft).toContain("…")
    expect(draft.endsWith(DEFAULT_HOME_HANDOFF_COPY.next)).toBe(true)
  })

  it("never splits a surrogate pair when clipping", () => {
    const draft = buildHomeHandoffDraft([
      { question: "hi", answer: "😀".repeat(2000) },
    ])
    expect(draft).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/)
  })
})

async function choose(name: string) {
  fireEvent.pointerDown(
    screen.getByRole("button", { name: "Continue with an agent" }),
    { button: 0, pointerType: "mouse" }
  )
  const item = await screen.findByRole("menuitem", { name })
  await fireEvent.pointerDown(item, { button: 0, pointerType: "mouse" })
  await fireEvent.pointerUp(item, { button: 0, pointerType: "mouse" })
  await fireEvent.click(item)
}

describe("HomeContinueInChat", () => {
  beforeEach(() => {
    mocks.uid = "person-a"
    mocks.kgID = ""
    mocks.activeThreadId = null
    mocks.message = ""
    mocks.agents = [
      agent({
        id: "main",
        kind: "main",
        name: "Main Ditto",
        mainThreadId: "main",
      }),
      agent({ id: "research", name: "Research", mainThreadId: "t-research" }),
    ]
    sessionStorage.clear()
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      callback(0)
      return 0
    })
  })
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
    vi.unstubAllGlobals()
  })

  it("opens a new Main chat with the conversation in the composer, unsent", async () => {
    render(() => <HomeContinueInChat turns={turns} graphId="" />)
    await choose("New chat with Main Ditto")
    expect(mocks.openNewChat).toHaveBeenCalledExactlyOnceWith()
    expect(mocks.setMessage).toHaveBeenCalledExactlyOnceWith(
      buildHomeHandoffDraft(turns)
    )
    expect(mocks.focusMainInput).toHaveBeenCalledOnce()
    expect(consumeComposerPrefill("person-a", "main")).toBe("")
  })

  it("keeps what the person already typed in that composer", async () => {
    mocks.message = "half a thought"
    render(() => <HomeContinueInChat turns={turns} graphId="" />)
    await choose("New chat with Main Ditto")
    expect(mocks.setMessage).toHaveBeenCalledExactlyOnceWith(
      `half a thought\n\n${buildHomeHandoffDraft(turns)}`
    )
  })

  it("queues the draft for the new chat's hydration when leaving a thread", async () => {
    mocks.activeThreadId = "t-other"
    render(() => <HomeContinueInChat turns={turns} graphId="" />)
    await choose("Research")
    expect(mocks.openNewChat).toHaveBeenCalledExactlyOnceWith({
      agentId: "research",
      agentName: "Research",
    })
    expect(mocks.setMessage).not.toHaveBeenCalled()
    // Scoped to this account and the new chat's draft scope only.
    const scope = "__new_thread__:research"
    expect(consumeComposerPrefill("person-b", scope)).toBe("")
    expect(consumeComposerPrefill("person-a", "main")).toBe("")
    expect(consumeComposerPrefill("person-a", scope)).toBe(
      buildHomeHandoffDraft(turns)
    )
  })

  it.each([
    ["no turns", { turns: [] as HomeContinueTurn[], graphId: "" }],
    ["disabled", { turns, graphId: "", disabled: true }],
    ["another workspace", { turns, graphId: "kg-other" }],
  ])("is unavailable with %s", (_, props) => {
    render(() => <HomeContinueInChat {...props} />)
    expect(
      screen.getByRole("button", { name: "Continue with an agent" })
    ).toBeDisabled()
  })

  it("describes what it does", () => {
    render(() => <HomeContinueInChat turns={turns} graphId="" />)
    expect(
      screen.getByRole("button", { name: "Continue with an agent" })
    ).toHaveAccessibleDescription(
      "Opens a full chat with this conversation ready to send"
    )
  })
})
