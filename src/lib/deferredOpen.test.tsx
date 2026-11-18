import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/solid-query"
import { createRoot, createSignal, flush, Loading, Show } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  afterNextPaint,
  createDeferredOpen,
  createRetainedOpen,
} from "./deferredOpen"
import { queryData } from "./queryData"

describe("createDeferredOpen", () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it("opens one task after open(), closes at once, and drops a cancelled open", () => {
    vi.useFakeTimers()
    // Flush outside the root: a flush inside its body would run the effect
    // in an owned scope, where Solid forbids the effect phase's write.
    const { open, setOpen, mounted, dispose } = createRoot((dispose) => {
      const [open, setOpen] = createSignal(false)
      return { open, setOpen, mounted: createDeferredOpen(open), dispose }
    })
    flush()
    expect(mounted()).toBe(false)

    setOpen(true)
    flush()
    expect(open()).toBe(true)
    expect(mounted()).toBe(false)
    vi.runAllTimers()
    flush()
    expect(mounted()).toBe(true)

    setOpen(false)
    flush()
    expect(mounted()).toBe(false)

    // Closed again before the task ran: the stale open must not land.
    setOpen(true)
    flush()
    setOpen(false)
    flush()
    vi.runAllTimers()
    flush()
    expect(mounted()).toBe(false)
    dispose()
  })
})

describe("createRetainedOpen", () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  const setup = () =>
    createRoot((dispose) => {
      const [open, setOpen] = createSignal(false)
      return {
        setOpen,
        mounted: createRetainedOpen(open, { idleTimeoutMs: 1000 }),
        dispose,
      }
    })

  it("mounts while idle before any open, then stays mounted through close", () => {
    vi.useFakeTimers()
    const { setOpen, mounted, dispose } = setup()
    flush()
    expect(mounted()).toBe(false)
    // jsdom has no requestIdleCallback: the timeout fallback stands in.
    vi.advanceTimersByTime(1000)
    flush()
    expect(mounted()).toBe(true)

    setOpen(true)
    flush()
    expect(mounted()).toBe(true)
    setOpen(false)
    flush()
    expect(mounted()).toBe(true)
    dispose()
  })

  it("mounts one task after a first open that beats the idle period, never in its flush", () => {
    vi.useFakeTimers()
    const { setOpen, mounted, dispose } = setup()
    flush()
    setOpen(true)
    flush()
    expect(mounted()).toBe(false)
    vi.advanceTimersByTime(0)
    flush()
    expect(mounted()).toBe(true)

    setOpen(false)
    flush()
    setOpen(true)
    flush()
    // A reopen has nothing left to wait for.
    expect(mounted()).toBe(true)
    dispose()
  })
})

/**
 * The DITTO-2802 hazard, reduced: a refetch that a rendered reader waits on
 * holds its transaction, and every other query result that lands meanwhile
 * is held with it. A toggle whose flush mounts a reader of one of those held
 * results joins the hold, so the toggle's own attribute does not update until
 * the unrelated refetch lands. Gating the mount on `createDeferredOpen` keeps
 * the toggle's flush to chrome state, which commits at once.
 */
