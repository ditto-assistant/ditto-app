/// <reference lib="dom" />
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { For, type JSX } from "solid-js"
import { toast } from "sonner-solid"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { ChatAgent } from "@/api/chatAgents"
import { DEFAULT_MODEL_POLICY, type ModelPolicy } from "@/api/modelPolicy"

const mocks = vi.hoisted(() => ({
  agents: [] as ChatAgent[],
  useModelPolicy: vi.fn(),
  update: vi.fn(),
  reset: vi.fn(),
  inherited: true,
  save: vi.fn(),
  track: vi.fn(),
}))

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return { RotateCcw: Icon }
})

// The picker under test is the agent switcher and the fan-out, not the model
// list: one button stands in for "the user changed the model".
vi.mock("@/components/model-picker/ModelPicker", () => ({
  ModelPicker: (props: {
    value: ModelPolicy
    onChange: (next: ModelPolicy) => void
    header?: JSX.Element
  }) => (
    <div>
      {props.header}
      <button
        type="button"
        onClick={() =>
          props.onChange({ ...props.value, model: "openai/gpt-5.6-luna" })
        }
      >
        Change model
      </button>
    </div>
  ),
}))

// A flat stand-in for the grouped picker: one toggle per agent id.
vi.mock("@/components/agents/AgentPicker", () => ({
  AgentPicker: (props: {
    value: readonly string[]
    onChange: (ids: string[]) => void
  }) => (
    <div data-testid="agent-picker" data-value={props.value.join(",")}>
      <For each={["main", "work", "tg-1", "tg-2"]}>
        {(id) => (
          <button
            type="button"
            onClick={() =>
              props.onChange(
                props.value.includes(id)
                  ? props.value.filter((v) => v !== id)
                  : [...props.value, id]
              )
            }
          >
            toggle:{id}
          </button>
        )}
      </For>
    </div>
  ),
}))

vi.mock("@/hooks/useChatAgents", () => ({
  useChatAgents: () => ({
    get isSuccess() {
      return true
    },
    get data() {
      return { agents: mocks.agents }
    },
  }),
}))

