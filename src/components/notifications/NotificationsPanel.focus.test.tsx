/// <reference lib="dom" />
import { createSignal, flush, Show } from "solid-js"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  notificationsPopoverOpen,
  resetNotificationsForTest,
  toggleNotificationsPopover,
  upsertNotification,
} from "@/components/notifications/notificationList"
import * as inbox from "@/hooks/useNotificationInbox"
import { setNotificationsDock } from "@/lib/notificationsDock"
import {
  cardSurfaceView,
  showCards,
  showChat,
} from "@/components/files/cardSurfaceState"
import {
  NotificationsPopover,
  NotificationsSurface,
} from "./NotificationsPanel"

vi.mock("@/hooks/useAgentTaskNavigation", () => ({
  requestAgentTask: vi.fn(),
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  requestAgentTasks: vi.fn(),
  requestFileSuggestionReview: vi.fn(),
  requestFriends: vi.fn(),
  requestThread: vi.fn(),
  requestSettings: vi.fn(),
}))

vi.mock("@/hooks/activeGraphParam", () => ({
  setActiveGraphAlias: vi.fn(),
}))

vi.mock("@/hooks/useWorkspaceDirectory", () => ({
  workspaceLabel: (workspace: { name?: string; alias: string }) =>
    workspace.name ?? workspace.alias,
  useWorkspaceDirectory: () => ({
    activeWorkspace: () => undefined,
    error: () => null,
    isPending: () => false,
    workspaces: () => [],
    selectWorkspace: vi.fn(),
  }),
}))

afterEach(() => {
  toggleNotificationsPopover(false)
  showChat()
  resetNotificationsForTest()
  flush()
})

function Harness() {
  return (
    <>
      <button type="button" class="card-indicator-toggle">
        Bell
      </button>
      <NotificationsPopover />
      <Show when={cardSurfaceView() === "cards"}>
        <NotificationsSurface onDone={() => void showChat()} />
      </Show>
    </>
  )
}

it.each(["dialog", "tabpanel"] as const)(
  "keeps keyboard retries in the notification %s",
  async (role) => {
    const [state, setState] = createSignal<"error" | "pending" | "ready">(
      "error"
    )
    const status = vi.spyOn(inbox, "inboxStatus").mockImplementation(state)
    const refresh = vi
      .spyOn(inbox, "refreshNotificationInbox")
      .mockImplementation(() => {
        setState("pending")
      })
    try {
      if (role === "dialog") {
        render(() => <NotificationsPopover />)
        toggleNotificationsPopover(true)
        flush()
      } else render(() => <NotificationsSurface />)
      const panel = screen.getByRole(role)
      const retry = await screen.findByRole("button", { name: "Try again" })
      retry.focus()
      fireEvent.click(retry, { detail: 0 })
      flush()
      expect(refresh).toHaveBeenCalledOnce()
      expect(retry).not.toBeInTheDocument()
      expect(panel).toHaveFocus()
      setState("error")
      flush()
      const again = screen.getByRole("button", { name: "Try again" })
      again.focus()
      fireEvent.click(again, { detail: 1 })
      flush()
      expect(panel).not.toHaveFocus()
      expect(refresh).toHaveBeenCalledTimes(2)
    } finally {
      refresh.mockRestore()
      status.mockRestore()
    }
  }
)

