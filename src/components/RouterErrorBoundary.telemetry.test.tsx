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
  recoverFromStaleChunk: vi.fn(() => true),
  staleChunkReloadedRecently: vi.fn(() => false),
}))

vi.mock("@/lib/analytics", () => ({ track: mocks.track }))
vi.mock("@/lib/updateService", () => ({
  applyUpdate: mocks.applyUpdate,
  isOutdatedChunkError: mocks.isOutdatedChunkError,
  recoverFromStaleChunk: mocks.recoverFromStaleChunk,
  staleChunkReloadedRecently: mocks.staleChunkReloadedRecently,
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

  it("reports a crash that reaches it, with the Error ID shown on screen", async () => {
    render(() => (
      <RouterErrorBoundary>
        <Boom />
      </RouterErrorBoundary>
    ))

    await waitFor(() =>
      expect(screen.getByText(/Something Went Wrong/)).toBeTruthy()
    )
    const caught = events().find((e) => e.error === "route exploded")
    expect(caught).toBeTruthy()
    expect(caught!.component).toBe("Router")
    expect(caught!.outdated).toBe(false)
    // The code printed at the bottom of the screen ties a user's screenshot to
    // the event, so it has to be the SAME value, not a second random one.
    expect(
      screen.getByText(String(caught!.errorId), { exact: false })
    ).toBeTruthy()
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
    // It goes through the GUARDED stale-chunk reload, not the consent path:
    // the running build is already proven broken, but a deploy that is broken
    // in the new build too must stop reloading instead of looping.
    await waitFor(() => expect(mocks.recoverFromStaleChunk).toHaveBeenCalled())
    expect(mocks.applyUpdate).not.toHaveBeenCalled()
    expect(events()).toContainEqual({
      component: "Router",
      action: "auto_update",
    })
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
