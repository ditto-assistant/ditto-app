import { cleanup, render, screen } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { visibleNavigationSpaceItems } from "@/components/modals/Settings/settingsNav"
import V2StudioSettingsLayout from "./V2StudioSettingsLayout"

const mediaState = vi.hoisted(() => ({ desktop: true }))
vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: () => () => mediaState.desktop,
}))
vi.mock("./v2ListMotion", () => ({ createV2ListMotion: () => () => {} }))
afterEach(() => {
  cleanup()
  mediaState.desktop = true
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

  it("keeps desktop configuration navigation local to AI and Connections", () => {
    const [space, setSpace] = createSignal<"ai" | "connections">("ai")
    render(() => (
      <V2StudioSettingsLayout
        enabled
        space={space()}
        activeTab={space() === "ai" ? "agents" : "apps"}
        items={visibleNavigationSpaceItems(space(), () => true)}
        onSelect={() => {}}
      >
        <div />
      </V2StudioSettingsLayout>
    ))
    expect(
      screen.getByRole("tablist", { name: "Agents & AI sections" })
    ).toHaveAttribute("aria-orientation", "horizontal")
    setSpace("connections")
    expect(
      screen.getByRole("tablist", { name: "Connections sections" })
    ).toHaveAttribute("aria-orientation", "horizontal")
  })
})
