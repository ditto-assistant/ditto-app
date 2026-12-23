import { flush } from "solid-js"
/// <reference lib="dom" />
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useLazyLoadErrorHandler } from "./useLazyLoadErrorHandler"

const mocks = vi.hoisted(() => ({
  track: vi.fn(),
  handleLazyLoadError: vi.fn(),
  attemptPersistedCacheRecovery: vi.fn(),
}))

vi.mock("@/lib/analytics", () => ({ track: mocks.track }))
vi.mock("@/lib/updateService", () => ({
  handleLazyLoadError: mocks.handleLazyLoadError,
  isOutdatedChunkError: () => false,
  recoverFromBrokenBuild: vi.fn(() => true),
  applyUpdate: vi.fn(),
}))
vi.mock("@/lib/queryClient", () => ({
  attemptPersistedCacheRecovery: mocks.attemptPersistedCacheRecovery,
}))

/**
 * Throws once, then renders.
 *
 * The fallback used to re-render `props.children`, so a probe that threw
 * unconditionally re-threw and escaped the app's outermost boundary — which is
 * exactly what a failed lazy() chunk does, and what left the app blank
 * (DITTO-2475). The fallback now renders on its own; see
 * useLazyLoadErrorHandler.rendered.test.tsx for the unconditional case.
 */
let thrown = false
const Boom = () => {
  if (!thrown) {
    thrown = true
    throw new Error("app root exploded")
  }
  return <p>recovered</p>
}

const events = () =>
  mocks.track.mock.calls
    .filter(([name]) => name === "error")
    .map(([, props]) => props as Record<string, unknown>)

const renderRoot = () => {
  const Probe = () => {
    const { ErrorBoundaryWrapper } = useLazyLoadErrorHandler()
    return (
      <ErrorBoundaryWrapper>
        <Boom />
      </ErrorBoundaryWrapper>
    )
  }
  return render(() => <Probe />)
}

/**
 * Regression: this is the app-ROOT boundary — a crash reaching it has escaped
 * every inner boundary — and it reported nothing. Worse, one of its paths
 * RELOADS THE PAGE on its own, so the most disruptive recovery in the app was
 * also the most invisible: a healthy boot and one that silently crashed and
 * reloaded looked identical in the data.
 */
describe("app-root error boundary telemetry", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    thrown = false
    mocks.handleLazyLoadError.mockReturnValue(false)
    mocks.attemptPersistedCacheRecovery.mockReturnValue(false)
    vi.spyOn(console, "error").mockImplementation(() => {})
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it("reports a crash that escapes every inner boundary", async () => {
    renderRoot()

    await waitFor(() =>
      expect(events().some((e) => e.component === "AppRoot")).toBe(true)
    )
    const caught = events().find((e) => "error_type" in e)!
    flush()
    // Class only: the message and stack stay out of analytics (DITTO-2772).
    expect(caught).toEqual({
      component: "AppRoot",
      error_type: "Error",
      outdated: false,
    })
    expect(JSON.stringify(mocks.track.mock.calls)).not.toContain(
      "app root exploded"
    )
  })

  it("reports the self-reload, which the user only sees as a flash", async () => {
    mocks.attemptPersistedCacheRecovery.mockReturnValue(true)

    renderRoot()

    await waitFor(() =>
      expect(mocks.attemptPersistedCacheRecovery).toHaveBeenCalled()
    )
    flush()
    expect(events()).toContainEqual({
      component: "AppRoot",
      action: "cache_recovery_reload",
    })
  })

  it("marks a stale-deploy chunk error so it can be told from a real fault", async () => {
    mocks.handleLazyLoadError.mockReturnValue(true)

    renderRoot()

    await waitFor(() =>
      expect(events().some((e) => "error_type" in e)).toBe(true)
    )
    flush()
    expect(events().find((e) => "error_type" in e)!.outdated).toBe(true)
    // An outdated chunk has its own reload path, so recovery must not also fire.
    flush()
    expect(mocks.attemptPersistedCacheRecovery).not.toHaveBeenCalled()
  })
})
