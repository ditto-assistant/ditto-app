import { fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { Session } from "@/api/sessions"
import V2ActivityIsland from "./V2ActivityIsland"
import {
  selectV2Card,
  setV2CardAttentionCount,
  showV2Cards,
  showV2Chat,
  v2CardSurfaceView,
} from "./v2CardSurfaceState"

const mocks = vi.hoisted(() => ({
  genUIEnabled: vi.fn(() => true),
  sessions: vi.fn<() => Session[]>(() => []),
  setActiveThreadId: vi.fn(),
  setMainSurface: vi.fn(),
}))

vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => mocks.genUIEnabled,
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  mainSurface: () => "chat",
  setMainSurface: mocks.setMainSurface,
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: () => null,
    sessions: mocks.sessions,
    setActiveThreadId: mocks.setActiveThreadId,
  }),
}))

afterEach(() => {
  showV2Chat()
  setV2CardAttentionCount(0)
  mocks.genUIEnabled.mockReturnValue(true)
  mocks.sessions.mockReturnValue([])
  mocks.setActiveThreadId.mockClear()
  mocks.setMainSurface.mockClear()
})

describe("V2ActivityIsland", () => {
  it("opens the Cards surface even when the queue is empty", async () => {
    const { container } = render(() => <V2ActivityIsland />)

    const toggle = screen.getByRole("button", { name: "Show cards" })
    expect(toggle).toBeEnabled()
    expect(toggle).not.toHaveClass("has-count")
    expect(
      container.querySelector('[data-v2-icon="card-stack-check"]')
    ).toHaveAttribute("data-v2-provided-icon", "cards-folder-stack-check")
    expect(screen.queryByText("@ditto")).not.toBeInTheDocument()
    expect(container.querySelector(".v2-island-toggle")).toBeNull()
    expect(container.querySelector(".v2-island-panel")).toBeNull()

    await fireEvent.click(toggle)
    expect(v2CardSurfaceView()).toBe("cards")
    expect(toggle).toHaveAccessibleName("Show chat")
  })

  it("grows into a count pill and toggles the real card surface", async () => {
    setV2CardAttentionCount(3)
    render(() => <V2ActivityIsland />)

    const toggle = screen.getByRole("button", {
      name: "Show 3 cards available",
    })
    expect(toggle).toHaveClass("has-count")
    expect(screen.getByText("3")).toBeInTheDocument()

    await fireEvent.click(toggle)
    expect(v2CardSurfaceView()).toBe("cards")
    expect(toggle).toHaveAccessibleName("Show chat")
    expect(toggle).toHaveClass("is-active")

    await fireEvent.click(toggle)
    expect(v2CardSurfaceView()).toBe("chat")
  })

  it("hides the Cards control when Gen UI is disabled", () => {
    mocks.genUIEnabled.mockReturnValue(false)
    setV2CardAttentionCount(3)

    render(() => <V2ActivityIsland />)

    expect(screen.queryByRole("button")).not.toBeInTheDocument()
    expect(screen.queryByText("3")).not.toBeInTheDocument()
  })

  it("rehydrates the selected Search card as the active conversation", () => {
    mocks.sessions.mockReturnValue([
      {
        id: "search-card-1",
        type: "chat",
        title: "Search",
        status: "active",
        pinned: false,
        metadata: { searchCard: { version: 1, state: "active" } },
        createdAt: "2026-08-21T00:00:00.000Z",
        updatedAt: "2026-08-21T00:00:00.000Z",
      },
    ])
    showV2Cards()
    selectV2Card("search-card-1")

    render(() => <V2ActivityIsland />)

    expect(mocks.setMainSurface).toHaveBeenCalledWith("chat")
    expect(mocks.setActiveThreadId).toHaveBeenCalledWith("search-card-1")
  })
})
