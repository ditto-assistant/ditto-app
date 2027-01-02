import { createSignal, flush } from "solid-js"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { SettingsSurfaceTab } from "@/hooks/useHomeScreen"
import SettingsPageTabs from "./SettingsPageTabs"
import { visibleSettingsTabItems } from "./settingsNav"

afterEach(cleanup)

function setup(initial: SettingsSurfaceTab) {
  const [active, setActive] = createSignal(initial)
  const select = vi.fn((tab: SettingsSurfaceTab) => setActive(tab))
  render(() => (
    <SettingsPageTabs
      items={visibleSettingsTabItems(() => true)}
      activeTab={active()}
      onSelect={select}
    />
  ))
  return { select, setActive }
}

describe("SettingsPageTabs", () => {
  it("renders nothing for a single-tab page", () => {
    setup("workflows")
    expect(screen.queryByRole("tablist")).toBeNull()
    expect(screen.queryByRole("tab")).toBeNull()
  })

  it("groups Ditto Code under Models and Teleport under Data controls", () => {
    const { setActive } = setup("ditto-code")
    expect(screen.getByRole("tablist", { name: "Models" })).toBeInTheDocument()
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Models",
      "Ditto Code",
    ])
    expect(screen.getByRole("tab", { name: "Ditto Code" })).toHaveAttribute(
      "aria-selected",
      "true"
    )
    setActive("teleport")
    flush()
    expect(
      screen.getByRole("tablist", { name: "Data controls" })
    ).toBeInTheDocument()
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Export & backup",
      "Import",
      "Teleport",
    ])
    expect(screen.getByRole("tab", { name: "Teleport" })).toHaveAttribute(
      "aria-selected",
      "true"
    )
  })

  it("renders the grouped page's tabs with the active one selected", () => {
    setup("keyboard")
    const strip = screen.getByRole("tablist", { name: "General" })
    const tabs = screen.getAllByRole("tab")
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      "Appearance",
      "Voice & audio",
      "Keyboard",
      "Notifications",
    ])
    expect(strip).toContainElement(tabs[0])
    expect(tabs.map((tab) => tab.getAttribute("aria-selected"))).toEqual([
      "false",
      "false",
      "true",
      "false",
    ])
    expect(tabs.map((tab) => tab.getAttribute("tabindex"))).toEqual([
      "-1",
      "-1",
      "0",
      "-1",
    ])
    expect(tabs[2]).toHaveAttribute("id", "settings-page-tab-keyboard")
  })

  it("selects a tab on click", async () => {
    const { select } = setup("usage")
    await fireEvent.click(screen.getByRole("tab", { name: "Receipts" }))
    expect(select).toHaveBeenCalledExactlyOnceWith("receipts")
    expect(screen.getByRole("tab", { name: "Receipts" })).toHaveAttribute(
      "aria-selected",
      "true"
    )
  })

  it("moves with ArrowRight, ArrowLeft, Home and End, wrapping and focusing", async () => {
    const { select } = setup("preferences")
    const strip = screen.getByRole("tablist", { name: "General" })
    expect(
      await fireEvent.keyDown(strip, { key: "ArrowRight", metaKey: true })
    ).toBe(true)
    expect(select).not.toHaveBeenCalled()
    await fireEvent.keyDown(strip, { key: "ArrowRight" })
    flush()
    expect(select).toHaveBeenLastCalledWith("voice")
    await waitFor(() =>
      expect(document.getElementById("settings-page-tab-voice")).toHaveFocus()
    )
    await fireEvent.keyDown(strip, { key: "End" })
    flush()
    expect(select).toHaveBeenLastCalledWith("notifications")
    await fireEvent.keyDown(strip, { key: "ArrowRight" })
    flush()
    expect(select).toHaveBeenLastCalledWith("preferences")
    await fireEvent.keyDown(strip, { key: "ArrowLeft" })
    flush()
    expect(select).toHaveBeenLastCalledWith("notifications")
    await fireEvent.keyDown(strip, { key: "Home" })
    flush()
    expect(select).toHaveBeenLastCalledWith("preferences")
    await waitFor(() =>
      expect(
        document.getElementById("settings-page-tab-preferences")
      ).toHaveFocus()
    )
    await fireEvent.keyDown(strip, { key: "a" })
    expect(select).toHaveBeenCalledTimes(5)
  })

  it("follows the active tab to another page", () => {
    const { setActive } = setup("import")
    expect(
      screen.getByRole("tablist", { name: "Data controls" })
    ).toBeInTheDocument()
    expect(screen.getByRole("tab", { name: "Import" })).toHaveAttribute(
      "aria-selected",
      "true"
    )
    // Delete account is a quiet tab of the single-tab Account page.
    setActive("danger")
    flush()
    expect(screen.queryByRole("tablist")).toBeNull()
    setActive("mcp")
    flush()
    expect(
      screen.getByRole("tablist", { name: "Connectors" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("tab", { name: "Custom tools (MCP)" })
    ).toHaveAttribute("aria-selected", "true")
    setActive("instructions")
    flush()
    expect(screen.queryByRole("tablist")).toBeNull()
  })

  it("names the page with showTitle, with or without a strip", () => {
    const [active, setActive] = createSignal<SettingsSurfaceTab>("general")
    render(() => (
      <SettingsPageTabs
        items={visibleSettingsTabItems(() => true)}
        activeTab={active()}
        onSelect={setActive}
        showTitle
      />
    ))
    // Account is a single-tab page: a heading, no strip.
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Account"
    )
    expect(screen.getByRole("heading", { level: 1 })).toHaveClass(
      "settings-page-title"
    )
    expect(screen.queryByRole("tablist")).toBeNull()
    // A quiet tab is titled by its own name, and still has no strip.
    setActive("danger")
    flush()
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Merge or delete account"
    )
    expect(screen.queryByRole("tablist")).toBeNull()
    // Agents is a quiet tab opened from Use Ditto in other apps: the page
    // keeps its title, and that tab stays current and focusable.
    setActive("agents")
    flush()
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Connectors"
    )
    const selected = screen
      .queryAllByRole("tab")
      .filter((tab) => tab.getAttribute("aria-selected") === "true")
    expect(selected.map((tab) => tab.textContent)).toEqual([
      "Use Ditto in other apps",
    ])
    expect(selected[0]).toHaveAttribute("tabindex", "0")
    setActive("receipts")
    flush()
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Billing"
    )
    expect(screen.getByRole("tablist", { name: "Billing" })).toBeInTheDocument()
  })

  describe("on a strip wider than the phone", () => {
    /** A 360px strip at x 0; each tab is 150px wide, 160px apart. */
    function layOut() {
      vi.spyOn(
        HTMLElement.prototype,
        "getBoundingClientRect"
      ).mockImplementation(function (this: HTMLElement) {
        if (this.getAttribute("role") !== "tab")
          return new DOMRect(0, 0, 360, 40)
        const strip = this.parentElement!
        const index = [...strip.children].indexOf(this)
        return new DOMRect(index * 160 - strip.scrollLeft, 0, 150, 40)
      })
    }
    afterEach(() => vi.restoreAllMocks())

    it("opens with the current tab clear of the edge fade", () => {
      layOut()
      setup("teleport")
      // The third tab ends at 470; 32px of room past it ends at 502.
      expect(screen.getByRole("tablist").scrollLeft).toBe(142)
    })

    it("follows the current tab to either side without moving the page", () => {
      layOut()
      const scrollIntoView = vi.fn()
      Element.prototype.scrollIntoView = scrollIntoView
      const { setActive } = setup("teleport")
      const strip = screen.getByRole("tablist")
      setActive("import")
      flush()
      // The second tab spans 160 to 310, so from 142 it needs 14px more room.
      expect(strip.scrollLeft).toBe(128)
      expect(scrollIntoView).not.toHaveBeenCalled()
    })
  })
})
