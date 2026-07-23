import { fireEvent, render, screen } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"
import V2ActivityIsland from "./V2ActivityIsland"

const mocks = vi.hoisted(() => ({
  count: vi.fn(() => 0),
  requestAgentTasks: vi.fn(),
}))

vi.mock("@/hooks/useAgentJobs", () => ({
  useRunningJobCount: () => ({ count: mocks.count }),
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  mainSurface: () => "new-chat",
}))

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openAgentTasks: mocks.requestAgentTasks,
    openMainAgent: vi.fn(),
  }),
}))

vi.mock("@/lib/activityIslandDevice", () => ({
  getActivityIslandDeviceContext: () => ({
    runtime: "web",
    isNative: false,
    safeAreaAware: false,
    hardwareReplica: false,
  }),
}))

describe("V2ActivityIsland", () => {
  it("renders a software activity pill without camera or sensor hardware", () => {
    const { container } = render(() => <V2ActivityIsland />)

    const anchor = container.querySelector(".v2-island-anchor")
    expect(anchor).toHaveAttribute("data-device-context", "web")
    expect(anchor).toHaveAttribute("data-hardware-replica", "false")
    expect(container.querySelector(".v2-island-camera")).toBeNull()
    expect(container.querySelector(".v2-island-sensor")).toBeNull()
    expect(screen.getByText("@ditto")).toBeInTheDocument()
  })

  it("opens real activity content without invoking camera behavior", async () => {
    render(() => <V2ActivityIsland />)

    await fireEvent.click(
      screen.getByRole("button", { name: "Open Ditto activity" })
    )

    expect(screen.getByText("Chats is up to date")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Message Ditto" })
    ).toBeInTheDocument()
    expect(mocks.requestAgentTasks).not.toHaveBeenCalled()
  })
})
