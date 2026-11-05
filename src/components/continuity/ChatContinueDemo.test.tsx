import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Memory } from "@/types/memory"
import {
  continuityChatScope,
  createContinuityChatFixture,
} from "@/simulator/continuityChatFixture"
import ChatContinueDemo from "./ChatContinueDemo"

const mock = vi.hoisted(() => ({
  message: vi.fn(() => "My unfinished thought."),
  editingMessage: vi.fn<() => object | null>(() => null),
  setMessage: vi.fn(),
  focusMainInput: vi.fn(),
  registerThreadMetadata: vi.fn(),
  setActiveThreadId: vi.fn(),
  requestMainAgent: vi.fn(),
  clearPendingAgentThread: vi.fn(),
}))
vi.mock("@/contexts/ComposeContext", () => ({ useComposeContext: () => mock }))
vi.mock("@/hooks/useThreads", () => ({ useThreads: () => mock }))
vi.mock("@/hooks/useHomeScreen", () => ({
  requestMainAgent: mock.requestMainAgent,
}))
vi.mock("@/hooks/usePendingAgentThread", () => ({
  clearPendingAgentThread: mock.clearPendingAgentThread,
}))
vi.mock("@/simulator/simulatorScenario", () => ({
  isNewUserScenario: () => false,
}))

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv("VITE_SIMULATOR", "true")
  window.history.replaceState(null, "", "/?continueDemo=1")
  mock.editingMessage.mockReturnValue(null)
})
afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
  window.history.replaceState(null, "", "/")
})

function setup(threadId: string | null = continuityChatScope.threadId) {
  const fixture = createContinuityChatFixture()
  const [userId, setUserId] = createSignal(continuityChatScope.userId)
  const [kgId, setKgId] = createSignal(continuityChatScope.kgId)
  const [messages, setMessages] = createSignal<readonly Memory[]>(
    fixture.messages
  )
  render(() => (
    <ChatContinueDemo
      userId={userId()}
      kgId={kgId()}
      threadId={threadId}
      showEntry
      messages={messages()}
    />
  ))
  return { fixture, setUserId, setKgId, setMessages }
}

describe("chat continuity simulator adapter", () => {
  it("requires the explicit simulator flag and selects only the named synthetic chat", () => {
    setup(null)
    fireEvent.click(
      screen.getByRole("button", { name: "Open sample recap chat" })
    )
    expect(mock.setActiveThreadId).toHaveBeenCalledExactlyOnceWith(
      continuityChatScope.threadId
    )
    expect(mock.registerThreadMetadata).toHaveBeenCalledOnce()
    expect(mock.requestMainAgent).toHaveBeenCalledOnce()
    cleanup()
    vi.stubEnv("VITE_SIMULATOR", "false")
    setup()
    expect(screen.queryByText("Where we left off")).not.toBeInTheDocument()
    cleanup()
    vi.stubEnv("VITE_SIMULATOR", "true")
    window.history.replaceState(null, "", "/")
    setup()
    expect(screen.queryByText("Where we left off")).not.toBeInTheDocument()
  })

  it("hides the recap for another account, graph, or missing or changed evidence", () => {
    const { fixture, setUserId, setKgId, setMessages } = setup()
    expect(screen.getByText("Where we left off")).toBeInTheDocument()
    setUserId("another-account")
    flush()
    expect(screen.queryByText("Where we left off")).not.toBeInTheDocument()
    setUserId(continuityChatScope.userId)
    setKgId("another-graph")
    flush()
    expect(screen.queryByText("Where we left off")).not.toBeInTheDocument()
    setKgId("")
    setMessages(fixture.messages.slice(1))
    flush()
    expect(screen.queryByText("Where we left off")).not.toBeInTheDocument()
    setMessages(fixture.messages.map((message) => ({ ...message, output: [] })))
    flush()
    expect(screen.queryByText("Where we left off")).not.toBeInTheDocument()
    setMessages(fixture.messages)
    flush()
    expect(screen.getByText("Where we left off")).toBeInTheDocument()
  })

  it("appends an explicit next-step draft and does not alter an in-progress message edit", async () => {
    setup()
    expect(mock.setMessage).not.toHaveBeenCalled()
    const prepare = screen.getByRole("button", { name: "Prepare next message" })
    mock.editingMessage.mockReturnValue({ pairID: "editing" })
    fireEvent.click(prepare)
    flush()
    expect(mock.setMessage).not.toHaveBeenCalled()
    expect(
      screen.getByText(
        "Finish editing your message before preparing a new draft."
      )
    ).toBeInTheDocument()
    mock.editingMessage.mockReturnValue(null)
    fireEvent.click(prepare)
    expect(mock.setMessage).toHaveBeenCalledExactlyOnceWith(
      "My unfinished thought.\n\nReview the revised opening before deciding whether to publish."
    )
    await waitFor(() => expect(mock.focusMainInput).toHaveBeenCalledOnce())
  })

  it("previews, cancels and undoes views while restoring focus to a surviving control", async () => {
    setup()
    fireEvent.click(screen.getByRole("button", { name: "Adjust recap" }))
    flush()
    fireEvent.input(
      screen.getByRole("textbox", { name: "How would you like to see this?" }),
      { target: { value: "focus next" } }
    )
    flush()
    const preview = screen.getByRole("button", { name: "Preview view" })
    fireEvent.click(preview)
    flush()
    expect(screen.queryByText("Where we stopped")).not.toBeInTheDocument()
    const cancel = screen.getByRole("button", { name: "Cancel preview" })
    cancel.focus()
    fireEvent.click(cancel)
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "More detail" })).toHaveFocus()
    )
    expect(screen.getByText("Where we stopped")).toBeInTheDocument()
    fireEvent.click(preview)
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Apply view" }))
    flush()
    const undo = screen.getByRole("button", { name: "Undo view" })
    undo.focus()
    fireEvent.click(undo)
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "More detail" })).toHaveFocus()
    )
    expect(screen.getByText("Where we stopped")).toBeInTheDocument()
    expect(mock.setMessage).not.toHaveBeenCalled()
  })
})
