import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ChatAgent } from "@/api/chatAgents"
import { ContextMenuProvider } from "@/components/ui/context-menu"
import { MOBILE_LONG_PRESS_MS } from "@/lib/mobileLongPress"
import ChatAppsSection from "./ChatAppsSection"
import { setSidebarDrill, sidebarDrill } from "./agentPane"
import {
  CHAT_APPS_PREFS_STORAGE_KEY,
  chatAppOrder,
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

  it("always renders compact icon-only tiles with no label toggle button", () => {
    localStorage.setItem(
      CHAT_APPS_PREFS_STORAGE_KEY,
      JSON.stringify({ showLabels: true, hiddenApps: [] })
    )
    hydrateChatAppsPrefsForTests()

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

    // Tiles show no visible unread badge; the count stays in the name.
    expect(
      screen.getByRole("button", { name: /Telegram, 3 unread messages/ })
    ).toBeVisible()
    expect(
      screen.getByRole("button", { name: /Slack, 120 unread messages/ })
    ).toBeVisible()
    expect(document.querySelector(".bot-app-tile__badge")).toBeNull()

    // Label toggle button is removed while the edit/settings toggle remains.
    expect(screen.queryByTestId("apps-toggle-labels")).toBeNull()
    expect(
      screen.queryByRole("button", { name: /(hide|show) app labels/i })
    ).toBeNull()
    expect(screen.getByTestId("apps-edit-toggle")).toHaveAttribute(
      "aria-label",
      "Edit apps"
    )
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

  it.each([false, true])(
    "follows keyboard edit controls without moving pointer focus (mobile %s)",
    async (mobile) => {
      render(() => (
        <ContextMenuProvider>
          <ChatAppsSection
            mobile={mobile}
            apps={() => [{ provider: "telegram", total: 4, unread: 0 }]}
          />
        </ContextMenuProvider>
      ))
      const toggle = () => screen.getByTestId("apps-edit-toggle")
      const press = async (button: HTMLElement, detail = 0) => {
        button.focus()
        fireEvent.click(button, { detail })
        flush()
        await new Promise(requestAnimationFrame)
      }
      await press(toggle())
      expect.soft(toggle()).toHaveFocus()
      await press(screen.getByRole("button", { name: "Hide Telegram" }))
      await press(toggle())
      expect.soft(toggle()).toHaveFocus()
      await press(toggle())
      expect.soft(toggle()).toHaveFocus()
      await press(toggle(), 1)
      expect(toggle()).not.toHaveFocus()
      await press(screen.getByRole("button", { name: "Manage" }))
      expect.soft(toggle()).toHaveFocus()
      await press(toggle())
      await press(toggle(), 1)
      expect(toggle()).not.toHaveFocus()
    }
  )

  it.each([false, true])(
    "returns focus after desktop Escape only from inside the editor (outside %s)",
    async (outside) => {
      render(() => (
        <ContextMenuProvider>
          <button type="button">Outside</button>
          <ChatAppsSection apps={sampleMessagingApps} aiApps={sampleAIApps} />
        </ContextMenuProvider>
      ))
      fireEvent.click(screen.getByTestId("apps-edit-toggle"), { detail: 1 })
      flush()
      const other = screen.getByRole("button", { name: "Outside" })
      const source = outside
        ? other
        : screen.getByRole("button", { name: "Done" })
      source.focus()
      fireEvent.keyDown(source, { key: "Escape" })
      flush()
      await new Promise(requestAnimationFrame)
      const edit = screen.getByRole("button", { name: "Edit apps" })
      expect(outside ? other : edit).toHaveFocus()
    }
  )

  it("lets users hide apps in edit mode, keeps the header free of a hidden count, and restores them individually or all at once", () => {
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

    // Exit edit mode: Edit apps is the only way back in, with no count beside it.
    fireEvent.click(screen.getByTestId("apps-edit-toggle"))
    flush()
    expect(screen.queryByTestId("apps-hidden-area")).toBeNull()
    expect(screen.queryByText(/\d+ hidden/)).toBeNull()

    // Edit apps re-enters edit mode so the user can restore.
    fireEvent.click(screen.getByRole("button", { name: "Edit apps" }))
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
    fireEvent.click(screen.getByRole("button", { name: "Edit apps" }))
    flush()
    expect(screen.getByRole("button", { name: "Show Discord" })).toBeVisible()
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

  it("lets desktop users enter edit mode with drag handles, drag tiles to reorder with a visible drop target, and persist across reload", () => {
    const view = render(() => (
      <ContextMenuProvider>
        <ChatAppsSection apps={sampleMessagingApps} aiApps={sampleAIApps} />
      </ContextMenuProvider>
    ))

    const list = screen.getByRole("list", { name: "Apps" })
    const tileKeys = () =>
      [...list.querySelectorAll(".bot-app-tile")].map((el) =>
        el.getAttribute("data-app-key")
      )

    expect(tileKeys()).toEqual([
      "provider:telegram",
      "provider:discord",
      "provider:slack",
      "agent:ai-claude",
      "agent:ai-codex",
    ])

    // Enter desktop edit mode: tiles expose drag affordances and minus badges.
    fireEvent.click(screen.getByTestId("apps-edit-toggle"))
    flush()
    expect(screen.getAllByTestId("apps-drag-handle")).toHaveLength(5)
    expect(screen.getAllByTestId("apps-hide-tile")).toHaveLength(5)

    // Assign measurable geometry to the 5 grid slots (single row, 40px tiles, 8px gap).
    const items = [
      ...list.querySelectorAll<HTMLElement>("[data-app-slot-index]"),
    ]
    items.forEach((item, idx) => {
      const left = idx * 48
      vi.spyOn(item, "getBoundingClientRect").mockReturnValue({
        left,
        top: 0,
        right: left + 40,
        bottom: 40,
        width: 40,
        height: 40,
        x: left,
        y: 0,
        toJSON: () => ({}),
      })
    })

    // Drag Codex (slot 4, x=192..232) to Telegram's slot (slot 0, x=0..40).
    const codexTile = screen.getByRole("button", { name: "Reorder Codex" })
    codexTile.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        pointerId: 1,
        pointerType: "mouse",
        button: 0,
        clientX: 212,
        clientY: 20,
      })
    )
    window.dispatchEvent(
      new PointerEvent("pointermove", {
        bubbles: true,
        cancelable: true,
        pointerId: 1,
        pointerType: "mouse",
        clientX: 20,
        clientY: 20,
      })
    )
    flush()

    // While dragging: visible drop target slot and lifted floating ghost render.
    const dropTarget = list.querySelector("[data-drop-target]")
    expect(dropTarget).not.toBeNull()
    expect(dropTarget).toHaveAttribute("data-app-key", "agent:ai-codex")
    expect(screen.getByTestId("apps-drag-ghost")).toHaveAttribute(
      "data-app-key",
      "agent:ai-codex"
    )
    expect(tileKeys()).toEqual([
      "agent:ai-codex",
      "provider:telegram",
      "provider:discord",
      "provider:slack",
      "agent:ai-claude",
    ])

    // Release commits and persists the new order.
    window.dispatchEvent(
      new PointerEvent("pointerup", {
        bubbles: true,
        pointerId: 1,
        pointerType: "mouse",
        clientX: 20,
        clientY: 20,
      })
    )
    flush()

    expect(screen.queryByTestId("apps-drag-ghost")).toBeNull()
    expect(chatAppOrder()).toEqual([
      "agent:ai-codex",
      "provider:telegram",
      "provider:discord",
      "provider:slack",
      "agent:ai-claude",
    ])

    // Survives remount / reload from storage while keeping hidden labels & solid tiles.
    view.unmount()
    hydrateChatAppsPrefsForTests()
    render(() => (
      <ContextMenuProvider>
        <ChatAppsSection apps={sampleMessagingApps} aiApps={sampleAIApps} />
      </ContextMenuProvider>
    ))
    const reloadedList = screen.getByRole("list", { name: "Apps" })
    expect(reloadedList).toHaveAttribute("data-labels", "hidden")
    expect(reloadedList).toHaveAttribute("data-tile-style", "solid")
    expect(
      [...reloadedList.querySelectorAll(".bot-app-tile")].map((el) =>
        el.getAttribute("data-app-key")
      )
    ).toEqual([
      "agent:ai-codex",
      "provider:telegram",
      "provider:discord",
      "provider:slack",
      "agent:ai-claude",
    ])
  })

  it.each([
    { key: "ArrowRight", ctrlKey: true },
    { key: "ArrowLeft", metaKey: true },
    { key: "ArrowUp", altKey: true },
    { key: "ArrowDown", shiftKey: true },
    { key: "ArrowRight", isComposing: true },
    { key: "ArrowLeft", keyCode: 229 },
  ])("leaves shortcuts and composition alone in edit mode (%o)", (init) => {
    render(() => (
      <ContextMenuProvider>
        <ChatAppsSection apps={sampleMessagingApps} aiApps={sampleAIApps} />
      </ContextMenuProvider>
    ))
    fireEvent.click(screen.getByTestId("apps-edit-toggle"))
    flush()
    const list = screen.getByRole("list", { name: "Apps" })
    const tiles = () =>
      [...list.querySelectorAll(".bot-app-tile")].map((el) =>
        el.getAttribute("data-app-key")
      )
    const before = tiles()
    const discord = screen.getByRole("button", { name: "Reorder Discord" })
    const allowed = fireEvent.keyDown(discord, init)
    flush()
    expect(tiles()).toEqual(before)
    expect(allowed).toBe(true)
  })

  it("supports keyboard reordering in edit mode and cancels in-flight drags on Escape", () => {
    render(() => (
      <ContextMenuProvider>
        <ChatAppsSection apps={sampleMessagingApps} aiApps={sampleAIApps} />
      </ContextMenuProvider>
    ))

    const list = screen.getByRole("list", { name: "Apps" })
    const tileKeys = () =>
      [...list.querySelectorAll(".bot-app-tile")].map((el) =>
        el.getAttribute("data-app-key")
      )

    fireEvent.click(screen.getByTestId("apps-edit-toggle"))
    flush()

    // Keyboard ArrowRight moves Telegram one slot right.
    const telegram = screen.getByRole("button", { name: "Reorder Telegram" })
    fireEvent.keyDown(telegram, { key: "ArrowRight" })
    flush()
    expect(tileKeys()).toEqual([
      "provider:discord",
      "provider:telegram",
      "provider:slack",
      "agent:ai-claude",
      "agent:ai-codex",
    ])

    // Start dragging Discord, move over Codex, then press Escape to cancel.
    const items = [
      ...list.querySelectorAll<HTMLElement>("[data-app-slot-index]"),
    ]
    items.forEach((item, idx) => {
      const left = idx * 48
      vi.spyOn(item, "getBoundingClientRect").mockReturnValue({
        left,
        top: 0,
        right: left + 40,
        bottom: 40,
        width: 40,
        height: 40,
        x: left,
        y: 0,
        toJSON: () => ({}),
      })
    })

    const discord = screen.getByRole("button", { name: "Reorder Discord" })
    discord.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        pointerId: 7,
        pointerType: "mouse",
        button: 0,
        clientX: 20,
        clientY: 20,
      })
    )
    window.dispatchEvent(
      new PointerEvent("pointermove", {
        bubbles: true,
        cancelable: true,
        pointerId: 7,
        pointerType: "mouse",
        clientX: 210,
        clientY: 20,
      })
    )
    flush()
    expect(screen.getByTestId("apps-drag-ghost")).toBeVisible()

    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
    )
    flush()
    expect(screen.queryByTestId("apps-drag-ghost")).toBeNull()
    expect(tileKeys()).toEqual([
      "provider:discord",
      "provider:telegram",
      "provider:slack",
      "agent:ai-claude",
      "agent:ai-codex",
    ])

    // Second Escape exits edit mode.
    const exitEscape = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    })
    window.dispatchEvent(exitEscape)
    flush()
    expect(exitEscape.defaultPrevented).toBe(true)
    expect(screen.getByTestId("apps-edit-toggle")).toHaveAttribute(
      "aria-expanded",
      "false"
    )

    // After exiting edit mode, the Escape listener must be detached so later
    // Escape presses are not intercepted.
    const postExitEscape = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    })
    window.dispatchEvent(postExitEscape)
    expect(postExitEscape.defaultPrevented).toBe(false)
  })

  it("supports iOS-style mobile press-and-hold edit mode, drag reorder, minus badge, Done and tap-outside exit", () => {
    vi.useFakeTimers()
    try {
      const outsideClick = vi.fn()
      render(() => (
        <ContextMenuProvider>
          <div>
            <ChatAppsSection
              apps={sampleMessagingApps}
              aiApps={sampleAIApps}
              mobile
            />
            <button
              type="button"
              data-testid="outside-area"
              onClick={outsideClick}
            >
              Outside
            </button>
          </div>
        </ContextMenuProvider>
      ))

      const makeTouchPointer = (
        type: string,
        init: { pointerId: number; clientX: number; clientY: number }
      ) => {
        const event = new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          pointerId: init.pointerId,
          pointerType: "touch",
          isPrimary: true,
          clientX: init.clientX,
          clientY: init.clientY,
        })
        Object.defineProperty(event, "pointerType", { value: "touch" })
        Object.defineProperty(event, "isPrimary", { value: true })
        return event
      }

      const section = screen.getByRole("region", { name: "Apps" })
      expect(section).toHaveAttribute("data-mobile", "")
      expect(section).not.toHaveAttribute("data-editing")

      // Press and hold Telegram enters mobile wiggle/edit mode without opening Telegram.
      const telegram = screen.getByRole("button", { name: /Telegram/ })
      telegram.dispatchEvent(
        makeTouchPointer("pointerdown", {
          pointerId: 10,
          clientX: 24,
          clientY: 24,
        })
      )
      vi.advanceTimersByTime(MOBILE_LONG_PRESS_MS)
      flush()

      expect(section).toHaveAttribute("data-editing", "")
      expect(screen.getByTestId("apps-edit-toggle")).toHaveTextContent("Done")
      expect(screen.getAllByTestId("apps-hide-tile")).toHaveLength(5)
      // Mobile relies on iOS wiggle state rather than desktop grip pills.
      expect(screen.queryByTestId("apps-drag-handle")).toBeNull()

      // Lifting finger + trailing synthetic click must not drill in or exit edit mode.
      window.dispatchEvent(
        makeTouchPointer("pointerup", {
          pointerId: 10,
          clientX: 24,
          clientY: 24,
        })
      )
      fireEvent.click(telegram)
      flush()
      expect(sidebarDrill()).toBeNull()
      expect(section).toHaveAttribute("data-editing", "")

      // Drag Slack (slot 2) to slot 0 on mobile.
      const list = screen.getByRole("list", { name: "Apps" })
      const items = [
        ...list.querySelectorAll<HTMLElement>("[data-app-slot-index]"),
      ]
      items.forEach((item, idx) => {
        const left = idx * 60
        vi.spyOn(item, "getBoundingClientRect").mockReturnValue({
          left,
          top: 0,
          right: left + 48,
          bottom: 48,
          width: 48,
          height: 48,
          x: left,
          y: 0,
          toJSON: () => ({}),
        })
      })

      const slack = screen.getByRole("button", { name: "Reorder Slack" })
      slack.dispatchEvent(
        makeTouchPointer("pointerdown", {
          pointerId: 11,
          clientX: 144,
          clientY: 24,
        })
      )
      window.dispatchEvent(
        makeTouchPointer("pointermove", {
          pointerId: 11,
          clientX: 24,
          clientY: 24,
        })
      )
      window.dispatchEvent(
        makeTouchPointer("pointerup", {
          pointerId: 11,
          clientX: 24,
          clientY: 24,
        })
      )
      flush()

      expect(
        [...list.querySelectorAll(".bot-app-tile")].map((el) =>
          el.getAttribute("data-app-key")
        )
      ).toEqual([
        "provider:slack",
        "provider:telegram",
        "provider:discord",
        "agent:ai-claude",
        "agent:ai-codex",
      ])

      // Tapping the minus badge hides Discord while staying in edit mode.
      fireEvent.click(screen.getByRole("button", { name: "Hide Discord" }))
      flush()
      expect(screen.getByTestId("apps-hidden-area")).toBeVisible()
      expect(section).toHaveAttribute("data-editing", "")

      // Tapping outside exits mobile edit mode and suppresses accidental outside click.
      const outside = screen.getByTestId("outside-area")
      outside.dispatchEvent(
        makeTouchPointer("pointerdown", {
          pointerId: 12,
          clientX: 200,
          clientY: 400,
        })
      )
      fireEvent.click(outside)
      flush()
      expect(section).not.toHaveAttribute("data-editing")
      expect(outsideClick).not.toHaveBeenCalled()

      // After exiting mobile edit mode, the outside pointerdown listener must
      // be detached so subsequent taps outside work normally.
      vi.advanceTimersByTime(450)
      outside.dispatchEvent(
        makeTouchPointer("pointerdown", {
          pointerId: 14,
          clientX: 200,
          clientY: 400,
        })
      )
      fireEvent.click(outside)
      flush()
      expect(outsideClick).toHaveBeenCalledTimes(1)

      // Re-entering via long press and exiting with Done works cleanly too.
      const slackBtn = screen.getByRole("button", { name: /Slack/ })
      slackBtn.dispatchEvent(
        makeTouchPointer("pointerdown", {
          pointerId: 13,
          clientX: 24,
          clientY: 24,
        })
      )
      vi.advanceTimersByTime(MOBILE_LONG_PRESS_MS)
      flush()
      expect(section).toHaveAttribute("data-editing", "")
      fireEvent.click(screen.getByTestId("apps-edit-toggle"))
      flush()
      expect(section).not.toHaveAttribute("data-editing")
    } finally {
      vi.useRealTimers()
    }
  })

  it("disables wiggle animation for prefers-reduced-motion users while preserving static edit styling", () => {
    const css = readFileSync(
      resolve("src/components/shell/BotSidebar.css"),
      "utf8"
    )
    expect(css).toContain("@keyframes bot-app-wiggle")
    expect(css).toMatch(
      /\.bot-chat-apps\[data-editing\]\[data-mobile\]\s+\.bot-app-tile-wrap\s*\{[^}]*animation:\s*bot-app-wiggle/
    )
    const reducedMotionMatch = css.match(
      /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{([\s\S]*?)\n\}/
    )
    expect(reducedMotionMatch).not.toBeNull()
    const reducedMotionBlock = reducedMotionMatch![1]
    expect(reducedMotionBlock).toContain(
      ".bot-chat-apps[data-editing][data-mobile] .bot-app-tile-wrap"
    )
    expect(reducedMotionBlock).toContain("animation: none")
  })

  it("preloads local-chats chunk on pointerenter/focus of Discord or Google Messages tiles without touching credentials", () => {
    const prevDesktop = window.dittoDesktop
    const channelStatusSpy = vi.fn()
    window.dittoDesktop = {
      channels: {
        channelStatus: channelStatusSpy,
      },
    } as unknown as typeof window.dittoDesktop
    try {
      render(() => (
        <ContextMenuProvider>
          <ChatAppsSection apps={sampleMessagingApps} aiApps={sampleAIApps} />
        </ContextMenuProvider>
      ))
      const discordBtn = screen.getByRole("button", { name: /Discord/ })
      fireEvent.pointerEnter(discordBtn)
      fireEvent.focus(discordBtn)
      // Preloading the JS chunk must never trigger channelStatus or credential restore.
      expect(channelStatusSpy).not.toHaveBeenCalled()
    } finally {
      window.dittoDesktop = prevDesktop
    }
  })
})
