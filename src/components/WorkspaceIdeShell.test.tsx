/// <reference lib="dom" />
import { fireEvent, render, screen } from "@solidjs/testing-library"
import type { JSX } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  activeThreadId: null as string | null,
  sessions: [] as Array<{ id: string; title: string }>,
  setActiveThreadId: vi.fn(),
  setEditingSession: vi.fn(),
  streamingAssistant: null as unknown,
  track: vi.fn(),
}))

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return {
    Briefcase: Icon,
    Code2: Icon,
    Command: Icon,
    MessageSquare: Icon,
    Moon: Icon,
    Network: Icon,
    PanelLeftClose: Icon,
    PanelLeftOpen: Icon,
    Search: Icon,
    Settings: Icon,
    ShieldCheck: Icon,
    Sun: Icon,
    Terminal: Icon,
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
  FilesSurface: () => <div>Files surface</div>,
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
    count: () => 0,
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
  requestArtifactViewer: vi.fn(),
  requestArtifactWorkspaceMode: vi.fn(),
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
import { setWorkspacePanel, workspacePanel } from "@/hooks/useWorkspaceMode"

describe("WorkspaceIdeShell settings navigation", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.activeThreadId = null
    mocks.sessions = []
    mocks.streamingAssistant = null
    localStorage.removeItem("workspace-ide-sidebar-collapsed")
    setMainSurface("new-chat")
    setWorkspacePanel("chat")
  })

  it("turns the active settings action into a close button", () => {
    render(() => (
      <WorkspaceIdeShell topBar={<div />} chatFeed={<div>Chat surface</div>} />
    ))

    fireEvent.click(screen.getByRole("button", { name: "Open settings" }))

    expect(mainSurface()).toBe("settings")
    expect(
      screen.getByRole("button", { name: "Close settings" })
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Close settings" }))

    expect(mainSurface()).toBe("new-chat")
    expect(workspacePanel()).toBe("chat")
  })

  it("leaves settings when another workbench panel is selected", () => {
    setWorkspacePanel("files")
    requestSettings()

    render(() => (
      <WorkspaceIdeShell topBar={<div />} chatFeed={<div>Chat surface</div>} />
    ))

    fireEvent.click(screen.getAllByRole("button", { name: "Code" })[0])

    expect(mainSurface()).toBe("new-chat")
    expect(workspacePanel()).toBe("code")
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
