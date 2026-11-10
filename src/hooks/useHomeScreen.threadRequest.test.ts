import { flush } from "solid-js"
import { afterEach, describe, expect, it } from "vitest"
import {
  consumeRequestedThreadForScope,
  mainSurface,
  requestNewChat,
  requestThread,
} from "./useHomeScreen"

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
