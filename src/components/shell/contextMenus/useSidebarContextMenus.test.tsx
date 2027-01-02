import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ChatAgent } from "@/api/chatAgents"
import type { Session } from "@/api/sessions"
import { ContextMenuProvider } from "@/components/ui/context-menu"
import { AppTranslationProvider } from "@/i18n"
import {
  closeCustomizeAgentModal,
  customizeAgentTarget,
} from "@/components/agents/customizeAgentModalState"
import {
  agentActionTarget,
  closeAgentActionModal,
} from "@/components/agents/agentActionModalState"
import {
  closeMoveAgentModal,
  moveAgentTarget,
} from "@/components/agents/moveAgentModalState"
import { useSidebarContextMenus } from "./useSidebarContextMenus"

const markAllSidebarRead = vi.fn(async () => ({
  scope: "provider",
  provider: "slack",
  agentId: "",
  markedChats: 2,
  markedMessages: 5,
  readAt: "2026-11-24T12:00:00Z",
}))
const markSidebarThreadRead = vi.fn(async () => true)
const updateThread = vi.fn(async () => {})
let pinWriteSeq = 0
let captureScopeReturnsUndefined = false
const openSettings = vi.fn()
const openMemories = vi.fn()
const openArchive = vi.fn()
const openNewChat = vi.fn()
const copyTextToClipboard = vi.fn(async (_text: string) => true)
const setConnectorThreadMemorySaving = vi.fn(
  async (_sessionId: string, _enabled: boolean, _principal: unknown) => ({
    ok: { memorySaving: false, catchUpQueued: false },
    err: null,
  })
)

const setConnectorThreadNotificationChannel = vi.fn(
  async (_sessionId: string, enabled: boolean, _principal: unknown) => ({
    ok: { notificationChannel: enabled },
    err: null,
  })
)
const patchThread = vi.fn()

vi.mock("@/hooks/useThreads", () => ({
  isSupersededPinError: () => false,
  useThreads: () => ({
    unreadCount: () => 12,
    activeThreadId: () => null,
    setActiveThreadId: vi.fn(),
    isThreadUnread: (session: Session) => Boolean(session.unread),
    markSidebarThreadRead,
    markAllSidebarRead,
    updateThread,
    pinWriteSequence: () => pinWriteSeq,
    registerThreadMetadata: vi.fn(),
    setEditingSession: vi.fn(),
    captureThreadWriteScope: () =>
      captureScopeReturnsUndefined
        ? undefined
        : {
            uid: "u1",
            kgID: "",
            inScope: () => true,
            patch: patchThread,
          },
  }),
}))

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openSettings,
    openMemories,
    openArchive,
    openNewChat,
  }),
}))

vi.mock("@/hooks/useModal", () => ({
  ModalId: { newThread: "newThread" },
  useModal: () => ({
    createOpenHandler: () => vi.fn(),
  }),
}))

vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({
    showConfirmationDialog: vi.fn(),
  }),
}))

vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => () => false,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))

let canWriteSpace = true
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
  useActiveGraphState: () => () => ({
    alias: "main",
    kgID: "",
    status: "main",
    label: "Personal Space",
    canWrite: canWriteSpace,
    ready: true,
  }),
}))

vi.mock("@/lib/clipboard", () => ({
  copyTextToClipboard: (text: string) => copyTextToClipboard(text),
}))

vi.mock("@/api/connectors", () => ({
  setConnectorThreadMemorySaving: (
    sessionId: string,
    enabled: boolean,
    principal: unknown
  ) => setConnectorThreadMemorySaving(sessionId, enabled, principal),
  setConnectorThreadNotificationChannel: (
    sessionId: string,
    enabled: boolean,
    principal: unknown
  ) => setConnectorThreadNotificationChannel(sessionId, enabled, principal),
}))

vi.mock("@/lib/toast", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    dismiss: vi.fn(),
  },
}))

const sampleMainAgent: ChatAgent = {
  id: "main",
  kind: "main",
  name: "Charles",
  mainThreadId: "main",
  kgId: "",
  status: "active",
  pinned: false,
  threadCount: 1,
  lastActivityAt: new Date("2026-11-24T10:00:00Z"),
  metadata: { avatar: { color: "coral", shape: "ears" } },
  connections: [],
}

const sampleAgent: ChatAgent = {
  id: "agent-alpha",
  kind: "chat",
  name: "Research Bot",
  mainThreadId: "thread-alpha-main",
  kgId: "",
  status: "active",
  pinned: false,
  threadCount: 3,
  lastActivityAt: new Date("2026-11-24T10:00:00Z"),
  metadata: {},
  connections: [],
  unreadChats: 1,
  unreadMessages: 3,
}

const sampleConnectorSession: Session = {
  id: "slack-general",
  type: "external",
  title: "#general",
  status: "active",
  pinned: false,
  metadata: { provider: "slack" },
  createdAt: "2026-11-24T09:00:00Z",
  updatedAt: "2026-11-24T10:00:00Z",
  unread: true,
  unreadMessages: 4,
  readToken: "tok-1",
  memorySaving: true,
}

function openMemoryAndNotifications() {
  fireEvent.click(
    screen.getByRole("menuitem", { name: "Memory and notifications" })
  )
  flush()
}

