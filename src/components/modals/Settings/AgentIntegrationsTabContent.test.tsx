/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import type { JSX } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import AgentIntegrationsTabContent from "./AgentIntegrationsTabContent"

const mocks = vi.hoisted(() => ({
  closeSettingsModal: vi.fn(),
  returnFromSettings: vi.fn(),
  setSettingsSurfaceTab: vi.fn(),
  track: vi.fn(),
  updateThread: vi.fn(),
  state: {
    archivedItems: [] as Array<{
      id: string
      title: string
      type: "chat" | "external"
      status: string
      pinned: boolean
      metadata: null
      createdAt: string
      updatedAt: string
    }>,
    mainSurface: "new-chat",
    settingsModalOpen: false,
  },
}))

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return {
    ArchiveRestore: Icon,
    ArrowRight: Icon,
    Check: Icon,
    LoaderCircle: Icon,
    Rocket: Icon,
    Search: Icon,
    Unlink: Icon,
  }
})

vi.mock("@tanstack/solid-query", () => ({
  createQuery: () => ({
    data: { connected: false, connection: null },
    isLoading: false,
  }),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "test-uid" }) }),
}))

vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ showConfirmationDialog: vi.fn() }),
}))

vi.mock("@/api/flyio", () => ({
  getFlyStatus: vi
    .fn()
    .mockResolvedValue({ connected: false, connection: null }),
  saveFlyToken: vi
    .fn()
    .mockResolvedValue({ connected: true, connection: null }),
  disconnectFly: vi.fn().mockResolvedValue(undefined),
}))

vi.mock("@/assets/integrations/hermesagent.jpg", () => ({
  default: "/hermesagent.jpg",
}))

vi.mock("@/assets/integrations/openclaw.svg", () => ({
  default: "/openclaw.svg",
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  mainSurface: () => mocks.state.mainSurface,
  returnFromSettings: mocks.returnFromSettings,
  setSettingsSurfaceTab: mocks.setSettingsSurfaceTab,
}))

vi.mock("@/hooks/useModal", () => ({
  ModalId: { settings: 2 },
  useModal: () => ({
    createCloseHandler: () => mocks.closeSettingsModal,
    getModalState: () =>
      mocks.state.settingsModalOpen ? { zIndex: 1 } : undefined,
  }),
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    updateThread: mocks.updateThread,
  }),
}))

vi.mock("@/lib/analytics", () => ({
  track: mocks.track,
}))

vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: () => ({
    data: { items: mocks.state.archivedItems, nextCursor: "" },
    isFetching: false,
    isLoading: false,
  }),
}))

vi.mock("sonner-solid", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

describe("AgentIntegrationsTabContent", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.updateThread.mockResolvedValue(undefined)
    mocks.state.archivedItems = []
    mocks.state.mainSurface = "new-chat"
    mocks.state.settingsModalOpen = false
  })

  it("closes the settings modal before opening a connector route", () => {
    mocks.state.settingsModalOpen = true
    render(() => <AgentIntegrationsTabContent />)

    fireEvent.click(screen.getByRole("link", { name: /openclaw/i }))

    expect(mocks.closeSettingsModal).toHaveBeenCalledTimes(1)
    expect(mocks.returnFromSettings).not.toHaveBeenCalled()
    expect(mocks.track).toHaveBeenCalledWith("agent_integrations", {
      action: "navigate",
      context: "connect_openclaw",
    })
  })

  it("leaves the mobile settings surface before opening a connector route", () => {
    mocks.state.mainSurface = "settings"
    render(() => <AgentIntegrationsTabContent />)

    fireEvent.click(screen.getByRole("link", { name: /openclaw/i }))

    expect(mocks.closeSettingsModal).not.toHaveBeenCalled()
    expect(mocks.returnFromSettings).toHaveBeenCalledTimes(1)
  })

  it("keeps MCP navigation inside settings", () => {
    mocks.state.settingsModalOpen = true
    mocks.state.mainSurface = "settings"
    render(() => <AgentIntegrationsTabContent />)

    fireEvent.click(screen.getByRole("link", { name: /mcp server/i }))

    expect(mocks.setSettingsSurfaceTab).toHaveBeenCalledWith("mcp")
    expect(mocks.closeSettingsModal).not.toHaveBeenCalled()
    expect(mocks.returnFromSettings).not.toHaveBeenCalled()
  })

  it("searches archived agents and restores a selected agent", async () => {
    mocks.state.archivedItems = [
      {
        id: "agent-1",
        title: "Work",
        type: "chat",
        status: "archived",
        pinned: false,
        metadata: null,
        createdAt: "2026-05-12T12:00:00.000Z",
        updatedAt: "2026-05-12T12:00:00.000Z",
      },
      {
        id: "agent-2",
        title: "Personal",
        type: "chat",
        status: "archived",
        pinned: false,
        metadata: null,
        createdAt: "2026-05-13T12:00:00.000Z",
        updatedAt: "2026-05-13T12:00:00.000Z",
      },
    ]

    render(() => <AgentIntegrationsTabContent />)

    fireEvent.input(screen.getByLabelText("Search archived agents"), {
      target: { value: "work" },
    })

    expect(screen.getByText("Work")).toBeInTheDocument()
    expect(screen.queryByText("Personal")).not.toBeInTheDocument()

    fireEvent.click(screen.getByLabelText("Unarchive Work"))

    await waitFor(() =>
      expect(mocks.updateThread).toHaveBeenCalledWith("agent-1", {
        status: "active",
      })
    )
  })
})
