import { flush } from "solid-js"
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
import { visibleSettingsTabItems } from "@/components/modals/Settings/settingsNav"
import StudioSettingsNav from "./StudioSettingsNav"

// The Workflows item's suggestion count has its own tests; it reads the
// account's suggestions, which this suite does not set up.
vi.mock("@/components/workflows/WorkflowsNavCount", () => ({
  SettingsNavCount: () => null,
}))

afterEach(cleanup)

describe("shared Settings navigation", () => {
  it.each([false, true])(
    "reveals End and Home without moving content (sidebar: %s)",
    async (inSidebar) => {
      const [active, setActive] =
        createSignal<SettingsSurfaceTab>("preferences")
      render(() => (
        <div class={inSidebar ? "studio-sidebar" : undefined}>
          <StudioSettingsNav
            activeTab={active()}
            items={visibleSettingsTabItems(() => true)}
            onSelect={setActive}
          />
          <div data-testid="settings-content-scroll" />
        </div>
      ))
      const navigation = screen.getByRole("tablist", {
        name: "Settings sections",
      })
      const scrollOwner = inSidebar ? navigation.parentElement! : navigation
      const tabs = screen.getAllByRole("tab")
      const first = tabs[0]
      const last = tabs[tabs.length - 1]
      const content = screen.getByTestId("settings-content-scroll")
      content.scrollTop = 250
      Object.defineProperties(scrollOwner, {
        clientHeight: { configurable: true, value: 200 },
        clientWidth: { configurable: true, value: 220 },
      })
      vi.spyOn(scrollOwner, "getBoundingClientRect").mockImplementation(
        () => new DOMRect(0, 100, 220, 200)
      )
      vi.spyOn(first, "getBoundingClientRect").mockImplementation(
        () => new DOMRect(10, 120 - scrollOwner.scrollTop, 200, 42)
      )
      vi.spyOn(last, "getBoundingClientRect").mockImplementation(
        () => new DOMRect(10, 600 - scrollOwner.scrollTop, 200, 42)
      )
      const lastFocus = vi.spyOn(last, "focus")
      const appearance = screen.getByRole("tab", { name: "Appearance" })
      appearance.focus()
      await fireEvent.keyDown(appearance, { key: "End" })
      flush()
      await waitFor(() => expect(last).toHaveFocus())
      expect(lastFocus).toHaveBeenCalledWith({ preventScroll: true })
      expect(scrollOwner.scrollTop).toBe(345)
      expect(last.getBoundingClientRect().bottom).toBeLessThan(300)
      expect(content.scrollTop).toBe(250)

      await fireEvent.keyDown(last, { key: "Home" })
      flush()
      await waitFor(() => expect(first).toHaveFocus())
      expect(scrollOwner.scrollTop).toBe(17)
      expect(first.getBoundingClientRect().top).toBeGreaterThan(100)
      expect(content.scrollTop).toBe(250)
    }
  )

  it("lists the former Customize pages as Settings sections (DITTO-2472)", () => {
    render(() => (
      <StudioSettingsNav
        activeTab="models"
        items={visibleSettingsTabItems(() => true)}
        onSelect={() => {}}
      />
    ))
    const navigation = screen.getByRole("tablist", {
      name: "Settings sections",
    })
    expect(navigation).toHaveAttribute("aria-orientation", "vertical")
    expect(screen.getByText("Ditto")).toBeInTheDocument()
    expect(screen.getByText("Connections")).toBeInTheDocument()
    for (const name of ["Models", "Workflows", "Connectors", "Appearance"])
      expect(screen.getByRole("tab", { name })).toBeInTheDocument()
    expect(screen.getByRole("tab", { name: "Models" })).toHaveAttribute(
      "aria-selected",
      "true"
    )
    expect(screen.queryByText("Customize")).toBeNull()
  })
})
