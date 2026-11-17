import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { type ChatAgent, ChatAgentSchema } from "@/api/chatAgents"
import {
  clearHomeContext,
  homeContextFor,
  pendingHomeContext,
} from "@/lib/homeContextAttachment"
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

import { HomeContinueInChat } from "./HomeContinueInChat"

const agent = (fields: Partial<ChatAgent> & { id: string }): ChatAgent =>
  ChatAgentSchema.parse({ kind: "chat", status: "active", ...fields })

const props = {
  sessionId: "home-session-1",
  title: "What is on today?",
  turnCount: 2,
  graphId: "",
}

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
    clearHomeContext()
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      callback(0)
      return 0
    })
  })
  afterEach(() => {
    cleanup()
    clearHomeContext()
    vi.clearAllMocks()
    vi.unstubAllGlobals()
  })

  it("opens a new Main chat with the Home session attached, composer untouched", async () => {
    render(() => <HomeContinueInChat {...props} />)
    await choose("New chat with Main Ditto")
    expect(mocks.openNewChat).toHaveBeenCalledExactlyOnceWith()
    // Context, not a prompt: nothing is written into the composer.
    expect(mocks.setMessage).not.toHaveBeenCalled()
    expect(consumeComposerPrefill("person-a", "main")).toBe("")
    expect(pendingHomeContext("person-a", "", "main")).toEqual({
      sessionId: "home-session-1",
    })
    expect(homeContextFor("person-a", "", "main")).toMatchObject({
      title: "What is on today?",
      turns: 2,
    })
    expect(mocks.focusMainInput).toHaveBeenCalledOnce()
  })

  it("attaches the session to the chosen agent's new chat only", async () => {
    mocks.activeThreadId = "t-other"
    render(() => <HomeContinueInChat {...props} />)
    await choose("Research")
    expect(mocks.openNewChat).toHaveBeenCalledExactlyOnceWith({
      agentId: "research",
      agentName: "Research",
    })
    expect(mocks.setMessage).not.toHaveBeenCalled()
    expect(pendingHomeContext("person-a", "", "research")).toEqual({
      sessionId: "home-session-1",
    })
    // Another agent's draft, another account or another graph sends nothing.
    expect(pendingHomeContext("person-a", "", "main")).toBeNull()
    expect(pendingHomeContext("person-b", "", "research")).toBeNull()
    expect(pendingHomeContext("person-a", "kg-other", "research")).toBeNull()
  })

  it.each([
    ["no turns", { ...props, turnCount: 0 }],
    ["no session", { ...props, sessionId: "" }],
    ["disabled", { ...props, disabled: true }],
    ["another workspace", { ...props, graphId: "kg-other" }],
  ])("is unavailable with %s", (_, given) => {
    render(() => <HomeContinueInChat {...given} />)
    expect(
      screen.getByRole("button", { name: "Continue with an agent" })
    ).toBeDisabled()
  })

  it("describes what it does", () => {
    render(() => <HomeContinueInChat {...props} />)
    expect(
      screen.getByRole("button", { name: "Continue with an agent" })
    ).toHaveAccessibleDescription(
      "Opens a chat with this Home conversation attached as context"
    )
  })
})
