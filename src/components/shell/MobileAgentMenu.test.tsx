import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { describe, expect, it, vi } from "vitest"
import MobileAgentMenu from "./MobileAgentMenu"

vi.mock("@/components/notifications/notificationList", () => ({
  unreadNotificationCount: () => 3,
}))

describe("MobileAgentMenu", () => {
  const setup = () => {
    const onOpen = vi.fn()
    const onHistory = vi.fn()
    const onMemory = vi.fn()
    render(() => (
      <MobileAgentMenu
        onOpen={onOpen}
        triggerRef={() => {}}
        onHistory={onHistory}
        onMemory={onMemory}
        onSearch={vi.fn()}
        onNotifications={vi.fn()}
        onDetails={vi.fn()}
        onTemporaryChat={vi.fn()}
      />
    ))
    const trigger = screen.getByRole("button", {
      name: "Chat actions, 3 unread notifications",
    })
    return { trigger, onHistory, onMemory, onOpen }
  }

  it.each(["Enter", " "])(
    "ignores held %j after notifications but accepts a fresh press",
    async (key) => {
      const { trigger, onOpen } = setup()
      trigger.focus()
      await fireEvent.keyDown(trigger, { key, repeat: true })
      flush()
      expect(onOpen).not.toHaveBeenCalled()
      expect(screen.queryByRole("menu")).toBeNull()
      await fireEvent.keyDown(trigger, { key })
      flush()
      expect(await screen.findByRole("menu")).toBeVisible()
    }
  )

  it("lets a long notification label wrap without shrinking the unread count", async () => {
    const { trigger } = setup()
    trigger.focus()
    await fireEvent.keyDown(trigger, { key: "ArrowDown" })
    flush()
    await screen.findByRole("menuitem", { name: /^Notifications/ })
    expect(screen.getByText("Notifications")).toHaveClass(
      "min-w-0",
      "wrap-anywhere"
    )
    expect(screen.getByText("3")).toHaveClass("shrink-0")
  })

  it("keeps unread status discoverable and hands history off after the menu closes", async () => {
    const { trigger, onHistory, onOpen } = setup()
    await fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" })
    flush()
    await screen.findByRole("menu")
    expect(onOpen).toHaveBeenCalledOnce()
    expect(onHistory).not.toHaveBeenCalled()
    const history = screen.getByRole("menuitem", { name: "Chat history" })
    await fireEvent.pointerDown(history, { button: 0, pointerType: "mouse" })
    await fireEvent.pointerUp(history, { button: 0, pointerType: "mouse" })
    await fireEvent.click(history)
    flush()
    await waitFor(() => expect(onHistory).toHaveBeenCalledOnce())
    expect(screen.queryByRole("menu")).toBeNull()
  })

  it("dismisses with Escape without opening a drawer and returns focus", async () => {
    const { trigger, onHistory, onMemory } = setup()
    trigger.focus()
    await fireEvent.keyDown(trigger, { key: "ArrowDown" })
    flush()
    const menu = await screen.findByRole("menu")
    expect(
      screen.getByRole("menuitem", { name: "Switch memory" })
    ).toBeVisible()
    await fireEvent.keyDown(menu, { key: "Escape" })
    flush()
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())
    await waitFor(() => expect(trigger).toHaveFocus())
    expect(onHistory).not.toHaveBeenCalled()
    expect(onMemory).not.toHaveBeenCalled()
  })

  it("offers only the actions it is handed (onboarding stages, DITTO-2775)", async () => {
    render(() => (
      <MobileAgentMenu
        triggerRef={() => {}}
        onSearch={vi.fn()}
        onNotifications={vi.fn()}
        onDetails={vi.fn()}
      />
    ))
    const trigger = screen.getByRole("button", {
      name: "Chat actions, 3 unread notifications",
    })
    trigger.focus()
    await fireEvent.keyDown(trigger, { key: "ArrowDown" })
    flush()
    await screen.findByRole("menu")
    const names = screen
      .getAllByRole("menuitem")
      .map((item) => item.textContent?.trim())
    expect(names).toEqual([
      "Search this chat",
      "Chat details",
      expect.stringMatching(/^Notifications/),
    ])
  })

  it("does not point at unread notifications it does not offer", () => {
    render(() => <MobileAgentMenu triggerRef={() => {}} onSearch={vi.fn()} />)
    expect(
      screen.getByRole("button", { name: "Chat actions" })
    ).toBeInTheDocument()
  })

  it("opens on the first touch tap with expanded state and floating-menu classes", async () => {
    const { trigger, onOpen } = setup()
    await fireEvent.pointerDown(trigger, { button: 0, pointerType: "touch" })
    await fireEvent.pointerUp(trigger, { button: 0, pointerType: "touch" })
    await fireEvent.click(trigger)
    flush()
    const menu = await screen.findByRole("menu")
    expect(onOpen).toHaveBeenCalledOnce()
    expect(trigger).toHaveAttribute("aria-expanded", "true")
    expect(trigger).toHaveAttribute("data-expanded")
    expect(menu).toHaveClass(
      "floating-menu",
      "portal-scope",
      "mobile-agent-menu-content"
    )
  })
})
