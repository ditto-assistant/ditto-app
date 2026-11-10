/// <reference lib="dom" />
import { fireEvent, render, screen } from "@solidjs/testing-library"

import { beforeEach, describe, expect, it, vi } from "vitest"
import AgentIntegrationsTabContent from "./AgentIntegrationsTabContent"
import type { JSX } from "@solidjs/web"

const mocks = vi.hoisted(() => ({
  closeSettingsModal: vi.fn(),
  returnFromSettings: vi.fn(),
  requestSettings: vi.fn(),
  setSettingsSurfaceTab: vi.fn(),
  track: vi.fn(),
  state: {
    mainSurface: "new-chat",
    settingsModalOpen: false,
  },
}))

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return {
    ArrowRight: Icon,
  }
})

vi.mock("@/assets/integrations/hermesagent.jpg", () => ({
  default: "/hermesagent.jpg",
}))

vi.mock("@/assets/integrations/openclaw.svg", () => ({
  default: "/openclaw.svg",
}))

// This suite covers integration-card navigation only. The agent-accounts
// manager (which pulls in useDittoQuery -> useAuth) is its own concern, so stub
// it out to keep this test isolated from the auth/query stack.
vi.mock("@/components/modals/Settings/AgentAccountsManager", () => ({
  default: () => null,
}))

// The connections card reads MCP keys, OAuth grants and agents through
// useDittoQuery; stub it for the same reason.
vi.mock("@/components/agents/AgentConnectionsCard", () => ({
  default: () => null,
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  mainSurface: () => mocks.state.mainSurface,
  returnFromSettings: mocks.returnFromSettings,
  requestSettings: mocks.requestSettings,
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

vi.mock("@/lib/analytics", () => ({
  track: mocks.track,
}))

describe("AgentIntegrationsTabContent", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.state.mainSurface = "new-chat"
    mocks.state.settingsModalOpen = false
    mocks.setSettingsSurfaceTab.mockClear()
  })

  it("closes the settings modal before opening a connector route", async () => {
    mocks.state.settingsModalOpen = true
    render(() => <AgentIntegrationsTabContent />)

    await fireEvent.click(screen.getByRole("link", { name: /openclaw/i }))

    expect(mocks.closeSettingsModal).toHaveBeenCalledTimes(1)
    expect(mocks.returnFromSettings).not.toHaveBeenCalled()
    expect(mocks.track).toHaveBeenCalledWith("agent_integrations", {
      action: "navigate",
      context: "connect_openclaw",
    })
  })

  it("leaves the mobile settings surface before opening a connector route", async () => {
    mocks.state.mainSurface = "settings"
    render(() => <AgentIntegrationsTabContent />)

    await fireEvent.click(screen.getByRole("link", { name: /openclaw/i }))

    expect(mocks.closeSettingsModal).not.toHaveBeenCalled()
    expect(mocks.returnFromSettings).toHaveBeenCalledTimes(1)
  })

  it("uses the shared navigation command to reach Connections MCP", async () => {
    mocks.state.settingsModalOpen = true
    mocks.state.mainSurface = "settings"
    render(() => <AgentIntegrationsTabContent />)

    await fireEvent.click(screen.getByRole("link", { name: /mcp server/i }))

    expect(mocks.setSettingsSurfaceTab).toHaveBeenCalledWith("ditto-mcp")
    expect(mocks.closeSettingsModal).not.toHaveBeenCalled()
    expect(mocks.returnFromSettings).not.toHaveBeenCalled()
  })
})
