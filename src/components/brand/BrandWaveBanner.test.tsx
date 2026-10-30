import { flush } from "solid-js"
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import BrandWaveBanner from "./BrandWaveBanner"

vi.mock("@/components/shell/MobileSidebarWave", () => ({
  default: () => <div data-testid="shared-kit-wave" />,
}))

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe("BrandWaveBanner", () => {
  it("uses the app symbol for square identity and the hybrid wordmark for banners", () => {
    const square = render(() => <BrandWaveBanner variant="square" />)
    expect(
      square.container.querySelector('[data-v2-app-mark="sculptural-d"]')
    ).toBeTruthy()
    expect(
      square.container.querySelector('[data-ditto-mark="live-mode-avatar"]')
    ).toBeNull()
    square.unmount()
    const banner = render(() => <BrandWaveBanner />)
    expect(
      banner.container.querySelector('[data-ditto-wordmark="hybrid"]')
    ).toBeTruthy()
    expect(banner.container.querySelector("[data-v2-app-mark]")).toBeNull()
  })

  it("keeps the shared wave running and restarts it from the replay control", () => {
    const { container } = render(() => <BrandWaveBanner />)
    const firstWave = screen.getByTestId("shared-kit-wave")
    expect(container.querySelector("section")).toHaveAttribute(
      "data-state",
      "playing"
    )
    fireEvent.click(
      screen.getByRole("button", { name: "Replay Ditto banner animation" })
    )
    flush()
    expect(screen.getByTestId("shared-kit-wave")).not.toBe(firstWave)
    expect(container.querySelector("section")).toHaveAttribute(
      "data-state",
      "playing"
    )
  })

  it("holds an autoplay-disabled capture until the existing play event", () => {
    const { container } = render(() => (
      <BrandWaveBanner autoplay={false} showReplay={false} />
    ))
    expect(screen.queryByTestId("shared-kit-wave")).toBeNull()
    expect(container.querySelector("[data-ditto-wordmark]")).toBeNull()
    window.dispatchEvent(new Event("brand-wave:play"))
    flush()
    expect(screen.getByTestId("shared-kit-wave")).toBeTruthy()
    expect(
      container.querySelector('[data-ditto-wordmark="hybrid"]')
    ).toBeTruthy()
  })

  it("uses a still with visible branding when motion is disabled", () => {
    const { container } = render(() => <BrandWaveBanner animated={false} />)
    expect(screen.queryByTestId("shared-kit-wave")).toBeNull()
    expect(
      container.querySelector('[data-ditto-wordmark="hybrid"]')
    ).toBeTruthy()
    expect(container.querySelector("section")).toHaveAttribute(
      "data-state",
      "frozen"
    )
    expect(screen.queryByRole("button")).toBeNull()
  })

  it("responds to a live reduced-motion preference change", () => {
    let reduced = false
    const listeners = new Set<() => void>()
    vi.spyOn(window, "matchMedia").mockImplementation(
      () =>
        ({
          get matches() {
            return reduced
          },
          addEventListener: (_type: string, listener: () => void) =>
            listeners.add(listener),
          removeEventListener: (_type: string, listener: () => void) =>
            listeners.delete(listener),
        }) as unknown as MediaQueryList
    )
    const view = render(() => <BrandWaveBanner />)
    expect(screen.getByTestId("shared-kit-wave")).toBeTruthy()
    reduced = true
    for (const listener of listeners) listener()
    flush()
    expect(screen.queryByTestId("shared-kit-wave")).toBeNull()
    expect(
      view.container.querySelector('[data-ditto-wordmark="hybrid"]')
    ).toBeTruthy()
    expect(screen.queryByRole("button")).toBeNull()
    view.unmount()
    expect(listeners.size).toBe(0)
  })
})
