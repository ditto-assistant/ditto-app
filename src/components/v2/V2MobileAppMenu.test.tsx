vi.mock("@/hooks/useChatSections", () => ({
  useChatSections: () => ({
    sections: () => [],
    available: () => false,
    sectionOf: () => undefined,
    create: async () => null,
    rename: async () => {},
    remove: async () => {},
    file: async () => {},
    unfile: async () => {},
  }),
}))
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import V2MobileAppMenu from "./V2MobileAppMenu"

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
}))
vi.mock("./V2StudioSidebar", () => ({
  default: (props: {
    mobile?: boolean
    onToggle?: () => void
    onNavigate?: () => void
  }) => (
    <nav
      aria-label="Shared Studio navigation"
      data-mobile={props.mobile ? "true" : "false"}
    >
      <button onClick={props.onToggle}>Close app menu</button>
      <button onClick={props.onNavigate}>Open destination</button>
    </nav>
  ),
}))
beforeEach(() => vi.clearAllMocks())
afterEach(cleanup)

describe("mobile Studio navigation ownership", () => {
  it("uses the shared sidebar in mobile mode", () => {
    render(() => <V2MobileAppMenu onClose={mocks.close} />)
    expect(
      screen.getByRole("navigation", { name: "Shared Studio navigation" })
    ).toHaveAttribute("data-mobile", "true")
  })
  it("closes the menu when cancelled", async () => {
    render(() => <V2MobileAppMenu onClose={mocks.close} />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Close app menu" })
    )
    expect(mocks.close).toHaveBeenCalledOnce()
  })
  it("closes after navigation", async () => {
    render(() => <V2MobileAppMenu onClose={mocks.close} />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Open destination" })
    )
    expect(mocks.close).toHaveBeenCalledOnce()
  })
})