vi.mock("@/hooks/useModelPolicy", () => ({
  modelPolicyQueryKey: (uid: string | undefined, agentId: string) => [
    "model-policy",
    uid,
    agentId,
  ],
  useModelPolicy: (agentId: () => string) => {
    mocks.useModelPolicy(agentId)
    return {
      agentId,
      policy: () => DEFAULT_MODEL_POLICY,
      isPending: () => false,
      isError: () => false,
      inherited: () => mocks.inherited,
      isSaving: () => false,
      pendingModel: () => undefined,
      update: mocks.update,
      reset: mocks.reset,
      isResetting: () => false,
    }
  },
  useSaveAgentModelPolicy: () => mocks.save,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))

vi.mock("@/lib/analytics", () => ({
  track: (...args: unknown[]) => mocks.track(...args),
}))

import ModelPreferencesModal from "@/components/model-preferences/ModelPreferencesModal"

const agent = (id: string, overrides: Partial<ChatAgent> = {}): ChatAgent => ({
  id,
  kind: "chat",
  name: id,
  mainThreadId: id,
  kgId: "",
  status: "active",
  pinned: false,
  threadCount: 1,
  lastActivityAt: null,
  metadata: {},
  connections: [],
  ...overrides,
})

function renderModal() {
  const queryClient = new QueryClient()
  const invalidate = vi.spyOn(queryClient, "invalidateQueries")
  const utils = render(() => (
    <QueryClientProvider client={queryClient}>
      <ModelPreferencesModal />
    </QueryClientProvider>
  ))
  return { ...utils, invalidate }
}

const boundAgentId = () => {
  const calls = mocks.useModelPolicy.mock.calls
  return (calls[calls.length - 1][0] as () => string)()
}

describe("ModelPreferencesModal", () => {
  beforeEach(() => {
    mocks.agents = [
      agent("main", { kind: "main", name: "" }),
      agent("work", { name: "Work" }),
      agent("tg-1", { kind: "connector", name: "Ditto Execs" }),
      agent("tg-2", { kind: "connector", name: "Ditto Board" }),
    ]
    mocks.useModelPolicy.mockReset()
    mocks.update.mockReset()
    mocks.reset.mockReset()
    mocks.save.mockReset().mockResolvedValue({})
    mocks.track.mockReset()
    mocks.inherited = true
    vi.mocked(toast.success).mockReset()
    vi.mocked(toast.error).mockReset()
  })

  it("edits the Main agent by default and hides the switcher without other agents", () => {
    mocks.agents = [agent("main", { kind: "main", name: "" })]
    renderModal()
    expect(boundAgentId()).toBe("main")
    expect(screen.queryByTestId("agent-picker")).toBeNull()
  })

  it("binds the policy to the first selected agent and keeps the inherited hint for one agent", () => {
    renderModal()
    expect(screen.getByTestId("agent-picker")).toHaveAttribute(
      "data-value",
      "main"
    )
    // Add Work, then drop Main: Work becomes the (only) bound agent.
    fireEvent.click(screen.getByText("toggle:work"))
    fireEvent.click(screen.getByText("toggle:main"))
    expect(screen.getByTestId("agent-picker")).toHaveAttribute(
      "data-value",
      "work"
    )
    expect(boundAgentId()).toBe("work")
    expect(
      screen.getByText("Inherits the main agent setup")
    ).toBeInTheDocument()
    expect(screen.queryByText("Use main setup")).toBeNull()

    fireEvent.click(screen.getByText("Change model"))
    expect(mocks.update).toHaveBeenCalledWith(
      expect.objectContaining({ model: "openai/gpt-5.6-luna" })
    )
    expect(mocks.save).not.toHaveBeenCalled()
    expect(mocks.track).toHaveBeenCalledWith("settings", {
      action: "update",
      context: "agent-model-policy",
    })
  })

  it("falls back to Main when the selection empties", () => {
    renderModal()
    fireEvent.click(screen.getByText("toggle:main"))
    expect(screen.getByTestId("agent-picker")).toHaveAttribute(
      "data-value",
      "main"
    )
    expect(boundAgentId()).toBe("main")
  })

  it("writes a change to every selected agent and toasts once", async () => {
    const { invalidate } = renderModal()
    fireEvent.click(screen.getByText("toggle:tg-1"))
    fireEvent.click(screen.getByText("toggle:tg-2"))
    expect(screen.getByTestId("agent-picker")).toHaveAttribute(
      "data-value",
      "main,tg-1,tg-2"
    )
    expect(boundAgentId()).toBe("main")
    expect(
      screen.getByText("Every change here saves to each selected agent")
    ).toBeInTheDocument()
    expect(screen.queryByText("Use main setup")).toBeNull()

    fireEvent.click(screen.getByText("Change model"))
    // Primary through the optimistic hook, the rest through the fan-out.
    expect(mocks.update).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2))
    const saved = mocks.save.mock.calls.map((c) => c[0]).sort()
    expect(saved).toEqual(["tg-1", "tg-2"])
    expect(mocks.save.mock.calls[0][1]).toMatchObject({
      model: "openai/gpt-5.6-luna",
    })
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1))
    expect(toast.success).toHaveBeenCalledWith(
      "Saved the model setup for 3 agents"
    )
    expect(toast.error).not.toHaveBeenCalled()
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: ["model-policy", "u1", "tg-1"],
    })
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: ["model-policy", "u1", "tg-2"],
    })
  })

  it("reports how many agents failed in one error toast", async () => {
    mocks.save.mockImplementation((id: string) =>
      id === "tg-2" ? Promise.reject(new Error("nope")) : Promise.resolve({})
    )
    renderModal()
    fireEvent.click(screen.getByText("toggle:tg-1"))
    fireEvent.click(screen.getByText("toggle:tg-2"))
    fireEvent.click(screen.getByText("Change model"))
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    expect(toast.error).toHaveBeenCalledWith(
      "Could not save the model setup for 1 of 3 agents"
    )
    expect(toast.success).not.toHaveBeenCalled()
  })
})
