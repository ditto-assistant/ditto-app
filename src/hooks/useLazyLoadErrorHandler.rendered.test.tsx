/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { lazy, Loading } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useLazyLoadErrorHandler } from "./useLazyLoadErrorHandler"

const mocks = vi.hoisted(() => ({
  track: vi.fn(),
  recoverFromBrokenBuild: vi.fn(() => true),
  attemptPersistedCacheRecovery: vi.fn(() => false),
}))

vi.mock("@/lib/analytics", () => ({ track: mocks.track }))
vi.mock("@/lib/queryClient", () => ({
  attemptPersistedCacheRecovery: mocks.attemptPersistedCacheRecovery,
}))
// The real classifier and state; only the reload itself is replaced.
vi.mock("@/lib/updateService", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/updateService")>()),
  recoverFromBrokenBuild: mocks.recoverFromBrokenBuild,
}))

/** App.tsx's shape: the root boundary around a lazily imported app shell. */
function renderAppShell(importError: Error) {
  const Shell = lazy(() => Promise.reject(importError))
  const Root = () => {
    const { ErrorBoundaryWrapper } = useLazyLoadErrorHandler()
    return (
      <ErrorBoundaryWrapper>
        <Loading fallback={<p>loading</p>}>
          <Shell />
        </Loading>
      </ErrorBoundaryWrapper>
    )
  }
  return render(() => <Root />)
}

/**
 * DITTO-2475. When the app shell's own chunk was missing after a deploy, the
 * root boundary re-rendered its children, the lazy import threw again with
 * nothing above to catch it, and the app unmounted to a blank page that only a
 * manual reload fixed. A failed import never succeeds on a re-render: lazy()
 * keeps its rejected promise.
 */
describe("app-root boundary when the app shell cannot load", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.recoverFromBrokenBuild.mockReturnValue(true)
    mocks.attemptPersistedCacheRecovery.mockReturnValue(false)
    sessionStorage.clear()
    vi.spyOn(console, "error").mockImplementation(() => {})
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it("shows the updating screen and starts recovery for a stale chunk", async () => {
    const { container } = renderAppShell(
      new TypeError(
        "Failed to fetch dynamically imported module: https://assistant.heyditto.ai/assets/FullApp-old.js"
      )
    )

    expect(await screen.findByTestId("app-updating-screen")).toBeTruthy()
    await waitFor(() =>
      expect(mocks.recoverFromBrokenBuild).toHaveBeenCalledOnce()
    )
    expect(container.textContent).not.toBe("")
    // The app root recovered, not the router (review on #3928).
    expect(mocks.track).toHaveBeenCalledWith("error", {
      component: "AppRoot",
      action: "auto_update",
    })
    expect(
      mocks.track.mock.calls.some(([, p]) => p?.component === "Router")
    ).toBe(false)
  })

  it("says it is stuck, with a button, when no automatic attempt is left", async () => {
    mocks.recoverFromBrokenBuild.mockReturnValue(false)
    renderAppShell(
      new TypeError(
        "Failed to fetch dynamically imported module: https://assistant.heyditto.ai/assets/FullApp-old.js"
      )
    )

    expect(
      await screen.findByText("Ditto couldn’t finish updating")
    ).toBeTruthy()
    expect(screen.getByRole("button", { name: "Reload Ditto" })).toBeTruthy()
  })

  it("shows the crash screen, not an update, for an ordinary network error", async () => {
    renderAppShell(new TypeError("Failed to fetch"))

    expect(await screen.findByText("Something Went Wrong")).toBeTruthy()
    expect(screen.queryByTestId("app-updating-screen")).toBeNull()
    expect(mocks.recoverFromBrokenBuild).not.toHaveBeenCalled()

    // The root boundary reports the crash once, as AppRoot; the shared crash
    // screen must not add a second report, and its actions say AppRoot too.
    fireEvent.click(screen.getByRole("button", { name: "Copy details" }))
    expect(mocks.track).toHaveBeenCalledWith("error", {
      component: "AppRoot",
      action: "copy_details",
    })
    await waitFor(() =>
      expect(
        mocks.track.mock.calls.filter(
          ([, p]) => p?.component === "AppRoot" && p?.error_type
        )
      ).toHaveLength(1)
    )
    expect(
      mocks.track.mock.calls.some(([, p]) => p?.component === "Router")
    ).toBe(false)
  })
})
