import { flush } from "solid-js"
/// <reference lib="dom" />
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useLazyLoadErrorHandler } from "./useLazyLoadErrorHandler"

const mocks = vi.hoisted(() => ({
  track: vi.fn(),
  handleLazyLoadError: vi.fn(),
  attemptPersistedCacheRecovery: vi.fn(),
  recoverFromStaleChunk: vi.fn(() => true),
  staleChunkReloadedRecently: vi.fn(() => false),
}))

vi.mock("@/lib/analytics", () => ({ track: mocks.track }))
vi.mock("@/lib/updateService", () => ({
  handleLazyLoadError: mocks.handleLazyLoadError,
  recoverFromStaleChunk: mocks.recoverFromStaleChunk,
  staleChunkReloadedRecently: mocks.staleChunkReloadedRecently,
}))
vi.mock("@/lib/queryClient", () => ({
  attemptPersistedCacheRecovery: mocks.attemptPersistedCacheRecovery,
}))

/**
 * Throws once, then renders.
 *
 * This boundary's fallback re-renders `props.children` on purpose — it reports
 * the error through context so consumers can show their own UI — so a probe
 * that throws unconditionally just re-throws forever and escapes. A one-shot
 * throw is also the honest model of what actually reaches here: a lazy chunk
 * import that failed once.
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
    mocks.recoverFromStaleChunk.mockReturnValue(true)
    mocks.staleChunkReloadedRecently.mockReturnValue(false)
    vi.spyOn(console, "error").mockImplementation(() => {})
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it("reports a crash that escapes every inner boundary", async () => {
    renderRoot()

    await waitFor(() =>
      expect(events().some((e) => e.error === "app root exploded")).toBe(true)
    )
    const caught = events().find((e) => e.error === "app root exploded")!
    flush()
    expect(caught.component).toBe("AppRoot")
    flush()
    expect(caught.outdated).toBe(false)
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
      expect(events().some((e) => e.error === "app root exploded")).toBe(true)
    )
    flush()
    expect(
      events().find((e) => e.error === "app root exploded")!.outdated
    ).toBe(true)
    // An outdated chunk has its own reload path, so recovery must not also fire.
    flush()
    expect(mocks.attemptPersistedCacheRecovery).not.toHaveBeenCalled()
  })

  it("reloads into the new build instead of re-rendering a stale import", async () => {
    // DITTO-2242: the fallback used to re-render the children, which re-ran
    // the same rejected import and left the page blank.
    mocks.handleLazyLoadError.mockReturnValue(true)
    const StaleChunk = () => {
      throw new TypeError(
        "Failed to fetch dynamically imported module: /assets/Brand-uguYzWEd.js"
      )
    }
    const Probe = () => {
      const { ErrorBoundaryWrapper } = useLazyLoadErrorHandler()
      return (
        <ErrorBoundaryWrapper>
          <StaleChunk />
        </ErrorBoundaryWrapper>
      )
    }
    const view = render(() => <Probe />)

    await waitFor(() =>
      expect(mocks.recoverFromStaleChunk).toHaveBeenCalledTimes(1)
    )
    flush()
    expect(view.container.textContent).toContain("Updating Ditto")
    expect(events()).toContainEqual({
      component: "AppRoot",
      action: "auto_update",
    })
  })

  it("offers a manual reload when the guard refuses another automatic one", async () => {
    mocks.handleLazyLoadError.mockReturnValue(true)
    // A reload already happened and the chunk is still missing: the guard
    // refuses. The screen must stay, not fall back to the blank children.
    mocks.staleChunkReloadedRecently.mockReturnValue(true)
    mocks.recoverFromStaleChunk.mockReturnValue(false)
    const StaleChunk = () => {
      throw new TypeError("Failed to fetch dynamically imported module")
    }
    const Probe = () => {
      const { ErrorBoundaryWrapper } = useLazyLoadErrorHandler()
      return (
        <ErrorBoundaryWrapper>
          <StaleChunk />
        </ErrorBoundaryWrapper>
      )
    }
    const view = render(() => <Probe />)

    await waitFor(() => expect(view.container.textContent).toContain("Reload"))
  })
})
