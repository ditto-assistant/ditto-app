import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ChatAgent } from "@/api/chatAgents"
import { ContextMenuProvider } from "@/components/ui/context-menu"
import ChatAppsSection from "./ChatAppsSection"
import { setSidebarDrill, sidebarDrill } from "./agentPane"
import {
  CHAT_APPS_PREFS_STORAGE_KEY,
  hydrateChatAppsPrefsForTests,
  resetChatAppsPrefsForTests,
} from "./chatAppsPrefs"

const mocks = vi.hoisted(() => ({
  activeProvider: "",
  activeAIAppId: "",
  markAllSidebarRead: vi.fn(async () => true),
  openSettings: vi.fn(),
  openNewChat: vi.fn(),
}))

vi.mock("./agentPane", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./agentPane")>()
  return {
    ...actual,
    useActiveAppProvider: () => () => mocks.activeProvider,
    useActiveAIAppId: () => () => mocks.activeAIAppId,
  }
})

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    markAllSidebarRead: mocks.markAllSidebarRead,
    unreadCount: () => 0,
    isThreadUnread: () => false,
    sessions: () => [],
    activeThreadId: () => null,
    registerThreadMetadata: vi.fn(),
    setEditingSession: vi.fn(),
  }),
}))

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openSettings: mocks.openSettings,
    openNewChat: mocks.openNewChat,
    openMemories: vi.fn(),
    openArchive: vi.fn(),
  }),
}))

vi.mock("@/hooks/useModal", () => ({
  ModalId: { newThread: 10 },
  useModal: () => ({ createOpenHandler: () => vi.fn() }),
}))

vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ showConfirmationDialog: vi.fn() }),
}))

vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => () => false,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
  useActiveGraphState: () => () => ({ canWrite: true }),
}))

vi.mock("@tanstack/solid-query", () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}))

const aiAgent = (
  id: string,
  name: string,
  slug: string,
  unreadMessages = 0
): ChatAgent => ({
  id,
  kind: "chat",
  name,
  mainThreadId: `${id}-main`,
  kgId: "",
  status: "active",
  pinned: false,
  threadCount: 1,
  unreadMessages,
  lastActivityAt: null,
  metadata: {
    mcpAutoCreated: true,
    logoKey: slug,
    sidebarApp: {
      placement: "apps",
      category: "ai",
      slug,
      displayName: name,
      logoKey: slug,
    },
  },
  connections: [],
})

const sampleMessagingApps = () => [
  { provider: "telegram", total: 12, pinned: 0, unread: 3 },
  { provider: "discord", total: 8, pinned: 0, unread: 0 },
  { provider: "slack", total: 5, pinned: 0, unread: 120 },
]

const sampleAIApps = () => [
  aiAgent("ai-claude", "Claude", "claude", 2),
  aiAgent("ai-codex", "Codex", "codex", 0),
]

