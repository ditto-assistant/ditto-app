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
      const appearance = screen.getByRole("tab", { name: "General" })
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

  it("lists the former Customize pages as Settings pages (DITTO-2472, DITTO-2597)", () => {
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
    for (const heading of ["Personal", "Assistant", "More"])
      expect(screen.getByText(heading)).toBeInTheDocument()
    expect(screen.queryByText("Connections")).toBeNull()
    for (const name of [
      "Models",
      "On this computer",
      "Workflows",
      "Email sequences",
      "Connectors",
      "Email sequences",
      "General",
    ])
      expect(screen.getByRole("tab", { name })).toBeInTheDocument()
    // One entry per page, not per tab.
    expect(screen.getAllByRole("tab")).toHaveLength(15)
    expect(screen.queryByRole("tab", { name: "Ditto Code" })).toBeNull()
    expect(screen.queryByRole("tab", { name: "Agents" })).toBeNull()
    expect(screen.queryByRole("tab", { name: "Appearance" })).toBeNull()
    expect(screen.getByRole("tab", { name: "Models" })).toHaveAttribute(
      "aria-selected",
      "true"
    )
    expect(screen.queryByText("Customize")).toBeNull()
  })

  it("selects the page entry for any tab on that page", async () => {
    const [active, setActive] = createSignal<SettingsSurfaceTab>("keyboard")
    const select = vi.fn((tab: SettingsSurfaceTab) => setActive(tab))
    render(() => (
      <StudioSettingsNav
        activeTab={active()}
        items={visibleSettingsTabItems(() => true)}
        onSelect={select}
      />
    ))
    const general = screen.getByRole("tab", { name: "General" })
    expect(general).toHaveAttribute("id", "studio-settings-tab-preferences")
    expect(general).toHaveAttribute("aria-selected", "true")
    expect(general).toHaveAttribute("tabindex", "0")
    expect(
      screen
        .getAllByRole("tab")
        .filter((tab) => tab.getAttribute("aria-selected") === "true")
    ).toHaveLength(1)

    // Arrow keys move from the active tab's page, not from a missing entry.
    general.focus()
    expect(
      await fireEvent.keyDown(general, { key: "ArrowDown", altKey: true })
    ).toBe(true)
    expect(general).toHaveFocus()
    await fireEvent.keyDown(general, { key: "ArrowDown" })
    flush()
    expect(select).toHaveBeenLastCalledWith("general")

    setActive("ditto-mcp")
    flush()
    expect(screen.getByRole("tab", { name: "Connectors" })).toHaveAttribute(
      "aria-selected",
      "true"
    )
  })

  it("names each folded section with a tooltip to its right", async () => {
    render(() => (
      <StudioSettingsNav
        activeTab="general"
        items={visibleSettingsTabItems(() => true)}
        onSelect={() => {}}
        collapsed
      />
    ))
    const general = screen.getByRole("tab", { name: "General" })
    // The tooltip names it; no second, native tooltip on top.
    expect(general).not.toHaveAttribute("title")
    expect(screen.queryByRole("tooltip")).toBeNull()
    await fireEvent.pointerEnter(general, { pointerType: "mouse" })
    expect(await screen.findByRole("tooltip")).toHaveTextContent("General")
    await fireEvent.pointerLeave(general, { pointerType: "mouse" })
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull())
  })

  it("keeps the expanded list free of tooltips", async () => {
    render(() => (
      <StudioSettingsNav
        activeTab="general"
        items={visibleSettingsTabItems(() => true)}
        onSelect={() => {}}
      />
    ))
    const general = screen.getByRole("tab", { name: "General" })
    await fireEvent.pointerEnter(general, { pointerType: "mouse" })
    flush()
    expect(screen.queryByRole("tooltip")).toBeNull()
  })
})
