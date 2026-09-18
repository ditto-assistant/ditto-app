import { describe, expect, it } from "vitest"
import {
  isPlaceholderThreadTitle,
  localFallbackThreadTitle,
  threadTitleDisplay,
} from "./threadTitleDisplay"

const UNTITLED = "Untitled chat"

describe("isPlaceholderThreadTitle", () => {
  it("treats every writer default as a placeholder, whatever its case", () => {
    for (const title of [
      "New Thread",
      "new thread",
      "  NEW THREAD  ",
      "New Chat",
      "Untitled",
      "Untitled agent",
      "Untitled thread",
      "",
      "   ",
    ]) {
      expect(isPlaceholderThreadTitle(title), title).toBe(true)
    }
    expect(isPlaceholderThreadTitle(null)).toBe(true)
    expect(isPlaceholderThreadTitle(undefined)).toBe(true)
  })

  it("leaves titles a user or model produced alone", () => {
    for (const title of [
      "Q3 launch plan",
      "Main chat",
      "Main Ditto",
      "New threads in Solid", // starts with a default but is not one
      "Untitled chat", // the app's own neutral label is not a stored default
    ]) {
      expect(isPlaceholderThreadTitle(title), title).toBe(false)
    }
  })
})

describe("threadTitleDisplay", () => {
  it("shows a real title even while a title request is in flight", () => {
    expect(
      threadTitleDisplay("Q3 launch plan", {
        generating: true,
        fallbackTitle: "help me plan",
        untitledLabel: UNTITLED,
      })
    ).toEqual({ kind: "title", text: "Q3 launch plan" })
  })

  it("shimmers instead of rendering the writer default", () => {
    expect(
      threadTitleDisplay("New Thread", {
        generating: true,
        untitledLabel: UNTITLED,
      })
    ).toEqual({ kind: "pending" })
  })

  it("prefers the shimmer over a stand-in that is about to be replaced", () => {
    expect(
      threadTitleDisplay("New Thread", {
        generating: true,
        fallbackTitle: "Help me plan the Q3 launch",
        untitledLabel: UNTITLED,
      })
    ).toEqual({ kind: "pending" })
  })

  it("falls back to the prompt stand-in once titling has given up", () => {
    expect(
      threadTitleDisplay("New Thread", {
        generating: false,
        fallbackTitle: "Help me plan the Q3 launch",
        untitledLabel: UNTITLED,
      })
    ).toEqual({ kind: "title", text: "Help me plan the Q3 launch" })
  })

  it("uses the neutral label when there is nothing else and nothing coming", () => {
    expect(
      threadTitleDisplay("New Thread", { untitledLabel: UNTITLED })
    ).toEqual({ kind: "title", text: UNTITLED })
    expect(threadTitleDisplay("", { untitledLabel: UNTITLED })).toEqual({
      kind: "title",
      text: UNTITLED,
    })
  })

  // The whole point of the change: no combination of inputs may put a writer
  // default on screen.
  it("never returns a writer default as text", () => {
    for (const generating of [true, false]) {
      for (const fallbackTitle of ["", "New Thread", "Help me plan"]) {
        const got = threadTitleDisplay("New Thread", {
          generating,
          fallbackTitle,
          untitledLabel: UNTITLED,
        })
        if (got.kind === "title") {
          expect(isPlaceholderThreadTitle(got.text)).toBe(false)
        }
      }
    }
  })
})

describe("localFallbackThreadTitle", () => {
  it("keeps the first eight words, matching the backend fallback", () => {
    expect(
      localFallbackThreadTitle(
        "Help me plan the Q3 product launch for the mobile app"
      )
    ).toBe("Help me plan the Q3 product launch for")
  })

  it("strips trailing punctuation and collapses whitespace", () => {
    expect(localFallbackThreadTitle("  what is\n\n  a monad?  ")).toBe(
      "what is a monad?"
    )
    expect(localFallbackThreadTitle("fix the login loop.")).toBe(
      "fix the login loop"
    )
  })

  it("caps the length and answers empty for an empty prompt", () => {
    expect(localFallbackThreadTitle("   ")).toBe("")
    const long = localFallbackThreadTitle("supercalifragilistic".repeat(12))
    expect(long.length).toBeLessThanOrEqual(80)
  })
})