describe("ChatAppsSection", () => {
  beforeEach(() => {
    resetChatAppsPrefsForTests()
    setSidebarDrill(null)
    mocks.activeProvider = ""
    mocks.activeAIAppId = ""
    vi.clearAllMocks()
  })

  afterEach(cleanup)

  it("defaults to compact icon-only tile view and toggles visible labels on/off", () => {
    render(() => (
      <ContextMenuProvider>
        <ChatAppsSection apps={sampleMessagingApps} aiApps={sampleAIApps} />
      </ContextMenuProvider>
    ))

    const list = screen.getByRole("list", { name: "Apps" })
    expect(list).toHaveAttribute("data-labels", "hidden")
    expect(list.querySelectorAll(".bot-app-tile__label")).toHaveLength(0)

    // Accessible names remain intact without visible labels.
    expect(screen.getByRole("button", { name: /Telegram/ })).toBeVisible()
    expect(screen.getByRole("button", { name: "Discord" })).toBeVisible()
    expect(screen.getByRole("button", { name: /Claude/ })).toBeVisible()
    expect(screen.getByRole("button", { name: "Codex" })).toBeVisible()

    // Unread badges render and cap at 99+.
    expect(
      screen.getByRole("img", { name: "3 unread messages" })
    ).toHaveTextContent("3")
    expect(
      screen.getByRole("img", { name: "120 unread messages" })
    ).toHaveTextContent("99+")

    // Toggle labels on.
    const labelToggle = screen.getByTestId("apps-toggle-labels")
    expect(labelToggle).toHaveAttribute("aria-pressed", "false")
    fireEvent.click(labelToggle)
    flush()

    expect(labelToggle).toHaveAttribute("aria-pressed", "true")
    expect(list).toHaveAttribute("data-labels", "shown")
    const labels = [...list.querySelectorAll(".bot-app-tile__label")].map(
      (el) => el.textContent
    )
    expect(labels).toEqual(["Telegram", "Discord", "Slack", "Claude", "Codex"])

    // Toggle labels back off.
    fireEvent.click(labelToggle)
    flush()
    expect(list).toHaveAttribute("data-labels", "hidden")
    expect(list.querySelectorAll(".bot-app-tile__label")).toHaveLength(0)
  })

  it("renders ChatGPT/OpenAI icon for Codex and Claude's brand color for Claude", () => {
    render(() => (
      <ContextMenuProvider>
        <ChatAppsSection apps={sampleMessagingApps} aiApps={sampleAIApps} />
      </ContextMenuProvider>
    ))

    const codexTile = screen.getByRole("button", { name: "Codex" })
    const codexTitle = codexTile.querySelector("svg title")?.textContent
    expect(codexTitle).toBe("OpenAI")

    const claudeTile = screen.getByRole("button", { name: /Claude/ })
    const claudePath = claudeTile.querySelector("svg path")
    expect(claudePath?.getAttribute("fill")).toBe("#D97757")
  })

  it("always renders solid brand-color tiles with no light tile toggle", () => {
    localStorage.setItem(
      CHAT_APPS_PREFS_STORAGE_KEY,
      JSON.stringify({ showLabels: false, tileStyle: "light", hiddenApps: [] })
    )
    hydrateChatAppsPrefsForTests()

    render(() => (
      <ContextMenuProvider>
        <ChatAppsSection apps={sampleMessagingApps} aiApps={sampleAIApps} />
      </ContextMenuProvider>
    ))

    const list = screen.getByRole("list", { name: "Apps" })
    expect(list).toHaveAttribute("data-tile-style", "solid")
    const discordAvatar = list.querySelector(
      ".app-avatar[data-provider='discord']"
    ) as HTMLElement
    expect(discordAvatar).toHaveAttribute("data-tile-style", "solid")
    expect(discordAvatar.style.getPropertyValue("--app-tile-bg")).toBe(
      "#5865f2"
    )
    expect(screen.queryByTestId("apps-toggle-style")).toBeNull()

    // Edit mode does not expose light/color tile style options.
    fireEvent.click(screen.getByTestId("apps-edit-toggle"))
    flush()
    expect(screen.queryByTestId("apps-edit-bar")).toBeNull()
    expect(screen.queryByTestId("apps-style-light")).toBeNull()
    expect(screen.queryByTestId("apps-style-solid")).toBeNull()
    expect(list).toHaveAttribute("data-tile-style", "solid")
  })

  it("lets users hide apps in edit mode, shows hidden count, and restores them individually or all at once", () => {
    render(() => (
      <ContextMenuProvider>
        <ChatAppsSection apps={sampleMessagingApps} aiApps={sampleAIApps} />
      </ContextMenuProvider>
    ))

    // Enter edit mode and hide Discord + Codex.
    fireEvent.click(screen.getByTestId("apps-edit-toggle"))
    flush()
    expect(screen.getByTestId("apps-edit-toggle")).toHaveTextContent("Done")

    fireEvent.click(screen.getByRole("button", { name: "Hide Discord" }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Hide Codex" }))
    flush()

    // Hidden apps tray appears with restore controls and solid tiles.
    const hiddenArea = screen.getByTestId("apps-hidden-area")
    expect(hiddenArea).toBeVisible()
    expect(screen.getByRole("list", { name: "Hidden apps" })).toHaveAttribute(
      "data-tile-style",
      "solid"
    )
    expect(
      screen.getByRole("button", { name: "Show Discord" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Show Codex" })
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Hide Discord" })).toBeNull()

    // Exit edit mode: compact "2 hidden" pill stays visible in header.
    fireEvent.click(screen.getByTestId("apps-edit-toggle"))
    flush()
    expect(screen.queryByTestId("apps-hidden-area")).toBeNull()
    const hiddenPill = screen.getByTestId("apps-hidden-count")
    expect(hiddenPill).toHaveTextContent("2 hidden")

    // Clicking the hidden pill re-enters edit mode so the user can restore.
    fireEvent.click(hiddenPill)
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Show Discord" }))
    flush()
    expect(screen.getByRole("button", { name: "Hide Discord" })).toBeVisible()

    // "Show all" restores remaining hidden apps.
    fireEvent.click(screen.getByTestId("apps-show-all"))
    flush()
    expect(screen.queryByTestId("apps-hidden-area")).toBeNull()
    expect(screen.getByRole("button", { name: "Hide Codex" })).toBeVisible()
  })

  it("keeps a recovery control visible when every app is hidden", () => {
    render(() => (
      <ContextMenuProvider>
        <ChatAppsSection
          apps={() => [{ provider: "telegram", total: 4, unread: 0 }]}
        />
      </ContextMenuProvider>
    ))

    fireEvent.click(screen.getByTestId("apps-edit-toggle"))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Hide Telegram" }))
    flush()
    fireEvent.click(screen.getByTestId("apps-edit-toggle"))
    flush()

    expect(screen.getByTestId("apps-all-hidden")).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "Manage" }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Show Telegram" }))
    flush()
    expect(screen.getByRole("button", { name: "Hide Telegram" })).toBeVisible()
  })

  it("supports hiding an app from its right-click context menu", () => {
    render(() => (
      <ContextMenuProvider>
        <ChatAppsSection apps={sampleMessagingApps} aiApps={sampleAIApps} />
      </ContextMenuProvider>
    ))

    const discordTile = screen.getByRole("button", { name: "Discord" })
    fireEvent.contextMenu(discordTile)
    flush()
    fireEvent.click(screen.getByRole("menuitem", { name: "Hide from sidebar" }))
    flush()

    expect(screen.queryByRole("button", { name: "Discord" })).toBeNull()
    expect(screen.getByTestId("apps-hidden-count")).toHaveTextContent(
      "1 hidden"
    )
  })

  it("marks active app on desktop and drills in on click, but marks none active on mobile", () => {
    mocks.activeProvider = "telegram"
    const desktop = render(() => (
      <ContextMenuProvider>
        <ChatAppsSection apps={sampleMessagingApps} />
      </ContextMenuProvider>
    ))

    const telegram = screen.getByRole("button", { name: /Telegram/ })
    expect(telegram).toHaveAttribute("aria-current", "page")
    fireEvent.click(telegram)
    flush()
    expect(sidebarDrill()).toEqual({ kind: "app", provider: "telegram" })

    desktop.unmount()
    render(() => (
      <ContextMenuProvider>
        <ChatAppsSection apps={sampleMessagingApps} mobile />
      </ContextMenuProvider>
    ))
    expect(
      screen.getByRole("button", { name: /Telegram/ })
    ).not.toHaveAttribute("aria-current")
  })
})
