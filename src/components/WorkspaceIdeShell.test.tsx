/// <reference lib="dom" />
import { fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal, type JSX, Show } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  activeThreadId: null as string | null,
  sessions: [] as Array<{ id: string; title: string }>,
  setActiveThreadId: vi.fn(),
  setEditingSession: vi.fn(),
  streamingAssistant: null as unknown,
  track: vi.fn(),
  requestedArtifactId: null as string | null,
  requestedArtifactAgentId: null as string | null,
  requestedArtifactWorkspaceMode: null as "artifacts" | "bookmarks" | null,
  runningJobCount: 0,
  runningJobCountSignal: null as null | (() => number),
  setRunningJobCount: null as null | ((count: number) => void),
}))

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return {
    Briefcase: Icon,
    Check: Icon,
    Code2: Icon,
    ListFilter: Icon,
    Maximize2: Icon,
    MessageSquare: Icon,
    Minimize2: Icon,
    Moon: Icon,
    Network: Icon,
    PanelLeftClose: Icon,
    PanelLeftOpen: Icon,
    Plus: Icon,
    Search: Icon,
    Settings: Icon,
    ShieldCheck: Icon,
    Sparkles: Icon,
    Sun: Icon,
    Timer: Icon,
    X: Icon,
  }
})

vi.mock("@tanstack/solid-hotkeys", () => ({
  createHotkey: vi.fn(),
}))

vi.mock("@/components/code-workspace/CodeWorkspaceSurface", () => ({
  CodeWorkspaceSurface: () => <div>Code surface</div>,
}))

vi.mock("@/components/files/FilesSurface", () => ({
  FilesSurface: (props: {
    browserPanePortalEnabled?: boolean
    browserPanePortalTargetId?: string
    showSourceFilterTabs?: boolean
    browserPaneEnabled?: boolean
    sidebarBrowserOnly?: boolean
    viewerExpanded?: boolean
    onToggleViewerExpanded?: () => void
  }) => (
    <div
      data-testid="files-surface"
      data-portal-enabled={props.browserPanePortalEnabled ? "true" : "false"}
      data-portal-target={props.browserPanePortalTargetId ?? ""}
      data-browser-pane-enabled={
        props.browserPaneEnabled === false ? "false" : "true"
      }
      data-sidebar-browser-only={props.sidebarBrowserOnly ? "true" : "false"}
      data-viewer-expanded={props.viewerExpanded ? "true" : "false"}
    >
      Files surface
      <Show when={props.onToggleViewerExpanded}>
        <button type="button" onClick={props.onToggleViewerExpanded}>
          {props.viewerExpanded ? "Exit full screen" : "Full screen"}
        </button>
      </Show>
    </div>
  ),
}))

vi.mock("@/components/MemoriesSurface", () => ({
  default: () => <div>Memories surface</div>,
}))

vi.mock("@/components/modals/skeletons/SettingsSkeleton", () => ({
  default: () => <div>Loading settings</div>,
}))

vi.mock("@/components/QuickSearch", () => ({
  default: () => null,
}))

vi.mock("@/components/theme-provider", () => ({
  useTheme: () => ({
    effectiveTheme: () => "dark",
    setTheme: vi.fn(),
  }),
}))

vi.mock("@/components/threads/ThreadSidebarContent", () => ({
  ThreadSidebarContent: (props: { compact?: boolean }) => (
    <div
      data-testid="thread-sidebar"
      data-compact={props.compact ? "true" : "false"}
    >
      Thread sidebar
    </div>
  ),
}))

vi.mock("@/hooks/useAgentArtifacts", () => ({
  useAgentArtifactCount: () => ({
    data: 0,
  }),
}))

vi.mock("@/hooks/useAgentJobs", () => ({
  useRunningJobCount: () => ({
    count: () => mocks.runningJobCountSignal?.() ?? mocks.runningJobCount,
    isLoading: () => false,
  }),
}))

vi.mock("@/hooks/useConversationHistory", () => ({
  useConversationHistory: () => ({
    streamingAssistant: () => mocks.streamingAssistant,
  }),
}))

vi.mock("@/hooks/useMemoryCount", () => ({
  useMemoryCount: () => ({
    count: 0,
  }),
}))

vi.mock("@/hooks/useModal", () => ({
  ModalId: { artifacts: "artifacts", settings: "settings" },
  useModal: () => ({
    getModalState: vi.fn(() => null),
    createCloseHandler: vi.fn(() => vi.fn()),
  }),
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: () => mocks.activeThreadId,
    setActiveThreadId: mocks.setActiveThreadId,
    setEditingSession: mocks.setEditingSession,
    sessions: () => mocks.sessions,
  }),
}))