describe("a toggle that mounts query-backed content during an unrelated hold", () => {
  let queryClient: QueryClient
  let releaseSlow: (value: string) => void = () => {}
  let hangSlow = false
  afterEach(() => {
    hangSlow = false
    releaseSlow("slow-v2")
    queryClient.clear()
  })

  const setup = (mode: "direct" | "deferred" | "retained") => {
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false, staleTime: 0, gcTime: Infinity },
      },
    })
    // Restored data, as after a warm reload: both queries have an answer.
    queryClient.setQueryData(["slow"], "slow-v1")
    queryClient.setQueryData(["panel"], "panel-v1")
    // Answers at once until the test asks it to hang, as the conversation
    // history refetch did on the warm reload.
    const slowFetch = () =>
      hangSlow
        ? new Promise<string>((resolve) => {
            releaseSlow = resolve
          })
        : Promise.resolve("slow-v1")

    function Panel(props: { testId: string }) {
      const panel = useQuery(() => ({
        queryKey: ["panel"],
        queryFn: async () => "panel-v2",
      }))
      // queryData reads `.data` once the query has succeeded, as the app's
      // optional reads do, so a held refetch result is still read here.
      return <span data-testid={props.testId}>{queryData(panel)}</span>
    }

    function Harness() {
      const [open, setOpen] = createSignal(false)
      const mounted =
        mode === "deferred"
          ? createDeferredOpen(open)
          : mode === "retained"
            ? createRetainedOpen(open, { idleTimeoutMs: 0 })
            : open
      const slow = useQuery(() => ({ queryKey: ["slow"], queryFn: slowFetch }))
      return (
        <>
          {/* A rendered reader of the slow refetch: what holds the transaction. */}
          <Loading fallback="…">
            <p data-testid="slow">{slow.data}</p>
          </Loading>
          {/* Another reader of the panel query, always mounted (the pane's own
              Launcher, in the app): its refetch lands and is held. */}
          <Loading fallback="…">
            <Panel testId="panel-always" />
          </Loading>
          <button
            type="button"
            aria-expanded={open() ? "true" : "false"}
            onClick={() => setOpen((value) => !value)}
          >
            toggle
          </button>
          <Show when={mounted()}>
            <Loading fallback={<span data-testid="panel-loading" />}>
              <Panel testId="panel-toggled" />
            </Loading>
          </Show>
        </>
      )
    }

    render(() => (
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>
    ))
  }

  const holdThenClick = async () => {
    // Mounted with an answer (a warm-up mount may already have refetched it).
    await waitFor(() =>
      expect(screen.getByTestId("panel-always").textContent).toMatch(
        /^panel-v[12]$/
      )
    )
    // The mount fetches settle first, so the hang below is a fresh refetch.
    await waitFor(() => expect(queryClient.isFetching()).toBe(0))
    // Both refetch; the panel's answer lands while the slow one hangs.
    hangSlow = true
    void queryClient.invalidateQueries()
    await waitFor(() =>
      expect(queryClient.getQueryData(["panel"])).toBe("panel-v2")
    )
    // Let the landed result settle into the held transaction.
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(queryClient.getQueryState(["slow"])?.fetchStatus).toBe("fetching")
    fireEvent.click(screen.getByRole("button", { name: "toggle" }))
    flush()
    await new Promise((resolve) => setTimeout(resolve, 20))
    return screen.getByRole("button", { name: "toggle" })
  }

  it("control: a direct mount joins the hold, so the toggle waits for the unrelated refetch", async () => {
    setup("direct")
    const toggle = await holdThenClick()
    expect(toggle.getAttribute("aria-expanded")).toBe("false")
    releaseSlow("slow-v2")
    await waitFor(() =>
      expect(toggle.getAttribute("aria-expanded")).toBe("true")
    )
  })

  it("a deferred mount keeps the toggle's flush to chrome state, which commits at once", async () => {
    setup("deferred")
    const toggle = await holdThenClick()
    expect(toggle.getAttribute("aria-expanded")).toBe("true")
    // The content still arrives, after the hold, never before the toggle.
    releaseSlow("slow-v2")
    await waitFor(() =>
      expect(screen.getByTestId("panel-toggled").textContent).toBe("panel-v2")
    )
  })

  it("a retained mount is already there when a toggle lands during the hold", async () => {
    setup("retained")
    // Warmed up before the hold, as the drawer body is while the app idles.
    // holdThenClick then waits for the warm-up's own refetch to settle.
    await screen.findByTestId("panel-toggled")
    const toggle = await holdThenClick()
    expect(toggle.getAttribute("aria-expanded")).toBe("true")
    // No placeholder in between: the content was mounted all along.
    expect(screen.queryByTestId("panel-loading")).toBeNull()
    expect(screen.getByTestId("panel-toggled")).toBeInTheDocument()
  })
})

describe("afterNextPaint", () => {
  const frames: FrameRequestCallback[] = []
  const setVisibility = (state: DocumentVisibilityState) =>
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => state,
    })

  afterEach(() => {
    // Unstub first: the stubs must not outlive this block in any order.
    vi.unstubAllGlobals()
    vi.useRealTimers()
    frames.length = 0
    setVisibility("visible")
  })

  const useFrames = () => {
    // Only the task timers: frames are driven by hand below.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frames.push(callback)
      return frames.length
    })
    vi.stubGlobal("cancelAnimationFrame", () => {})
    setVisibility("visible")
  }

  it("runs in the task after the next frame, however late that frame is", () => {
    useFrames()
    const fn = vi.fn()
    afterNextPaint(fn)
    // A janky frame: well past any short timeout, the click has not painted.
    vi.advanceTimersByTime(500)
    expect(fn).not.toHaveBeenCalled()
    frames.shift()!(performance.now())
    expect(fn).not.toHaveBeenCalled()
    vi.advanceTimersByTime(0)
    expect(fn).toHaveBeenCalledOnce()
  })

  it("runs on the next task when the page is not visible", () => {
    useFrames()
    setVisibility("hidden")
    const fn = vi.fn()
    afterNextPaint(fn)
    vi.advanceTimersByTime(0)
    expect(fn).toHaveBeenCalledOnce()
    expect(frames).toHaveLength(0)
  })

  it("runs at once when the page is hidden while waiting", () => {
    useFrames()
    const fn = vi.fn()
    afterNextPaint(fn)
    setVisibility("hidden")
    document.dispatchEvent(new Event("visibilitychange"))
    expect(fn).toHaveBeenCalledOnce()
    frames.shift()!(performance.now())
    vi.advanceTimersByTime(5000)
    expect(fn).toHaveBeenCalledOnce()
  })

  it("never runs once cancelled", () => {
    useFrames()
    const fn = vi.fn()
    const cancel = afterNextPaint(fn)
    cancel()
    frames.shift()?.(performance.now())
    vi.advanceTimersByTime(5000)
    expect(fn).not.toHaveBeenCalled()
  })
})
