/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal, lazy, Loading } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  ChatFeedErrorBoundary,
  OptionalLazyBoundary,
} from "./ChatFeedErrorBoundary"

const mocks = vi.hoisted(() => ({
  track: vi.fn(),
  applyUpdate: vi.fn(),
  handleLazyLoadError: vi.fn(() => true),
  recoverFromBrokenBuild: vi.fn(() => true),
}))

vi.mock("@/lib/analytics", () => ({ track: mocks.track }))
vi.mock("@/lib/updateService", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/updateService")>()
  return {
    ...actual,
    applyUpdate: mocks.applyUpdate,
    handleLazyLoadError: mocks.handleLazyLoadError,
    recoverFromBrokenBuild: mocks.recoverFromBrokenBuild,
  }
})

const CHUNK_ERROR_MSG =
  "Failed to fetch dynamically imported module: https://app.heyditto.ai/assets/FilesSurface-oldhash.js"

const events = () =>
  mocks.track.mock.calls
    .filter(([name]) => name === "error")
    .map(([, props]) => props as Record<string, unknown>)

describe("ChatFeedErrorBoundary", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    sessionStorage.clear()
    mocks.recoverFromBrokenBuild.mockReturnValue(true)
    delete window.__dittoResetCachedBuild
    vi.spyOn(console, "error").mockImplementation(() => {})
    vi.spyOn(console, "warn").mockImplementation(() => {})
  })

  afterEach(() => {
    cleanup()
    delete window.__dittoResetCachedBuild
    vi.restoreAllMocks()
  })

  it("doesn't talk about a conversation outside chat", async () => {
    let broken = true
    function Page() {
      if (broken) throw new Error("Cannot read properties of null")
      return <div>Workflow page</div>
    }
    render(() => (
      <ChatFeedErrorBoundary resetKey="settings" outsideChat>
        <Page />
      </ChatFeedErrorBoundary>
    ))
    expect(await screen.findByText("Something went wrong")).toBeVisible()
    expect(screen.queryByText(/conversation|messages/)).toBeNull()
    expect(screen.queryByRole("button", { name: "Reload chat" })).toBeNull()
    broken = false
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(await screen.findByText("Workflow page")).toBeVisible()
  })

  it("retries PR hydration once without requiring a manual chat reload", async () => {
    let renders = 0
    function Hydrating() {
      if (++renders === 1) throw new Error("transient render failure")
      return <div>PR composer ready</div>
    }
    render(() => (
      <ChatFeedErrorBoundary resetKey="chat:pr1" personalPR>
        <Hydrating />
      </ChatFeedErrorBoundary>
    ))
    expect(await screen.findByText("PR composer ready")).toBeVisible()
    expect(renders).toBe(2)
    expect(
      events().filter((e) => e.context === "pr_thread_render_retry")
    ).toHaveLength(1)
  })
  it("lets stale PR evidence settle before the single automatic redraw", async () => {
    let hydrationPending = true
    let renders = 0
    function History() {
      renders++
      if (hydrationPending) throw new Error("Stale read from <Show>.")
      return <div>Ready with history</div>
    }
    render(() => (
      <ChatFeedErrorBoundary resetKey="chat:history" personalPR>
        <History />
      </ChatFeedErrorBoundary>
    ))
    expect(
      events().filter((event) => event.context === "pr_thread_render_retry")
    ).toHaveLength(1)
    hydrationPending = false
    expect(await screen.findByText("Ready with history")).toBeVisible()
    expect(renders).toBe(2)
    expect(screen.queryByText("Reload chat")).toBeNull()
  })
  it("leaves persistent PR failures recoverable without looping", async () => {
    let renders = 0
    function Broken(): never {
      renders++
      throw new Error("persistent")
    }
    render(() => (
      <ChatFeedErrorBoundary resetKey="chat:pr2" personalPR>
        <Broken />
      </ChatFeedErrorBoundary>
    ))
    expect(await screen.findByText("Reload chat")).toBeVisible()
    expect(renders).toBe(2)
  })
  it("auto-recovers via AppUpdatingScreen when a lazy surface chunk is stale", async () => {
    const StaleSurface = lazy(() =>
      Promise.reject(new TypeError(CHUNK_ERROR_MSG))
    )

    render(() => (
      <ChatFeedErrorBoundary resetKey="personal:main:files">
        <Loading fallback={<p>loading surface</p>}>
          <StaleSurface />
        </Loading>
      </ChatFeedErrorBoundary>
    ))

    await screen.findByTestId("app-updating-screen")
    expect(screen.queryByText("Something went wrong")).toBeNull()
    expect(screen.queryByText("Reload chat")).toBeNull()
    expect(mocks.handleLazyLoadError).toHaveBeenCalledWith(
      expect.objectContaining({ message: CHUNK_ERROR_MSG })
    )
    await waitFor(() =>
      expect(mocks.recoverFromBrokenBuild).toHaveBeenCalledWith(
        "stale chunk import failed"
      )
    )
    expect(events()).toContainEqual({
      component: "ChatFeed",
      action: "auto_update",
    })
    expect(events().find((e) => "error_type" in e)).toBeUndefined()
  })

  it("reports original error details when stale-chunk auto-recovery cannot proceed", async () => {
    mocks.recoverFromBrokenBuild.mockReturnValue(false)
    const StaleSurface = lazy(() =>
      Promise.reject(new TypeError(CHUNK_ERROR_MSG))
    )

    render(() => (
      <ChatFeedErrorBoundary resetKey="personal:main:files">
        <Loading fallback={<p>loading surface</p>}>
          <StaleSurface />
        </Loading>
      </ChatFeedErrorBoundary>
    ))

    await screen.findByText("Ditto couldn’t finish updating")
    expect(events()).toContainEqual({
      component: "ChatFeed",
      action: "auto_update",
    })
    expect(events()).toContainEqual({
      component: "ChatFeed",
      error_type: "TypeError",
      outdated: true,
    })
  })

  it("offers a full cache-clearing reload instead of looping when recently auto-reloaded", async () => {
    sessionStorage.setItem("ditto:chunkAutoReloadAt", String(Date.now()))
    const resetCachedBuild = vi.fn()
    window.__dittoResetCachedBuild = resetCachedBuild

    const StaleSurface = lazy(() =>
      Promise.reject(new TypeError(CHUNK_ERROR_MSG))
    )

    render(() => (
      <ChatFeedErrorBoundary resetKey="personal:main:files">
        <Loading fallback={<p>loading surface</p>}>
          <StaleSurface />
        </Loading>
      </ChatFeedErrorBoundary>
    ))

    await screen.findByTestId("chat-feed-outdated-fallback")
    expect(screen.getByText("Update required")).toBeTruthy()
    expect(screen.queryByTestId("app-updating-screen")).toBeNull()
    expect(mocks.recoverFromBrokenBuild).not.toHaveBeenCalled()
    expect(mocks.handleLazyLoadError).toHaveBeenCalledOnce()

    await waitFor(() =>
      expect(events()).toContainEqual({
        component: "ChatFeed",
        error_type: "TypeError",
        outdated: true,
      })
    )

    fireEvent.click(screen.getByRole("button", { name: "Reload Ditto" }))
    expect(resetCachedBuild).toHaveBeenCalledOnce()
    expect(events()).toContainEqual({
      component: "ChatFeed",
      action: "reload_outdated_chat",
    })
  })

  it("keeps Reload chat for non-chunk errors and resets automatically on agent/surface switch", async () => {
    const [scope, setScope] = createSignal("personal:agent-a:chat")
    let failAgentA = true

    const SwitchableFeed = () => (
      <>
        {(() => {
          if (scope() === "personal:agent-a:chat" && failAgentA) {
            throw new Error("render boom")
          }
          return <p data-testid="healthy-chat">Chat for {scope()}</p>
        })()}
      </>
    )

    render(() => (
      <ChatFeedErrorBoundary resetKey={scope()}>
        <SwitchableFeed />
      </ChatFeedErrorBoundary>
    ))

    await screen.findByText("Something went wrong")
    expect(mocks.handleLazyLoadError).not.toHaveBeenCalled()
    expect(mocks.recoverFromBrokenBuild).not.toHaveBeenCalled()
    await waitFor(() =>
      expect(events()).toContainEqual({
        component: "ChatFeed",
        error_type: "Error",
        outdated: false,
      })
    )

    // Switching to another agent clears the boundary automatically.
    setScope("personal:main:chat")
    expect((await screen.findByTestId("healthy-chat")).textContent).toContain(
      "personal:main:chat"
    )

    // Returning to a still-broken agent trips again; Reload chat resets once healthy.
    setScope("personal:agent-a:chat")
    await screen.findByText("Something went wrong")
    failAgentA = false
    fireEvent.click(screen.getByRole("button", { name: "Reload chat" }))
    expect((await screen.findByTestId("healthy-chat")).textContent).toContain(
      "personal:agent-a:chat"
    )
  })

  // DITTO-3828: Solid throws this string when a closing <Show> branch's value
  // is read late. Main Ditto stayed on "Something went wrong" after a link to
  // a missing chat; drawing the feed again is the fix.
  it("redraws the feed once after a stale branch read instead of showing the error screen", async () => {
    let staleReads = 1
    const Feed = () => (
      <>
        {(() => {
          if (staleReads > 0) {
            staleReads -= 1
            throw "Stale read from <Show>."
          }
          return <p data-testid="healthy-chat">Main Ditto</p>
        })()}
      </>
    )

    render(() => (
      <ChatFeedErrorBoundary resetKey="personal:main:chat">
        <Feed />
      </ChatFeedErrorBoundary>
    ))

    expect((await screen.findByTestId("healthy-chat")).textContent).toBe(
      "Main Ditto"
    )
    expect(screen.queryByText("Something went wrong")).toBeNull()
    expect(events()).toContainEqual({
      component: "ChatFeed",
      context: "stale_read_retry",
      error_type: "Error",
    })
  })

  it("gives each feed its own redraw after a stale branch read", async () => {
    const reads = { first: 1, second: 1 }
    const Feed = (props: { name: "first" | "second" }) => (
      <>
        {(() => {
          if (reads[props.name] > 0) {
            reads[props.name] -= 1
            throw "Stale read from <Show>."
          }
          return <p data-testid={`healthy-${props.name}`}>{props.name}</p>
        })()}
      </>
    )

    render(() => (
      <>
        <ChatFeedErrorBoundary resetKey="personal:main:chat">
          <Feed name="first" />
        </ChatFeedErrorBoundary>
        <ChatFeedErrorBoundary resetKey="personal:main:chat">
          <Feed name="second" />
        </ChatFeedErrorBoundary>
      </>
    ))

    await screen.findByTestId("healthy-first")
    await screen.findByTestId("healthy-second")
    expect(screen.queryByText("Something went wrong")).toBeNull()
    expect(
      events().filter((event) => event.context === "stale_read_retry")
    ).toHaveLength(2)
  })

  it("shows the error screen when a stale branch read keeps coming back", async () => {
    const Feed = () => (
      <>
        {(() => {
          throw "Stale read from <Show>."
        })()}
      </>
    )

    render(() => (
      <ChatFeedErrorBoundary resetKey="personal:main:chat">
        <Feed />
      </ChatFeedErrorBoundary>
    ))

    await screen.findByText("Something went wrong")
    expect(
      events().filter((event) => event.context === "stale_read_retry")
    ).toHaveLength(1)
  })

  it("does not cancel an in-progress stale-chunk auto-update when resetKey changes", async () => {
    const [scope, setScope] = createSignal("personal:main:files")
    const StaleSurface = lazy(() =>
      Promise.reject(new TypeError(CHUNK_ERROR_MSG))
    )

    render(() => (
      <ChatFeedErrorBoundary resetKey={scope()}>
        <Loading fallback={<p>loading</p>}>
          <StaleSurface />
        </Loading>
      </ChatFeedErrorBoundary>
    ))

    await screen.findByTestId("app-updating-screen")
    setScope("personal:main:chat")
    await waitFor(() =>
      expect(screen.getByTestId("app-updating-screen")).toBeTruthy()
    )
  })
})

