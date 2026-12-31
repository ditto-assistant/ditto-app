import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { AgentModel } from "@/api/agentModel"
import { AgentModelField } from "@/components/threads/AgentModelField"
import { requestSettings } from "@/hooks/useHomeScreen"
import { createTopDrawerDialogSlot } from "@/lib/topDrawer"

const requests: { url: string; method: string; body: unknown }[] = []
let stored = ""
let unavailable = false
let accountModel = "anthropic/claude-opus-5.5"
let loadFailed = false
let teeOnlyEnabled = false
let currentAgentId = "agent-1"
let mockAgents = [
  { id: "agent-1", kind: "chat", name: "Researcher", kgId: "" },
  { id: "main", kind: "main", name: "Main Ditto", kgId: "" },
  {
    id: "main:app_work_u1",
    kind: "main",
    name: "Space Main",
    kgId: "app_work_u1",
  },
]

function view(): AgentModel {
  const agentModel = stored
  return {
    model: agentModel && !unavailable ? agentModel : accountModel,
    accountModel,
    agentModel,
    source: agentModel && !unavailable ? "agent" : "account",
    agentModelUnavailable: !!agentModel && unavailable,
    agentId: currentAgentId,
    kgId: "",
  }
}

function respond(url: string, init: RequestInit = {}) {
  const method = init.method ?? "GET"
  const body = init.body ? JSON.parse(String(init.body)) : undefined
  requests.push({ url, method, body })
  if (url.includes("/api/v5/chat-agents/agent-1/model")) {
    stored = method === "DELETE" ? "" : String(body?.model ?? "")
  }
  return Promise.resolve(
    new Response(JSON.stringify(view()), {
      status: loadFailed ? 500 : 200,
      headers: { "Content-Type": "application/json" },
    })
  )
}

vi.mock("@/lib/fetch", () => ({
  fetchWithDittoHeaders: (url: string, init?: RequestInit) =>
    respond(url, init),
  fetchWithDittoHeadersForUser: (
    _user: unknown,
    url: string | ((uid: string) => string),
    init?: RequestInit
  ) => respond(typeof url === "function" ? url("user-1") : url, init),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))
vi.mock("@/hooks/useModelPreferences", () => ({
  useModelPreferences: () => ({
    preferences: { mainModel: "ditto/auto", teeOnly: teeOnlyEnabled },
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  }),
}))
let plan: { billingModel: string; manualModels: boolean } | undefined
let planFailed = false
let ownKeys: { provider: string }[] = []
let catalogEmpty = false
const refetchPlan = vi.hoisted(() => vi.fn())
vi.mock("@/hooks/useResourceBilling", () => ({
  useResourceBilling: () => ({
    snapshot: () =>
      plan && {
        billingModel: plan.billingModel,
        status: "active",
        features: { manualModels: plan.manualModels },
      },
    query: { isError: planFailed, refetch: refetchPlan },
  }),
}))
vi.mock("@/hooks/useKeyStorage", () => ({
  useSavedKeys: () => () =>
    ownKeys.map((key) => ({
      ...key,
      label: "",
      enabled: true,
      configured: true,
    })),
  useUserKeyStorage: () => ({ isError: false, refetch: vi.fn() }),
}))
vi.mock("@/hooks/useHomeScreen", () => ({ requestSettings: vi.fn() }))
vi.mock("@/hooks/useModelsSync", () => ({
  useModelsSync: () => ({
    isLoading: () => false,
    isError: () => false,
    allModels: () =>
      catalogEmpty
        ? []
        : [
            {
              name: "anthropic/claude-opus-5.5",
              displayName: "Claude Opus 5.5",
            },
            { name: "openai/gpt-6", displayName: "GPT-6" },
            {
              name: "gm/deepseek-v3.2-tee",
              displayName: "DeepSeek V3.2 TEE",
              tee: true,
            },
          ],
  }),
}))
vi.mock("@/hooks/useAccessibleKnowledgeGraphs", () => ({
  useAccessibleKnowledgeGraphs: () => ({
    isSuccess: true,
    isRefetchError: false,
    data: {
      knowledgeGraphs: [{ kgID: "", alias: "main", isMain: true, name: "" }],
    },
  }),
}))
vi.mock("@/hooks/useChatAgents", () => ({
  useMoveChatAgent: () => ({ mutate: vi.fn(), isPending: false }),
  CHAT_AGENTS_QUERY_KEY: "chatAgents",
  useChatAgents: () => ({
    isSuccess: true,
    isRefetchError: false,
    data: { agents: mockAgents },
  }),
}))
vi.mock("@/components/model-preferences/ModelPicker", () => ({
  ModelPicker: (props: {
    defaultLabel?: string
    teeOnly?: boolean
    savedValue?: string
    onSelect: (name: string) => void
  }) => (
    <div
      data-testid="mock-model-picker"
      data-tee-only={String(!!props.teeOnly)}
      data-saved-value={props.savedValue}
    >
      <span>{props.defaultLabel}</span>
      <button type="button" onClick={() => props.onSelect("openai/gpt-6")}>
        Pick GPT-6
      </button>
      <button
        type="button"
        onClick={() => props.onSelect("gm/deepseek-v3.2-tee")}
      >
        Pick DeepSeek TEE
      </button>
    </div>
  ),
}))
vi.mock("@/components/model-preferences/AutoModelControl", () => ({
  AutoModelControl: (props: { level?: string; lockedToAuto?: boolean }) => (
    <div
      data-testid="mock-auto"
      data-level={props.level ?? "off"}
      data-locked={String(!!props.lockedToAuto)}
    />
  ),
}))
vi.mock("@/hooks/useThreads", () => ({ useThreads: vi.fn() }))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: vi.fn(),
}))

