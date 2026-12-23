import { flush } from "solid-js"
import { beforeEach, describe, expect, it } from "vitest"
import {
  clearThreadTitlePending,
  isThreadTitlePending,
  markThreadTitlePending,
  resolveThreadTitlePending,
  threadTitleFallback,
} from "./useThreadTitlePending"

describe("useThreadTitlePending", () => {
  // The store is module-level, so every test starts from a known empty state;
  // otherwise one test's thread leaks into the next and the failure lands on
  // the innocent one.
  beforeEach(() => {
    clearThreadTitlePending()
    flush()
  })

  it("reports nothing pending for an unknown or missing thread", () => {
    expect(isThreadTitlePending("t-unknown")).toBe(false)
    expect(isThreadTitlePending(null)).toBe(false)
    expect(isThreadTitlePending(undefined)).toBe(false)
    expect(isThreadTitlePending("")).toBe(false)
    expect(threadTitleFallback("t-unknown")).toBe("")
  })

  it("marks a thread pending and records the prompt stand-in", () => {
    markThreadTitlePending("t-1", "Help me plan the Q3 product launch")
    flush()
    expect(isThreadTitlePending("t-1")).toBe(true)
    expect(threadTitleFallback("t-1")).toBe(
      "Help me plan the Q3 product launch"
    )
  })

  it("drops the entry entirely once a real title lands", () => {
    markThreadTitlePending("t-1", "Help me plan the launch")
    flush()
    resolveThreadTitlePending("t-1", true)
    flush()
    expect(isThreadTitlePending("t-1")).toBe(false)
    // No stand-in left to compete with the stored title.
    expect(threadTitleFallback("t-1")).toBe("")
  })

  it("ends the shimmer but keeps the stand-in when titling failed", () => {
    markThreadTitlePending("t-1", "Help me plan the launch")
    flush()
    resolveThreadTitlePending("t-1", false)
    flush()
    expect(isThreadTitlePending("t-1")).toBe(false)
    expect(threadTitleFallback("t-1")).toBe("Help me plan the launch")
  })

  it("keeps threads independent", () => {
    markThreadTitlePending("t-1", "first prompt here")
    flush()
    markThreadTitlePending("t-2", "second prompt here")
    flush()
    resolveThreadTitlePending("t-1", true)
    flush()
    expect(isThreadTitlePending("t-1")).toBe(false)
    expect(isThreadTitlePending("t-2")).toBe(true)
    expect(threadTitleFallback("t-2")).toBe("second prompt here")
  })

  it("ignores a resolve for a thread it never marked", () => {
    resolveThreadTitlePending("t-ghost", false)
    flush()
    expect(isThreadTitlePending("t-ghost")).toBe(false)
    expect(threadTitleFallback("t-ghost")).toBe("")
  })

  it("clears everything on an account or workspace reset", () => {
    markThreadTitlePending("t-1", "first prompt")
    flush()
    markThreadTitlePending("t-2", "second prompt")
    flush()
    clearThreadTitlePending()
    flush()
    expect(isThreadTitlePending("t-1")).toBe(false)
    expect(isThreadTitlePending("t-2")).toBe(false)
    expect(threadTitleFallback("t-1")).toBe("")
  })
})
