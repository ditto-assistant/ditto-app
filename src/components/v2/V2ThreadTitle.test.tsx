import { render, screen } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  clearThreadTitlePending,
  markThreadTitlePending,
  resolveThreadTitlePending,
} from "@/hooks/useThreadTitlePending"
import { V2ThreadTitle } from "./V2ThreadTitle"

/** The bar is the shimmer; its absence means real text was rendered. */
const shimmer = () => document.querySelector(".v2-thread-title-pending__bar")

describe("V2ThreadTitle", () => {
  beforeEach(() => clearThreadTitlePending())
  afterEach(() => clearThreadTitlePending())

  it("renders a real title as text", () => {
    render(() => <V2ThreadTitle threadId="t-1" title="Q3 launch plan" />)
    expect(screen.getByText("Q3 launch plan")).toBeTruthy()
    expect(shimmer()).toBeNull()
  })

  it("shimmers instead of showing the writer default while titling", () => {
    markThreadTitlePending("t-1", "Help me plan the Q3 launch")
    render(() => <V2ThreadTitle threadId="t-1" title="New Thread" />)
    expect(screen.queryByText("New Thread")).toBeNull()
    expect(shimmer()).not.toBeNull()
  })

  it("shimmers while the first reply streams, even without a local request", () => {
    render(() => <V2ThreadTitle threadId="t-1" title="New Thread" streaming />)
    expect(screen.queryByText("New Thread")).toBeNull()
    expect(shimmer()).not.toBeNull()
  })

  it("swaps the shimmer for the title when one lands", () => {
    markThreadTitlePending("t-1", "Help me plan the Q3 launch")
    const { unmount } = render(() => (
      <V2ThreadTitle threadId="t-1" title="New Thread" />
    ))
    expect(shimmer()).not.toBeNull()
    unmount()
    // Titling succeeded: the entry is dropped and the stored title is shown.
    resolveThreadTitlePending("t-1", true)
    render(() => <V2ThreadTitle threadId="t-1" title="Q3 launch plan" />)
    expect(screen.getByText("Q3 launch plan")).toBeTruthy()
    expect(shimmer()).toBeNull()
  })

  it("shows the prompt stand-in, not the default, after titling gives up", () => {
    markThreadTitlePending("t-1", "Help me plan the Q3 launch")
    resolveThreadTitlePending("t-1", false)
    render(() => <V2ThreadTitle threadId="t-1" title="New Thread" />)
    expect(screen.queryByText("New Thread")).toBeNull()
    expect(screen.getByText("Help me plan the Q3 launch")).toBeTruthy()
    expect(shimmer()).toBeNull()
  })

  it("falls back to a neutral label for an untitled thread with nothing coming", () => {
    render(() => <V2ThreadTitle threadId="t-1" title="New Thread" />)
    expect(screen.queryByText("New Thread")).toBeNull()
    expect(screen.getByText("Untitled chat")).toBeTruthy()
  })

  it("exposes the pending row to assistive tech instead of leaving it blank", () => {
    markThreadTitlePending("t-1", "anything")
    render(() => <V2ThreadTitle threadId="t-1" title="New Thread" />)
    const status = screen.getByRole("status")
    expect(status.getAttribute("aria-label")).toBeTruthy()
    expect(status.getAttribute("aria-label")).not.toContain("New Thread")
  })
})
