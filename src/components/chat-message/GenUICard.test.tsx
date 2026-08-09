import { fireEvent, render, waitFor } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"
import { onGenUIResponse } from "@/lib/genUIEvents"
import { GenUICard, type GenUICardValue } from "./GenUICard"

const reviewCard: GenUICardValue = {
  kind: "gen_ui",
  version: "1",
  uiId: "ui_board",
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
})
