import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { AgentModel } from "@/api/agentModel"
import { AgentModelField } from "@/components/threads/AgentModelField"
import { createTopDrawerDialogSlot } from "@/lib/topDrawer"

const requests: { url: string; method: string; body: unknown }[] = []
let stored = ""
let unavailable = false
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
    model:
      agentModel && !unavailable ? agentModel : "anthropic/claude-opus-5.5",
    accountModel: "anthropic/claude-opus-5.5",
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
vi.mock("@/hooks/useModelsSync", () => ({
  useModelsSync: () => ({
    allModels: () => [
      { name: "anthropic/claude-opus-5.5", displayName: "Claude Opus 5.5" },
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
vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}))
vi.mock("@/lib/errors", () => ({ notifyError: vi.fn() }))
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
  AutoModelControl: () => <div />,
}))
vi.mock("@/hooks/useThreads", () => ({ useThreads: vi.fn() }))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: vi.fn(),
}))

function renderField() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={client}>
      <AgentModelField threadId="agent-1" kgId="" />
    </QueryClientProvider>
  ))
}

describe("AgentModelField", () => {
  beforeEach(() => {
    requests.length = 0
    stored = ""
    unavailable = false
    loadFailed = false
    teeOnlyEnabled = false
    currentAgentId = "agent-1"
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

  it("keeps keyboard focus on Retry after failure and Change after recovery", async () => {
    loadFailed = true
    renderField()
    const retry = await screen.findByRole("button", { name: "Retry" })
    retry.focus()
    fireEvent.click(retry, { detail: 0 })
    await waitFor(() => expect(retry).not.toBeInTheDocument())
    const again = await screen.findByRole("button", { name: "Retry" })
    await waitFor(() => expect(again).toHaveFocus())
    loadFailed = false
    fireEvent.click(again, { detail: 0 })
    const change = await screen.findByRole("button", { name: "Change" })
    await waitFor(() => expect(change).toHaveFocus())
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

  it("preserves focus moved elsewhere before the model save finishes", async () => {
    renderField()
    fireEvent.click(await screen.findByRole("button", { name: "Change" }))
    const pick = await screen.findByRole("button", { name: "Pick GPT-6" })
    const move = screen.getByRole("button", { name: "Move…" })
    pick.focus()
    fireEvent.click(pick)
    move.focus()
    await waitFor(() => expect(pick).not.toBeInTheDocument())
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    expect(move).toHaveFocus()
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
    expect(requests.some((r) => r.method === "PUT")).toBe(false)

    fireEvent.click(screen.getByRole("button", { name: "Pick DeepSeek TEE" }))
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
})
