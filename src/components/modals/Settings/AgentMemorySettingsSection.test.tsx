import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ChatAgent } from "@/api/chatAgents"
import { AppTranslationProvider } from "@/i18n"
import { writeChatAppRecallPreference } from "@/lib/memorySourcePreferences"
import { AgentMemorySettingsSection } from "./AgentMemorySettingsSection"

const mocks = vi.hoisted(() => ({
  agents: [] as ChatAgent[],
  connections: [] as Array<{
    provider: string
    name: string
    status: string
    logoKey?: string
  }>,
  mutate: vi.fn(),
  toastSuccess: vi.fn(),
}))

vi.mock("@/hooks/useChatAgents", () => ({
  useChatAgents: () => ({
    get data() {
      return { agents: mocks.agents }
    },
    isPending: false,
    isSuccess: true,
  }),
  useUpdateChatAgent: () => ({
    mutate: mocks.mutate,
    isPending: false,
  }),
}))

vi.mock("@/hooks/useConnectorMessages", () => ({
  useConnectorConnections: () => ({
    get data() {
      return mocks.connections
    },
    isPending: false,
    isFetching: false,
    isSuccess: true,
    isRefetchError: false,
  }),
}))

vi.mock("@/lib/toast", () => ({
  toast: { success: mocks.toastSuccess, error: vi.fn() },
}))

const mainAgent: ChatAgent = {
  id: "main",
  kind: "main",
  name: "Main Ditto",
  mainThreadId: "main",
  kgId: "",
  status: "active",
  pinned: false,
  threadCount: 1,
  lastActivityAt: new Date("2026-12-01T00:00:00Z"),
  metadata: {},
  connections: [],
}

const researchAgent: ChatAgent = {
  id: "agent-research",
  kind: "chat",
  name: "Research Bot",
  mainThreadId: "agent-research",
  kgId: "app_research_alice",
  status: "active",
  pinned: false,
  threadCount: 2,
  lastActivityAt: new Date("2026-12-01T00:00:00Z"),
  metadata: {
    memory: {
      automaticRecall: false,
      chatAppRecall: { mode: "none", providers: [] },
    },
  },
  connections: [],
}

describe("AgentMemorySettingsSection", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    mocks.agents = [mainAgent, researchAgent]
    mocks.connections = [
      { provider: "whatsapp", name: "WhatsApp", status: "active" },
      { provider: "telegram", name: "Telegram", status: "active" },
    ]
    mocks.mutate.mockResolvedValue({})
  })

  afterEach(() => {
    cleanup()
  })

  function mountSection() {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    return render(() => (
      <QueryClientProvider client={queryClient}>
        <AppTranslationProvider>
          <AgentMemorySettingsSection />
        </AppTranslationProvider>
      </QueryClientProvider>
    ))
  }

  it("lists active agents with summaries and saves per-agent automatic recall and connected app toggles", async () => {
    mountSection()
    flush()

    const mainRow = screen.getByTestId("settings-agent-memory-row-main")
    const researchRow = screen.getByTestId(
      "settings-agent-memory-row-agent-research"
    )
    expect(mainRow.textContent).toContain("Recall on")
    expect(researchRow.textContent).toContain("Recall off")

    fireEvent.click(mainRow)
    flush()

    fireEvent.click(
      screen.getByRole("radio", { name: "Use all connected chats" })
    )
    flush()

    await waitFor(() => expect(mocks.mutate).toHaveBeenCalledOnce())
    expect(mocks.mutate).toHaveBeenCalledWith({
      agentId: "main",
      kg: undefined,
      input: {
        memory: {
          automaticRecall: true,
          chatAppRecall: { mode: "all", providers: [] },
        },
      },
    })

    // Simulate server cache updating to mode="all" before toggling WhatsApp off.
    mocks.agents = [
      {
        ...mainAgent,
        metadata: {
          memory: {
            automaticRecall: true,
            chatAppRecall: { mode: "all", providers: [] },
          },
        },
      },
      researchAgent,
    ]
    cleanup()
    mountSection()
    flush()
    fireEvent.click(screen.getByTestId("settings-agent-memory-row-main"))
    flush()

    fireEvent.click(screen.getByRole("checkbox", { name: "WhatsApp" }))
    flush()

    await waitFor(() => expect(mocks.mutate).toHaveBeenCalledTimes(2))
    expect(mocks.mutate).toHaveBeenLastCalledWith({
      agentId: "main",
      kg: undefined,
      input: {
        memory: {
          automaticRecall: true,
          chatAppRecall: { mode: "custom", providers: ["telegram"] },
        },
      },
    })
  })

  it("preserves legacy chat-app recall preference on first save when agent has no server memory", async () => {
    writeChatAppRecallPreference({ mode: "all", providers: [] })

    mountSection()
    flush()

    const mainRow = screen.getByTestId("settings-agent-memory-row-main")
    expect(mainRow.textContent).toContain("Recall on · All connected chats")

    fireEvent.click(mainRow)
    flush()

    const recallSwitch = screen
      .getByTestId("settings-agent-main-memory-settings")
      .querySelector('input[type="checkbox"]') as HTMLInputElement
    fireEvent.click(recallSwitch)
    flush()

    await waitFor(() => expect(mocks.mutate).toHaveBeenCalledOnce())
    expect(mocks.mutate).toHaveBeenCalledWith({
      agentId: "main",
      kg: undefined,
      input: {
        memory: {
          automaticRecall: false,
          chatAppRecall: { mode: "all", providers: [] },
        },
      },
    })
  })
})