vi.mock("@/hooks/useArtifactViewer", () => ({
  clearArtifactViewerRequest: vi.fn(() => {
    mocks.requestedArtifactId = null
    mocks.requestedArtifactAgentId = null
  }),
  requestArtifactViewer: vi.fn(
    (artifactId?: string | null, agentId?: string | null) => {
      mocks.requestedArtifactId = artifactId?.trim() || null
      mocks.requestedArtifactAgentId = agentId?.trim() || null
    }
  ),
  requestArtifactWorkspaceMode: vi.fn(
    (mode: "artifacts" | "bookmarks" | null) => {
      mocks.requestedArtifactWorkspaceMode = mode
    }
  ),
  selectedArtifactViewerId: () => mocks.requestedArtifactId,
  selectedArtifactViewerAgentId: () => mocks.requestedArtifactAgentId,
}))

vi.mock("@/lib/analytics", () => ({
  track: (...args: Parameters<typeof mocks.track>) => mocks.track(...args),
}))

vi.mock("@/lib/LazyShow", () => ({
  LazyShow: (props: {
    children: (component: () => JSX.Element) => JSX.Element
  }) => props.children(() => <div>Settings surface</div>),
}))

import { WorkspaceIdeShell } from "@/components/WorkspaceIdeShell"
import {
  mainSurface,
  requestSettings,
  setMainSurface,
} from "@/hooks/useHomeScreen"
import {
  filesSurfaceSelection,
  setFilesSurfaceSelection,
} from "@/hooks/useFilesSurfaceSelection"
import { setWorkspacePanel, workspacePanel } from "@/hooks/useWorkspaceMode"