describe("useSidebarContextMenus", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    updateThread.mockResolvedValue(undefined)
    pinWriteSeq = 0
    captureScopeReturnsUndefined = false
  })

  afterEach(() => {
    cleanup()
  })

  function renderHarness() {
    const queryClient = new QueryClient()
    queryClient.setQueryData(["accessibleKnowledgeGraphs", "u1"], {
      knowledgeGraphs: [
        {
          alias: "other",
          kgID: "app_other_u1",
          isMain: false,
          canWrite: true,
        },
        {
          alias: "readonly",
          kgID: "app_ro_u2",
          isMain: false,
          canWrite: false,
        },
      ],
    })
    const onOpenApp = vi.fn()
    const onNavigateAgent = vi.fn()
    const onMovedAgent = vi.fn()
    const otherSpaceAgent: ChatAgent = {
      ...sampleAgent,
      id: "agent-other-space",
      kgId: "app_other_u1",
    }
    const readOnlySpaceAgent: ChatAgent = {
      ...sampleAgent,
      id: "agent-readonly-space",
      kgId: "app_ro_u2",
    }

    function Harness() {
      const menus = useSidebarContextMenus()
      return (
        <div>
          <button
            type="button"
            data-testid="launcher-btn"
            onContextMenu={(e) =>
              menus.openLauncherContextMenu(e, { unreadApps: 99 })
            }
          >
            Launcher
          </button>
          <button
            type="button"
            data-testid="slack-btn"
            onContextMenu={(e) =>
              menus.openAppContextMenu(
                e,
                { provider: "slack", unread: 40 },
                { onOpen: onOpenApp }
              )
            }
          >
            Slack
          </button>
          <button
            type="button"
            data-testid="main-agent-btn"
            onContextMenu={(e) =>
              menus.openAgentContextMenu(e, sampleMainAgent)
            }
          >
            Main Agent
          </button>
          <button
            type="button"
            data-testid="agent-btn"
            onContextMenu={(e) =>
              menus.openAgentContextMenu(e, sampleAgent, {
                onNavigate: onNavigateAgent,
              })
            }
          >
            Agent
          </button>
          <button
            type="button"
            data-testid="other-space-agent-btn"
            onContextMenu={(e) =>
              menus.openAgentContextMenu(e, otherSpaceAgent, {
                displayName: "Research Bot · -space",
                onNavigate: onNavigateAgent,
                onMoved: onMovedAgent,
              })
            }
          >
            Other Space Agent
          </button>
          <button
            type="button"
            data-testid="readonly-space-agent-btn"
            onContextMenu={(e) =>
              menus.openAgentContextMenu(e, readOnlySpaceAgent, {
                onNavigate: onNavigateAgent,
              })
            }
          >
            Read-only Space Agent
          </button>
          <button
            type="button"
            data-testid="thread-btn"
            onContextMenu={(e) =>
              menus.openThreadContextMenu(e, sampleConnectorSession)
            }
          >
            Thread
          </button>
        </div>
      )
    }

    render(() => (
      <QueryClientProvider client={queryClient}>
        <AppTranslationProvider>
          <ContextMenuProvider>
            <Harness />
          </ContextMenuProvider>
        </AppTranslationProvider>
      </QueryClientProvider>
    ))
    flush()

    return {
      onOpenApp,
      onNavigateAgent,
      onMovedAgent,
      otherSpaceAgent,
    }
  }

  it.each([
    ["other-space-agent-btn", "agent-other-space", "Research Bot · -space"],
    ["agent-btn", "agent-alpha", "Research Bot"],
  ])(
    "confirms Mark all read with the menu name for %s",
    async (id, agentId, name) => {
      const { toast } = await import("@/lib/toast")
      renderHarness()
      fireEvent.contextMenu(screen.getByTestId(id), {
        clientX: 40,
        clientY: 160,
      })
      flush()
      fireEvent.click(screen.getByRole("menuitem", { name: "Mark all read" }))
      flush()
      expect(markAllSidebarRead).toHaveBeenCalledWith({
        scope: "agent",
        agentId,
      })
      await waitFor(() =>
        expect(toast.success).toHaveBeenCalledWith(`Marked ${name} as read`)
      )
    }
  )

  it("marks a connector provider read from the Slack sidebar item context menu", () => {
    renderHarness()
    fireEvent.contextMenu(screen.getByTestId("slack-btn"), {
      clientX: 40,
      clientY: 160,
    })
    flush()

    const markAll = screen.getByRole("menuitem", { name: "Mark all read" })
    expect(markAll).not.toBeDisabled()
    fireEvent.click(markAll)
    flush()

    expect(markAllSidebarRead).toHaveBeenCalledWith({
      scope: "provider",
      provider: "slack",
    })
  })

  it("marks all apps read from the Launcher context menu", () => {
    renderHarness()
    fireEvent.contextMenu(screen.getByTestId("launcher-btn"), {
      clientX: 40,
      clientY: 60,
    })
    flush()

    fireEvent.click(
      screen.getByRole("menuitem", { name: "Mark all apps read" })
    )
    flush()
    expect(markAllSidebarRead).toHaveBeenCalledWith({ scope: "apps" })
  })

  it("marks an agent read and copies its deep link", () => {
    renderHarness()
    fireEvent.contextMenu(screen.getByTestId("agent-btn"), {
      clientX: 40,
      clientY: 260,
    })
    flush()
    fireEvent.click(screen.getByRole("menuitem", { name: "Mark all read" }))
    flush()
    expect(markAllSidebarRead).toHaveBeenCalledWith({
      scope: "agent",
      agentId: "agent-alpha",
    })

    fireEvent.contextMenu(screen.getByTestId("agent-btn"), {
      clientX: 40,
      clientY: 260,
    })
    flush()
    fireEvent.click(screen.getByRole("menuitem", { name: "Copy link" }))
    flush()
    expect(copyTextToClipboard).toHaveBeenCalledWith(
      expect.stringContaining("/chat/thread-alpha-main")
    )

    const prevHref = window.location.href
    window.history.replaceState(
      {},
      "",
      "/chat/thread-alpha-main?graph=space-42"
    )
    try {
      fireEvent.contextMenu(screen.getByTestId("agent-btn"), {
        clientX: 40,
        clientY: 260,
      })
      flush()
      fireEvent.click(screen.getByRole("menuitem", { name: "Copy link" }))
      flush()
      expect(copyTextToClipboard).toHaveBeenLastCalledWith(
        expect.stringContaining("/chat/thread-alpha-main?graph=space-42")
      )
    } finally {
      window.history.replaceState({}, "", prevHref)
    }
  })

  it("marks an unread connector thread read, toggles pin, and toggles memory saving", () => {
    renderHarness()
    fireEvent.contextMenu(screen.getByTestId("thread-btn"), {
      clientX: 120,
      clientY: 200,
    })
    flush()
    fireEvent.click(screen.getByRole("menuitem", { name: "Mark as read" }))
    flush()
    expect(markSidebarThreadRead).toHaveBeenCalledWith(sampleConnectorSession)

    fireEvent.contextMenu(screen.getByTestId("thread-btn"), {
      clientX: 120,
      clientY: 200,
    })
    flush()
    fireEvent.click(screen.getByRole("menuitem", { name: "Pin" }))
    flush()
    expect(updateThread).toHaveBeenCalledWith("slack-general", { pinned: true })

    fireEvent.contextMenu(screen.getByTestId("thread-btn"), {
      clientX: 120,
      clientY: 200,
    })
    flush()
    // The chat's switches share one entry, so the menu stays short.
    expect(screen.queryByRole("menuitemcheckbox")).toBeNull()
    openMemoryAndNotifications()
    const memToggle = screen.getByRole("menuitemcheckbox", {
      name: "Save to Ditto memories",
    })
    expect(memToggle).toHaveAttribute("aria-checked", "true")
    fireEvent.click(memToggle)
    flush()
    expect(setConnectorThreadMemorySaving).toHaveBeenCalledWith(
      "slack-general",
      false,
      { uid: "u1" }
    )
  })

  it("marks a connected chat as a notification channel, and undoes it when that fails", async () => {
    renderHarness()
    const open = () => {
      fireEvent.contextMenu(screen.getByTestId("thread-btn"), {
        clientX: 120,
        clientY: 200,
      })
      flush()
      openMemoryAndNotifications()
      return screen.getByRole("menuitemcheckbox", {
        name: "Notification channel",
      })
    }
    const toggle = open()
    expect(toggle).toHaveAttribute("aria-checked", "false")
    fireEvent.click(toggle)
    flush()
    expect(setConnectorThreadNotificationChannel).toHaveBeenCalledWith(
      "slack-general",
      true,
      { uid: "u1" }
    )
    expect(patchThread).toHaveBeenCalledWith("slack-general", {
      notificationChannel: true,
    })

    setConnectorThreadNotificationChannel.mockResolvedValueOnce({
      err: new Error("offline"),
    } as never)
    const undone = Promise.withResolvers<void>()
    patchThread.mockImplementation((_id: string, patch: Partial<Session>) => {
      if (patch.notificationChannel === false) undone.resolve()
    })
    fireEvent.click(open())
    await undone.promise
    expect(patchThread).toHaveBeenLastCalledWith("slack-general", {
      notificationChannel: false,
    })
  })

  it("consolidates Main Ditto and agent menus: single Customize for pixel agents, Rename for logoKey agents, no dead Mark all read or redundant entries", () => {
    closeCustomizeAgentModal()
    renderHarness()

    // Main Ditto with 0 unread hides disabled Mark all read, Open chat, duplicate Rename, Projects/Skills, and global Memory.
    fireEvent.contextMenu(screen.getByTestId("main-agent-btn"), {
      clientX: 40,
      clientY: 120,
    })
    flush()
    expect(screen.getByText("Charles")).toBeTruthy()
    expect(screen.queryByRole("menuitem", { name: "Mark all read" })).toBeNull()
    expect(screen.queryByRole("menuitem", { name: "Open chat" })).toBeNull()
    expect(screen.queryByRole("menuitem", { name: "Rename" })).toBeNull()
    expect(screen.queryByRole("menuitem", { name: "Projects…" })).toBeNull()
    expect(screen.queryByRole("menuitem", { name: "Skills…" })).toBeNull()
    expect(screen.queryByRole("menuitem", { name: "Memories" })).toBeNull()
    expect(
      screen.getByRole("menuitem", { name: "Edit Ditto" })
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole("menuitem", { name: "Customize" }))
    flush()
    expect(customizeAgentTarget()).toEqual({
      agent: sampleMainAgent,
      focusField: "avatar",
    })

    // Custom pixel agent also shows Customize (single entry) and Edit agent.
    closeCustomizeAgentModal()
    fireEvent.contextMenu(screen.getByTestId("agent-btn"), {
      clientX: 40,
      clientY: 260,
    })
    flush()
    expect(
      screen.getByRole("menuitem", { name: "Edit agent" })
    ).toBeInTheDocument()
    expect(screen.queryByRole("menuitem", { name: "Rename" })).toBeNull()
    fireEvent.click(screen.getByRole("menuitem", { name: "Customize" }))
    flush()
    expect(customizeAgentTarget()).toEqual({
      agent: sampleAgent,
      focusField: "avatar",
    })
    closeCustomizeAgentModal()
  })

  it("shows Rename instead of Customize for non-pixel logoKey agents", () => {
    closeCustomizeAgentModal()
    const queryClient = new QueryClient()
    const logoAgent: ChatAgent = {
      ...sampleAgent,
      id: "agent-logo",
      metadata: { logoKey: "slack" },
    }
    function LogoHarness() {
      const menus = useSidebarContextMenus()
      return (
        <button
          type="button"
          data-testid="logo-agent-btn"
          onContextMenu={(e) =>
            menus.openAgentContextMenu(e, logoAgent, {
              displayName: "Research Bot · t-logo",
            })
          }
        >
          Logo Agent
        </button>
      )
    }
    render(() => (
      <QueryClientProvider client={queryClient}>
        <AppTranslationProvider>
          <ContextMenuProvider>
            <LogoHarness />
          </ContextMenuProvider>
        </AppTranslationProvider>
      </QueryClientProvider>
    ))
    flush()
    fireEvent.contextMenu(screen.getByTestId("logo-agent-btn"), {
      clientX: 40,
      clientY: 120,
    })
    flush()
    expect(screen.queryByRole("menuitem", { name: "Customize" })).toBeNull()
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }))
    flush()
    expect(customizeAgentTarget()).toEqual({
      agent: logoAgent,
      displayName: "Research Bot · t-logo",
      focusField: "name",
    })
    closeCustomizeAgentModal()
  })

  it("offers Move to another Space in right-click menu only for movable agents in writable spaces", () => {
    closeMoveAgentModal()
    canWriteSpace = true
    const { onNavigateAgent, onMovedAgent, otherSpaceAgent } = renderHarness()

    // Main Ditto must NOT offer Move to another Space…
    fireEvent.contextMenu(screen.getByTestId("main-agent-btn"), {
      clientX: 40,
      clientY: 120,
    })
    flush()
    expect(
      screen.queryByRole("menuitem", { name: "Move to another Space…" })
    ).toBeNull()

    // Custom agent offers Move to another Space…, opens the modal, and forwards onNavigate as onMoved.
    fireEvent.contextMenu(screen.getByTestId("agent-btn"), {
      clientX: 40,
      clientY: 260,
    })
    flush()
    fireEvent.click(
      screen.getByRole("menuitem", { name: "Move to another Space…" })
    )
    flush()
    expect(moveAgentTarget()?.agent).toEqual(sampleAgent)
    expect(moveAgentTarget()?.currentKgID).toBe("")
    expect(moveAgentTarget()?.onMoved).toBe(onNavigateAgent)
    closeMoveAgentModal()

    // Prefers the agent's own kgId over activeKgID when writable, and forwards explicit onMoved.
    fireEvent.contextMenu(screen.getByTestId("other-space-agent-btn"), {
      clientX: 40,
      clientY: 260,
    })
    flush()
    fireEvent.click(
      screen.getByRole("menuitem", { name: "Move to another Space…" })
    )
    flush()
    expect(moveAgentTarget()?.agent).toEqual(otherSpaceAgent)
    expect(moveAgentTarget()?.currentKgID).toBe("app_other_u1")
    expect(moveAgentTarget()?.onMoved).toBe(onMovedAgent)
    closeMoveAgentModal()

    // Agent in a read-only Space hides Move even while the active Space is writable.
    fireEvent.contextMenu(screen.getByTestId("readonly-space-agent-btn"), {
      clientX: 40,
      clientY: 260,
    })
    flush()
    expect(
      screen.queryByRole("menuitem", { name: "Move to another Space…" })
    ).toBeNull()

    // Revoking write permission while the context menu is open prevents opening the move modal.
    fireEvent.contextMenu(screen.getByTestId("agent-btn"), {
      clientX: 40,
      clientY: 260,
    })
    flush()
    canWriteSpace = false
    fireEvent.click(
      screen.getByRole("menuitem", { name: "Move to another Space…" })
    )
    flush()
    expect(moveAgentTarget()).toBeNull()

    // Read-only Space hides Move to another Space… even for custom agents.
    fireEvent.contextMenu(screen.getByTestId("agent-btn"), {
      clientX: 40,
      clientY: 260,
    })
    flush()
    expect(
      screen.queryByRole("menuitem", { name: "Move to another Space…" })
    ).toBeNull()
    canWriteSpace = true
  })

  it("offers Merge and Transfer with Move's rules, Merge only inside the active Space", () => {
    closeAgentActionModal()
    canWriteSpace = true
    const { onNavigateAgent, onMovedAgent, otherSpaceAgent } = renderHarness()
    const open = (testId: string) => {
      fireEvent.keyDown(document, { key: "Escape" })
      flush()
      fireEvent.contextMenu(screen.getByTestId(testId), {
        clientX: 40,
        clientY: 260,
      })
      flush()
    }
    const mergeItem = () =>
      screen.queryByRole("menuitem", { name: "Merge into another agent…" })
    const transferItem = () =>
      screen.queryByRole("menuitem", { name: "Transfer to another account…" })

    // The Main Agent can be neither merged away nor transferred.
    open("main-agent-btn")
    expect(mergeItem()).toBeNull()
    expect(transferItem()).toBeNull()

    // A custom agent of the active Space offers both. A finished merge runs the
    // row's navigation callback, as a move does.
    open("agent-btn")
    fireEvent.click(mergeItem()!)
    flush()
    expect(agentActionTarget()).toEqual({
      kind: "merge",
      agent: sampleAgent,
      currentKgID: "",
      onMerged: onNavigateAgent,
    })
    closeAgentActionModal()
    open("agent-btn")
    fireEvent.click(transferItem()!)
    flush()
    expect(agentActionTarget()).toEqual({
      kind: "transfer",
      agent: sampleAgent,
      currentKgID: "",
    })
    closeAgentActionModal()

    // An agent of another writable Space can be transferred from its own Space,
    // but not merged: the merge targets and search are the active Space's.
    open("other-space-agent-btn")
    expect(mergeItem()).toBeNull()
    fireEvent.click(transferItem()!)
    flush()
    expect(agentActionTarget()).toMatchObject({
      kind: "transfer",
      agent: otherSpaceAgent,
      displayName: "Research Bot · -space",
      currentKgID: "app_other_u1",
    })
    expect(onMovedAgent).not.toHaveBeenCalled()
    closeAgentActionModal()

    // Neither is offered for an agent in a read-only Space, or when the active
    // Space is read-only.
    open("readonly-space-agent-btn")
    expect(mergeItem()).toBeNull()
    expect(transferItem()).toBeNull()
    canWriteSpace = false
    open("agent-btn")
    expect(mergeItem()).toBeNull()
    expect(transferItem()).toBeNull()
    canWriteSpace = true
  })

  it.each(["Merge into another agent…", "Transfer to another account…"])(
    "blocks %s when write access is revoked while the menu is open",
    async (name) => {
      const { toast } = await import("@/lib/toast")
      vi.mocked(toast.error).mockClear()
      closeAgentActionModal()
      canWriteSpace = true
      renderHarness()
      fireEvent.contextMenu(screen.getByTestId("agent-btn"), {
        clientX: 40,
        clientY: 260,
      })
      flush()
      const item = screen.getByRole("menuitem", { name })

      canWriteSpace = false
      try {
        fireEvent.click(item)
        flush()
        expect(agentActionTarget()).toBeNull()
        expect(toast.error).toHaveBeenCalledWith(
          "You no longer have permission to move this agent."
        )
      } finally {
        canWriteSpace = true
        closeAgentActionModal()
      }
    }
  )

  it("reports a pin failure when updateThread rejects before advancing pinWriteSequence", async () => {
    const { toast } = await import("@/lib/toast")
    captureScopeReturnsUndefined = true
    updateThread.mockRejectedValueOnce(
      new Error("Workspace scope is not resolved")
    )
    renderHarness()

    fireEvent.contextMenu(screen.getByTestId("thread-btn"), {
      clientX: 120,
      clientY: 200,
    })
    flush()
    fireEvent.click(screen.getByRole("menuitem", { name: "Pin" }))
    flush()

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "Pin did not stick. Try again.",
        {
          id: "thread-pin-error-slack-general",
        }
      )
    )
  })

  it("suppresses stale error toasts when a newer pin write supersedes the first", async () => {
    const { toast } = await import("@/lib/toast")
    const pending: Array<{
      resolve: () => void
      reject: (error: Error) => void
    }> = []
    updateThread.mockImplementation(() => {
      pinWriteSeq += 1
      return new Promise<void>((resolve, reject) => {
        pending.push({ resolve, reject })
      })
    })
    renderHarness()

    fireEvent.contextMenu(screen.getByTestId("thread-btn"), {
      clientX: 120,
      clientY: 200,
    })
    flush()
    fireEvent.click(screen.getByRole("menuitem", { name: "Pin" }))
    flush()

    fireEvent.contextMenu(screen.getByTestId("thread-btn"), {
      clientX: 120,
      clientY: 200,
    })
    flush()
    fireEvent.click(screen.getByRole("menuitem", { name: "Pin" }))
    flush()
    expect(pending).toHaveLength(2)

    pending[0]!.reject(new Error("stale PATCH 500"))
    await Promise.resolve()
    await Promise.resolve()
    expect(toast.error).not.toHaveBeenCalled()

    pending[1]!.resolve()
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Chat pinned")
    )
    expect(toast.error).not.toHaveBeenCalled()
  })

  // Regression: Main showed "Needs you · 8" from old approval cards left
  // pending in its chat, with no unread replies, and its menu had no Mark all
  // read. Right-click and long-press must both offer it, and it goes through
  // the same mark-as-read path as every other agent.
  it("offers Mark all read on Main Ditto when only approval cards are waiting, from right-click and long-press", () => {
    const queryClient = new QueryClient()
    const waitingMain: ChatAgent = {
      ...sampleMainAgent,
      unreadChats: 0,
      unreadMessages: 0,
      pendingApprovals: 8,
    }

    function MainHarness() {
      const menus = useSidebarContextMenus()
      return (
        <div>
          <button
            type="button"
            data-testid="main-right-click"
            onContextMenu={(event) =>
              menus.openAgentContextMenu(event, waitingMain)
            }
          >
            Main
          </button>
          <button
            type="button"
            data-testid="main-long-press"
            onClick={(event) =>
              menus.openAgentContextMenu(
                { x: 40, y: 120, returnFocusTo: event.currentTarget },
                waitingMain
              )
            }
          >
            Main (long press)
          </button>
        </div>
      )
    }

    render(() => (
      <QueryClientProvider client={queryClient}>
        <ContextMenuProvider>
          <MainHarness />
        </ContextMenuProvider>
      </QueryClientProvider>
    ))

    fireEvent.contextMenu(screen.getByTestId("main-right-click"), {
      clientX: 40,
      clientY: 120,
    })
    flush()
    expect(screen.getByText("8 approvals waiting")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("menuitem", { name: "Mark all read" }))
    flush()
    expect(markAllSidebarRead).toHaveBeenCalledWith({
      scope: "agent",
      agentId: "main",
    })

    fireEvent.click(screen.getByTestId("main-long-press"))
    flush()
    fireEvent.click(screen.getByRole("menuitem", { name: "Mark all read" }))
    flush()
    expect(markAllSidebarRead).toHaveBeenCalledTimes(2)
    expect(markAllSidebarRead).toHaveBeenLastCalledWith({
      scope: "agent",
      agentId: "main",
    })
  })

  it.each(["actions", "row", "pointer", "moved"])(
    "keeps the same opener after a section move (%s)",
    async (mode) => {
      const move = vi.fn()
      function Harness() {
        const menus = useSidebarContextMenus()
        const open = (
          event: MouseEvent & { currentTarget: HTMLButtonElement }
        ) => {
          const anchor = event.currentTarget
          menus.openAgentContextMenu(
            { anchor, returnFocusTo: anchor },
            sampleAgent,
            {
              sections: [{ id: "work", name: "Work" }],
              sectionId: mode === "row" ? "work" : undefined,
              onMoveSection: move,
            }
          )
        }
        return (
          <div class="bot-sidebar">
            <div class="bot-row">
              <button
                class="bot-row__open"
                data-agent-thread="ops"
                onClick={open}
              >
                Ops
              </button>
              <button class="agent-row-menu" onClick={open}>
                Actions
              </button>
            </div>
            <input />
          </div>
        )
      }
      render(() => (
        <QueryClientProvider client={new QueryClient()}>
          <ContextMenuProvider>
            <Harness />
          </ContextMenuProvider>
        </QueryClientProvider>
      ))
      const opener = () =>
        screen.getByRole("button", { name: mode === "row" ? "Ops" : "Actions" })
      const row = opener().closest(".bot-row")!
      fireEvent.click(opener())
      flush()
      const menu = screen.getByTestId("ditto-context-menu")
      fireEvent.click(screen.getByRole("menuitem", { name: "Move to…" }))
      flush()
      if (mode === "pointer") {
        fireEvent.click(screen.getByRole("menuitem", { name: "Work" }), {
          detail: 1,
        })
      } else {
        for (const key of [mode === "row" ? "u" : "w", "Enter"]) {
          fireEvent.keyDown(menu, { key })
          flush()
        }
      }
      expect(move).toHaveBeenCalledWith(mode === "row" ? null : "work")
      const other = screen.getByRole("textbox")
      if (mode === "moved") other.focus()
      row.replaceWith(row.cloneNode(true))
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => resolve())
      )
      if (mode === "moved") expect(other).toHaveFocus()
      else if (mode === "pointer") expect(opener()).not.toHaveFocus()
      else expect(opener()).toHaveFocus()
    }
  )

  it("opens from point coordinates (touch long-press) and consolidates section moves into a Move to submenu", () => {
    canWriteSpace = true
    const onNewSection = vi.fn()
    const onMoveSection = vi.fn()
    const queryClient = new QueryClient()

    function PointHarness() {
      const menus = useSidebarContextMenus()
      return (
        <button
          type="button"
          data-testid="point-agent-btn"
          onClick={(event) =>
            menus.openAgentContextMenu(
              {
                x: 84,
                y: 164,
                returnFocusTo: event.currentTarget,
              },
              sampleAgent,
              {
                sections: [
                  { id: "sec-1", name: "Work" },
                  { id: "sec-2", name: "Home" },
                  { id: "sec-3", name: "New section" },
                  { id: "sec-4", name: "Unassigned" },
                  { id: "sec-5", name: "Another Space…" },
                  { id: "sec-6", name: "Projects" },
                  { id: "sec-7", name: "Projects" },
                  { id: "sec-8", name: "Projects (1 of 2)" },
                  { id: "sec-9", name: "Work" },
                  { id: "sec-10", name: "Work" },
                  { id: "sec-11", name: "Work (1 of 3)" },
                ],
                sectionId: "sec-1",
                onNewSection,
                onMoveSection,
              }
            )
          }
        >
          Long press agent
        </button>
      )
    }

    render(() => (
      <QueryClientProvider client={queryClient}>
        <ContextMenuProvider>
          <PointHarness />
        </ContextMenuProvider>
      </QueryClientProvider>
    ))

    const trigger = screen.getByTestId("point-agent-btn")
    fireEvent.click(trigger)
    flush()
    expect(screen.getByTestId("ditto-context-menu")).toBeVisible()
    // Section targets stay collapsed inside Move to… until expanded.
    expect(screen.queryByRole("menuitem", { name: "Home" })).toBeNull()
    fireEvent.click(screen.getByRole("menuitem", { name: "Move to…" }))
    flush()
    // The current section is hidden but still counts in sidebar order.
    expect(screen.queryByRole("menuitem", { name: "Work (1 of 3)" })).toBeNull()
    expect(screen.getByRole("menuitem", { name: "Home" })).toBeInTheDocument()
    expect(
      screen.getByRole("menuitem", { name: "Unassigned" })
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole("menuitem", { name: "Home" }))
    expect(onMoveSection).toHaveBeenCalledWith("sec-2")

    fireEvent.click(trigger)
    flush()
    fireEvent.click(screen.getByRole("menuitem", { name: "Move to…" }))
    flush()
    fireEvent.click(screen.getByRole("menuitem", { name: "Unassigned" }))
    expect(onMoveSection).toHaveBeenCalledWith(null)

    fireEvent.click(trigger)
    flush()
    fireEvent.click(screen.getByRole("menuitem", { name: "Move to…" }))
    flush()
    fireEvent.click(screen.getByRole("menuitem", { name: "New section" }))
    expect(onNewSection).toHaveBeenCalledOnce()

    for (const [name, id] of [
      ["Move to New section", "sec-3"],
      ["Move to Unassigned", "sec-4"],
      ["Move to Another Space…", "sec-5"],
      ["Projects (1 of 2)", "sec-6"],
      ["Projects (2 of 2)", "sec-7"],
      ["Move to Projects (1 of 2)", "sec-8"],
      ["Work (2 of 3)", "sec-9"],
      ["Work (3 of 3)", "sec-10"],
      ["Move to Work (1 of 3)", "sec-11"],
    ]) {
      fireEvent.click(trigger)
      flush()
      fireEvent.click(screen.getByRole("menuitem", { name: "Move to…" }))
      flush()
      fireEvent.click(screen.getByRole("menuitem", { name }))
      expect(onMoveSection).toHaveBeenLastCalledWith(id)
    }
  })

  it.each(["Main chat", undefined])(
    "labels the thread menu with the row title (%s)",
    (displayTitle) => {
      const queryClient = new QueryClient()
      const chat: Session = {
        ...sampleConnectorSession,
        id: "main",
        title: "Weekly planning",
        type: "chat",
        metadata: {},
      }
      function ThreadMenu() {
        const menus = useSidebarContextMenus()
        return (
          <button
            type="button"
            onContextMenu={(event) =>
              menus.openThreadContextMenu(event, chat, {
                isMain: true,
                displayTitle,
              })
            }
          >
            Open menu
          </button>
        )
      }
      render(() => (
        <QueryClientProvider client={queryClient}>
          <AppTranslationProvider>
            <ContextMenuProvider>
              <ThreadMenu />
            </ContextMenuProvider>
          </AppTranslationProvider>
        </QueryClientProvider>
      ))
      flush()
      fireEvent.contextMenu(screen.getByRole("button", { name: "Open menu" }), {
        clientX: 40,
        clientY: 200,
      })
      flush()
      const expected = displayTitle ?? "Weekly planning"
      expect(
        screen.getByRole("menu", { name: `Chat actions for ${expected}` })
      ).toHaveTextContent(expected)
    }
  )

  it.each([
    { who: "a custom agent", main: false, writable: true, offered: true },
    { who: "Ditto", main: true, writable: true, offered: false },
    { who: "a read-only Space", main: false, writable: false, offered: false },
  ])(
    "offers Delete agent for $who: $offered (DITTO-5295)",
    ({ main, writable, offered }) => {
      const onDelete = vi.fn()
      canWriteSpace = writable
      function Harness() {
        const menus = useSidebarContextMenus()
        return (
          <button
            type="button"
            onContextMenu={(e) =>
              menus.openAgentContextMenu(
                e,
                main ? sampleMainAgent : sampleAgent,
                { onArchive: vi.fn(), onDelete }
              )
            }
          >
            Agent
          </button>
        )
      }
      try {
        render(() => (
          <QueryClientProvider client={new QueryClient()}>
            <AppTranslationProvider>
              <ContextMenuProvider>
                <Harness />
              </ContextMenuProvider>
            </AppTranslationProvider>
          </QueryClientProvider>
        ))
        flush()
        fireEvent.contextMenu(screen.getByRole("button", { name: "Agent" }), {
          clientX: 40,
          clientY: 160,
        })
        flush()
        const item = screen.queryByRole("menuitem", { name: "Delete agent" })
        expect(!!item).toBe(offered)
        if (!item) return
        expect(item).toHaveAttribute("data-danger", "true")
        fireEvent.click(item)
        flush()
        expect(onDelete).toHaveBeenCalledTimes(1)
      } finally {
        canWriteSpace = true
      }
    }
  )

  it("renders Archive agent and Archive chat as non-destructive and archives immediately with undo", async () => {
    const onArchiveAgent = vi.fn()
    const queryClient = new QueryClient()
    const { toast } = await import("@/lib/toast")
    const archivableChat: Session = {
      ...sampleConnectorSession,
      id: "chat-quarterly",
      type: "chat",
      threadKind: "normal",
      title: "Quarterly plan",
      metadata: {},
    }

    function ArchiveHarness() {
      const menus = useSidebarContextMenus()
      return (
        <div>
          <button
            type="button"
            data-testid="archive-agent-btn"
            onContextMenu={(e) =>
              menus.openAgentContextMenu(e, sampleAgent, {
                onArchive: onArchiveAgent,
              })
            }
          >
            Agent
          </button>
          <button
            type="button"
            data-testid="archive-thread-btn"
            onContextMenu={(e) =>
              menus.openThreadContextMenu(e, archivableChat)
            }
          >
            Thread
          </button>
        </div>
      )
    }

    render(() => (
      <QueryClientProvider client={queryClient}>
        <AppTranslationProvider>
          <ContextMenuProvider>
            <ArchiveHarness />
          </ContextMenuProvider>
        </AppTranslationProvider>
      </QueryClientProvider>
    ))
    flush()

    // Agent archive is not styled red (danger) and runs immediately.
    fireEvent.contextMenu(screen.getByTestId("archive-agent-btn"), {
      clientX: 40,
      clientY: 160,
    })
    flush()
    const archiveAgentItem = screen.getByRole("menuitem", {
      name: "Archive agent",
    })
    expect(archiveAgentItem).not.toHaveAttribute("data-danger")
    fireEvent.click(archiveAgentItem)
    flush()
    expect(onArchiveAgent).toHaveBeenCalledTimes(1)

    // Chat archive is not styled red (danger), archives immediately without a
    // confirmation dialog, and provides an Undo toast.
    fireEvent.contextMenu(screen.getByTestId("archive-thread-btn"), {
      clientX: 40,
      clientY: 200,
    })
    flush()
    const archiveThreadItem = screen.getByRole("menuitem", { name: "Archive" })
    expect(archiveThreadItem).not.toHaveAttribute("data-danger")
    fireEvent.click(archiveThreadItem)
    await waitFor(() =>
      expect(updateThread).toHaveBeenCalledWith("chat-quarterly", {
        status: "archived",
        pinned: false,
      })
    )
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "Chat archived",
        expect.objectContaining({
          duration: 8_000,
          action: expect.objectContaining({ label: "Undo" }),
        })
      )
    )
  })

  it("opens a chat in a new desktop window only where the desktop supports it", async () => {
    const queryClient = new QueryClient()
    const chat: Session = {
      ...sampleConnectorSession,
      id: "chat-popout",
      type: "chat",
      threadKind: "normal",
      title: "Pop me out",
      metadata: {},
    }
    function PopOutHarness() {
      const menus = useSidebarContextMenus()
      return (
        <button
          type="button"
          data-testid="popout-thread-btn"
          onContextMenu={(e) => menus.openThreadContextMenu(e, chat)}
        >
          Thread
        </button>
      )
    }
    render(() => (
      <QueryClientProvider client={queryClient}>
        <AppTranslationProvider>
          <ContextMenuProvider>
            <PopOutHarness />
          </ContextMenuProvider>
        </AppTranslationProvider>
      </QueryClientProvider>
    ))
    flush()

    const openMenu = () => {
      fireEvent.contextMenu(screen.getByTestId("popout-thread-btn"), {
        clientX: 40,
        clientY: 200,
      })
      flush()
    }

    // Web and older desktop builds have no pop-out.
    openMenu()
    expect(
      screen.queryByRole("menuitem", { name: "Open in new window" })
    ).toBeNull()
    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: "Escape",
    })
    flush()

    const openThreadWindow = vi.fn(async () => true)
    ;(window as { dittoDesktop?: unknown }).dittoDesktop = { openThreadWindow }
    try {
      openMenu()
      fireEvent.click(
        screen.getByRole("menuitem", { name: "Open in new window" })
      )
      await waitFor(() =>
        expect(openThreadWindow).toHaveBeenCalledWith("chat-popout")
      )
    } finally {
      delete (window as { dittoDesktop?: unknown }).dittoDesktop
    }
  })

  it("shares the in-flight chat archive guard across separate menu hook instances", async () => {
    let resolveArchive!: () => void
    updateThread.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveArchive = resolve
        })
    )
    const queryClient = new QueryClient()
    const archivableChat: Session = {
      ...sampleConnectorSession,
      id: "chat-shared-guard",
      type: "chat",
      threadKind: "normal",
      title: "Shared guard chat",
      metadata: {},
    }

    function DualInstanceHarness() {
      const firstMenus = useSidebarContextMenus()
      const secondMenus = useSidebarContextMenus()
      return (
        <div>
          <button
            type="button"
            data-testid="first-menu-btn"
            onContextMenu={(e) =>
              firstMenus.openThreadContextMenu(e, archivableChat)
            }
          >
            First
          </button>
          <button
            type="button"
            data-testid="second-menu-btn"
            onContextMenu={(e) =>
              secondMenus.openThreadContextMenu(e, archivableChat)
            }
          >
            Second
          </button>
        </div>
      )
    }

    render(() => (
      <QueryClientProvider client={queryClient}>
        <AppTranslationProvider>
          <ContextMenuProvider>
            <DualInstanceHarness />
          </ContextMenuProvider>
        </AppTranslationProvider>
      </QueryClientProvider>
    ))
    flush()

    fireEvent.contextMenu(screen.getByTestId("first-menu-btn"), {
      clientX: 40,
      clientY: 160,
    })
    flush()
    fireEvent.click(screen.getByRole("menuitem", { name: "Archive" }))
    flush()
    expect(updateThread).toHaveBeenCalledTimes(1)

    fireEvent.contextMenu(screen.getByTestId("second-menu-btn"), {
      clientX: 40,
      clientY: 200,
    })
    flush()
    const secondArchive = screen.getByRole("menuitem", { name: "Archive" })
    expect(secondArchive).toBeDisabled()
    fireEvent.click(secondArchive)
    flush()
    expect(updateThread).toHaveBeenCalledTimes(1)

    resolveArchive()
    await Promise.resolve()
    await Promise.resolve()
  })
})
