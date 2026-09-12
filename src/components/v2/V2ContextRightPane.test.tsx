import { fireEvent, render, screen, within } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  rightPaneTab,
  rightSidebarOpen,
  setRightPaneTab,
  setRightSidebarOpen,
} from "@/hooks/useArtifactViewer"
import V2ContextRightPane from "./V2ContextRightPane"

const mocks = vi.hoisted(() => ({
  showList: vi.fn(),
  previewTarget: null as {
    artifactId: string
    agentId: string
    artifact: null
  } | null,
}))

vi.mock("@/components/v2/V2FilesDirectory", () => ({
  useV2FilesDirectory: () => ({
    hasMoreFiles: () => false,
    loadingMoreFiles: () => false,
    loadMoreFiles: () => {},
    previewTarget: () => mocks.previewTarget,
    showList: mocks.showList,
    noteOpenedArtifact: vi.fn(),
  }),
}))

vi.mock("@/components/v2/V2FilePreview", () => ({
  default: () => <input aria-label="Unsaved file draft" />,
}))

vi.mock("@/components/agent-tasks/AgentJobsList", () => ({
  AgentJobsList: () => (
    <section aria-label="Task queue">Task queue content</section>
  ),
}))

describe("V2ContextRightPane", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.previewTarget = null
    setRightPaneTab("agent-tasks")
    setRightSidebarOpen(true)
  })

  it("orders Files before Tasks and switches tabs without replacing the pane", async () => {
    render(() => <V2ContextRightPane />)

    const pane = screen.getByRole("complementary", { name: "Context pane" })
    const tabs = within(pane).getAllByRole("tab")
    expect(tabs.map((tab) => tab.textContent)).toEqual(["Files", "Tasks"])
    expect(tabs[1]).toHaveAttribute("aria-selected", "true")
    expect(screen.getByRole("tabpanel")).toHaveAccessibleName("Tasks")

    await fireEvent.click(tabs[0])

    expect(screen.getByRole("complementary", { name: "Context pane" })).toBe(
      pane
    )
    expect(rightPaneTab()).toBe("files")
    expect(tabs[0]).toHaveAttribute("aria-selected", "true")
    expect(screen.getByRole("tabpanel")).toHaveAccessibleName("Files")
  })

  it("provides a clear close control for Tasks and the Files preview", async () => {
    render(() => <V2ContextRightPane />)

    const close = screen.getByRole("button", { name: "Close context pane" })
    await fireEvent.click(close)
    expect(rightSidebarOpen()).toBe(false)

    setRightSidebarOpen(true)
    setRightPaneTab("files")
    await fireEvent.click(close)
    expect(mocks.showList).toHaveBeenCalledOnce()
  })

  it("preserves unsaved file editor state while visiting Tasks", async () => {
    mocks.previewTarget = {
      artifactId: "draft.md",
      agentId: "agent-1",
      artifact: null,
    }
    setRightPaneTab("files")
    render(() => <V2ContextRightPane />)

    const tabs = screen.getAllByRole("tab")
    const editor = screen.getByLabelText("Unsaved file draft")
    await fireEvent.input(editor, { target: { value: "Keep this edit" } })

    await fireEvent.click(tabs[1])

    const filesPanel = document.getElementById("v2-context-panel-files")
    expect(filesPanel).toHaveAttribute("hidden")
    expect((filesPanel as HTMLElement & { inert: boolean }).inert).toBe(true)
    expect(editor).toBeInTheDocument()
    expect(editor).toHaveValue("Keep this edit")

    await fireEvent.click(tabs[0])

    expect(filesPanel).not.toHaveAttribute("hidden")
    expect((filesPanel as HTMLElement & { inert: boolean }).inert).toBe(false)
    expect(screen.getByLabelText("Unsaved file draft")).toBe(editor)
    expect(editor).toHaveValue("Keep this edit")
  })

  it("supports roving focus with horizontal tab keyboard controls", async () => {
    render(() => <V2ContextRightPane />)

    const [filesTab, tasksTab] = screen.getAllByRole("tab")
    expect(filesTab).toHaveAttribute("tabindex", "-1")
    expect(tasksTab).toHaveAttribute("tabindex", "0")
    tasksTab.focus()

    await fireEvent.keyDown(tasksTab, { key: "ArrowRight" })
    expect(rightPaneTab()).toBe("files")
    expect(filesTab).toHaveFocus()
    expect(filesTab).toHaveAttribute("tabindex", "0")

    await fireEvent.keyDown(filesTab, { key: "End" })
    expect(rightPaneTab()).toBe("agent-tasks")
    expect(tasksTab).toHaveFocus()

    await fireEvent.keyDown(tasksTab, { key: "Home" })
    expect(rightPaneTab()).toBe("files")
    expect(filesTab).toHaveFocus()

    await fireEvent.keyDown(filesTab, { key: "ArrowLeft" })
    expect(rightPaneTab()).toBe("agent-tasks")
    expect(tasksTab).toHaveFocus()
  })
})
