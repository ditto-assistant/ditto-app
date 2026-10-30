import { flush } from "solid-js"
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import { visibleNavigationSpaceItems } from "@/components/modals/Settings/settingsNav"
import V2StudioSettingsLayout from "./V2StudioSettingsLayout"

// The Workflows item's suggestion count has its own tests; it reads the
// account's suggestions, which this suite does not set up.
vi.mock("@/components/workflows/WorkflowsNavCount", () => ({
  SettingsNavCount: () => null,
}))

const mediaState = vi.hoisted(() => ({ desktop: true }))
vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: () => () => mediaState.desktop,
}))
vi.mock("./v2ListMotion", () => ({ createV2ListMotion: () => () => {} }))
const surfaces = vi.hoisted(() => ({
  openAI: vi.fn(),
  openConnections: vi.fn(),
}))
vi.mock("@/hooks/useHomeScreen", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useHomeScreen")>()),
  requestAI: surfaces.openAI,
  requestConnections: surfaces.openConnections,
}))
afterEach(() => {
  cleanup()
  mediaState.desktop = true
  vi.clearAllMocks()
})

describe("Studio Settings keyboard navigation", () => {
  it("uses a compact section picker below desktop width", () => {
    mediaState.desktop = false
    render(() => (
      <V2StudioSettingsLayout
        enabled
        space="settings"
        activeTab="dev"
        items={visibleNavigationSpaceItems("settings", () => true)}
        onSelect={() => {}}
      >
        <div data-testid="settings-content-scroll" />
      </V2StudioSettingsLayout>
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
      <V2StudioSettingsLayout
        enabled
        space="settings"
        activeTab="preferences"
        items={visibleNavigationSpaceItems("settings", () => true)}
        onSelect={() => {}}
      >
        <input aria-label="Setting value" />
      </V2StudioSettingsLayout>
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

  it.each(["ai", "connections"] as const)(
    "leaves desktop %s navigation to the sidebar panel, with no in-page tab strip or Customize switch",
    (space) => {
      render(() => (
        <V2StudioSettingsLayout
          enabled
          space={space}
          activeTab={space === "ai" ? "models" : "mcp"}
          items={visibleNavigationSpaceItems(space, () => true)}
          pickerItems={[
            ...visibleNavigationSpaceItems("ai", () => true),
            ...visibleNavigationSpaceItems("connections", () => true),
          ]}
          onSelect={() => {}}
        >
          <input aria-label="Setting value" />
        </V2StudioSettingsLayout>
      ))
      expect(screen.queryByRole("tablist")).toBeNull()
      expect(screen.queryByRole("tab")).toBeNull()
      expect(screen.queryByRole("group", { name: "Customize" })).toBeNull()
      expect(screen.queryByRole("button", { name: "Agents & AI" })).toBeNull()
      expect(screen.queryByRole("button", { name: /section$/ })).toBeNull()
      // The content still names the sidebar tab that labels it.
      expect(screen.getByRole("tabpanel")).toHaveAttribute(
        "aria-labelledby",
        `studio-settings-tab-${space === "ai" ? "models" : "mcp"}`
      )
      expect(
        screen.getByRole("textbox", { name: "Setting value" })
      ).toBeInTheDocument()
    }
  )

  it("offers both halves of Customize in the mobile picker and routes across them", async () => {
    mediaState.desktop = false
    const select = vi.fn()
    render(() => (
      <V2StudioSettingsLayout
        enabled
        space="ai"
        activeTab="agents"
        items={visibleNavigationSpaceItems("ai", () => true)}
        pickerItems={[
          ...visibleNavigationSpaceItems("ai", () => true),
          ...visibleNavigationSpaceItems("connections", () => true),
        ]}
        onSelect={select}
      >
        <div />
      </V2StudioSettingsLayout>
    ))
    expect(screen.queryByRole("tablist")).toBeNull()
    expect(screen.queryByRole("group", { name: "Customize" })).toBeNull()
    const press = async (element: Element) => {
      await fireEvent.pointerDown(element, { pointerType: "mouse", button: 0 })
      flush()
      await fireEvent.pointerUp(element, { pointerType: "mouse", button: 0 })
      flush()
      await fireEvent.click(element)
      flush()
    }
    const trigger = screen.getByRole("button", { name: "Agents & AI section" })
    await fireEvent.keyDown(trigger, { key: "ArrowDown" })
    flush()
    await press(await screen.findByRole("menuitemradio", { name: "Models" }))
    expect(select).toHaveBeenCalledWith("models")
    expect(surfaces.openConnections).not.toHaveBeenCalled()

    await fireEvent.keyDown(trigger, { key: "ArrowDown" })
    flush()
    await press(
      await screen.findByRole("menuitemradio", { name: "Connectors" })
    )
    expect(surfaces.openConnections).toHaveBeenCalledWith("apps")
    expect(select).toHaveBeenCalledOnce()
    expect(surfaces.openAI).not.toHaveBeenCalled()
  })
})
