/// <reference lib="dom" />
import { fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal, Show } from "solid-js"
import { Portal } from "solid-js/web"
import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  isDesktop: (): boolean => false,
  newTask: vi.fn(),
}))

vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: () => () => mocks.isDesktop(),
}))

vi.mock("@/components/v2/V2FilesSurface", () => ({
  V2FilesDesktopActions: (props: { tasksSelected?: boolean }) => (
    <div
      role="group"
      aria-label="File actions"
      data-tasks-selected={props.tasksSelected}
    >
      <button type="button">New file</button>
      <button type="button">Upload</button>
    </div>
  ),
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
  AgentJobsList: (props: { createActionTarget?: HTMLElement }) => {
    const NewTask = () => (
      <button type="button" onClick={mocks.newTask}>
        New Task
      </button>
    )
    return (
      <div data-testid="task-content">
        <Show when={props.createActionTarget} fallback={<NewTask />}>
          {(target) => (
            <Portal mount={target()}>
              <NewTask />
            </Portal>
          )}
        </Show>
        <p>Existing task</p>
      </div>
    )
  },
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
      screen.getByRole("heading", { name: "Tasks", level: 1 })
    ).toBeInTheDocument()
    await fireEvent.click(screen.getByRole("button", { name: "New Task" }))
    expect(mocks.newTask).toHaveBeenCalledOnce()
    expect(screen.queryByText("Agent Tasks")).not.toBeInTheDocument()
  })

  it("keeps the selected Tasks folder in the mobile carousel", () => {
    render(() => <AgentTasksSurface />)

    const browser = screen.getByRole("group", { name: "File folders" })
    expect(browser).toHaveAttribute("data-layout", "carousel")
    expect(browser.parentElement).toHaveClass("v2-depth-scroll")
    expect(
      screen.getByRole("button", { name: "Open Tasks folder" })
    ).toHaveAttribute("aria-pressed", "true")
    expect(
      screen.queryByRole("button", { name: "Back to folders" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("group", { name: "File actions" })
    ).not.toBeInTheDocument()
    const taskAction = screen.getByRole("button", { name: "New Task" })
    expect(screen.getByTestId("task-content")).toContainElement(taskAction)
    expect(
      screen.getByRole("heading", { name: "Tasks", level: 1 }).closest("header")
    ).not.toContainElement(taskAction)
  })

  it("keeps desktop task and file actions in the Tasks title row and folder navigation in the app sidebar", async () => {
    mocks.isDesktop = () => true
    render(() => <AgentTasksSurface />)

    expect(
      screen.queryByRole("group", { name: "File folders" })
    ).not.toBeInTheDocument()
    const fileActions = screen.getByRole("group", { name: "File actions" })
    const title = screen.getByRole("heading", { name: "Tasks", level: 1 })
    expect(title.closest("header")).toContainElement(fileActions)
    expect(fileActions).toHaveAttribute("data-tasks-selected", "true")
    expect(screen.getByRole("button", { name: "New file" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Upload" })).toBeInTheDocument()
    const taskAction = screen.getByRole("button", { name: "New Task" })
    expect(title.closest("header")).toContainElement(taskAction)
    expect(screen.getByTestId("task-content")).not.toContainElement(taskAction)
    await fireEvent.click(taskAction)
    expect(mocks.newTask).toHaveBeenCalledOnce()
  })

  it("preserves the mounted task content when the viewport changes", () => {
    const [isDesktop, setIsDesktop] = createSignal(true)
    mocks.isDesktop = isDesktop
    render(() => <AgentTasksSurface />)
    const taskContent = screen.getByTestId("task-content")
    const header = screen
      .getByRole("heading", { name: "Tasks", level: 1 })
      .closest("header")

    setIsDesktop(false)

    expect(screen.getByRole("group", { name: "File folders" })).toHaveAttribute(
      "data-layout",
      "carousel"
    )
    expect(screen.getByTestId("task-content")).toBe(taskContent)
    expect(taskContent).toContainElement(
      screen.getByRole("button", { name: "New Task" })
    )
    expect(header).not.toContainElement(
      screen.getByRole("button", { name: "New Task" })
    )

    setIsDesktop(true)

    expect(
      screen.queryByRole("group", { name: "File folders" })
    ).not.toBeInTheDocument()
    expect(screen.getByTestId("task-content")).toBe(taskContent)
    expect(header).toContainElement(
      screen.getByRole("button", { name: "New Task" })
    )
    expect(taskContent).not.toContainElement(
      screen.getByRole("button", { name: "New Task" })
    )
  })
})
