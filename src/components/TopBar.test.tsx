/// <reference lib="dom" />
import { fireEvent, render, screen } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"

const mainSession = {
  id: "main",
  type: "chat" as const,
  title: "Main Agent",
  status: "active",
  pinned: false,
  metadata: {
    allowed_tools: ["composio__googledrive__find_file"],
  },
  createdAt: "2026-09-03T12:00:00.000Z",
  updatedAt: "2026-09-03T12:00:00.000Z",
}

const mockSetEditingSession = vi.fn()
const mockOpenEditor = vi.fn()
const mockTrack = vi.fn()
const mockReturnFromSettings = vi.fn()
const mockSurface = vi.hoisted(() => ({ current: "chat" }))
const mockViewport = vi.hoisted(() => ({ widescreen: true }))

vi.mock("@tanstack/solid-hotkeys", () => ({
  createHotkey: vi.fn(),
}))

vi.mock("@/components/QuickSearch", () => ({
  default: () => null,
}))

vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: () => () => mockViewport.widescreen,
}))

vi.mock("@/hooks/useSettingsSidebar", () => ({
  useSettingsSidebar: () => ({ setMobileDrawerOpen: vi.fn() }),
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: () => null,
    setActiveThreadId: vi.fn(),
    sessions: () => [mainSession],
    setEditingSession: mockSetEditingSession,
  }),
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  isHomeVisible: () => false,
  mainSurface: () => mockSurface.current,
  requestFiles: vi.fn(),
  requestNewChat: vi.fn(),
  requestSettings: vi.fn(),
  returnFromFiles: vi.fn(),
  returnFromSettings: mockReturnFromSettings,
  settingsSurfaceTab: () => "general",
}))

vi.mock("@/hooks/useArtifactViewer", () => ({
  requestArtifactWorkspaceMode: vi.fn(),
  setRightSidebarOpen: vi.fn(),
}))

vi.mock("@/hooks/useFilesSurfaceSelection", () => ({
  filesSurfaceSelection: () => ({ kind: "" }),
  filesSurfaceSelectionTitle: () => "",
  filesSurfaceWorkspaceId: () => null,
  setFilesSurfaceWorkspaceId: vi.fn(),
}))

vi.mock("@/hooks/useModal", () => ({
  ModalId: {
    keyboardShortcuts: "keyboardShortcuts",
    newThread: "newThread",
    settings: "settings",
  },
  useModal: () => ({
    createOpenHandler: (id: string) =>
      id === "newThread" ? mockOpenEditor : vi.fn(),
  }),
}))

vi.mock("@/lib/analytics", () => ({
  track: (...args: Parameters<typeof mockTrack>) => mockTrack(...args),
}))

vi.mock("@/lib/keyboardShortcuts", () => ({
  registerableKeyboardShortcut: (name: string) => name,
}))

vi.mock("@/lib/scroll-preservation", () => ({
  withScrollPreservationSync: (callback: () => void) => callback(),
}))

import TopBar from "@/components/TopBar"

describe("TopBar Main Agent settings", () => {
  beforeEach(() => {
    mockSetEditingSession.mockClear()
    mockOpenEditor.mockClear()
    mockTrack.mockClear()
    mockReturnFromSettings.mockClear()
    mockSurface.current = "chat"
    mockViewport.widescreen = true
  })

  it("opens the shared agent editor for the persisted Main Agent session", () => {
    render(() => <TopBar />)

    fireEvent.click(screen.getByRole("button", { name: "Edit agent" }))

    expect(mockSetEditingSession).toHaveBeenCalledWith(mainSession)
    expect(mockOpenEditor).toHaveBeenCalledOnce()
    expect(mockTrack).toHaveBeenCalledWith("threads", {
      action: "open_edit",
      context: "main",
      entry: "topbar",
    })
  })

  it.each([true, false])(
    "shows a visible Settings back button on widescreen=%s",
    (widescreen) => {
      mockSurface.current = "settings"
      mockViewport.widescreen = widescreen
      render(() => <TopBar />)

      const back = screen.getByRole("button", {
        name: "Back to previous screen",
      })
      expect(back.textContent).toContain("Back")
      fireEvent.click(back)

      expect(mockReturnFromSettings).toHaveBeenCalledOnce()
      expect(mockTrack).toHaveBeenCalledWith("settings", {
        action: "close",
        context: "surface",
        entry: "topbar_back",
      })
    }
  )

  it("does not show a Settings back button in chat", () => {
    render(() => <TopBar />)
    expect(
      screen.queryByRole("button", { name: "Back to previous screen" })
    ).toBeNull()
  })
})
