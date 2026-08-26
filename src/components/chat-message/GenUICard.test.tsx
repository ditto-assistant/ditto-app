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

describe("GenUICard free-text reply", () => {
  // Cards routinely ask an open question no preset action answers. Without a
  // way to type, the card can be read but not responded to.
  it("sends typed text through the same respond path as an action", async () => {
    const seen: Array<{ actionId: string; response: string }> = []
    const stop = onGenUIResponse(async (request) => {
      seen.push({ actionId: request.actionId, response: request.response })
      return { status: "started" }
    })

    const { getByPlaceholderText, getByLabelText } = render(() => (
      <GenUICard value={reviewCard} />
    ))

    const input = getByPlaceholderText("Type your answer…")
    fireEvent.input(input, { target: { value: "Call it the Q3 brief" } })
    fireEvent.click(getByLabelText("Send reply"))

    await waitFor(() => expect(seen).toHaveLength(1))
    expect(seen[0]).toEqual({
      actionId: "free_text_reply",
      response: "Call it the Q3 brief",
    })
    // Clearing on success stops a resend from double-posting the same answer.
    await waitFor(() => expect((input as HTMLTextAreaElement).value).toBe(""))
    stop()
  })

  it("submits on Enter but not on Shift+Enter", async () => {
    const seen: string[] = []
    const stop = onGenUIResponse(async (request) => {
      seen.push(request.response)
      return { status: "started" }
    })

    const { getByPlaceholderText } = render(() => (
      <GenUICard value={reviewCard} />
    ))
    const input = getByPlaceholderText("Type your answer…")

    fireEvent.input(input, { target: { value: "multi" } })
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true })
    expect(seen).toHaveLength(0)

    fireEvent.keyDown(input, { key: "Enter" })
    await waitFor(() => expect(seen).toEqual(["multi"]))
    stop()
  })

  // A resolved card has nothing left to answer, so offering an input would
  // invite a reply that goes nowhere.
  it("hides the reply composer once the card is resolved", () => {
    const { queryByPlaceholderText } = render(() => (
      <GenUICard value={{ ...reviewCard, state: "complete" }} />
    ))
    expect(queryByPlaceholderText("Type your answer…")).toBeNull()
  })
})