/** What the editor's Save changes would run, null while nothing waits. */
let savePending: (() => Promise<void>) | null = null

function renderField(leave?: (open: () => void) => void) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={client}>
      <AgentModelField
        threadId="agent-1"
        kgId=""
        leave={leave}
        onPendingChange={(save) => {
          savePending = save
        }}
      />
    </QueryClientProvider>
  ))
}

describe("AgentModelField", () => {
  beforeEach(() => {
    requests.length = 0
    savePending = null
    stored = ""
    unavailable = false
    loadFailed = false
    teeOnlyEnabled = false
    currentAgentId = "agent-1"
    accountModel = "anthropic/claude-opus-5.5"
    plan = { billingModel: "legacy", manualModels: true }
    planFailed = false
    ownKeys = []
    catalogEmpty = false
  })
  afterEach(() => vi.clearAllMocks())

  it("shows the account default the backend resolved, and the agent's space", async () => {
    renderField()
    expect(
      await screen.findByTestId("agent-model-effective")
    ).toHaveTextContent("Claude Opus 5.5")
    expect(screen.getByTestId("agent-model-source")).toHaveTextContent(
      /^Account default$/
    )
    expect(screen.getByTestId("agent-space-name")).toHaveTextContent(
      "Personal Space"
    )
    expect(
      screen.queryByRole("button", { name: "Use account default" })
    ).not.toBeInTheDocument()
    expect(requests[0]).toMatchObject({
      url: expect.stringContaining("/api/v5/chat-threads/agent-1/model?kg="),
      method: "GET",
    })
  })

  it.each(["", "openai/gpt-6"])(
    "tells the picker which model the agent runs on (own model: '%s')",
    async (own) => {
      stored = own
      renderField()
      fireEvent.click(await screen.findByRole("button", { name: "Change" }))
      expect(await screen.findByTestId("mock-model-picker")).toHaveAttribute(
        "data-saved-value",
        own || "anthropic/claude-opus-5.5"
      )
    }
  )

  it("ignores held Enter while switching between Change and Done", async () => {
    renderField()
    for (const name of ["Change", "Done"]) {
      const button = await screen.findByRole("button", { name })
      const enter = (options: KeyboardEventInit = {}) =>
        fireEvent.keyDown(button, { key: "Enter", ...options })
      expect.soft(enter({ repeat: true })).toBe(false)
      expect(enter({ repeat: true, isComposing: true })).toBe(true)
      expect(enter()).toBe(true)
      fireEvent.click(button)
    }
    expect(
      await screen.findByRole("button", { name: "Change" })
    ).toHaveAttribute("aria-expanded", "false")
  })

  it("keeps keyboard focus on Retry after failure and Change after recovery", async () => {
    loadFailed = true
    renderField()
    const retry = await screen.findByRole("button", { name: "Retry" })
    retry.focus()
    fireEvent.click(retry, { detail: 0 })
    await waitFor(() => expect(retry).not.toBeInTheDocument())
    const again = await screen.findByRole("button", { name: "Retry" })
    await waitFor(() => expect(again).toHaveFocus())
    expect(fireEvent.keyDown(again, { key: "Enter", repeat: true })).toBe(false)
    expect(fireEvent.keyDown(again, { key: "Enter" })).toBe(true)
    loadFailed = false
    fireEvent.click(again, { detail: 0 })
    const change = await screen.findByRole("button", { name: "Change" })
    await waitFor(() => expect(change).toHaveFocus())
    expect(fireEvent.keyDown(change, { key: "Enter", repeat: true })).toBe(
      false
    )
  })

  it.each(["pointer", "moved"])(
    "does not take focus after a model retry (%s)",
    async (mode) => {
      loadFailed = true
      renderField()
      render(() => <input aria-label="Other field" />)
      const other = screen.getByLabelText("Other field")
      const retry = await screen.findByRole("button", { name: "Retry" })
      loadFailed = false
      retry.focus()
      fireEvent.click(retry, { detail: mode === "pointer" ? 1 : 0 })
      if (mode === "moved") other.focus()
      const change = await screen.findByRole("button", { name: "Change" })
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => resolve())
      )
      expect(change).not.toHaveFocus()
      if (mode === "moved") expect(other).toHaveFocus()
    }
  )

  it("opens Move above the editor and returns its drawer slot on cancel", async () => {
    const editor = createTopDrawerDialogSlot()
    editor.request()
    try {
      renderField()
      fireEvent.click(await screen.findByRole("button", { name: "Move…" }))
      expect(
        await screen.findByRole("dialog", { name: /Move Researcher/ })
      ).toBeVisible()
      expect(editor.isActive()).toBe(false)
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
      await waitFor(() => expect(editor.isActive()).toBe(true))
    } finally {
      editor.release()
    }
  })

  it.each(["select", "reselect", "reset"])(
    "returns keyboard focus to Change after %s",
    async (action) => {
      if (action !== "select") stored = "openai/gpt-6"
      renderField()
      const change = await screen.findByRole("button", { name: "Change" })
      if (action !== "reset") fireEvent.click(change)
      const control = await screen.findByRole("button", {
        name: action === "reset" ? "Use account default" : "Pick GPT-6",
      })
      control.focus()
      fireEvent.click(control)
      await waitFor(() => {
        expect(control).not.toBeInTheDocument()
        expect(change).toHaveFocus()
      })
    }
  )

  it("keeps a picked model unsaved until the editor saves it (DITTO-5167)", async () => {
    renderField()
    fireEvent.click(await screen.findByRole("button", { name: "Change" }))
    fireEvent.click(await screen.findByRole("button", { name: "Pick GPT-6" }))
    await waitFor(() => expect(savePending).not.toBeNull())
    expect(screen.getByTestId("agent-model-effective")).toHaveTextContent(
      "GPT-6"
    )
    expect(requests.every((request) => request.method === "GET")).toBe(true)

    // Going back to what is saved leaves nothing to save.
    fireEvent.click(
      await screen.findByRole("button", { name: "Use account default" })
    )
    await waitFor(() => expect(savePending).toBeNull())
    expect(screen.getByTestId("agent-model-source")).toHaveTextContent(
      /^Account default$/
    )
    expect(requests.every((request) => request.method === "GET")).toBe(true)
  })

  it("keeps the picked model for another try when saving it fails", async () => {
    renderField()
    fireEvent.click(await screen.findByRole("button", { name: "Change" }))
    fireEvent.click(await screen.findByRole("button", { name: "Pick GPT-6" }))
    await waitFor(() => expect(savePending).not.toBeNull())
    loadFailed = true
    await expect(savePending!()).rejects.toThrow()
    expect(savePending).not.toBeNull()
    expect(screen.getByTestId("agent-model-effective")).toHaveTextContent(
      "GPT-6"
    )
    loadFailed = false
    await savePending!()
    await waitFor(() => expect(savePending).toBeNull())
    expect(stored).toBe("openai/gpt-6")
  })

  it("sets an override for this agent and clears it back to the account default", async () => {
    renderField()
    await screen.findByTestId("agent-model-effective")
    fireEvent.click(screen.getByRole("button", { name: "Change" }))
    expect(
      await screen.findByText("Account default (Claude Opus 5.5)")
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Pick GPT-6" }))

    await waitFor(() =>
      expect(screen.getByTestId("agent-model-effective")).toHaveTextContent(
        "GPT-6"
      )
    )
    await savePending!()
    expect(requests).toContainEqual({
      url: expect.stringContaining("/api/v5/chat-agents/agent-1/model?kg="),
      method: "PUT",
      body: { model: "openai/gpt-6" },
    })
    expect(screen.getByTestId("agent-model-source")).toHaveTextContent(
      "Set for this agent. Account default: Claude Opus 5.5"
    )

    fireEvent.click(
      await screen.findByRole("button", { name: "Use account default" })
    )
    await waitFor(() =>
      expect(screen.getByTestId("agent-model-source")).toHaveTextContent(
        /^Account default$/
      )
    )
    await savePending!()
    expect(requests.some((request) => request.method === "DELETE")).toBe(true)
    expect(screen.getByTestId("agent-model-effective")).toHaveTextContent(
      "Claude Opus 5.5"
    )
  })

  it("explains an agent model this person's plan can't run", async () => {
    stored = "openai/gpt-6"
    unavailable = true
    renderField()
    expect(await screen.findByText(/This agent is set to/)).toHaveTextContent(
      "This agent is set to GPT-6, which your plan can't use, so it runs on your account default."
    )
    expect(screen.getByTestId("agent-model-effective")).toHaveTextContent(
      "Claude Opus 5.5"
    )
  })

  it("warns on a saved non-TEE model and blocks non-TEE selection while TEE-only mode is enabled", async () => {
    stored = "openai/gpt-6"
    teeOnlyEnabled = true
    renderField()
    expect(
      await screen.findByText(/cannot run while TEE-only mode is enabled/)
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Change" }))
    expect(await screen.findByTestId("mock-model-picker")).toHaveAttribute(
      "data-tee-only",
      "true"
    )

    fireEvent.click(screen.getByRole("button", { name: "Pick GPT-6" }))
    expect(savePending).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "Pick DeepSeek TEE" }))
    await waitFor(() => expect(savePending).not.toBeNull())
    await savePending!()
    await waitFor(() =>
      expect(requests).toContainEqual({
        url: expect.stringContaining("/api/v5/chat-agents/agent-1/model?kg="),
        method: "PUT",
        body: { model: "gm/deepseek-v3.2-tee" },
      })
    )
  })

  it("hides Move… for personal Main Agent and Space Main Agent", async () => {
    currentAgentId = "main"
    const first = renderField()
    expect(await screen.findByTestId("agent-space-row")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Move…" })).toBeNull()
    first.unmount()

    currentAgentId = "main:app_work_u1"
    renderField()
    expect(await screen.findByTestId("agent-space-row")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Move…" })).toBeNull()
  })

  it("says why there is no model list on a limited plan (DITTO-4932)", async () => {
    accountModel = "ditto/auto"
    plan = { billingModel: "flexible_credits", manualModels: false }
    catalogEmpty = true
    const leave = vi.fn()
    renderField(leave)
    fireEvent.click(await screen.findByRole("button", { name: "Change" }))
    expect(
      await screen.findByTestId("agent-model-plan-limit")
    ).toHaveTextContent("Your plan uses Auto to choose the model.")
    expect(screen.queryByTestId("mock-model-picker")).toBeNull()
    // The row says the agent runs on Auto, so the switch is on too.
    expect(screen.getByTestId("mock-auto")).toHaveAttribute(
      "data-level",
      "quick"
    )
    expect(screen.getByTestId("mock-auto")).toHaveAttribute(
      "data-locked",
      "true"
    )

    fireEvent.click(screen.getByRole("button", { name: "Compare plans" }))
    expect(requestSettings).not.toHaveBeenCalled()
    leave.mock.calls[0][0]()
    expect(requestSettings).toHaveBeenCalledWith("usage")
  })

  it("keeps the list for a limited plan whose own key runs models", async () => {
    plan = { billingModel: "flexible_credits", manualModels: false }
    ownKeys = [{ provider: "openrouter" }]
    renderField()
    fireEvent.click(await screen.findByRole("button", { name: "Change" }))
    expect(await screen.findByTestId("mock-model-picker")).toBeInTheDocument()
    expect(screen.queryByTestId("agent-model-plan-limit")).toBeNull()
  })

  it("doesn't ask for a key the person already has when it runs nothing here", async () => {
    plan = { billingModel: "flexible_credits", manualModels: false }
    ownKeys = [{ provider: "gm" }]
    catalogEmpty = true
    renderField()
    fireEvent.click(await screen.findByRole("button", { name: "Change" }))
    expect(
      await screen.findByTestId("agent-model-plan-limit")
    ).toHaveTextContent("Your provider keys don't run any model in this list.")
  })

  it("offers Retry when the plan can't be checked", async () => {
    plan = undefined
    planFailed = true
    renderField()
    fireEvent.click(await screen.findByRole("button", { name: "Change" }))
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }))
    expect(screen.queryByTestId("mock-model-picker")).toBeNull()
    expect(refetchPlan).toHaveBeenCalledOnce()
  })
})
