import { fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import V2ActivityIsland from "./V2ActivityIsland"
import {
  setV2CardAttentionCount,
  showV2Chat,
  v2CardSurfaceView,
} from "./v2CardSurfaceState"

const mocks = vi.hoisted(() => ({
  count: vi.fn(() => 0),
  genUIEnabled: vi.fn(() => true),
  requestAgentTasks: vi.fn(),
}))

vi.mock("@/hooks/useAgentJobs", () => ({
  useRunningJobCount: () => ({ count: mocks.count }),
}))

// The island asks a real question when work is running, so it needs the
// composer it dispatches through.
const setMessage = vi.fn()
const handleSubmit = vi.fn(async () => ({ status: "started" as const }))
vi.mock("@/contexts/ComposeContext", () => ({
  useComposeContext: () => ({ setMessage, handleSubmit }),
}))

vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => mocks.genUIEnabled,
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

afterEach(() => {
  showV2Chat()
  setV2CardAttentionCount(0)
  mocks.genUIEnabled.mockReturnValue(true)
})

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

  it("uses @ditto to toggle the card queue without replacing the shell", async () => {
    setV2CardAttentionCount(3)
    render(() => <V2ActivityIsland />)

    const toggle = screen.getByRole("button", {
      name: "Show 3 cards needing attention",
    })
    expect(screen.getByText("3")).toBeInTheDocument()

    await fireEvent.click(toggle)
    expect(v2CardSurfaceView()).toBe("cards")
    expect(toggle).toHaveAccessibleName("Show chat")

    await fireEvent.click(toggle)
    expect(v2CardSurfaceView()).toBe("chat")
  })

  it("ignores card attention state when the Gen UI flag is off", () => {
    mocks.genUIEnabled.mockReturnValue(false)
    setV2CardAttentionCount(3)

    render(() => <V2ActivityIsland />)

    expect(
      screen.getByRole("button", { name: "Open Ditto activity" })
    ).toBeInTheDocument()
    expect(screen.queryByText("3")).not.toBeInTheDocument()
  })
})

describe("V2ActivityIsland action", () => {
  it("labels the action with what it actually does", async () => {
    // Two earlier labels promised more than the handler delivered: "Open
    // tasks" pointed at a deleted screen, and "Ask about it" only navigated.
    mocks.count.mockReturnValue(1)
    render(() => <V2ActivityIsland />)
    screen.getByRole("button", { name: /activity/i }).click()
    await Promise.resolve()
    expect(screen.getByRole("button", { name: /Open chat/i })).toBeTruthy()
    expect(screen.queryByRole("button", { name: /Ask about it/i })).toBeNull()
    expect(screen.queryByRole("button", { name: /Open tasks/i })).toBeNull()
  })
})
