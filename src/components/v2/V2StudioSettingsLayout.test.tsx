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
import { visibleNavigationSpaceItems } from "@/components/modals/Settings/settingsNav"
import V2StudioSettingsLayout from "./V2StudioSettingsLayout"

vi.mock("@/hooks/useMediaQuery", () => ({ useMediaQuery: () => () => true }))
vi.mock("./v2ListMotion", () => ({ createV2ListMotion: () => () => {} }))
afterEach(cleanup)

describe("Studio Settings keyboard navigation", () => {
  it("reveals End and Home targets in the section list without moving content", async () => {
    const [active, setActive] = createSignal<SettingsSurfaceTab>("preferences")
    render(() => (
      <V2StudioSettingsLayout
        enabled
        space="settings"
        activeTab={active()}
        items={visibleNavigationSpaceItems("settings", () => true)}
        onSelect={setActive}
      >
        <div data-testid="settings-content-scroll" />
      </V2StudioSettingsLayout>
    ))
    const navigation = screen.getByRole("tablist", {
      name: "Settings sections",
    })
    const tabs = screen.getAllByRole("tab")
    const first = tabs[0]
    const last = tabs[tabs.length - 1]
    const content = screen.getByTestId("settings-content-scroll")
    content.scrollTop = 250
    Object.defineProperties(navigation, {
      clientHeight: { configurable: true, value: 200 },
      clientWidth: { configurable: true, value: 220 },
    })
    vi.spyOn(navigation, "getBoundingClientRect").mockImplementation(
      () => new DOMRect(0, 100, 220, 200)
    )
    vi.spyOn(first, "getBoundingClientRect").mockImplementation(
      () => new DOMRect(10, 120 - navigation.scrollTop, 200, 42)
    )
    vi.spyOn(last, "getBoundingClientRect").mockImplementation(
      () => new DOMRect(10, 600 - navigation.scrollTop, 200, 42)
    )
    const lastFocus = vi.spyOn(last, "focus")
    const appearance = screen.getByRole("tab", { name: "Appearance" })
    appearance.focus()
    await fireEvent.keyDown(appearance, { key: "End" })
    await waitFor(() => expect(last).toHaveFocus())
    expect(lastFocus).toHaveBeenCalledWith({ preventScroll: true })
    expect(navigation.scrollTop).toBe(345)
    expect(last.getBoundingClientRect().bottom).toBeLessThan(300)
    expect(content.scrollTop).toBe(250)

    await fireEvent.keyDown(last, { key: "Home" })
    await waitFor(() => expect(first).toHaveFocus())
    expect(navigation.scrollTop).toBe(17)
    expect(first.getBoundingClientRect().top).toBeGreaterThan(100)
    expect(content.scrollTop).toBe(250)
  })
})
