/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { RouterErrorBoundary } from "./RouterErrorBoundary"

const mocks = vi.hoisted(() => ({
  track: vi.fn(),
  applyUpdate: vi.fn(),
  isOutdatedChunkError: vi.fn(),
  recoverFromBrokenBuild: vi.fn(() => true),
}))

vi.mock("@/lib/analytics", () => ({ track: mocks.track }))
vi.mock("@/lib/updateService", () => ({
  handleLazyLoadError: vi.fn(() => true),
  applyUpdate: mocks.applyUpdate,
  isOutdatedChunkError: mocks.isOutdatedChunkError,
  recoverFromBrokenBuild: mocks.recoverFromBrokenBuild,
}))

const Boom = (): never => {
  throw new Error("route exploded")
}

/** The "error" events fired, as {action|component, …} for readable assertions. */
const events = () =>
  mocks.track.mock.calls
    .filter(([name]) => name === "error")
    .map(([, props]) => props as Record<string, unknown>)

/**
 * Regression: RouterErrorBoundary is the outermost route boundary — a crash
 * reaching it takes the WHOLE app — and it reported nothing at all. That is the
 * same hole the connector OAuth callback had (#2343), where a zero failure
 * count hid a live bug from every dashboard for a month.
 */
describe("RouterErrorBoundary telemetry", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    sessionStorage.clear()
    mocks.isOutdatedChunkError.mockReturnValue(false)
    vi.spyOn(console, "error").mockImplementation(() => {})
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it("reports a crash that reaches it by class only (DITTO-2772)", async () => {
    render(() => (
      <RouterErrorBoundary>
        <Boom />
      </RouterErrorBoundary>
    ))

    await waitFor(() =>
      expect(screen.getByText(/Something Went Wrong/)).toBeTruthy()
    )
    const caught = events().find((e) => "error_type" in e)
    // The message, the stack and the on-screen Error ID stay out of analytics:
    // the message can quote user content, and the Error ID would tie a user's
    // screenshot to their event. The class and `outdated` are the signal.
    expect(caught).toEqual({
      component: "Router",
      error_type: "Error",
      outdated: false,
    })
    expect(JSON.stringify(mocks.track.mock.calls)).not.toContain(
      "route exploded"
    )
    // The Error ID is still printed for the user to quote to support.
    expect(screen.getByText(/Error ID:/)).toBeTruthy()
  })

  it("separates a stale-deploy chunk error from a real fault", async () => {
    mocks.isOutdatedChunkError.mockReturnValue(true)

    render(() => (
      <RouterErrorBoundary>
        <Boom />
      </RouterErrorBoundary>
    ))

    // A chunk error self-heals by pulling the new build — a recovery, not a
    // crash, and counted as such so a rollout doesn't read as a regression.
    // It goes through the BUDGETED recovery path, not the consent path: the
    // running build is already proven broken, but a deploy that is broken in
    // the new build too must stop reloading instead of looping.
    await waitFor(() => expect(mocks.recoverFromBrokenBuild).toHaveBeenCalled())
    expect(mocks.applyUpdate).not.toHaveBeenCalled()
    expect(events()).toContainEqual({
      component: "Router",
      action: "auto_update",
    })
  })

  it("offers a same-page build repair after automatic recovery already ran", async () => {
    mocks.isOutdatedChunkError.mockReturnValue(true)
    sessionStorage.setItem("ditto:chunkAutoReloadAt", String(Date.now()))
    const reset = vi.fn()
    vi.stubGlobal("__dittoResetCachedBuild", reset)
    try {
      render(() => (
        <RouterErrorBoundary>
          <Boom />
        </RouterErrorBoundary>
      ))
      fireEvent.click(
        await screen.findByRole("button", { name: "Reload Ditto" })
      )
      expect(reset).toHaveBeenCalledOnce()
      expect(mocks.recoverFromBrokenBuild).not.toHaveBeenCalled()
      expect(mocks.applyUpdate).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("reports how the user escapes the dead end", async () => {
    render(() => (
      <RouterErrorBoundary>
        <Boom />
      </RouterErrorBoundary>
    ))

    await waitFor(() =>
      expect(screen.getByText(/Something Went Wrong/)).toBeTruthy()
    )
    fireEvent.click(screen.getByText("Copy details"))
    expect(events()).toContainEqual({
      component: "Router",
      action: "copy_details",
    })
  })
})