describe("Notifications full view focus (DITTO-4020)", () => {
  it("prevents held Enter from loading another page of notifications", () => {
    const older = vi.spyOn(inbox, "hasOlderNotifications").mockReturnValue(true)
    try {
      render(() => <NotificationsSurface />)
      const button = screen.getByRole("button", { name: "Load older" })
      button.focus()
      expect(fireEvent.keyDown(button, { key: "Enter", repeat: true })).toBe(
        false
      )
      for (const ime of [{ isComposing: true }, { keyCode: 229 }]) {
        expect(
          fireEvent.keyDown(button, { key: "Enter", repeat: true, ...ime })
        ).toBe(true)
      }
      expect(fireEvent.keyDown(button, { key: "Enter" })).toBe(true)
      expect(fireEvent.keyDown(button, { key: " " })).toBe(true)
    } finally {
      older.mockRestore()
    }
  })

  it.each([
    { key: "Home", ctrlKey: true },
    { key: "ArrowLeft", shiftKey: true },
    { key: "ArrowRight", altKey: true },
    { key: "ArrowLeft", metaKey: true },
    { key: "ArrowRight", isComposing: true },
    { key: "Home", keyCode: 229 },
  ])("leaves shortcuts and composing keys to the browser (%o)", (init) => {
    render(() => <Harness />)
    showCards()
    flush()
    const all = screen.getByRole("tab", { name: "All" })
    const needs = screen.getByRole("tab", { name: /Needs you/ })
    fireEvent.click(all)
    flush()
    all.focus()
    const allowed = fireEvent.keyDown(all, init)
    flush()
    expect(all).toHaveAttribute("aria-selected", "true")
    expect(all).toHaveFocus()
    expect(allowed).toBe(true)
    fireEvent.keyDown(all, { key: init.key })
    flush()
    expect(needs).toHaveAttribute("aria-selected", "true")
    expect(needs).toHaveFocus()
  })

  it.each(["drawer", "all", "needs", "elsewhere"])(
    "keeps focus after Mark all read (%s)",
    async (mode) => {
      upsertNotification({
        id: "local:ready",
        kind: "system",
        title: "Ready",
        body: "",
        timestamp: Date.now(),
      })
      render(() => <Harness />)
      if (mode === "drawer" || mode === "elsewhere")
        toggleNotificationsPopover(true)
      else showCards()
      flush()
      const mark = await screen.findByRole("button", { name: "Mark all read" })
      if (mode === "needs") {
        fireEvent.click(screen.getByRole("tab", { name: /Needs you/ }))
        flush()
      }
      const bell = screen.getByRole("button", { name: "Bell" })
      if (mode === "elsewhere") bell.focus()
      else mark.focus()
      fireEvent.click(mark)
      flush()
      await new Promise(requestAnimationFrame)
      if (mode === "drawer" || mode === "elsewhere") {
        expect(mark).not.toBeInTheDocument()
        const view = screen.getByRole("button", { name: "View all" })
        expect(mode === "drawer" ? view : bell).toHaveFocus()
        if (mode === "drawer") {
          expect(fireEvent.keyDown(view, { key: "Enter", repeat: true })).toBe(
            false
          )
          expect(fireEvent.keyDown(view, { key: "Enter" })).toBe(true)
          expect(fireEvent.keyDown(view, { key: " " })).toBe(true)
        }
      } else {
        expect(mark).toBeDisabled()
        expect(screen.getByRole("tab", { selected: true })).toHaveFocus()
      }
    }
  )

  it("moves focus into the full view on View all and back to the bell on Done", async () => {
    render(() => <Harness />)
    toggleNotificationsPopover(true)
    flush()

    const viewAll = screen.getByRole("button", { name: "View all" })
    viewAll.focus()
    fireEvent.click(viewAll)
    flush()

    expect(cardSurfaceView()).toBe("cards")
    await waitFor(() =>
      expect(document.activeElement?.getAttribute("role")).toBe("tab")
    )
    expect(document.activeElement?.getAttribute("aria-selected")).toBe("true")
    expect(
      document.activeElement?.closest("#v2-attention-card-surface")
    ).not.toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "Done" }))
    flush()

    expect(cardSurfaceView()).toBe("chat")
    await waitFor(() =>
      expect(document.activeElement).toBe(
        document.querySelector("button.card-indicator-toggle")
      )
    )
  })

  it("leaves focus alone on Done when it already moved somewhere real", async () => {
    render(() => (
      <>
        <Harness />
        <input aria-label="Elsewhere" />
      </>
    ))
    toggleNotificationsPopover(true)
    flush()
    fireEvent.click(screen.getByRole("button", { name: "View all" }))
    flush()
    await screen.findByRole("button", { name: "Done" })

    const elsewhere = screen.getByLabelText("Elsewhere")
    fireEvent.click(screen.getByRole("button", { name: "Done" }))
    elsewhere.focus()
    flush()
    await new Promise((resolve) => requestAnimationFrame(resolve))
    expect(document.activeElement).toBe(elsewhere)
  })

  it("drops a View all focus request when the view is left before it settles", async () => {
    render(() => <Harness />)
    toggleNotificationsPopover(true)
    flush()
    fireEvent.click(screen.getByRole("button", { name: "View all" }))
    // Leave the cards view in the same task, before the tab can take focus.
    showChat()
    flush()
    await new Promise((resolve) => requestAnimationFrame(resolve))
    ;(document.activeElement as HTMLElement | null)?.blur()

    showCards()
    flush()
    await screen.findByRole("button", { name: "Done" })
    await new Promise((resolve) => requestAnimationFrame(resolve))
    await new Promise((resolve) => requestAnimationFrame(resolve))
    expect(document.activeElement).toBe(document.body)
  })
})

