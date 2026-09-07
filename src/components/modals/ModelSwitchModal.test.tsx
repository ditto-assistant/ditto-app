/// <reference lib="dom" />
import { cleanup, render, screen } from "@solidjs/testing-library"
import { type JSX } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_MODEL_POLICY, type ModelPolicy } from "@/api/modelPolicy"
import type { ModelPickerProps } from "@/components/model-picker/ModelPicker"

const mocks = vi.hoisted(() => ({
  pickerProps: [] as ModelPickerProps[],
  update: vi.fn(),
  track: vi.fn(),
  activeThreadId: null as string | null,
  sessions: [] as Array<{ id: string; agentId?: string }>,
  agents: [] as Array<{ id: string; name: string }>,
  policyByAgent: {} as Record<string, ModelPolicy>,
  inheritedByAgent: {} as Record<string, boolean>,
  lastAgentId: "",
  platformInfo: { isMobile: false, isTablet: false },
}))

vi.mock("@/components/model-picker/ModelPicker", () => ({
  ModelPicker: (props: ModelPickerProps) => {
    mocks.pickerProps.push(props)
    return (
      <div
        data-testid="model-picker"
        data-variant={props.variant}
        data-model={props.value.model}
      >
        <button
          type="button"
          data-testid="pick-claude"
          onClick={() =>
            props.onChange({ ...props.value, model: "anthropic/claude-opus-5" })
          }
        />
      </div>
    )
  },
}))

vi.mock("@/components/ui/dialog", () => ({
  Dialog: (props: { children: JSX.Element; open: boolean }) => (
    <div data-open={props.open}>{props.children}</div>
  ),
  DialogContent: (props: {
    children: JSX.Element
    class?: string
    ref?: (element: HTMLDivElement) => void
  }) => (
    <div ref={props.ref} class={props.class}>
      {props.children}
    </div>
  ),
  DialogHeader: (props: { children: JSX.Element; class?: string }) => (
    <div class={props.class}>{props.children}</div>
  ),
  DialogFooter: (props: { children: JSX.Element; class?: string }) => (
    <div class={props.class}>{props.children}</div>
  ),
  DialogTitle: (props: { children: JSX.Element; class?: string }) => (
    <h2 class={props.class}>{props.children}</h2>
  ),
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: () => mocks.activeThreadId,
    sessions: () => mocks.sessions,
  }),
}))

vi.mock("@/hooks/useChatAgents", () => ({
  useChatAgents: () => ({
    isSuccess: true,
    isPending: false,
    get data() {
      return { agents: mocks.agents }
    },
  }),
}))

vi.mock("@/hooks/useModelPolicy", () => ({
  useModelPolicy: (agentId: () => string) => {
    mocks.lastAgentId = agentId()
    return {
      agentId,
      policy: () =>
        mocks.policyByAgent[agentId()] ?? {
          ...DEFAULT_MODEL_POLICY,
          model: "openai/gpt-5.5",
        },
      isPending: () => false,
      isError: () => false,
      inherited: () => mocks.inheritedByAgent[agentId()] ?? false,
      isSaving: () => false,
      pendingModel: () => undefined,
      update: mocks.update,
      reset: vi.fn(),
      isResetting: () => false,
    }
  },
}))

vi.mock("@/lib/analytics", () => ({ track: mocks.track }))
vi.mock("@/lib/modal-accessibility", () => ({
  restoreFocusAfterModalClose: vi.fn(),
}))
vi.mock("@/lib/platform", () => ({
  getPlatformInfo: () => mocks.platformInfo,
}))

import { ModelSwitchModal } from "./ModelSwitchModal"

describe("ModelSwitchModal", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.pickerProps = []
    mocks.activeThreadId = null
    mocks.sessions = []
    mocks.agents = []
    mocks.policyByAgent = {}
    mocks.inheritedByAgent = {}
    Object.assign(mocks.platformInfo, { isMobile: false, isTablet: false })
  })

  afterEach(() => {
    cleanup()
  })

  it("binds the compact picker to the Main policy when no thread is open", () => {
    render(() => <ModelSwitchModal isOpen onClose={vi.fn()} />)
    expect(mocks.lastAgentId).toBe("main")
    const picker = screen.getByTestId("model-picker")
    expect(picker).toHaveAttribute("data-variant", "compact")
    expect(picker).toHaveAttribute("data-model", "openai/gpt-5.5")
    expect(screen.getByText("Models")).toBeInTheDocument()
    expect(screen.queryByText(/Inherits main/)).toBeNull()
  })

  it("binds to the open thread's agent policy and shows the agent name", () => {
    mocks.activeThreadId = "thread-9"
    mocks.sessions = [{ id: "thread-9", agentId: "agent-research" }]
    mocks.agents = [{ id: "agent-research", name: "Research" }]
    mocks.policyByAgent["agent-research"] = {
      ...DEFAULT_MODEL_POLICY,
      model: "google/gemini-3.5-pro",
    }
    mocks.inheritedByAgent["agent-research"] = true
    render(() => <ModelSwitchModal isOpen onClose={vi.fn()} />)
    expect(mocks.lastAgentId).toBe("agent-research")
    expect(screen.getByTestId("model-picker")).toHaveAttribute(
      "data-model",
      "google/gemini-3.5-pro"
    )
    expect(screen.getByText("for Research")).toBeInTheDocument()
    expect(screen.getByText("Inherits main")).toBeInTheDocument()
  })

  it("falls back to main for threads without an agent id", () => {
    mocks.activeThreadId = "thread-1"
    mocks.sessions = [{ id: "thread-1" }]
    render(() => <ModelSwitchModal isOpen onClose={vi.fn()} />)
    expect(mocks.lastAgentId).toBe("main")
  })

  it("stays open after a selection and closes from the Done button", () => {
    const onClose = vi.fn()
    render(() => <ModelSwitchModal isOpen onClose={onClose} />)
    screen.getByTestId("pick-claude").click()
    expect(onClose).not.toHaveBeenCalled()
    // The picker is never asked to close the dialog on select.
    expect(mocks.pickerProps[0]?.onSelectModel).toBeUndefined()
    screen.getByRole("button", { name: "Done" }).click()
    expect(onClose).toHaveBeenCalledOnce()
  })

  it("forwards picker changes to the policy hook and tracks them", () => {
    render(() => <ModelSwitchModal isOpen onClose={vi.fn()} />)
    screen.getByTestId("pick-claude").click()
    expect(mocks.update).toHaveBeenCalledWith(
      expect.objectContaining({ model: "anthropic/claude-opus-5" })
    )
    expect(mocks.track).toHaveBeenCalledWith("settings", {
      action: "update",
      context: "model",
    })
  })
})