describe("OptionalLazyBoundary", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    sessionStorage.clear()
    vi.spyOn(console, "error").mockImplementation(() => {})
    vi.spyOn(console, "warn").mockImplementation(() => {})
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it("drops a stale optional widget chunk without crashing the surrounding ChatFeed or retrying on reconnect", async () => {
    let attempts = 0
    const StaleOptionalCard = lazy(() => {
      attempts += 1
      return Promise.reject(
        new TypeError(
          "Failed to fetch dynamically imported module: https://app.heyditto.ai/assets/HomeTurnCards-old.js"
        )
      )
    })

    render(() => (
      <ChatFeedErrorBoundary resetKey="personal:main:chat">
        <div data-testid="conversation-feed">Main Ditto messages</div>
        <OptionalLazyBoundary name="HomeTurnCards">
          <Loading fallback={null}>
            <StaleOptionalCard />
          </Loading>
        </OptionalLazyBoundary>
      </ChatFeedErrorBoundary>
    ))

    await waitFor(() =>
      expect(events()).toContainEqual({
        component: "ChatFeed",
        context: "HomeTurnCards",
        error_type: "TypeError",
        outdated: true,
      })
    )
    expect(mocks.handleLazyLoadError).toHaveBeenCalledOnce()
    expect(screen.getByTestId("conversation-feed").textContent).toBe(
      "Main Ditto messages"
    )
    expect(screen.queryByText("Something went wrong")).toBeNull()
    expect(screen.queryByTestId("app-updating-screen")).toBeNull()
    expect(mocks.recoverFromBrokenBuild).not.toHaveBeenCalled()

    // Reconnecting must not retry a deleted content-hashed chunk URL.
    window.dispatchEvent(new Event("online"))
    expect(attempts).toBe(1)
  })

  it("renders a custom fallback, warns, and tracks analytics for non-chunk failures", async () => {
    const BrokenOptional = (): never => {
      throw new Error("widget bug")
    }

    render(() => (
      <ChatFeedErrorBoundary resetKey="personal:main:chat">
        <OptionalLazyBoundary
          name="ChatAppSetupProvider"
          fallback={<div data-testid="card-fallback">Fallback card</div>}
        >
          <BrokenOptional />
        </OptionalLazyBoundary>
      </ChatFeedErrorBoundary>
    ))

    await screen.findByTestId("card-fallback")
    expect(mocks.handleLazyLoadError).not.toHaveBeenCalled()
    await waitFor(() =>
      expect(events()).toContainEqual({
        component: "ChatFeed",
        context: "ChatAppSetupProvider",
        error_type: "Error",
        outdated: false,
      })
    )
    expect(JSON.stringify(mocks.track.mock.calls)).not.toContain("widget bug")
    expect(console.warn).toHaveBeenCalledWith(
      "[ChatAppSetupProvider] unavailable",
      expect.any(Error)
    )
    expect(screen.queryByText("Something went wrong")).toBeNull()
  })

  it("retries a transiently failed optional lazy card when connectivity returns", async () => {
    let attempts = 0
    const FlakyCard = lazy(() => {
      attempts += 1
      if (attempts === 1) {
        return Promise.reject(new TypeError("Failed to fetch"))
      }
      return Promise.resolve({
        default: () => <div data-testid="recovered-card">Home card</div>,
      })
    })

    render(() => (
      <ChatFeedErrorBoundary resetKey="personal:main:chat">
        <div data-testid="conversation-feed">Main Ditto messages</div>
        <OptionalLazyBoundary name="HomeTurnCards">
          <Loading fallback={null}>
            <FlakyCard />
          </Loading>
        </OptionalLazyBoundary>
      </ChatFeedErrorBoundary>
    ))

    await waitFor(() =>
      expect(events()).toContainEqual({
        component: "ChatFeed",
        context: "HomeTurnCards",
        error_type: "TypeError",
        outdated: false,
      })
    )
    expect(attempts).toBe(1)
    expect(screen.getByTestId("conversation-feed")).toBeTruthy()
    expect(screen.queryByTestId("recovered-card")).toBeNull()

    window.dispatchEvent(new Event("online"))
    expect((await screen.findByTestId("recovered-card")).textContent).toBe(
      "Home card"
    )
    expect(attempts).toBe(2)
  })
})
