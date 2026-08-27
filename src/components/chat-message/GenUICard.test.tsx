import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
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
  inputs: [],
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

describe("GenUICard structured inputs", () => {
  // A failing assertion must not leave a listener registered: onGenUIResponse
  // marks the event handled, so a leaked handler silently swallows every later
  // test's submit and turns one failure into three.
  const stops: Array<() => void> = []
  const listen = (handler: (request: { response: string }) => void): void => {
    stops.push(
      onGenUIResponse(async (request) => {
        handler(request)
        return { status: "started" }
      })
    )
  }
  afterEach(() => {
    while (stops.length) stops.pop()?.()
  })

  const formCard: GenUICardValue = {
    ...reviewCard,
    uiId: "ui_form",
    inputs: [
      {
        id: "name",
        label: "Project name",
        kind: "text",
        placeholder: "Q3 brief",
        help: "Shown on the cover",
        required: true,
        value: "",
        options: [],
      },
      {
        id: "headcount",
        label: "Headcount",
        kind: "number",
        placeholder: "",
        help: "",
        required: false,
        value: "",
        options: [],
      },
    ],
  }

  it("blocks submit and flags the field when a required input is empty", async () => {
    const seen: string[] = []
    listen((request) => seen.push(request.response))

    const { getByRole, findByText } = render(() => (
      <GenUICard value={formCard} />
    ))
    fireEvent.click(getByRole("button", { name: /Approve/ }))

    expect(await findByText("Project name is required.")).toBeInTheDocument()
    // The turn must not be spent on an invalid form.
    expect(seen).toHaveLength(0)
  })

  // A number input discards non-numeric typing, so this guards a value the
  // card shipped with rather than one the user could type.
  it("rejects a non-numeric value seeded into a number field", async () => {
    listen(() => {})
    const seeded: GenUICardValue = {
      ...formCard,
      inputs: [formCard.inputs[0], { ...formCard.inputs[1], value: "many" }],
    }
    const { getByRole, getByLabelText, findByText } = render(() => (
      <GenUICard value={seeded} />
    ))

    fireEvent.input(getByLabelText(/Project name/), {
      target: { value: "Q3 brief" },
    })
    fireEvent.click(getByRole("button", { name: /Approve/ }))

    expect(await findByText("Headcount must be a number.")).toBeInTheDocument()
  })

  it("appends the filled values to the response the action sends", async () => {
    const seen: string[] = []
    listen((request) => seen.push(request.response))

    const { getByRole, getByLabelText } = render(() => (
      <GenUICard value={formCard} />
    ))
    fireEvent.input(getByLabelText(/Project name/), {
      target: { value: "Q3 brief" },
    })
    fireEvent.input(getByLabelText(/Headcount/), { target: { value: "12" } })
    fireEvent.click(getByRole("button", { name: /Approve/ }))

    await waitFor(() => expect(seen).toHaveLength(1))
    expect(seen[0]).toContain("Project name: Q3 brief")
    expect(seen[0]).toContain("Headcount: 12")
  })

  it("clears a field error as soon as the user edits that field", async () => {
    listen(() => {})
    const { getByRole, getByLabelText, findByText, queryByText } = render(
      () => <GenUICard value={formCard} />
    )

    fireEvent.click(getByRole("button", { name: /Approve/ }))
    expect(await findByText("Project name is required.")).toBeInTheDocument()

    fireEvent.input(getByLabelText(/Project name/), { target: { value: "Q" } })
    await waitFor(() =>
      expect(queryByText("Project name is required.")).toBeNull()
    )
  })

  // Cards with no inputs must behave exactly as before this existed.
  it("leaves an input-free card unchanged", async () => {
    const seen: string[] = []
    listen((request) => seen.push(request.response))

    const { getByRole } = render(() => <GenUICard value={reviewCard} />)
    fireEvent.click(getByRole("button", { name: /Approve/ }))

    await waitFor(() => expect(seen).toHaveLength(1))
    expect(seen[0]).toBe(reviewCard.actions[0].response)
  })
})

describe("GenUICard in-flight feedback", () => {
  // Found by using the app: a slow action left both buttons disabled with the
  // label still reading "Approve", which looks like a card that has stopped
  // responding rather than one that is working.
  it("says it is sending while the action is in flight", async () => {
    let release: ((value: { status: string }) => void) | undefined
    const stop = onGenUIResponse(
      () =>
        new Promise((resolve) => {
          release = resolve as (value: { status: string }) => void
        }) as never
    )

    const { getByRole, findByText } = render(() => (
      <GenUICard value={reviewCard} />
    ))
    fireEvent.click(getByRole("button", { name: /Approve/ }))

    expect(await findByText("Sending…")).toBeInTheDocument()

    release?.({ status: "started" })
    await waitFor(() => expect(screen.queryByText("Sending…")).toBeNull())
    stop()
  })
})

describe("GenUICard answer affordances", () => {
  const formCard: GenUICardValue = {
    ...reviewCard,
    uiId: "ui_two_ways",
    inputs: [
      {
        id: "name",
        label: "Release name",
        kind: "text",
        placeholder: "",
        help: "",
        required: true,
        value: "",
        options: [],
      },
    ],
  }

  // Found by using the app: a card with fields also showed the free-text box,
  // so there were two ways to answer one card — and only the fields travel
  // with the action.
  it("offers fields or prose, never both", () => {
    const { queryByPlaceholderText } = render(() => (
      <GenUICard value={formCard} />
    ))
    expect(queryByPlaceholderText("Type your answer…")).toBeNull()
  })

  it("still offers prose when the card has no fields", () => {
    const { getByPlaceholderText } = render(() => (
      <GenUICard value={reviewCard} />
    ))
    expect(getByPlaceholderText("Type your answer…")).toBeInTheDocument()
  })
})
