import { fireEvent, render, screen } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"
import V2Shell from "./V2Shell"

vi.mock("@/components/v2/V2ActivityIsland", () => ({
  default: () => <div>Activity island</div>,
}))

vi.mock("@/components/v2/V2CreateSheet", () => ({
  default: () => <button type="button">Create</button>,
}))

vi.mock("@/components/v2/V2SettingsButton", () => ({
  default: () => <button type="button">Settings control</button>,
}))

vi.mock("@/components/v2/V2SidebarContext", () => ({
  default: () => <div>Sidebar context</div>,
}))

vi.mock("@/components/v2/V2WorkspaceStrip", () => ({
  default: () => <div>Life and Work workspace selector</div>,
}))

vi.mock("@/components/v2/v2OnboardingDevState", () => ({
  v2OnboardingDevEnabled: () => false,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ displayName: "Alan", email: "alan@example.com" }),
  }),
}))

vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: () => () => true,
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  mainSurface: () => "new-chat",
  requestFiles: vi.fn(),
  requestFriends: vi.fn(),
  requestNewChat: vi.fn(),
  requestSearch: vi.fn(),
  requestSettings: vi.fn(),
  setSettingsSurfaceTab: vi.fn(),
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: () => null,
    sessions: () => [],
    setActiveThreadId: vi.fn(),
  }),
}))

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openNewChat: vi.fn(),
    openPrimary: vi.fn(),
    openSettings: vi.fn(),
  }),
}))

describe("V2Shell desktop sidebar", () => {
  it("uses the mobile workspace selector and removes its controls when collapsed", async () => {
    render(() => <V2Shell chatFeed={<div>Chat canvas</div>} />)

    expect(
      screen.getByText("Life and Work workspace selector")
    ).toBeInTheDocument()
    expect(screen.getByText("Settings control")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Open Account settings" })
    ).toHaveClass("v2-profile-expanded")
    expect(screen.getByText("alan@example.com")).toBeInTheDocument()

    await fireEvent.click(
      screen.getByRole("button", { name: "Collapse sidebar" })
    )

    expect(
      screen.queryByText("Life and Work workspace selector")
    ).not.toBeInTheDocument()
    expect(screen.queryByText("Settings control")).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Expand sidebar" })
    ).toBeInTheDocument()
  })
})
