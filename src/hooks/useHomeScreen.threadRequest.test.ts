import { flush } from "solid-js"
import { afterEach, describe, expect, it } from "vitest"
import {
  closeBrowser,
  consumeRequestedThreadForScope,
  mainSurface,
  requestBrowser,
  requestFiles,
  requestFriends,
  requestMainAgent,
  requestMemories,
  requestNewChat,
  requestSettings,
  requestThread,
} from "./useHomeScreen"
import { requestFilePreview } from "@/lib/filePreview"
import {
  surfaceNavigationRequests,
  withoutAnnouncing,
} from "@/lib/surfaceNavigation"

afterEach(() => {
  // Drain anything a test left pending so cases stay independent.
  consumeRequestedThreadForScope("graph-a")
  consumeRequestedThreadForScope("")
  requestNewChat()
  flush()
})

describe("requestThread scope gating", () => {
  it("applies in its own graph and switches to the chat surface", () => {
    requestThread({ graphId: "graph-a", sessionId: "thread-7" })
    flush()
    expect(mainSurface()).toBe("chat")
    expect(consumeRequestedThreadForScope("graph-a")).toEqual({
      graphId: "graph-a",
      sessionId: "thread-7",
    })
  })

  it("is consumed exactly once", () => {
    requestThread({ graphId: "graph-a", sessionId: "thread-7" })
    flush()
    expect(consumeRequestedThreadForScope("graph-a")).toEqual({
      graphId: "graph-a",
      sessionId: "thread-7",
    })
    expect(consumeRequestedThreadForScope("graph-a")).toBeNull()
  })

  // A session id only means something inside its own graph, so applying it
  // elsewhere would open the wrong conversation (or none).
  it("does NOT apply in a different graph, and stays pending", () => {
    requestThread({ graphId: "graph-a", sessionId: "thread-7" })
    flush()
    expect(consumeRequestedThreadForScope("graph-b")).toBeNull()
    // Still there once the right graph is active.
    expect(consumeRequestedThreadForScope("graph-a")).not.toBeNull()
  })

  // undefined means the graph has not resolved yet; acting then could apply
  // the request to whatever loads first.
  it("waits while the active graph is unresolved", () => {
    requestThread({ graphId: "graph-a", sessionId: "thread-7" })
    flush()
    expect(consumeRequestedThreadForScope(undefined)).toBeNull()
    expect(consumeRequestedThreadForScope("graph-a")).not.toBeNull()
  })

  // Personal main is the empty-string graph, not a missing one.
  it("main memory is a real scope, not a falsy one", () => {
    requestThread({ graphId: "", sessionId: "main" })
    flush()
    expect(consumeRequestedThreadForScope("")).toEqual({
      graphId: "",
      sessionId: "main",
    })
  })
})

describe("navigation announcements (phone home, DITTO-3169)", () => {
  it("announces a thread request from a notification or live action", () => {
    const before = surfaceNavigationRequests()
    requestThread({ graphId: "graph-a", sessionId: "thread-9" })
    flush()
    expect(surfaceNavigationRequests()).toBe(before + 1)
  })

  it("announces even when it targets the surface already on screen", () => {
    requestMainAgent()
    flush()
    const before = surfaceNavigationRequests()
    requestMainAgent()
    flush()
    expect(surfaceNavigationRequests()).toBe(before + 1)
  })

  it("stays quiet when Ditto opens the browser by itself", () => {
    const before = surfaceNavigationRequests()
    requestBrowser()
    flush()
    expect(surfaceNavigationRequests()).toBe(before)
    closeBrowser()
    flush()
  })

  it("stays quiet inside URL syncing", () => {
    const before = surfaceNavigationRequests()
    withoutAnnouncing(() => requestThread({ graphId: "", sessionId: "t-1" }))
    flush()
    expect(surfaceNavigationRequests()).toBe(before)
  })
})

describe("simulator and file entry points announce through the shared helpers", () => {
  it("announces Files, Memories, Friends, Settings and a file preview", () => {
    for (const open of [
      () => requestFiles(),
      () => requestMemories(),
      () => requestFriends(),
      () => requestSettings("general"),
      () => requestFilePreview("artifact-1", null),
    ]) {
      const before = surfaceNavigationRequests()
      open()
      flush()
      expect(surfaceNavigationRequests()).toBe(before + 1)
    }
  })
})
