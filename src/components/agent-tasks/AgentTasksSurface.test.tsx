/// <reference lib="dom" />
import { fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  isDesktop: (): boolean => false,
  newTask: vi.fn(),
}))

vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: () => () => mocks.isDesktop(),
}))

vi.mock("@/components/v2/V2FilesSurface", () => ({
  V2FilesFolderBrowser: (props: {
    layout: "carousel" | "grid"
    tasksSelected?: boolean
  }) => (
    <div role="group" aria-label="File folders" data-layout={props.layout}>
      <button type="button" aria-pressed={props.tasksSelected}>
        Open Tasks folder
      </button>
    </div>
  ),
}))

vi.mock("./AgentJobsList", () => ({
  AgentJobsList: () => (
    <button type="button" onClick={mocks.newTask}>
      New Task
    </button>
  ),
}))

import { AgentTasksSurface } from "./AgentTasksSurface"

describe("Tasks folder surface", () => {
  beforeEach(() => {
    mocks.isDesktop = () => false
    mocks.newTask.mockReset()
  })

  it("keeps the Tasks landmark, heading, and task creation action", async () => {
    render(() => <AgentTasksSurface />)

    expect(screen.getByRole("region", { name: "Tasks" })).toHaveAttribute(
      "data-main-surface",
      "agent-tasks"
    )
    expect(
      screen.getByRole("heading", { name: "Tasks", level: 2 })
    ).toBeInTheDocument()
    await fireEvent.click(screen.getByRole("button", { name: "New Task" }))
    expect(mocks.newTask).toHaveBeenCalledOnce()
    expect(screen.queryByText("Agent Tasks")).not.toBeInTheDocument()
  })

  it.each([
    { desktop: false, layout: "carousel", wrapper: "v2-depth-scroll" },
    { desktop: true, layout: "grid", wrapper: "v2-storage-overview" },
  ])("keeps the selected Tasks folder in the $layout browser", (viewport) => {
    mocks.isDesktop = () => viewport.desktop
    render(() => <AgentTasksSurface />)

    const browser = screen.getByRole("group", { name: "File folders" })
    expect(browser).toHaveAttribute("data-layout", viewport.layout)
    expect(browser.parentElement).toHaveClass(viewport.wrapper)
    expect(
      screen.getByRole("button", { name: "Open Tasks folder" })
    ).toHaveAttribute("aria-pressed", "true")
    expect(
      screen.queryByRole("button", { name: "Back to folders" })
    ).not.toBeInTheDocument()
  })

  it("preserves the mounted task content when the viewport changes", () => {
    const [isDesktop, setIsDesktop] = createSignal(false)
    mocks.isDesktop = isDesktop
    render(() => <AgentTasksSurface />)
    const taskAction = screen.getByRole("button", { name: "New Task" })

    setIsDesktop(true)

    expect(screen.getByRole("group", { name: "File folders" })).toHaveAttribute(
      "data-layout",
      "grid"
    )
    expect(screen.getByRole("button", { name: "New Task" })).toBe(taskAction)
    expect(taskAction.closest(".v2-storage-overview")).not.toBeNull()
  })
})
