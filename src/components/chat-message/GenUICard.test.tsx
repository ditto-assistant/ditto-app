import { fireEvent, render, waitFor } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"
import { onGenUIResponse } from "@/lib/genUIEvents"
import { GenUICard, type GenUICardValue } from "./GenUICard"

const reviewCard: GenUICardValue = {
  kind: "gen_ui",
  version: "1",
  uiId: "ui_board",
  placement: "inline",
  presentation: "review",
  state: "approval",
  eyebrow: "BOARD CALL",
  title: "Review the brief",
  summary: "Two changes need approval.",
  sections: [
    {
      type: "checklist",
      title: "Changes",
      body: "",
      items: [
        {
          id: "deck",
          label: "Final deck",
          value: "12 slides",
          description: "Updated with the latest metrics",
          status: "ready",
        },
      ],
    },
  ],
  actions: [
    {
      id: "approve",
      label: "Approve",
      kind: "respond",
      response: "Approve the board-call brief.",
      style: "primary",
    },
  ],
}

describe("GenUICard", () => {
  it("submits through the composer seam and resolves its deck lifecycle", async () => {
    const submitted = vi.fn()
    const stop = onGenUIResponse(async (request) => {
      expect(request.a2uiAction).toMatchObject({
        version: "v0.9",
        action: {
          name: "respond",
          surfaceId: "ui_board",
          sourceComponentId: "approve",
          context: {
            actionId: "approve",
            response: "Approve the board-call brief.",
          },
        },
      })
      return { status: "queued", turnID: "turn_123" }
    })
    const view = render(() => (
      <GenUICard value={reviewCard} onSubmitted={submitted} />
    ))

    await fireEvent.click(view.getByRole("button", { name: /approve/i }))

    await waitFor(() => expect(submitted).toHaveBeenCalledOnce())
    expect(submitted).toHaveBeenCalledWith({
      receipt: { status: "queued", turnID: "turn_123" },
      actionId: "approve",
      label: "Approve",
    })
    expect(view.getByRole("button", { name: /sent/i })).toBeDisabled()
    stop()
  })

  it("shows a useful error and re-enables the action after a failed send", async () => {
    const stop = onGenUIResponse(async () => ({
      status: "unavailable",
      reason: "The active composer is not ready.",
    }))
    const view = render(() => <GenUICard value={reviewCard} />)

    await fireEvent.click(view.getByRole("button", { name: /approve/i }))

    expect(await view.findByRole("alert")).toHaveTextContent(
      "The active composer is not ready."
    )
    expect(view.getByRole("button", { name: /approve/i })).toBeEnabled()
    stop()
  })

  it("ignores duplicate taps while the first action is pending", async () => {
    let complete:
      | ((receipt: { status: "queued"; turnID: string }) => void)
      | undefined
    const handler = vi.fn(
      () =>
        new Promise<{ status: "queued"; turnID: string }>((resolve) => {
          complete = resolve
        })
    )
    const stop = onGenUIResponse(handler)
    const view = render(() => <GenUICard value={reviewCard} />)
    const approve = view.getByRole("button", { name: /approve/i })

    await fireEvent.click(approve)
    await fireEvent.click(approve)

    expect(handler).toHaveBeenCalledOnce()
    expect(approve).toBeDisabled()
    complete?.({ status: "queued", turnID: "turn_123" })
    await waitFor(() =>
      expect(view.getByRole("button", { name: /sent/i })).toBeDisabled()
    )
    stop()
  })

  it.each(["complete", "failed"] as const)(
    "hides actions when the card state is %s",
    (state) => {
      const view = render(() => <GenUICard value={{ ...reviewCard, state }} />)

      expect(
        view.queryByRole("button", { name: /approve/i })
      ).not.toBeInTheDocument()
    }
  )

  it("keeps a card accessible when its visual header is owned by the deck", () => {
    const view = render(() => (
      <GenUICard value={reviewCard} showHeader={false} />
    ))

    expect(
      view.getByRole("article", { name: "Review the brief" })
    ).toBeInTheDocument()
    expect(view.queryByRole("heading", { name: "Review the brief" })).toBeNull()
  })
})
