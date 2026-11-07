import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import NewChat from "./NewChat"

const activeGraph = createSignal({
  alias: "workspace-a",
  kgID: "app_a_owner",
  status: "resolved" as const,
  label: "Workspace A",
  canWrite: true,
  ready: true,
})
const sessions = createSignal([{ id: "agent-a", title: "Agent A" }])
const setActiveThreadId = vi.fn()
const registerBeforeSubmitCallback = vi.fn()
const focusMainInput = vi.fn()

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => activeGraph[0],
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    sessions: sessions[0],
    setActiveThreadId,
  }),
}))
vi.mock("@/contexts/ComposeContext", () => ({
  useComposeContext: () => ({
    focusMainInput,
    registerBeforeSubmitCallback,
  }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ displayName: "Peyton Spencer" }) }),
}))
vi.mock("@/hooks/useUser", () => ({
  useUser: () => ({
    data: { firstName: "Peyton", preferences: {} },
    isLoading: false,
    isPending: false,
    isSuccess: true,
    isRefetchError: false,
  }),
}))
vi.mock("@/hooks/useHomeScreen", () => ({
  requestThreadView: vi.fn(),
}))
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))
vi.mock("@/components/QuickSearch", () => ({
  default: (props: {
    onSelectThread: (thread: { id: string; title: string }) => void
  }) => (
    <button
      type="button"
      onClick={() => props.onSelectThread(sessions[0]()[0])}
    >
      Select agent
    </button>
  ),
}))

beforeEach(() => {
  document.body.innerHTML = '<div id="modal-root"></div>'
  activeGraph[1]({
    alias: "workspace-a",
    kgID: "app_a_owner",
    status: "resolved",
    label: "Workspace A",
    canWrite: true,
    ready: true,
  })
  sessions[1]([{ id: "agent-a", title: "Agent A" }])
  flush()
  setActiveThreadId.mockClear()
  registerBeforeSubmitCallback.mockClear()
  focusMainInput.mockClear()
})

afterEach(() => {
  cleanup()
})

describe("NewChat graph-scoped selection", () => {
  it("drops a stale selected thread when switching graphs before submit", async () => {
    render(() => <NewChat />)
    fireEvent.click(screen.getByRole("button", { name: "Select agent" }))

    flush()
    const beforeSubmit = registerBeforeSubmitCallback.mock.calls[0]?.[0] as
      | (() => string | null | undefined)
      | undefined
    expect(beforeSubmit?.()).toBe("agent-a")

    sessions[1]([{ id: "agent-b", title: "Agent B" }])
    activeGraph[1]({
      alias: "workspace-b",
      kgID: "app_b_owner",
      status: "resolved",
      label: "Workspace B",
      canWrite: true,
      ready: true,
    })

    await vi.waitFor(() => expect(beforeSubmit?.()).toBeNull())
    expect(
      screen.getByRole("button", { name: "Open Main Agent chat" })
    ).toBeInTheDocument()
    fireEvent.click(
      screen.getByRole("button", { name: "Open Main Agent chat" })
    )
    expect(setActiveThreadId).toHaveBeenCalledWith(null)
    expect(setActiveThreadId).not.toHaveBeenCalledWith("agent-a")
  })
})