describe("Notifications drawer Escape (DITTO-4089)", () => {
  it("closes the drawer before a page-level Escape handler sees it", () => {
    // Stands in for the Settings Escape hotkey: registered on document
    // before the drawer opened, so in bubble phase it ran first.
    const pageEscape = vi.fn()
    document.addEventListener("keydown", pageEscape)
    try {
      render(() => <Harness />)
      toggleNotificationsPopover(true)
      flush()
      const drawer = document.getElementById("header-notifications-drawer")
      expect(drawer?.getAttribute("data-active")).toBe("true")

      fireEvent.keyDown(drawer!, { key: "Escape" })
      flush()

      expect(notificationsPopoverOpen()).toBe(false)
      expect(pageEscape).not.toHaveBeenCalled()
    } finally {
      document.removeEventListener("keydown", pageEscape)
    }
  })

  it.each([
    { isComposing: true, keyCode: 27 },
    { isComposing: false, keyCode: 229 },
  ])("leaves composing Escape to the editor ($keyCode)", async (keys) => {
    render(() => (
      <>
        <Harness />
        <input aria-label="Composer" />
      </>
    ))
    toggleNotificationsPopover(true)
    flush()
    await Promise.resolve()
    const editor = screen.getByLabelText("Composer")
    editor.focus()
    expect(fireEvent.keyDown(editor, { key: "Escape", ...keys })).toBe(true)
    flush()
    expect(notificationsPopoverOpen()).toBe(true)
    expect(document.activeElement).toBe(editor)

    fireEvent.keyDown(editor, { key: "Escape" })
    flush()
    expect(notificationsPopoverOpen()).toBe(false)
  })

  it("closes from an editor that consumes Escape (chat composer)", () => {
    render(() => (
      <>
        <Harness />
        <div
          contenteditable="true"
          aria-label="Composer"
          onKeyDown={(event) => {
            if (event.key === "Escape") event.preventDefault()
          }}
        />
      </>
    ))
    toggleNotificationsPopover(true)
    flush()

    fireEvent.keyDown(screen.getByLabelText("Composer"), { key: "Escape" })
    flush()

    expect(notificationsPopoverOpen()).toBe(false)
  })
})

describe("Notifications docked at the side of the desktop shell", () => {
  afterEach(() => {
    setNotificationsDock(undefined)
    toggleNotificationsPopover(false)
    flush()
  })
  const dock = (besidePage: boolean) => {
    const resize = vi.fn()
    setNotificationsDock({ available: 1120, width: 500, resize, besidePage })
    render(() => <Harness />)
    toggleNotificationsPopover(true)
    flush()
    return {
      drawer: document.getElementById("header-notifications-drawer")!,
      resize,
    }
  }

  it("takes the width Chat details was dragged to, and resizes it", () => {
    const { drawer, resize } = dock(true)
    expect(drawer).toHaveAttribute("data-docked", "true")
    expect(drawer.style.getPropertyValue("--details-size")).toBe("500px")
    const divider = screen.getByRole("separator", {
      name: "Resize notifications",
    })
    fireEvent.keyDown(divider, { key: "End" })
    expect(resize).toHaveBeenLastCalledWith(740)
  })

  it("stays open while the chat beside it is used", () => {
    dock(true)
    fireEvent.pointerDown(document.body)
    flush()
    expect(notificationsPopoverOpen()).toBe(true)
  })

  it("closes on a press outside when it covers the page", () => {
    dock(false)
    fireEvent.pointerDown(document.body)
    flush()
    expect(notificationsPopoverOpen()).toBe(false)
  })
})
