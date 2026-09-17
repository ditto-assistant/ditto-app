import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { SettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { getInteractiveOverlayRoot } from "@/lib/interactive-overlay-root"
import { SettingsSectionSelector } from "./MobileSettingsSections"
import { visibleSettingsNavItems } from "./settingsNav"

afterEach(cleanup)

function setup(initial: SettingsSurfaceTab = "general") {
  const [active, setActive] = createSignal(initial)
  const change = vi.fn((tab: SettingsSurfaceTab) => setActive(tab))
  const items = visibleSettingsNavItems(() => true)
  render(() => (
    <SettingsSectionSelector
      items={items}
      activeTab={active()}
      onSelect={change}
    />
  ))
  return {
    trigger: screen.getByRole("button", { name: "Settings section" }),
    change,
    setActive,
  }
}

describe("mobile Settings section picker", () => {
  it.each(["ArrowDown", "ArrowUp", "Enter", " "])(
    "opens with %j and restores focus on Escape without navigating",
    async (key) => {
      const { trigger, change } = setup()
      trigger.focus()
      await fireEvent.keyDown(trigger, { key })
      const menu = await screen.findByRole("menu", { name: "Settings section" })
      expect(getInteractiveOverlayRoot().contains(menu)).toBe(true)
      expect(menu).toHaveClass("v2-portal-scope")
      expect(menu.closest('[aria-hidden="true"], [inert]')).toBeNull()
      await waitFor(() =>
        expect(document.activeElement?.getAttribute("role")).toBe(
          "menuitemradio"
        )
      )
      await fireEvent.keyDown(document.activeElement!, { key: "Escape" })
      await waitFor(() => expect(trigger).toHaveFocus())
      expect(trigger).toHaveAttribute("aria-expanded", "false")
      expect(change).not.toHaveBeenCalled()
    }
  )

  it("navigates with typeahead and Enter, keeping the same trigger and current selection", async () => {
    const { trigger, change } = setup()
    trigger.focus()
    await fireEvent.keyDown(trigger, { key: "ArrowDown" })
    const account = await screen.findByRole("menuitemradio", {
      name: "Account",
    })
    await waitFor(() => expect(account).toHaveFocus())
    await fireEvent.keyDown(account, { key: "p" })
    const personalization = screen.getByRole("menuitemradio", {
      name: "Personalization",
    })
    await waitFor(() => expect(personalization).toHaveFocus())
    await fireEvent.keyDown(personalization, { key: "Enter" })
    await waitFor(() => expect(trigger).toHaveFocus())
    expect(change).toHaveBeenCalledExactlyOnceWith("preferences")
    expect(screen.getByRole("button", { name: "Settings section" })).toBe(
      trigger
    )
    expect(trigger).toHaveAccessibleDescription("Personalization")
    await fireEvent.keyDown(trigger, { key: "ArrowDown" })
    expect(
      await screen.findByRole("menuitemradio", { name: "Personalization" })
    ).toHaveAttribute("aria-checked", "true")
  })

  it("selects by touch and reflects external deep-link changes without replacing the trigger", async () => {
    const { trigger, change, setActive } = setup("apps")
    expect(trigger).toHaveAccessibleDescription("Apps")
    await fireEvent.pointerDown(trigger, { pointerType: "touch", button: 0 })
    await fireEvent.pointerUp(trigger, { pointerType: "touch", button: 0 })
    await fireEvent.click(trigger)
    const models = await screen.findByRole("menuitemradio", { name: "Models" })
    await fireEvent.pointerDown(models, { pointerType: "touch", button: 0 })
    await fireEvent.pointerUp(models, { pointerType: "touch", button: 0 })
    await fireEvent.click(models)
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())
    expect(change).toHaveBeenCalledExactlyOnceWith("models")
    setActive("usage")
    expect(trigger).toHaveAccessibleDescription("Usage")
    expect(screen.getByRole("button", { name: "Settings section" })).toBe(
      trigger
    )
  })

  it("dismisses on outside focus without stealing it or navigating", async () => {
    const { trigger, change } = setup()
    render(() => <button>Outside picker</button>)
    trigger.focus()
    await fireEvent.keyDown(trigger, { key: "ArrowDown" })
    await screen.findByRole("menu")
    const outside = screen.getByRole("button", { name: "Outside picker" })
    outside.focus()
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())
    expect(outside).toHaveFocus()
    expect(change).not.toHaveBeenCalled()
  })
})
