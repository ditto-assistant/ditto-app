import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { TranslationProvider } from "solid-translate"
import { afterEach, describe, expect, it, vi } from "vitest"
import SovereignSpaceNotice, {
  isOwnSovereignSpace,
} from "./SovereignSpaceNotice"

const openSettings = vi.hoisted(() => vi.fn())
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({ openSettings }),
}))

afterEach(cleanup)

describe("SovereignSpaceNotice", () => {
  it("opens the settings page that holds the space's memories", () => {
    render(() => (
      <TranslationProvider translations={{}}>
        <SovereignSpaceNotice />
      </TranslationProvider>
    ))
    fireEvent.click(screen.getByRole("button", { name: "Open settings" }))
    expect(openSettings).toHaveBeenCalledWith("security")
  })

  it("is for the owner's own space without chat or writes only", () => {
    const own = { ready: true, owned: true, canChat: false, canWrite: false }
    expect(isOwnSovereignSpace(own)).toBe(true)
    // A subscribed or viewer space, a normal own one, and one still loading.
    expect(isOwnSovereignSpace({ ...own, owned: false })).toBe(false)
    expect(isOwnSovereignSpace({ ...own, canChat: true, canWrite: true })).toBe(
      false
    )
    expect(isOwnSovereignSpace({ ...own, ready: false })).toBe(false)
  })
})
