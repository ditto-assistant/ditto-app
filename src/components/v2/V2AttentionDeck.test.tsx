import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
// The deck scopes dismissal persistence per user, so it now reads auth. These
// tests exercise deck behavior, not sign-in, so the identity is stubbed.
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "test-user" }) }),
}))

import { createV2GenerativeCardDemo, V2AttentionDeck } from "./V2AttentionDeck"
import {
  setV2CardAttentionCount,
  showV2Cards,
  showV2Chat,
  v2CardAttentionCount,
} from "./v2CardSurfaceState"

afterEach(() => {
  // Dismissals now persist, so one test's dismissal would otherwise hide
  // another's cards.
  localStorage.clear()
  vi.useRealTimers()
  showV2Chat()
  setV2CardAttentionCount(0)
})

describe("V2AttentionDeck", () => {
  // The drawer holds the cards Ditto builds during a chat. It once also held
  // Search conversations, and the copy still sent people to Search for cards
  // that Search no longer puts here.
  it("describes what the drawer holds without fabricating a count", () => {
    render(() => <V2AttentionDeck cards={[]} />)
    showV2Cards()

    expect(screen.getByText("No cards yet")).toBeInTheDocument()
    expect(
      screen.getByText(
        "When Ditto builds something you can act on, it appears here."
      )
    ).toBeInTheDocument()
    expect(v2CardAttentionCount()).toBe(0)
    expect(
      screen.queryByRole("button", { name: "New card" })
    ).not.toBeInTheDocument()
  })

  // Swipe is undiscoverable on desktop and unreachable by keyboard, so the
  // stack needs explicit paging controls.
  it("flips between stacked cards with the Previous and Next controls", async () => {
    render(() => <V2AttentionDeck cards={createV2GenerativeCardDemo()} />)
    showV2Cards()

    await screen.findByRole("heading", { name: "Send the final deck" })
    expect(screen.getByText("1 of 3")).toBeInTheDocument()

    await fireEvent.click(screen.getByRole("button", { name: "Next card" }))
    await screen.findByRole("heading", { name: "Review three changes" })

    // Previous is the inverse of Next, so it returns to where we started
    // rather than only ever rotating one way.
    await fireEvent.click(screen.getByRole("button", { name: "Previous card" }))
    await screen.findByRole("heading", { name: "Send the final deck" })

    // Paging never loses cards — the stack persists until dismissal.
    expect(v2CardAttentionCount()).toBe(3)
  })

  // The reported bug: cards are re-derived from message history on every load,
  // so a dismissal held only in a signal was forgotten and the card came back
  // on refresh.
  it("keeps a dismissed card dismissed across a remount", async () => {
    const first = render(() => (
      <V2AttentionDeck cards={createV2GenerativeCardDemo()} />
    ))
    showV2Cards()

    await screen.findByRole("heading", { name: "Send the final deck" })
    await fireEvent.click(screen.getByRole("button", { name: "Card actions" }))
    await fireEvent.click(screen.getByRole("menuitem", { name: /Dismiss/i }))
    await waitFor(() =>
      expect(
        screen.queryByRole("heading", { name: "Send the final deck" })
      ).toBeNull()
    )
    first.unmount()

    // A fresh mount re-derives the same cards, exactly as a refresh would.
    render(() => <V2AttentionDeck cards={createV2GenerativeCardDemo()} />)
    showV2Cards()

    await screen.findByRole("heading", { name: "Review three changes" })
    expect(
      screen.queryByRole("heading", { name: "Send the final deck" })
    ).toBeNull()
  })

  // The queue rotates, so indexing into it always reported "1 of N" — paging
  // changed the card while the counter insisted you had not moved.
  it("advances the position readout as you page", async () => {
    render(() => <V2AttentionDeck cards={createV2GenerativeCardDemo()} />)
    showV2Cards()

    await screen.findByRole("heading", { name: "Send the final deck" })
    expect(screen.getByText("1 of 3")).toBeInTheDocument()

    await fireEvent.click(screen.getByRole("button", { name: "Next card" }))
    await screen.findByRole("heading", { name: "Review three changes" })
    expect(screen.getByText("2 of 3")).toBeInTheDocument()

    await fireEvent.click(screen.getByRole("button", { name: "Previous card" }))
    await screen.findByRole("heading", { name: "Send the final deck" })
    expect(screen.getByText("1 of 3")).toBeInTheDocument()
  })

  it("hides the paging controls when only one card is stacked", async () => {
    const [single] = createV2GenerativeCardDemo()
    render(() => <V2AttentionDeck cards={[single]} />)
    showV2Cards()

    await screen.findByRole("heading", { name: "Send the final deck" })
    expect(
      screen.queryByRole("button", { name: "Next card" })
    ).not.toBeInTheDocument()
  })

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

  it("keeps the last Search card open when backend dismissal fails", async () => {
    const onQueueEmpty = vi.fn()
    const onDismissCard = vi.fn(async () => false)
    render(() => (
      <V2AttentionDeck
        cards={[createV2GenerativeCardDemo()[0]]}
        onDismissCard={onDismissCard}
        onQueueEmpty={onQueueEmpty}
      />
    ))
    showV2Cards()

    await screen.findByRole("heading", { name: "Send the final deck" })
    await fireEvent.click(screen.getByRole("button", { name: "Card actions" }))
    await fireEvent.click(
      screen.getByRole("menuitem", { name: "Dismiss card" })
    )

    await screen.findByRole("heading", { name: "Send the final deck" })
    expect(onDismissCard).toHaveBeenCalledWith(
      expect.objectContaining({ id: "demo:send-board-deck" }),
      "dismissed"
    )
    expect(onQueueEmpty).not.toHaveBeenCalled()
    expect(v2CardAttentionCount()).toBe(1)
  })

  it("returns from Cards after the last card dismissal persists", async () => {
    const onQueueEmpty = vi.fn()
    const onDismissCard = vi.fn(async () => true)
    render(() => (
      <V2AttentionDeck
        cards={[createV2GenerativeCardDemo()[0]]}
        onDismissCard={onDismissCard}
        onQueueEmpty={onQueueEmpty}
      />
    ))
    showV2Cards()

    await screen.findByRole("heading", { name: "Send the final deck" })
    await fireEvent.click(screen.getByRole("button", { name: "Card actions" }))
    await fireEvent.click(
      screen.getByRole("menuitem", { name: "Dismiss card" })
    )

    await waitFor(() => expect(onQueueEmpty).toHaveBeenCalledOnce())
    expect(onDismissCard).toHaveBeenCalledWith(
      expect.objectContaining({ id: "demo:send-board-deck" }),
      "dismissed"
    )
    expect(v2CardAttentionCount()).toBe(0)
  })

  it("files a completed card with a truthful completed disposition", async () => {
    const onDismissCard = vi.fn(async () => true)
    render(() => (
      <V2AttentionDeck
        cards={[
          {
            id: "search-complete",
            kind: "search_card",
            conversationThreadID: "search-complete",
            metadata: () => ({
              eyebrow: "SEARCH",
              title: "Launch plan",
              status: "Complete",
              complete: true,
            }),
            render: () => <div>Finished result</div>,
          },
        ]}
        onDismissCard={onDismissCard}
      />
    ))
    showV2Cards()

    await screen.findByRole("heading", { name: "Launch plan" })
    await fireEvent.click(screen.getByRole("button", { name: "Card actions" }))
    await fireEvent.click(
      screen.getByRole("menuitem", { name: "File receipt" })
    )

    await waitFor(() =>
      expect(onDismissCard).toHaveBeenCalledWith(
        expect.objectContaining({ id: "search-complete" }),
        "completed"
      )
    )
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
