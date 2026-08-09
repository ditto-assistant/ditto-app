import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import { createV2GenerativeCardDemo, V2AttentionDeck } from "./V2AttentionDeck"
import {
  setV2CardAttentionCount,
  showV2Cards,
  showV2Chat,
  v2CardAttentionCount,
} from "./v2CardSurfaceState"

afterEach(() => {
  vi.useRealTimers()
  showV2Chat()
  setV2CardAttentionCount(0)
})

describe("V2AttentionDeck", () => {
  it("uses the deck as the queue and preserves card state when reordered", async () => {
    render(() => <V2AttentionDeck cards={createV2GenerativeCardDemo()} />)
    showV2Cards()

    await screen.findByRole("heading", { name: "Send the final deck" })
    await fireEvent.click(
      screen.getByRole("button", { name: "Inspect sources" })
    )
    expect(screen.getByText("Exact sources shown")).toBeInTheDocument()

    for (const nextTitle of [
      "Review three changes",
      "Resolve a 1:1 conflict",
      "Send the final deck",
    ]) {
      await fireEvent.click(
        screen.getByRole("button", { name: "Card actions" })
      )
      await fireEvent.click(
        screen.getByRole("menuitem", { name: "Send to back" })
      )
      await screen.findByRole("heading", { name: nextTitle })
    }

    expect(screen.getByText("Exact sources shown")).toBeInTheDocument()
    expect(v2CardAttentionCount()).toBe(3)
  })

  it("removes dismissed cards from the attention count", async () => {
    render(() => <V2AttentionDeck cards={createV2GenerativeCardDemo()} />)
    showV2Cards()

    await screen.findByRole("heading", { name: "Send the final deck" })
    await fireEvent.click(screen.getByRole("button", { name: "Card actions" }))
    await fireEvent.click(
      screen.getByRole("menuitem", { name: "Dismiss card" })
    )

    await screen.findByRole("heading", { name: "Review three changes" })
    await waitFor(() => expect(v2CardAttentionCount()).toBe(2))
  })

  it("keeps active work in the background and reports completion", async () => {
    vi.useFakeTimers()
    render(() => <V2AttentionDeck cards={createV2GenerativeCardDemo()} />)
    showV2Cards()

    await screen.findByRole("heading", { name: "Send the final deck" })
    await fireEvent.click(
      screen.getByRole("button", { name: "Approve & send" })
    )
    expect(screen.getByText("Working")).toBeInTheDocument()

    await fireEvent.click(
      screen.getByRole("button", { name: "Run in background" })
    )
    await screen.findByRole("heading", { name: "Review three changes" })

    await vi.advanceTimersByTimeAsync(2600)
    expect(v2CardAttentionCount()).toBe(2)
  })
})
