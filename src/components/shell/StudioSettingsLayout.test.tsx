import { flush } from "solid-js"
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import { visibleSettingsTabItems } from "@/components/modals/Settings/settingsNav"
import StudioSettingsLayout from "./StudioSettingsLayout"

// The Workflows item's suggestion count has its own tests; it reads the
// account's suggestions, which this suite does not set up.
vi.mock("@/components/workflows/WorkflowsNavCount", () => ({
  SettingsNavCount: () => null,
}))

const mediaState = vi.hoisted(() => ({ desktop: true }))
vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: () => () => mediaState.desktop,
}))
vi.mock("./listMotion", () => ({ createListMotion: () => () => {} }))
afterEach(() => {
  cleanup()
  mediaState.desktop = true
  vi.clearAllMocks()
})

describe("Studio Settings keyboard navigation", () => {
  it("uses a compact section picker below desktop width", () => {
    mediaState.desktop = false
    render(() => (
      <StudioSettingsLayout
        enabled
        activeTab="dev"
        items={visibleSettingsTabItems(() => true)}
        onSelect={() => {}}
      >
        <div data-testid="settings-content-scroll" />
      </StudioSettingsLayout>
    ))

    expect(
      screen.getByRole("button", { name: "Settings section" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("tablist", { name: "Settings sections" })
    ).not.toBeInTheDocument()
  })

  it("leaves desktop Settings navigation to the app sidebar", () => {
    render(() => (
      <StudioSettingsLayout
        enabled
        activeTab="preferences"
        items={visibleSettingsTabItems(() => true)}
        onSelect={() => {}}
      >
        <input aria-label="Setting value" />
      </StudioSettingsLayout>
    ))

    expect(screen.queryByRole("tablist")).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Settings section" })
    ).not.toBeInTheDocument()
    expect(screen.getByRole("tabpanel")).toHaveAttribute(
      "aria-labelledby",
      "studio-settings-tab-preferences"
    )
    expect(
      screen.getByRole("textbox", { name: "Setting value" })
    ).toBeInTheDocument()
  })

  it.each(["models", "mcp"] as const)(
    "leaves desktop navigation for former Customize page %s to the sidebar panel",
    (tab) => {
      const { container } = render(() => (
        <StudioSettingsLayout
          enabled
          activeTab={tab}
          items={visibleSettingsTabItems(() => true)}
          onSelect={() => {}}
        >
          <input aria-label="Setting value" />
        </StudioSettingsLayout>
      ))
      expect(screen.queryByRole("tablist")).toBeNull()
      expect(screen.queryByRole("tab")).toBeNull()
      expect(screen.queryByText("Customize")).toBeNull()
      expect(screen.queryByRole("button", { name: /section$/ })).toBeNull()
      // A directory page keeps its full-width layout inside Settings.
      expect(
        container.querySelector(".studio-settings-layout")
      ).toHaveAttribute("data-space", tab === "models" ? "ai" : "connections")
      // The layout renders no heading of its own: page titles come from
      // SettingsPageTabs (covered in Settings.test.tsx).
      expect(screen.queryByRole("heading")).toBeNull()
      expect(
        container.querySelector(".studio-configuration-heading")
      ).toBeNull()
      // The content is labelled by the sidebar entry of the page holding the
      // tab: MCP servers lives on Connectors, whose entry is Apps.
      expect(screen.getByRole("tabpanel")).toHaveAttribute(
        "aria-labelledby",
        `studio-settings-tab-${tab === "models" ? "models" : "apps"}`
      )
      expect(
        screen.getByRole("textbox", { name: "Setting value" })
      ).toBeInTheDocument()
    }
  )

  it("offers former Customize pages in the one Settings mobile picker", async () => {
    mediaState.desktop = false
    const select = vi.fn()
    render(() => (
      <StudioSettingsLayout
        enabled
        activeTab="ditto-code"
        items={visibleSettingsTabItems(() => true)}
        onSelect={select}
      >
        <div />
      </StudioSettingsLayout>
    ))
    expect(screen.queryByRole("tablist")).toBeNull()
    expect(screen.queryByText("Customize")).toBeNull()
    // "ditto-code" lives on the Automation page; the picker names it.
    expect(
      screen.getByRole("button", { name: "Settings section" })
    ).toHaveAccessibleDescription("Automation")
    const press = async (element: Element) => {
      await fireEvent.pointerDown(element, { pointerType: "mouse", button: 0 })
      flush()
      await fireEvent.pointerUp(element, { pointerType: "mouse", button: 0 })
      flush()
      await fireEvent.click(element)
      flush()
    }
    const trigger = screen.getByRole("button", { name: "Settings section" })
    await fireEvent.keyDown(trigger, { key: "ArrowDown" })
    flush()
    await press(await screen.findByRole("menuitemradio", { name: "Models" }))
    expect(select).toHaveBeenCalledWith("models")

    await fireEvent.keyDown(trigger, { key: "ArrowDown" })
    flush()
    await press(
      await screen.findByRole("menuitemradio", { name: "Connectors" })
    )
    expect(select).toHaveBeenLastCalledWith("apps")

    await fireEvent.keyDown(trigger, { key: "ArrowDown" })
    flush()
    await press(await screen.findByRole("menuitemradio", { name: "General" }))
    expect(select).toHaveBeenLastCalledWith("preferences")
    expect(select).toHaveBeenCalledTimes(3)
  })
})