describe("WorkspaceIdeShell settings navigation", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.activeThreadId = null
    mocks.sessions = []
    mocks.streamingAssistant = null
    mocks.requestedArtifactId = null
    mocks.requestedArtifactAgentId = null
    mocks.requestedArtifactWorkspaceMode = null
    mocks.runningJobCount = 0
    const [runningJobCount, setRunningJobCount] = createSignal(0)
    mocks.runningJobCountSignal = runningJobCount
    mocks.setRunningJobCount = setRunningJobCount
    setFilesSurfaceSelection({
      title: "",
      kind: "",
      artifactId: null,
      agentId: null,
    })
    localStorage.removeItem("workspace-ide-sidebar-collapsed")
    localStorage.removeItem("workspace-ide-side-surface-width")
    setMainSurface("new-chat")
    setWorkspacePanel("chat")
  })

  it("opens settings as a surface tab instead of taking over the workbench", () => {
    render(() => (
      <WorkspaceIdeShell topBar={<div />} chatFeed={<div>Chat surface</div>} />
    ))

    fireEvent.click(
      screen.getByRole("button", { name: "Open profile and settings" })
    )

    expect(mainSurface()).toBe("new-chat")
    expect(screen.getByText("Chat surface")).toBeInTheDocument()
    expect(screen.getByTestId("settings-side-surface")).toBeInTheDocument()
    expect(screen.getByRole("tab", { name: "Settings" })).toHaveAttribute(
      "aria-selected",
      "true"
    )
    expect(screen.getByText("Settings surface")).toBeInTheDocument()
    expect(
      screen.getAllByRole("button", { name: "Close Settings tab" }).at(-1)
    ).toBeInTheDocument()

    fireEvent.click(
      screen.getAllByRole("button", { name: "Close Settings tab" }).at(-1)!
    )

    expect(mainSurface()).toBe("new-chat")
    expect(workspacePanel()).toBe("chat")
    expect(screen.queryByTestId("settings-side-surface")).toBeNull()
    expect(screen.getByText("Chat surface")).toBeInTheDocument()
  })

  it("routes legacy settings requests into a surface tab", () => {
    setWorkspacePanel("files")
    requestSettings()

    render(() => (
      <WorkspaceIdeShell topBar={<div />} chatFeed={<div>Chat surface</div>} />
    ))

    expect(mainSurface()).toBe("new-chat")
    expect(screen.getByTestId("settings-side-surface")).toBeInTheDocument()
    expect(screen.getByText("Settings surface")).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Files" }))

    expect(mainSurface()).toBe("new-chat")
    expect(workspacePanel()).toBe("files")
    expect(screen.getByRole("tab", { name: "Settings" })).toBeInTheDocument()
    expect(screen.queryByRole("tab", { name: "Files" })).toBeNull()
    expect(screen.getByTestId("workspace-files-sidebar")).toBeInTheDocument()
  })

  it("resizes side surfaces by dragging the surface edge", () => {
    render(() => (
      <WorkspaceIdeShell topBar={<div />} chatFeed={<div>Chat surface</div>} />
    ))

    fireEvent.click(
      screen.getByRole("button", { name: "Open profile and settings" })
    )

    const surface = screen.getByTestId("settings-side-surface")
    const handle = screen.getByRole("separator", { name: "Resize surface" })

    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 1800,
    })
    const pointerDown = new Event("pointerdown", {
      bubbles: true,
    }) as PointerEvent
    Object.defineProperties(pointerDown, {
      clientX: { value: 800 },
      pointerId: { value: 1 },
    })
    handle.dispatchEvent(pointerDown)

    const pointerMove = new Event("pointermove") as PointerEvent
    Object.defineProperties(pointerMove, {
      clientX: { value: 680 },
      pointerId: { value: 1 },
    })
    window.dispatchEvent(pointerMove)

    const pointerUp = new Event("pointerup") as PointerEvent
    Object.defineProperty(pointerUp, "pointerId", { value: 1 })
    window.dispatchEvent(pointerUp)

    expect(surface).toHaveStyle({
      "--workspace-side-surface-width": "540px",
    })
    expect(localStorage.getItem("workspace-ide-side-surface-width")).toBe("540")
  })

  it("clamps side surface resizing so the chat column keeps room", () => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 1600,
    })

    render(() => (
      <WorkspaceIdeShell topBar={<div />} chatFeed={<div>Chat surface</div>} />
    ))

    fireEvent.click(
      screen.getByRole("button", { name: "Open profile and settings" })
    )

    const surface = screen.getByTestId("settings-side-surface")
    const handle = screen.getByRole("separator", { name: "Resize surface" })
    const pointerDown = new Event("pointerdown", {
      bubbles: true,
    }) as PointerEvent
    Object.defineProperties(pointerDown, {
      clientX: { value: 1000 },
      pointerId: { value: 1 },
    })
    handle.dispatchEvent(pointerDown)

    const pointerMove = new Event("pointermove") as PointerEvent
    Object.defineProperties(pointerMove, {
      clientX: { value: 100 },
      pointerId: { value: 1 },
    })
    window.dispatchEvent(pointerMove)

    const pointerUp = new Event("pointerup") as PointerEvent
    Object.defineProperty(pointerUp, "pointerId", { value: 1 })
    window.dispatchEvent(pointerUp)

    expect(surface).toHaveStyle({
      "--workspace-side-surface-width": "700px",
    })
    expect(localStorage.getItem("workspace-ide-side-surface-width")).toBe("700")
  })

  it("adjusts side surface width when the sidebar collapses and expands", () => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 1600,
    })

    render(() => (
      <WorkspaceIdeShell topBar={<div />} chatFeed={<div>Chat surface</div>} />
    ))

    fireEvent.click(
      screen.getByRole("button", { name: "Open profile and settings" })
    )

    const surface = screen.getByTestId("settings-side-surface")
    const handle = screen.getByRole("separator", { name: "Resize surface" })
    const pointerDown = new Event("pointerdown", {
      bubbles: true,
    }) as PointerEvent
    Object.defineProperties(pointerDown, {
      clientX: { value: 800 },
      pointerId: { value: 1 },
    })
    handle.dispatchEvent(pointerDown)

    const pointerMove = new Event("pointermove") as PointerEvent
    Object.defineProperties(pointerMove, {
      clientX: { value: 680 },
      pointerId: { value: 1 },
    })
    window.dispatchEvent(pointerMove)

    const pointerUp = new Event("pointerup") as PointerEvent
    Object.defineProperty(pointerUp, "pointerId", { value: 1 })
    window.dispatchEvent(pointerUp)

    expect(surface).toHaveStyle({
      "--workspace-side-surface-width": "540px",
    })

    fireEvent.click(
      screen.getByRole("button", { name: "Collapse agents sidebar" })
    )

    expect(surface).toHaveStyle({
      "--workspace-side-surface-width": "780px",
    })

    fireEvent.click(
      screen.getByRole("button", { name: "Expand agents sidebar" })
    )

    expect(surface).toHaveStyle({
      "--workspace-side-surface-width": "540px",
    })
  })

  it("turns the sidebar into the files browser without opening an empty Files tab", () => {
    render(() => (
      <WorkspaceIdeShell topBar={<div />} chatFeed={<div>Chat surface</div>} />
    ))

    fireEvent.click(screen.getByRole("button", { name: "Files" }))

    expect(screen.getByTestId("workspace-files-sidebar")).toBeInTheDocument()
    expect(screen.queryByTestId("thread-sidebar")).toBeNull()
    expect(screen.getByText("Chat surface")).toBeInTheDocument()
    expect(screen.queryByTestId("files-side-surface")).toBeNull()
    expect(screen.queryByRole("tab", { name: "Files" })).toBeNull()
    expect(screen.getByTestId("files-surface")).toHaveAttribute(
      "data-sidebar-browser-only",
      "true"
    )
    expect(screen.getByTestId("files-surface")).toHaveAttribute(
      "data-browser-pane-enabled",
      "true"
    )
    expect(
      screen.queryByRole("button", { name: "Hide file browser" })
    ).toBeNull()
  })

  it("does not render the Files sidebar provider while the sidebar is collapsed", () => {
    render(() => (
      <WorkspaceIdeShell topBar={<div />} chatFeed={<div>Chat surface</div>} />
    ))

    fireEvent.click(screen.getByRole("button", { name: "Files" }))

    expect(screen.getByTestId("workspace-files-sidebar")).toBeInTheDocument()
    expect(screen.getByTestId("files-surface")).toHaveAttribute(
      "data-sidebar-browser-only",
      "true"
    )

    fireEvent.click(
      screen.getByRole("button", { name: "Collapse agents sidebar" })
    )

    expect(screen.queryByTestId("workspace-files-sidebar")).toBeNull()
    expect(screen.queryByTestId("files-surface")).toBeNull()
    expect(workspacePanel()).toBe("files")
    expect(screen.getByText("Chat surface")).toBeInTheDocument()

    fireEvent.click(
      screen.getByRole("button", { name: "Expand agents sidebar" })
    )

    expect(screen.getByTestId("workspace-files-sidebar")).toBeInTheDocument()
    expect(screen.getByTestId("files-surface")).toHaveAttribute(
      "data-sidebar-browser-only",
      "true"
    )
  })

  it("keeps the files browser wired into the sidebar while another surface tab is active", () => {
    render(() => (
      <WorkspaceIdeShell topBar={<div />} chatFeed={<div>Chat surface</div>} />
    ))

    fireEvent.click(screen.getByRole("button", { name: "Files" }))
    fireEvent.click(
      screen.getByRole("button", { name: "Open profile and settings" })
    )

    expect(workspacePanel()).toBe("files")
    expect(screen.getByTestId("workspace-files-sidebar")).toBeInTheDocument()
    expect(screen.getByTestId("settings-side-surface")).toBeInTheDocument()
    expect(screen.getByRole("tab", { name: "Settings" })).toHaveAttribute(
      "aria-selected",
      "true"
    )
    expect(screen.getByTestId("files-surface")).toHaveAttribute(
      "data-sidebar-browser-only",
      "true"
    )
    expect(screen.getByTestId("files-surface")).toHaveAttribute(
      "data-browser-pane-enabled",
      "true"
    )
  })

  it("keeps an opened file tab across sidebar tab changes until the surface is closed", async () => {
    render(() => (
      <WorkspaceIdeShell topBar={<div />} chatFeed={<div>Chat surface</div>} />
    ))

    fireEvent.click(screen.getByRole("button", { name: "Files" }))
    setFilesSurfaceSelection({
      title: "Project Brief.md",
      kind: "Document",
      artifactId: "project-brief",
      agentId: "main",
    })
    await vi.waitFor(() => {
      expect(
        screen.getByRole("tab", { name: "Project Brief.md" })
      ).toHaveAttribute("aria-selected", "true")
    })
    expect(screen.getAllByTestId("files-surface")).toHaveLength(2)
    expect(
      screen
        .getAllByTestId("files-surface")
        .some(
          (surface) =>
            surface.dataset.browserPaneEnabled === "true" &&
            surface.dataset.sidebarBrowserOnly === "true"
        )
    ).toBe(true)
    expect(
      screen
        .getAllByTestId("files-surface")
        .some((surface) => surface.dataset.browserPaneEnabled === "false")
    ).toBe(true)

    fireEvent.click(screen.getByRole("button", { name: "Chats" }))

    expect(workspacePanel()).toBe("chat")
    expect(screen.getByTestId("thread-sidebar")).toBeInTheDocument()
    expect(screen.getByTestId("files-side-surface")).toBeInTheDocument()
    expect(screen.getByTestId("files-surface")).toHaveAttribute(
      "data-browser-pane-enabled",
      "false"
    )
    expect(screen.getByText("Chat surface")).toBeInTheDocument()

    fireEvent.click(
      screen.getByRole("button", { name: "Close Project Brief.md tab" })
    )
    await vi.waitFor(() => {
      expect(screen.queryByTestId("files-side-surface")).toBeNull()
    })
    expect(screen.queryByRole("tab", { name: "Project Brief.md" })).toBeNull()
    expect(screen.getByText("Chat surface")).toBeInTheDocument()
  })

  it("closes the only open file surface while the Files sidebar stays selected", async () => {
    render(() => (
      <WorkspaceIdeShell topBar={<div />} chatFeed={<div>Chat surface</div>} />
    ))

    fireEvent.click(screen.getByRole("button", { name: "Files" }))
    setFilesSurfaceSelection({
      title: "Solo File.md",
      kind: "Document",
      artifactId: "solo-file",
      agentId: "main",
    })
    await vi.waitFor(() => {
      expect(screen.getByRole("tab", { name: "Solo File.md" })).toHaveAttribute(
        "aria-selected",
        "true"
      )
    })

    fireEvent.click(
      screen.getByRole("button", { name: "Close Solo File.md tab" })
    )
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(screen.queryByTestId("files-side-surface")).toBeNull()
    expect(screen.queryByRole("tab", { name: "Solo File.md" })).toBeNull()
    expect(mocks.requestedArtifactWorkspaceMode).toBe("artifacts")
    expect(filesSurfaceSelection().artifactId).toBeNull()
    expect(workspacePanel()).toBe("files")
    expect(screen.getByTestId("workspace-files-sidebar")).toBeInTheDocument()
    expect(screen.getByText("Chat surface")).toBeInTheDocument()
  })

  it("keeps the Files sidebar selected when background jobs start while a file is open", async () => {
    render(() => (
      <WorkspaceIdeShell topBar={<div />} chatFeed={<div>Chat surface</div>} />
    ))

    fireEvent.click(screen.getByRole("button", { name: "Files" }))
    setFilesSurfaceSelection({
      title: "Job Notes.md",
      kind: "Document",
      artifactId: "job-notes",
      agentId: "main",
    })
    await vi.waitFor(() => {
      expect(screen.getByRole("tab", { name: "Job Notes.md" })).toHaveAttribute(
        "aria-selected",
        "true"
      )
    })

    mocks.setRunningJobCount?.(1)

    expect(workspacePanel()).toBe("files")
    expect(screen.getByTestId("workspace-files-sidebar")).toBeInTheDocument()

    fireEvent.click(
      screen.getByRole("button", { name: "Close Job Notes.md tab" })
    )

    expect(workspacePanel()).toBe("files")
    expect(screen.getByTestId("workspace-files-sidebar")).toBeInTheDocument()
    expect(screen.queryByRole("tab", { name: "Job Notes.md" })).toBeNull()
  })

  it("expands an opened Files viewer instead of hiding the file browser", async () => {
    render(() => (
      <WorkspaceIdeShell topBar={<div />} chatFeed={<div>Chat surface</div>} />
    ))

    fireEvent.click(screen.getByRole("button", { name: "Files" }))
    setFilesSurfaceSelection({
      title: "Design Notes.md",
      kind: "Document",
      artifactId: "design-notes",
      agentId: "main",
    })
    await vi.waitFor(() => {
      expect(
        screen.getByRole("tab", { name: "Design Notes.md" })
      ).toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole("button", { name: "Full screen" }))

    expect(screen.queryByText("Chat surface")).toBeNull()
    expect(screen.getByTestId("workspace-files-sidebar")).toBeInTheDocument()
    expect(screen.getByTestId("files-side-surface")).toHaveClass(
      "workspace-ide-files-expanded"
    )
    const fileSurfaces = screen.getAllByTestId("files-surface")
    const viewerSurface = fileSurfaces.find(
      (surface) => surface.dataset.browserPaneEnabled === "false"
    )
    const sidebarProvider = fileSurfaces.find(
      (surface) =>
        surface.dataset.browserPaneEnabled === "true" &&
        surface.dataset.sidebarBrowserOnly === "true"
    )
    expect(viewerSurface).toHaveAttribute("data-viewer-expanded", "true")
    expect(sidebarProvider).toHaveAttribute("data-sidebar-browser-only", "true")
    expect(
      screen.getByRole("button", { name: "Exit full screen" })
    ).toBeVisible()

    fireEvent.click(screen.getByRole("button", { name: "Exit full screen" }))
    expect(screen.getByText("Chat surface")).toBeInTheDocument()
  })

  it("keeps For You open across sidebar tab changes until the surface is closed", () => {
    render(() => (
      <WorkspaceIdeShell topBar={<div />} chatFeed={<div>Chat surface</div>} />
    ))

    fireEvent.click(screen.getByRole("button", { name: "For You" }))

    // The chat center stays mounted; For You opens beside it.
    expect(screen.getByText("Memories surface")).toBeInTheDocument()
    expect(screen.getByText("Chat surface")).toBeInTheDocument()
    expect(screen.getByTestId("foryou-surface")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Close For You tab" })
    ).toBeVisible()
    expect(workspacePanel()).toBe("memories")

    // Re-selecting For You only navigates the sidebar; it does not close.
    fireEvent.click(screen.getByRole("button", { name: "For You" }))
    expect(screen.getByText("Memories surface")).toBeInTheDocument()
    expect(screen.getByText("Chat surface")).toBeInTheDocument()
    expect(workspacePanel()).toBe("memories")

    fireEvent.click(screen.getByRole("button", { name: "Chats" }))
    expect(screen.getByText("Memories surface")).toBeInTheDocument()
    expect(screen.getByText("Chat surface")).toBeInTheDocument()
    expect(workspacePanel()).toBe("chat")

    fireEvent.click(screen.getByRole("button", { name: "Close For You tab" }))
    expect(screen.queryByText("Memories surface")).toBeNull()
    expect(screen.getByText("Chat surface")).toBeInTheDocument()
  })

  it("keeps opened files and For You open as selectable surface tabs", async () => {
    render(() => (
      <WorkspaceIdeShell topBar={<div />} chatFeed={<div>Chat surface</div>} />
    ))

    fireEvent.click(screen.getByRole("button", { name: "Files" }))
    setFilesSurfaceSelection({
      title: "Launch Plan.md",
      kind: "Document",
      artifactId: "launch-plan",
      agentId: "main",
    })
    await vi.waitFor(() => {
      expect(
        screen.getByRole("tab", { name: "Launch Plan.md" })
      ).toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole("button", { name: "For You" }))

    expect(
      screen.getByRole("tab", { name: "Launch Plan.md" })
    ).toBeInTheDocument()
    expect(screen.getByRole("tab", { name: "For You" })).toHaveAttribute(
      "aria-selected",
      "true"
    )
    expect(screen.getByText("Memories surface")).toBeInTheDocument()
    expect(screen.queryByText("Files surface")).toBeNull()

    fireEvent.click(screen.getByRole("tab", { name: "Launch Plan.md" }))

    expect(screen.getByRole("tab", { name: "Launch Plan.md" })).toHaveAttribute(
      "aria-selected",
      "true"
    )
    expect(screen.getByText("Files surface")).toBeInTheDocument()
    expect(screen.queryByText("Memories surface")).toBeNull()

    fireEvent.click(
      screen.getByRole("button", { name: "Close Launch Plan.md tab" })
    )

    expect(screen.queryByRole("tab", { name: "Launch Plan.md" })).toBeNull()
    expect(screen.getByRole("tab", { name: "For You" })).toHaveAttribute(
      "aria-selected",
      "true"
    )
    expect(screen.getByText("Memories surface")).toBeInTheDocument()
  })

  it("opens viewed files as titled tabs and lets them be reordered", async () => {
    mocks.requestedArtifactId = "art-a"
    mocks.requestedArtifactAgentId = "main"
    setMainSurface("files")

    render(() => (
      <WorkspaceIdeShell topBar={<div />} chatFeed={<div>Chat surface</div>} />
    ))

    setFilesSurfaceSelection({
      title: "Zen Pickle.png",
      kind: "Image",
      artifactId: "art-a",
      agentId: "main",
    })
    await vi.waitFor(() => {
      expect(
        screen.getByRole("tab", { name: "Zen Pickle.png" })
      ).toBeInTheDocument()
    })

    mocks.requestedArtifactId = "art-b"
    mocks.requestedArtifactAgentId = "main"
    setMainSurface("files")

    await vi.waitFor(() => {
      expect(screen.getAllByRole("tab")).toHaveLength(2)
    })

    setFilesSurfaceSelection({
      title: "Mandala Background.png",
      kind: "Image",
      artifactId: "art-b",
      agentId: "main",
    })

    await vi.waitFor(() => {
      expect(
        screen.getByRole("tab", { name: "Mandala Background.png" })
      ).toHaveAttribute("aria-selected", "true")
    })

    fireEvent.click(screen.getByRole("tab", { name: "Zen Pickle.png" }))
    expect(mocks.requestedArtifactId).toBe("art-a")

    const dataTransfer = {
      value: "",
      effectAllowed: "",
      dropEffect: "",
      setData(_type: string, value: string) {
        this.value = value
      },
      getData() {
        return this.value
      },
    }
    const mandalaTab = screen.getByRole("tab", {
      name: "Mandala Background.png",
    })
    const pickleTab = screen.getByRole("tab", {
      name: "Zen Pickle.png",
    })

    fireEvent.dragStart(mandalaTab, { dataTransfer })
    fireEvent.dragOver(pickleTab, { dataTransfer })
    fireEvent.drop(pickleTab, { dataTransfer })

    const tabLabels = screen
      .getAllByRole("tab")
      .map((tab) => tab.textContent?.trim())
    expect(tabLabels).toEqual(["Mandala Background.png", "Zen Pickle.png"])
  })

  it("requests the newly selected file in the viewer when another file tab is active", async () => {
    mocks.requestedArtifactId = "art-a"
    mocks.requestedArtifactAgentId = "main"
    setMainSurface("files")

    render(() => (
      <WorkspaceIdeShell topBar={<div />} chatFeed={<div>Chat surface</div>} />
    ))

    setFilesSurfaceSelection({
      title: "Zen Pickle.png",
      kind: "Image",
      artifactId: "art-a",
      agentId: "main",
    })

    await vi.waitFor(() => {
      expect(
        screen.getByRole("tab", { name: "Zen Pickle.png" })
      ).toHaveAttribute("aria-selected", "true")
    })

    setFilesSurfaceSelection({
      title: "Mandala Background.png",
      kind: "Image",
      artifactId: "art-b",
      agentId: "main",
    })

    await vi.waitFor(() => {
      expect(
        screen.getByRole("tab", { name: "Mandala Background.png" })
      ).toHaveAttribute("aria-selected", "true")
    })
    expect(mocks.requestedArtifactId).toBe("art-b")
    expect(mocks.requestedArtifactAgentId).toBe("main")
  })

  it("closes a background file tab by identity without advancing sequentially", async () => {
    mocks.requestedArtifactId = "art-a"
    mocks.requestedArtifactAgentId = "main"
    setMainSurface("files")

    render(() => (
      <WorkspaceIdeShell topBar={<div />} chatFeed={<div>Chat surface</div>} />
    ))

    setFilesSurfaceSelection({
      title: "Alpha.md",
      kind: "Document",
      artifactId: "art-a",
      agentId: "main",
    })
    await vi.waitFor(() => {
      expect(screen.getByRole("tab", { name: "Alpha.md" })).toHaveAttribute(
        "aria-selected",
        "true"
      )
    })

    setFilesSurfaceSelection({
      title: "Beta.md",
      kind: "Document",
      artifactId: "art-b",
      agentId: "main",
    })
    await vi.waitFor(() => {
      expect(screen.getByRole("tab", { name: "Beta.md" })).toHaveAttribute(
        "aria-selected",
        "true"
      )
    })

    setFilesSurfaceSelection({
      title: "Gamma.md",
      kind: "Document",
      artifactId: "art-c",
      agentId: "main",
    })
    await vi.waitFor(() => {
      expect(screen.getByRole("tab", { name: "Gamma.md" })).toHaveAttribute(
        "aria-selected",
        "true"
      )
    })

    fireEvent.click(screen.getByRole("tab", { name: "Alpha.md" }))
    expect(mocks.requestedArtifactId).toBe("art-a")

    fireEvent.click(screen.getByRole("button", { name: "Close Gamma.md tab" }))

    expect(screen.queryByRole("tab", { name: "Gamma.md" })).toBeNull()
    expect(screen.getByRole("tab", { name: "Alpha.md" })).toHaveAttribute(
      "aria-selected",
      "true"
    )
    expect(screen.getByRole("tab", { name: "Beta.md" })).toBeInTheDocument()
    expect(mocks.requestedArtifactId).toBe("art-a")
    expect(filesSurfaceSelection().artifactId).toBe("art-a")
  })

  it("opens a titled viewer tab when a file is selected from the browser", async () => {
    setMainSurface("files")

    render(() => (
      <WorkspaceIdeShell topBar={<div />} chatFeed={<div>Chat surface</div>} />
    ))

    expect(screen.queryByRole("tab", { name: "Files" })).toBeNull()
    expect(screen.queryByTestId("files-side-surface")).toBeNull()
    expect(screen.getByTestId("workspace-files-sidebar")).toBeInTheDocument()

    setFilesSurfaceSelection({
      title: "Browser Selected File.md",
      kind: "Document",
      artifactId: "browser-file-1",
      agentId: "main",
    })

    await vi.waitFor(() => {
      expect(
        screen.getByRole("tab", { name: "Browser Selected File.md" })
      ).toHaveAttribute("aria-selected", "true")
    })
  })

  it("replaces the opening-file placeholder when the viewer publishes the loaded file", async () => {
    mocks.requestedArtifactId = "sneeze-dialogue"
    mocks.requestedArtifactAgentId = "main"
    setMainSurface("files")

    render(() => (
      <WorkspaceIdeShell topBar={<div />} chatFeed={<div>Chat surface</div>} />
    ))

    await vi.waitFor(() => {
      expect(screen.getByRole("tab", { name: "Opening file" })).toHaveAttribute(
        "aria-selected",
        "true"
      )
    })

    setFilesSurfaceSelection({
      title: "docs/sneezing_dialogue.md",
      kind: "Document",
      artifactId: "sneeze-dialogue",
      agentId: "main",
    })

    await vi.waitFor(() => {
      expect(
        screen.getByRole("tab", { name: "docs/sneezing_dialogue.md" })
      ).toHaveAttribute("aria-selected", "true")
    })
    expect(screen.queryByRole("tab", { name: "Opening file" })).toBeNull()

    fireEvent.click(
      screen.getByRole("button", {
        name: "Close docs/sneezing_dialogue.md tab",
      })
    )

    setFilesSurfaceSelection({
      title: "docs/sneezing_dialogue.md",
      kind: "Document",
      artifactId: "sneeze-dialogue",
      agentId: "main",
    })

    expect(screen.queryByRole("tab", { name: "Opening file" })).toBeNull()
    expect(
      screen.queryByRole("tab", { name: "docs/sneezing_dialogue.md" })
    ).toBeNull()

    setFilesSurfaceSelection({
      title: "",
      kind: "Document",
      artifactId: "sneeze-dialogue",
      agentId: "main",
    })

    expect(screen.queryByRole("tab", { name: "Opening file" })).toBeNull()
    expect(
      screen.queryByRole("tab", { name: "docs/sneezing_dialogue.md" })
    ).toBeNull()

    setFilesSurfaceSelection({
      title: "",
      kind: "",
      artifactId: null,
      agentId: null,
    })

    setFilesSurfaceSelection({
      title: "docs/sneezing_dialogue.md",
      kind: "Document",
      artifactId: "sneeze-dialogue",
      agentId: "main",
    })

    await vi.waitFor(() => {
      expect(
        screen.getByRole("tab", { name: "docs/sneezing_dialogue.md" })
      ).toHaveAttribute("aria-selected", "true")
    })
  })

  it("expands For You to full screen and back from its header button", () => {
    render(() => (
      <WorkspaceIdeShell topBar={<div />} chatFeed={<div>Chat surface</div>} />
    ))

    fireEvent.click(screen.getByRole("button", { name: "For You" }))
    expect(screen.getByText("Chat surface")).toBeInTheDocument()

    // Expand: For You takes the whole workbench, chat column hides.
    fireEvent.click(screen.getByRole("button", { name: "Full screen" }))
    expect(screen.getByText("Memories surface")).toBeInTheDocument()
    expect(screen.queryByText("Chat surface")).toBeNull()

    // Collapse: back to side-by-side.
    fireEvent.click(screen.getByRole("button", { name: "Exit full screen" }))
    expect(screen.getByText("Chat surface")).toBeInTheDocument()
    expect(screen.getByText("Memories surface")).toBeInTheDocument()

    // Changing sidebar tabs leaves the surface open and expanded.
    fireEvent.click(screen.getByRole("button", { name: "Full screen" }))
    fireEvent.click(screen.getByRole("button", { name: "Chats" }))
    expect(screen.queryByText("Chat surface")).toBeNull()
    expect(screen.getByText("Memories surface")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Exit full screen" })
    ).toBeInTheDocument()
  })

  it("shows exactly the three canonical dock destinations", () => {
    render(() => (
      <WorkspaceIdeShell topBar={<div />} chatFeed={<div>Chat surface</div>} />
    ))

    expect(screen.getByRole("button", { name: "Chats" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Files" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "For You" })).toBeInTheDocument()
    // Code is a contextual surface Ditto opens, never a dock tab.
    expect(screen.queryByRole("button", { name: "Code" })).toBeNull()
    expect(screen.queryByText("Workspaces")).toBeNull()
  })

  it("routes legacy agent task requests to the code workbench", () => {
    setMainSurface("agent-tasks")

    render(() => (
      <WorkspaceIdeShell topBar={<div />} chatFeed={<div>Chat surface</div>} />
    ))

    expect(workspacePanel()).toBe("code")
    expect(screen.queryByRole("button", { name: "Tasks" })).toBeNull()
    expect(screen.getByText("Code surface")).toBeInTheDocument()
  })

  it("collapses the agents sidebar into a compact rail from the header", () => {
    render(() => (
      <WorkspaceIdeShell topBar={<div />} chatFeed={<div>Chat surface</div>} />
    ))

    const collapseButton = screen.getByRole("button", {
      name: "Collapse agents sidebar",
    })

    const sidebar = screen.getByLabelText("Agents and chats")
    expect(sidebar).not.toHaveAttribute("hidden")
    expect(screen.getByTestId("thread-sidebar")).toHaveAttribute(
      "data-compact",
      "false"
    )

    fireEvent.click(collapseButton)

    expect(sidebar).not.toHaveAttribute("hidden")
    expect(screen.getByTestId("thread-sidebar")).toHaveAttribute(
      "data-compact",
      "true"
    )
    expect(
      screen.getByRole("button", { name: "Expand agents sidebar" })
    ).toHaveAttribute("aria-expanded", "false")

    fireEvent.click(
      screen.getByRole("button", { name: "Expand agents sidebar" })
    )

    expect(sidebar).not.toHaveAttribute("hidden")
    expect(screen.getByTestId("thread-sidebar")).toHaveAttribute(
      "data-compact",
      "false"
    )
  })
})
