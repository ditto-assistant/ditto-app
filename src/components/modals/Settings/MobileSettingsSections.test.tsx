import { flush } from "solid-js"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal, Show } from "solid-js"
import { createHotkey } from "@/lib/hotkeys"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { SettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { msg } from "@/i18n"
import { SettingsSectionSelector } from "./MobileSettingsSections"
import { visibleNavigationSpaceItems } from "./settingsNav"

// The Workflows item's suggestion count has its own tests; it reads the
// account's suggestions, which this suite does not set up.
vi.mock("@/components/workflows/WorkflowsNavCount", () => ({
  SettingsNavCount: () => null,
}))

afterEach(cleanup)

function setup(initial: SettingsSurfaceTab = "general") {
  const [active, setActive] = createSignal(initial)
  const change = vi.fn((tab: SettingsSurfaceTab) => setActive(tab))
  const [items, setItems] = createSignal(
    visibleNavigationSpaceItems("settings", () => true)
  )
  render(() => (
    <SettingsSectionSelector
      items={items()}
      activeTab={active()}
      onSelect={change}
    />
  ))
  return {
    trigger: screen.getByRole("button", { name: "Settings section" }),
    change,
    setActive,
    setItems,
  }
}

describe("mobile Settings section picker", () => {
  it.each(["document", "window"] as const)(
    "delivers %s hotkeys after Solid delegated handlers without bypassing event ownership",
    (target) => {
      const shortcut = vi.fn()
      const delegated = vi.fn()
      let claimed = false
      function Host() {
        createHotkey("Escape", shortcut, {
          target: target === "document" ? document : window,
          preventDefault: false,
          stopPropagation: false,
        })
        return (
          <button
            onKeyDown={(event) => {
              delegated()
              if (claimed) event.stopPropagation()
            }}
          >
            Shortcut target
          </button>
        )
      }
      render(() => <Host />)
      const button = screen.getByRole("button", { name: "Shortcut target" })
      fireEvent.keyDown(button, { key: "Escape" })
      expect(delegated).toHaveBeenCalledOnce()
      expect(shortcut).toHaveBeenCalledOnce()
      fireEvent.keyUp(button, { key: "Escape" })
      claimed = true
      fireEvent.keyDown(button, { key: "Escape" })
      expect(delegated).toHaveBeenCalledTimes(2)
      expect(shortcut).toHaveBeenCalledOnce()
    }
  )

  it("shows the navigation space while describing the current section", async () => {
    const change = vi.fn()
    render(() => (
      <SettingsSectionSelector
        items={visibleNavigationSpaceItems("ai", () => true)}
        activeTab="models"
        contextLabel="Agents & AI"
        label="Agents & AI section"
        onSelect={change}
      />
    ))
    const trigger = screen.getByRole("button", { name: "Agents & AI section" })
    expect(trigger).toHaveAccessibleDescription("Models")
    expect(trigger).toHaveTextContent("Agents & AI")
    await fireEvent.keyDown(trigger, { key: "ArrowDown" })
    expect(
      await screen.findByRole("menuitemradio", { name: "Models" })
    ).toHaveAttribute("aria-checked", "true")
    expect(change).not.toHaveBeenCalled()
  })

  it("retains open menu rows, focus and scroll across fresh same-ID items", async () => {
    const { trigger, change, setItems } = setup("preferences")
    trigger.focus()
    await fireEvent.keyDown(trigger, { key: "ArrowDown" })
    const menu = await screen.findByRole("menu", { name: "Settings section" })
    await waitFor(() =>
      expect(document.activeElement?.getAttribute("role")).toBe("menuitemradio")
    )
    const preferences = screen.getByRole("menuitemradio", {
      name: "Appearance",
    })
    preferences.focus()
    menu.scrollTop = 176
    const removed: Node[] = []
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.removedNodes) {
          if (node === preferences || node.contains(preferences))
            removed.push(node)
        }
      }
    })
    observer.observe(menu, { childList: true, subtree: true })
    try {
      // visibleNavigationSpaceItems builds new objects when unchanged feature flags
      // refresh. Keep the same live option a pending scroll/click targets.
      setItems(visibleNavigationSpaceItems("settings", () => true))
      flush()
      await Promise.resolve()
      expect(screen.getByRole("menu", { name: "Settings section" })).toBe(menu)
      expect(
        screen.getByRole("menuitemradio", {
          name: "Appearance",
        })
      ).toBe(preferences)
      expect(removed).toHaveLength(0)
      expect(preferences).toHaveFocus()
      expect(menu.scrollTop).toBe(176)
      expect(trigger).toHaveAttribute("aria-expanded", "true")
      expect(change).not.toHaveBeenCalled()
    } finally {
      observer.disconnect()
    }
  })

  it("updates retained option labels and typeahead while removing gated options", async () => {
    const { trigger, change, setItems, setActive } = setup("preferences")
    trigger.focus()
    await fireEvent.keyDown(trigger, { key: "ArrowDown" })
    await screen.findByRole("menu")
    const account = screen.getByRole("menuitemradio", { name: "Profile" })
    await waitFor(() => expect(account).toHaveFocus())
    const preferences = screen.getByRole("menuitemradio", {
      name: "Appearance",
    })
    expect(
      screen.getByRole("menuitemradio", { name: "Notifications" })
    ).toBeVisible()
    setItems(
      visibleNavigationSpaceItems("settings", () => false).map((item) =>
        item.id === "preferences"
          ? { ...item, label: msg("Zebra appearance") }
          : item
      )
    )
    flush()
    expect(
      screen.queryByRole("menuitemradio", { name: "Notifications" })
    ).toBeNull()
    expect(
      screen.getByRole("menuitemradio", { name: "Zebra appearance" })
    ).toBe(preferences)
    expect(preferences).toHaveAttribute("aria-checked", "true")
    expect(trigger).toHaveAccessibleDescription("Zebra appearance")
    expect(account).toHaveFocus()
    // Selecting the already-checked radio correctly emits no change; first
    // move the external selection, then exercise the refreshed typeahead item.
    setActive("general")
    flush()
    await fireEvent.keyDown(account, { key: "z" })
    await waitFor(() => expect(preferences).toHaveFocus())
    await fireEvent.keyDown(preferences, { key: "Enter" })
    expect(change).toHaveBeenCalledExactlyOnceWith("preferences")
    await waitFor(() => expect(trigger).toHaveFocus())
  })

  it.each(["ArrowDown", "pointer"])(
    "owns immediate Escape before autofocus after %s, ahead of the Settings hotkey",
    async (input) => {
      const closeSettings = vi.fn()
      const change = vi.fn()
      function SettingsHost() {
        const [visible, setVisible] = createSignal(true)
        // Same real hotkey primitive, registration order and event policy as
        // ChatFeed's SettingsSurface. No modal is open in this regression.
        createHotkey(
          "Escape",
          (event) => {
            if (event.defaultPrevented) return
            event.preventDefault()
            closeSettings()
            setVisible(false)
            flush()
          },
          { ignoreInputs: false, preventDefault: false, stopPropagation: false }
        )
        return (
          <Show when={visible()}>
            <section aria-label="Settings surface">
              <SettingsSectionSelector
                items={visibleNavigationSpaceItems("settings", () => true)}
                activeTab="consoles"
                onSelect={change}
              />
            </section>
          </Show>
        )
      }
      render(() => <SettingsHost />)
      flush()
      const trigger = screen.getByRole("button", { name: "Settings section" })
      trigger.focus()
      // Dispatch without awaiting autofocus: the expanded menu is already
      // visible while Kobalte's deferred focus task has not run yet.
      if (input === "pointer") {
        fireEvent.pointerDown(trigger, { pointerType: "mouse", button: 0 })
        flush()
        fireEvent.pointerUp(trigger, { pointerType: "mouse", button: 0 })
        flush()
        fireEvent.click(trigger)
        flush()
      } else fireEvent.keyDown(trigger, { key: "ArrowDown" })
      flush()
      expect(
        screen.getByRole("menu", { name: "Settings section" })
      ).toBeVisible()
      expect(trigger).toHaveAttribute("aria-expanded", "true")
      expect(trigger).toHaveFocus()
      fireEvent.keyDown(trigger, { key: "Escape" })
      flush()
      expect(closeSettings).not.toHaveBeenCalled()
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())
      await waitFor(() => expect(trigger).toHaveFocus())
      expect(
        screen.getByRole("region", { name: "Settings surface" })
      ).toBeVisible()
      expect(change).not.toHaveBeenCalled()
      // Release the first press so the hotkey's repeat guard accepts the next.
      fireEvent.keyUp(trigger, { key: "Escape" })
      flush()
      // Once the picker is closed, a subsequent Escape still belongs to Settings.
      fireEvent.keyDown(trigger, { key: "Escape" })
      flush()
      expect(closeSettings).toHaveBeenCalledOnce()
    }
  )

  it.each(["ArrowDown", "ArrowUp", "Enter", " "])(
    "opens with %j and restores focus on Escape without navigating",
    async (key) => {
      const { trigger, change } = setup()
      trigger.focus()
      await fireEvent.keyDown(trigger, { key })
      const menu = await screen.findByRole("menu", { name: "Settings section" })
      expect(menu.closest(".v2-studio-settings-disclosure")).not.toBeNull()
      expect(menu.querySelectorAll('[role="group"]').length).toBeGreaterThan(1)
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

  it("reveals the last option on ArrowUp and the first on reopening without moving the page", async () => {
    const { trigger, change } = setup()
    const menu = document.querySelector<HTMLElement>(
      ".v2-studio-settings-section-groups"
    )!
    const rows = menu.querySelectorAll<HTMLElement>('[role="menuitemradio"]')
    const first = rows[0]
    const last = rows[rows.length - 1]
    const page = menu.parentElement!
    page.scrollTop = 90
    Object.defineProperties(menu, {
      clientHeight: { configurable: true, value: 200 },
      clientWidth: { configurable: true, value: 300 },
    })
    vi.spyOn(menu, "getBoundingClientRect").mockImplementation(
      () => new DOMRect(0, 100, 300, 200)
    )
    vi.spyOn(first, "getBoundingClientRect").mockImplementation(
      () => new DOMRect(10, 120 - menu.scrollTop, 130, 44)
    )
    vi.spyOn(last, "getBoundingClientRect").mockImplementation(
      () => new DOMRect(150, 600 - menu.scrollTop, 130, 44)
    )
    const lastFocus = vi.spyOn(last, "focus")
    trigger.focus()
    await fireEvent.keyDown(trigger, { key: "ArrowUp" })
    await waitFor(() => expect(last).toHaveFocus())
    expect(lastFocus).toHaveBeenCalledWith({ preventScroll: true })
    expect(menu.scrollTop).toBe(347)
    expect(last.getBoundingClientRect().bottom).toBeLessThan(300)
    expect(page.scrollTop).toBe(90)

    await fireEvent.keyDown(last, { key: "Escape" })
    await fireEvent.keyDown(trigger, { key: "ArrowDown" })
    await waitFor(() => expect(first).toHaveFocus())
    expect(menu.scrollTop).toBe(17)
    expect(first.getBoundingClientRect().top).toBeGreaterThan(100)
    expect(page.scrollTop).toBe(90)
    expect(change).not.toHaveBeenCalled()
  })

  it("navigates with typeahead and Enter, keeping the same trigger and current selection", async () => {
    const { trigger, change } = setup()
    trigger.focus()
    await fireEvent.keyDown(trigger, { key: "ArrowDown" })
    const account = await screen.findByRole("menuitemradio", {
      name: "Profile",
    })
    await waitFor(() => expect(account).toHaveFocus())
    await fireEvent.keyDown(account, { key: "a" })
    const appearance = screen.getByRole("menuitemradio", {
      name: "Appearance",
    })
    await waitFor(() => expect(appearance).toHaveFocus())
    await fireEvent.keyDown(appearance, { key: "Enter" })
    await waitFor(() => expect(trigger).toHaveFocus())
    expect(change).toHaveBeenCalledExactlyOnceWith("preferences")
    expect(screen.getByRole("button", { name: "Settings section" })).toBe(
      trigger
    )
    expect(trigger).toHaveAccessibleDescription("Appearance")
    await fireEvent.keyDown(trigger, { key: "ArrowDown" })
    expect(
      await screen.findByRole("menuitemradio", {
        name: "Appearance",
      })
    ).toHaveAttribute("aria-checked", "true")
  })

  it("selects by touch and reflects external deep-link changes without replacing the trigger", async () => {
    const { trigger, change, setActive } = setup("consoles")
    expect(trigger).toHaveAccessibleDescription("Admin & developer")
    await fireEvent.pointerDown(trigger, { pointerType: "touch", button: 0 })
    await fireEvent.pointerUp(trigger, { pointerType: "touch", button: 0 })
    await fireEvent.click(trigger)
    const preferences = await screen.findByRole("menuitemradio", {
      name: "Appearance",
    })
    await fireEvent.pointerDown(preferences, {
      pointerType: "touch",
      button: 0,
    })
    await fireEvent.pointerUp(preferences, { pointerType: "touch", button: 0 })
    await fireEvent.click(preferences)
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())
    expect(change).toHaveBeenCalledExactlyOnceWith("preferences")
    setActive("usage")
    flush()
    expect(trigger).toHaveAccessibleDescription("Plans & usage")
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
