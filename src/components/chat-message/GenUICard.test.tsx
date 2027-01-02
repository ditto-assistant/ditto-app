import { flush } from "solid-js"
import {
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createWaiting, WaitingContext } from "@/components/pixel3d/waiting"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  clearGenUIAnswers,
  GEN_UI_SKIP_ACTION_ID,
  registerGenUIAnswer,
} from "@/lib/genUIAnswers"
import {
  clearAllGenUIDrafts,
  saveGenUIDraft,
  setGenUIDraftAccount,
} from "@/lib/genUIDrafts"
import { type GenUIResponseRequest, onGenUIResponse } from "@/lib/genUIEvents"
import { GenUICard, type GenUICardValue } from "./GenUICard"

const copied = vi.hoisted(() => vi.fn(async () => true))
const tracked = vi.hoisted(() => vi.fn())
vi.mock("@/lib/clipboard", () => ({ copyTextToClipboard: copied }))
vi.mock("@/lib/analytics", () => ({ track: tracked }))

const invokeHost = vi.hoisted(() => ({
  openSettingsTab: vi.fn(),
  connectGitHub: vi.fn(),
  approveTask: vi.fn(),
  cancelTask: vi.fn(),
  openFile: vi.fn(),
}))
vi.mock("./useActionHost", () => ({ useActionHost: () => invokeHost }))
vi.mock("./GenUIBillingControl", () => ({
  GenUIBillingControl: () => <div>Trusted account billing controls</div>,
}))

// Drafts are keyed by uiId and outlive the component on purpose, so they
// outlive a test too unless the suite says otherwise.
afterEach(() => clearAllGenUIDrafts())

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

it("renders trusted billing controls and suppresses model-authored generic approval buttons", async () => {
  render(() => (
    <GenUICard
      value={{
        ...reviewCard,
        billingControl: { kind: "billing", view: "plans" },
      }}
    />
  ))
  // The billing control loads on demand (DITTO-2802).
  expect(
    await screen.findByText("Trusted account billing controls")
  ).toBeTruthy()
  expect(screen.queryByRole("button", { name: "Approve" })).toBeNull()
  expect(screen.getByText("12 slides")).toBeTruthy()
  expect(invokeHost.approveTask).not.toHaveBeenCalled()
})

it("never renders a free-text agent reply for a pending billing card", async () => {
  render(() => (
    <GenUICard
      value={{
        ...reviewCard,
        actions: [],
        inputs: [],
        billingControl: { kind: "billing", view: "plans" },
      }}
    />
  ))
  expect(
    await screen.findByText("Trusted account billing controls")
  ).toBeTruthy()
  expect(screen.queryByRole("textbox")).toBeNull()
})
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
    flush()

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
    flush()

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
    flush()
    await fireEvent.click(approve)
    flush()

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

  it("names the card and shows its title", () => {
    const view = render(() => <GenUICard value={reviewCard} />)

    expect(
      view.getByRole("article", { name: "Review the brief" })
    ).toBeInTheDocument()
    expect(
      view.getByRole("heading", { name: "Review the brief" })
    ).toBeInTheDocument()
  })
})

const proseCard: GenUICardValue = {
  ...reviewCard,
  uiId: "ui_prose",
  actions: [],
  inputs: [],
}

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
      <GenUICard value={proseCard} />
    ))

    const input = getByPlaceholderText("Type your answer…")
    fireEvent.input(input, { target: { value: "Call it the Q3 brief" } })
    flush()
    fireEvent.click(getByLabelText("Send reply"))
    flush()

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
      <GenUICard value={proseCard} />
    ))
    const input = getByPlaceholderText("Type your answer…")

    fireEvent.input(input, { target: { value: "multi" } })
    flush()
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true })
    flush()
    expect(seen).toHaveLength(0)

    fireEvent.keyDown(input, { key: "Enter" })
    flush()
    await waitFor(() => expect(seen).toEqual(["multi"]))
    stop()
  })

  // A resolved card has nothing left to answer, so offering an input would
  // invite a reply that goes nowhere.
  it("hides the reply composer once the card is resolved", () => {
    const { queryByPlaceholderText } = render(() => (
      <GenUICard value={{ ...proseCard, state: "complete" }} />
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
        group: "",
        allowOther: false,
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
        group: "",
        allowOther: false,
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
    flush()

    expect(await findByText("This field is required.")).toBeInTheDocument()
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
    flush()
    fireEvent.click(getByRole("button", { name: /Approve/ }))
    flush()

    expect(await findByText("Enter a number.")).toBeInTheDocument()
  })

  it("pages through chat questions without losing answers or submitting early", async () => {
    const seen: string[] = []
    listen((request) => seen.push(request.response))
    const view = render(() => <GenUICard value={formCard} pageQuestions />)
    const click = (name: RegExp) => {
      fireEvent.click(view.getByRole("button", { name }))
      flush()
    }
    expect(view.queryByLabelText(/Headcount/)).toBeNull()
    click(/Next/)
    expect(await view.findByText("This field is required.")).toBeInTheDocument()
    fireEvent.input(view.getByLabelText(/Project name/), {
      target: { value: "Q3" },
    })
    flush()
    click(/Next/)
    fireEvent.input(view.getByLabelText(/Headcount/), {
      target: { value: "12" },
    })
    flush()
    click(/Back/)
    expect(view.getByLabelText(/Project name/)).toHaveValue("Q3")
    expect(seen).toHaveLength(0)
    click(/Next/)
    click(/Approve/)
    await waitFor(() => expect(seen).toHaveLength(1))
    expect(seen[0]).toContain("Project name: Q3")
    expect(seen[0]).toContain("Headcount: 12")
  })

  describe("focus", () => {
    const scopeInput: GenUICardValue["inputs"][number] = {
      ...formCard.inputs[1],
      id: "scope",
      label: "Scope",
      kind: "radio",
      options: [
        { value: "patch", label: "Patch", description: "" },
        { value: "minor", label: "Minor", description: "" },
      ],
    }
    const stepCard: GenUICardValue = {
      ...formCard,
      uiId: "ui_form_focus",
      inputs: [formCard.inputs[0], scopeInput, formCard.inputs[1]],
    }
    // A keyboard press is a click with no pointer count.
    const press = (button: HTMLElement, detail = 0) => {
      button.focus()
      fireEvent.click(button, { detail })
      flush()
    }
    const setUp = () => {
      const view = render(() => <GenUICard value={stepCard} pageQuestions />)
      const button = (name: RegExp) => view.getByRole("button", { name })
      return { view, button }
    }
    const fillName = (view: ReturnType<typeof setUp>["view"]) => {
      fireEvent.input(view.getByLabelText(/Project name/), {
        target: { value: "Q3" },
      })
      flush()
    }
    afterEach(() => {
      clearAllGenUIDrafts()
      vi.unstubAllGlobals()
    })

    it("moves to the field that needs an answer on Next", () => {
      const { view, button } = setUp()
      press(button(/Next/))
      expect(view.getByLabelText(/Project name/)).toHaveFocus()
    })

    it("follows the question through Next and Back", () => {
      const { view, button } = setUp()
      fillName(view)
      press(button(/Next/))
      expect(view.getByRole("radio", { name: "Patch" })).toHaveFocus()
      fireEvent.click(view.getByRole("radio", { name: "Minor" }))
      flush()
      press(button(/Next/))
      expect(view.getByLabelText(/Headcount/)).toHaveFocus()
      press(button(/Back/))
      expect(view.getByRole("radio", { name: "Minor" })).toHaveFocus()
      press(button(/Back/))
      expect(view.getByLabelText(/Project name/)).toHaveFocus()
    })

    it("moves to the first field with a problem on submit", () => {
      const view = render(() => <GenUICard value={stepCard} />)
      press(view.getByRole("button", { name: /Approve/ }))
      expect(view.getByLabelText(/Project name/)).toHaveFocus()
    })

    it("doesn't focus a text box after a tap, which would open the keyboard", () => {
      vi.stubGlobal("matchMedia", (query: string) => ({
        matches: query === "(pointer: coarse)",
        addEventListener: () => {},
        removeEventListener: () => {},
      }))
      const { view, button } = setUp()
      press(button(/Next/), 1)
      const name = view.getByLabelText(/Project name/)
      expect(name).not.toHaveFocus()
      expect(name.closest("[data-gen-ui-field]")).toHaveFocus()
      fillName(view)
      press(button(/Next/), 1)
      expect(view.getByRole("radio", { name: "Patch" })).toHaveFocus()
    })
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
    flush()
    fireEvent.input(getByLabelText(/Headcount/), { target: { value: "12" } })
    flush()
    fireEvent.click(getByRole("button", { name: /Approve/ }))
    flush()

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
    flush()
    expect(await findByText("This field is required.")).toBeInTheDocument()

    fireEvent.input(getByLabelText(/Project name/), { target: { value: "Q" } })
    flush()
    await waitFor(() =>
      expect(queryByText("This field is required.")).toBeNull()
    )
  })

  // DITTO-5000: the line under Submit outlived the problem it named.
  it("drops the highlighted-fields message once nothing is highlighted", async () => {
    listen(() => {})
    const view = render(() => (
      <GenUICard
        value={{
          ...formCard,
          inputs: [
            formCard.inputs[0],
            { ...formCard.inputs[0], id: "owner", label: "Owner" },
          ],
        }}
      />
    ))
    const hint = "Fill in the highlighted fields first."
    const type = (label: RegExp, value: string) => {
      fireEvent.input(view.getByLabelText(label), { target: { value } })
      flush()
    }

    fireEvent.click(view.getByRole("button", { name: /Approve/ }))
    flush()
    expect(await view.findByText(hint)).toBeInTheDocument()

    type(/Project name/, "Q3")
    expect(view.getByText(hint)).toBeInTheDocument()
    type(/Owner/, "Maya")
    expect(view.queryByText(hint)).toBeNull()
  })

  it("drops the empty-form message once something is filled in", async () => {
    listen(() => {})
    const view = render(() => (
      <GenUICard
        value={{
          ...formCard,
          actions: [],
          inputs: [{ ...formCard.inputs[0], required: false }],
        }}
      />
    ))
    fireEvent.click(view.getByRole("button", { name: /Submit/ }))
    flush()
    expect(await view.findByText("Fill in the form first.")).toBeInTheDocument()

    fireEvent.input(view.getByLabelText(/Project name/), {
      target: { value: "Q3" },
    })
    flush()
    expect(view.queryByText("Fill in the form first.")).toBeNull()
  })

  it("drops the empty-form message once a choice is picked", async () => {
    listen(() => {})
    const view = render(() => (
      <GenUICard
        value={{
          ...formCard,
          inputs: [],
          sections: [
            {
              type: "options",
              title: "Split",
              body: "",
              items: [
                {
                  id: "push",
                  label: "Push day",
                  description: "",
                  value: "",
                  status: "ready",
                },
              ],
            },
          ],
          actions: ["Log it", "Plan it"].map((label) => ({
            id: label,
            label,
            kind: "respond" as const,
            response: "",
            style: "secondary" as const,
          })),
        }}
      />
    ))
    const click = (name: RegExp) => {
      fireEvent.click(view.getByRole("button", { name }))
      flush()
    }
    click(/Log it/)
    click(/Submit/)
    expect(await view.findByText("Fill in the form first.")).toBeInTheDocument()
    click(/Push day/)
    expect(view.queryByText("Fill in the form first.")).toBeNull()
  })

  it("puts an answer straight after a label that is a question", async () => {
    const seen: string[] = []
    listen((request) => seen.push(request.response))
    const view = render(() => (
      <GenUICard
        value={{
          ...formCard,
          inputs: [
            { ...formCard.inputs[0], label: "What should it do first?" },
          ],
        }}
      />
    ))
    fireEvent.input(view.getByLabelText(/What should it do first/), {
      target: { value: "Say hello" },
    })
    flush()
    fireEvent.click(view.getByRole("button", { name: /Approve/ }))
    flush()

    await waitFor(() => expect(seen).toHaveLength(1))
    expect(seen[0]).toContain("What should it do first? Say hello")
  })

  // Cards with no inputs must behave exactly as before this existed.
  it("leaves an input-free card unchanged", async () => {
    const seen: string[] = []
    listen((request) => seen.push(request.response))

    const { getByRole } = render(() => <GenUICard value={reviewCard} />)
    fireEvent.click(getByRole("button", { name: /Approve/ }))
    flush()

    await waitFor(() => expect(seen).toHaveLength(1))
    expect(seen[0]).toBe(
      reviewCard.actions[0].kind === "respond"
        ? reviewCard.actions[0].response
        : undefined
    )
  })
})

describe("GenUICard draft persistence", () => {
  const stops: Array<() => void> = []
  afterEach(() => {
    while (stops.length) stops.pop()?.()
  })
  const listen = () => {
    stops.push(onGenUIResponse(async () => ({ status: "started" })))
  }

  const draftCard: GenUICardValue = {
    ...reviewCard,
    uiId: "ui_draft",
    inputs: [
      {
        id: "name",
        label: "Project name",
        kind: "text",
        placeholder: "",
        help: "",
        required: false,
        value: "",
        options: [],
        group: "",
        allowOther: false,
      },
    ],
  }

  // The reported bug: the modal host mounts the card inside a <Show>, so
  // closing it destroyed the component and every answer in it. Unmounting is
  // exactly what that close does.
  it("keeps typed answers when the card is closed and reopened", () => {
    listen()
    const first = render(() => <GenUICard value={draftCard} />)
    fireEvent.input(first.getByLabelText(/Project name/), {
      target: { value: "Q3 brief" },
    })
    flush()
    first.unmount()

    const second = render(() => <GenUICard value={draftCard} />)
    expect(
      (second.getByLabelText(/Project name/) as HTMLInputElement).value
    ).toBe("Q3 brief")
  })

  it("keeps a cleared field cleared rather than re-seeding it", () => {
    listen()
    const seeded: GenUICardValue = {
      ...draftCard,
      uiId: "ui_draft_seeded",
      inputs: [{ ...draftCard.inputs[0], value: "Prefilled" }],
    }
    const first = render(() => <GenUICard value={seeded} />)
    fireEvent.input(first.getByLabelText(/Project name/), {
      target: { value: "" },
    })
    flush()
    first.unmount()

    const second = render(() => <GenUICard value={seeded} />)
    expect(
      (second.getByLabelText(/Project name/) as HTMLInputElement).value
    ).toBe("")
  })

  it("keeps a picked choice and the selected action across a reopen", () => {
    listen()
    const choiceCard: GenUICardValue = {
      ...reviewCard,
      uiId: "ui_draft_choice",
      sections: [
        {
          type: "options",
          title: "Split",
          body: "",
          items: [
            {
              id: "pull",
              label: "Pull",
              value: "pull",
              description: "",
              status: "pending",
            },
          ],
        },
      ],
      actions: [
        {
          id: "log",
          label: "Log it",
          kind: "respond",
          response: "Log it",
          style: "primary",
        },
        {
          id: "skip",
          label: "Not today",
          kind: "respond",
          response: "Skip",
          style: "secondary",
        },
      ],
    }
    const first = render(() => <GenUICard value={choiceCard} />)
    fireEvent.click(first.getByRole("button", { name: /Pull/ }))
    flush()
    fireEvent.click(first.getByRole("button", { name: /Not today/ }))
    flush()
    first.unmount()

    const second = render(() => <GenUICard value={choiceCard} />)
    expect(second.getByRole("button", { name: /Pull/ })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    expect(second.getByRole("button", { name: /Not today/ })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
  })

  it("forgets the draft once the answer has been sent", async () => {
    const seen: string[] = []
    stops.push(
      onGenUIResponse(async (request) => {
        seen.push(request.response)
        return { status: "started" }
      })
    )
    const first = render(() => <GenUICard value={draftCard} />)
    fireEvent.input(first.getByLabelText(/Project name/), {
      target: { value: "Q3 brief" },
    })
    flush()
    fireEvent.click(first.getByRole("button", { name: /Approve/ }))
    flush()
    await waitFor(() => expect(seen).toHaveLength(1))
    first.unmount()

    // A sent card must not reopen holding the form it already sent.
    const second = render(() => <GenUICard value={draftCard} />)
    expect(
      (second.getByLabelText(/Project name/) as HTMLInputElement).value
    ).toBe("")
  })

  it("leaves the sent answers on screen instead of blanking the form", async () => {
    const seen: string[] = []
    stops.push(
      onGenUIResponse(async (request) => {
        seen.push(request.response)
        return { status: "started" }
      })
    )
    const view = render(() => <GenUICard value={draftCard} />)
    fireEvent.input(view.getByLabelText(/Project name/), {
      target: { value: "Q3 brief" },
    })
    flush()
    fireEvent.click(view.getByRole("button", { name: /Approve/ }))
    flush()
    await waitFor(() => expect(seen).toHaveLength(1))

    // Wiping the field the moment it sends reads as losing the answer.
    expect(
      (view.getByLabelText(/Project name/) as HTMLInputElement).value
    ).toBe("Q3 brief")
  })

  it("keeps an unsent free-text reply across a reopen", () => {
    listen()
    const replyCard: GenUICardValue = {
      ...reviewCard,
      uiId: "ui_draft_reply",
      actions: [],
      inputs: [],
    }
    const first = render(() => <GenUICard value={replyCard} />)
    fireEvent.input(first.getByRole("textbox"), {
      target: { value: "half an answer" },
    })
    flush()
    first.unmount()

    const second = render(() => <GenUICard value={replyCard} />)
    expect((second.getByRole("textbox") as HTMLTextAreaElement).value).toBe(
      "half an answer"
    )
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
    flush()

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
        group: "",
        allowOther: false,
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

  // Prose is the fallback for a card that offers nothing else. A card with
  // actions answers through them plus Submit, so no second input appears.
  it("offers prose only when the card has neither fields nor actions", () => {
    const { queryByPlaceholderText, unmount } = render(() => (
      <GenUICard value={reviewCard} />
    ))
    expect(queryByPlaceholderText("Type your answer…")).toBeNull()
    unmount()

    const prose = render(() => <GenUICard value={proseCard} />)
    expect(prose.getByPlaceholderText("Type your answer…")).toBeInTheDocument()
  })
})

describe("GenUICard single submit", () => {
  const choiceCard: GenUICardValue = {
    ...reviewCard,
    uiId: "ui_choice",
    actions: [
      {
        id: "approve",
        label: "Approve",
        kind: "respond",
        response: "Approve it.",
        style: "primary",
      },
      {
        id: "hold",
        label: "Hold",
        kind: "respond",
        response: "Hold it.",
        style: "secondary",
      },
    ],
  }

  // The core of the redesign: buttons select, they do not send. Only Submit
  // talks to the agent, so there is exactly one way to answer a card.
  it("does not send when a choice is clicked", async () => {
    const seen: string[] = []
    const stop = onGenUIResponse(async (request) => {
      seen.push(request.response)
      return { status: "started" }
    })

    const { getByRole } = render(() => <GenUICard value={choiceCard} />)
    fireEvent.click(getByRole("button", { name: "Hold" }))
    flush()

    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(seen).toHaveLength(0)
    expect(getByRole("button", { name: "Hold" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    stop()
  })

  it("submits the selected choice", async () => {
    const seen: Array<{ actionId: string; response: string }> = []
    const stop = onGenUIResponse(async (request) => {
      seen.push({ actionId: request.actionId, response: request.response })
      return { status: "started" }
    })

    const { getByRole } = render(() => <GenUICard value={choiceCard} />)
    fireEvent.click(getByRole("button", { name: "Hold" }))
    flush()
    fireEvent.click(getByRole("button", { name: "Submit" }))
    flush()

    await waitFor(() => expect(seen).toHaveLength(1))
    expect(seen[0]).toEqual({ actionId: "hold", response: "Hold it." })
    stop()
  })

  it("asks for a choice before submitting when none is selected", async () => {
    const seen: string[] = []
    const stop = onGenUIResponse(async (request) => {
      seen.push(request.response)
      return { status: "started" }
    })

    const { getByRole, findByText } = render(() => (
      <GenUICard value={choiceCard} />
    ))
    fireEvent.click(getByRole("button", { name: "Submit" }))
    flush()

    expect(await findByText("Choose an option first.")).toBeInTheDocument()
    expect(seen).toHaveLength(0)
    stop()
  })

  // Selections and typed fields travel together in the one submit — the whole
  // answer reaches the agent at once, not in pieces.
  it("sends the selection and the filled fields as one answer", async () => {
    const formChoiceCard: GenUICardValue = {
      ...choiceCard,
      inputs: [
        {
          id: "why",
          label: "Why",
          kind: "text",
          placeholder: "",
          help: "",
          required: true,
          value: "",
          options: [],
          group: "",
          allowOther: false,
        },
      ],
    }
    const seen: string[] = []
    const stop = onGenUIResponse(async (request) => {
      seen.push(request.response)
      return { status: "started" }
    })

    const { getByRole, getByLabelText } = render(() => (
      <GenUICard value={formChoiceCard} />
    ))
    fireEvent.click(getByRole("button", { name: "Hold" }))
    flush()
    fireEvent.input(getByLabelText(/Why/), {
      target: { value: "Perf is over budget" },
    })
    flush()
    fireEvent.click(getByRole("button", { name: "Submit" }))
    flush()

    await waitFor(() => expect(seen).toHaveLength(1))
    expect(seen[0]).toContain("Hold it.")
    expect(seen[0]).toContain("Why: Perf is over budget")
    stop()
  })

  // A pure form card has no authored action; the synthetic submit carries the
  // answers on its own.
  it("submits a form card with no actions at all", async () => {
    const pureForm: GenUICardValue = {
      ...reviewCard,
      uiId: "ui_pure_form",
      actions: [],
      inputs: [
        {
          id: "name",
          label: "Name",
          kind: "text",
          placeholder: "",
          help: "",
          required: true,
          value: "",
          options: [],
          group: "",
          allowOther: false,
        },
      ],
    }
    const seen: Array<{ actionId: string; response: string }> = []
    const stop = onGenUIResponse(async (request) => {
      seen.push({ actionId: request.actionId, response: request.response })
      return { status: "started" }
    })

    const { getByRole, getByLabelText } = render(() => (
      <GenUICard value={pureForm} />
    ))
    fireEvent.input(getByLabelText(/Name/), { target: { value: "Q3" } })
    flush()
    fireEvent.click(getByRole("button", { name: "Submit" }))
    flush()

    await waitFor(() => expect(seen).toHaveLength(1))
    expect(seen[0].actionId).toBe("form_submit")
    expect(seen[0].response).toContain("Name: Q3")
    stop()
  })
})

describe("GenUICard options sections", () => {
  // The shape the real model emits for "ask me about my hobbies": choices as
  // an `options` section, no inputs, one action. These rows used to render
  // read-only, so the card asked a question that could not be answered.
  const hobbiesCard: GenUICardValue = {
    ...reviewCard,
    uiId: "ui_hobbies",
    presentation: "choice",
    title: "What hobbies do you enjoy?",
    sections: [
      {
        type: "options",
        title: "Pick any that apply",
        body: "",
        items: ["Reading", "Music", "Cooking"].map((label) => ({
          id: label.toLowerCase(),
          label,
          value: label,
          description: "",
          status: "ready" as const,
        })),
      },
    ],
    actions: [
      {
        id: "share",
        label: "Share hobbies",
        kind: "respond",
        response: "Here are the hobbies I enjoy.",
        style: "primary",
      },
    ],
    inputs: [],
  }

  it("lets the user pick options and sends them with the submit", async () => {
    const seen: string[] = []
    const stop = onGenUIResponse(async (request) => {
      seen.push(request.response)
      return { status: "started" }
    })

    const { getByRole } = render(() => <GenUICard value={hobbiesCard} />)
    fireEvent.click(getByRole("button", { name: /Reading/ }))
    flush()
    fireEvent.click(getByRole("button", { name: /Cooking/ }))
    flush()
    fireEvent.click(getByRole("button", { name: /Share hobbies/ }))
    flush()

    await waitFor(() => expect(seen).toHaveLength(1))
    expect(seen[0]).toContain("Here are the hobbies I enjoy.")
    expect(seen[0]).toContain("Pick any that apply: Reading, Cooking")
    expect(seen[0]).not.toContain("Music")
    stop()
  })

  it("marks a picked option as pressed and lets it be unpicked", () => {
    const { getByRole } = render(() => <GenUICard value={hobbiesCard} />)
    const reading = getByRole("button", { name: /Reading/ })
    expect(reading).toHaveAttribute("aria-pressed", "false")
    fireEvent.click(reading)
    flush()
    expect(reading).toHaveAttribute("aria-pressed", "true")
    fireEvent.click(reading)
    flush()
    expect(reading).toHaveAttribute("aria-pressed", "false")
  })

  it("empties the round of a choice that started picked once it is unpicked", () => {
    const [section] = hobbiesCard.sections
    const { getByRole } = render(() => (
      <GenUICard
        value={{
          ...hobbiesCard,
          uiId: "ui_seeded_pick",
          sections: [
            {
              ...section,
              items: section.items.map((item, index) => ({
                ...item,
                status: index === 0 ? "selected" : "ready",
              })),
            },
          ],
        }}
      />
    ))
    const mark = (name: RegExp) =>
      getByRole("button", { name }).querySelector(".gen-ui-item-mark")
    expect(mark(/Reading/)).toHaveAttribute("data-status", "selected")
    expect(mark(/Reading/)?.childElementCount).toBe(1)

    fireEvent.click(getByRole("button", { name: /Reading/ }))
    flush()

    for (const name of [/Reading/, /Cooking/]) {
      expect(mark(name)).toHaveAttribute("data-status", "unselected")
      expect(mark(name)?.childElementCount).toBe(0)
    }
  })

  describe("a card that started with White picked", () => {
    const shellCard: GenUICardValue = {
      ...hobbiesCard,
      uiId: "ui_shell",
      title: "Favorite shell color",
      sections: [
        {
          type: "options",
          title: "Shell color",
          body: "",
          items: ["White", "Pink", "Amber"].map((label) => ({
            id: label.toLowerCase(),
            label,
            value: label,
            description: "",
            status: label === "White" ? "selected" : "ready",
          })),
        },
      ],
      actions: [
        {
          id: "send",
          label: "Send",
          kind: "respond",
          response: "My favorite shell color is White.",
          style: "primary",
        },
      ],
    }
    afterEach(() => clearGenUIAnswers())

    const checked = (container: HTMLElement) =>
      [...container.querySelectorAll(".gen-ui-item")]
        .filter((row) =>
          row.querySelector('.gen-ui-item-mark[data-status="selected"]')
        )
        .map((row) => row.querySelector("strong")?.textContent)

    const send = async (...toggles: string[]) => {
      const seen: string[] = []
      const stop = onGenUIResponse(async (request) => {
        seen.push(request.response)
        // What the composer does with a live submit.
        registerGenUIAnswer(request.uiId, {
          label: "Send",
          response: request.response,
          actionId: request.actionId,
        })
        return { status: "started" }
      })
      const view = render(() => <GenUICard value={shellCard} />)
      for (const name of toggles) {
        fireEvent.click(view.getByRole("button", { name }))
        flush()
      }
      fireEvent.click(view.getByRole("button", { name: "Send" }))
      flush()
      await waitFor(() => expect(seen).toHaveLength(1))
      flush()
      stop()
      return { view, sent: seen[0] }
    }

    it("shows the pick that was sent, also after the draft is gone", async () => {
      const { view, sent } = await send("White", "Pink")
      // The button's text names White, which is no longer the answer.
      expect(sent).toBe("Shell color: Pink")
      expect(checked(view.container)).toEqual(["Pink"])

      view.unmount()
      clearAllGenUIDrafts()
      const again = render(() => <GenUICard value={shellCard} />)
      expect(checked(again.container)).toEqual(["Pink"])
    })

    it("keeps the button's text while the starting pick stands", async () => {
      const { view, sent } = await send("Pink")
      expect(sent).toBe(
        "My favorite shell color is White.\n\nShell color: White, Pink"
      )
      expect(checked(view.container)).toEqual(["White", "Pink"])
    })

    it.each([
      ["skipped", "I'm skipping this question.", GEN_UI_SKIP_ACTION_ID],
      ["answered in words", "Shell color: Pink", "free_text_reply"],
    ])("checks nothing when it was %s", (_how, response, actionId) => {
      registerGenUIAnswer(shellCard.uiId, { label: "", response, actionId })
      const { container } = render(() => <GenUICard value={shellCard} />)
      expect(checked(container)).toEqual([])
    })
  })

  // Sending the action's canned line alone would tell Ditto "shared hobbies"
  // and name none of them.
  it("refuses to submit a choice card with nothing picked", async () => {
    const seen: string[] = []
    const stop = onGenUIResponse(async (request) => {
      seen.push(request.response)
      return { status: "started" }
    })

    const { getByRole, findByText } = render(() => (
      <GenUICard value={hobbiesCard} />
    ))
    fireEvent.click(getByRole("button", { name: /Share hobbies/ }))
    flush()

    expect(
      await findByText("Pick at least one option first.")
    ).toBeInTheDocument()
    expect(seen).toHaveLength(0)
    stop()
  })

  // checklist items carry pending/working/complete marks — that section
  // reports what Ditto is doing, so it must stay read-only.
  it("leaves checklist sections read-only", () => {
    const statusCard: GenUICardValue = {
      ...hobbiesCard,
      uiId: "ui_checklist",
      sections: [
        {
          type: "checklist",
          title: "Progress",
          body: "",
          items: [
            {
              id: "step",
              label: "Uploading",
              value: "",
              description: "",
              status: "working" as const,
            },
          ],
        },
      ],
    }
    const { queryByRole } = render(() => <GenUICard value={statusCard} />)
    expect(queryByRole("button", { name: /Uploading/ })).toBeNull()
  })

  it("does not print the value when it just repeats the label", () => {
    const { getByRole } = render(() => <GenUICard value={hobbiesCard} />)
    const reading = getByRole("button", { name: /Reading/ })
    expect(reading.textContent?.match(/Reading/g)).toHaveLength(1)
  })
  // A card can offer choices AND actions that already name the answer ("Pick
  // the split you ran" + "Log pull day"). An explicitly chosen action says
  // what the user meant, so it must not also demand a pick.
  it("accepts an explicitly chosen action instead of a pick", async () => {
    const bothCard: GenUICardValue = {
      ...hobbiesCard,
      uiId: "ui_both",
      actions: [
        {
          id: "log-pull",
          label: "Log pull day",
          kind: "respond",
          response: "Log a pull day.",
          style: "primary",
        },
        {
          id: "skip",
          label: "Skip",
          kind: "respond",
          response: "Skip today.",
          style: "secondary",
        },
      ],
    }
    const seen: string[] = []
    const stop = onGenUIResponse(async (request) => {
      seen.push(request.response)
      return { status: "started" }
    })

    const { getByRole } = render(() => <GenUICard value={bothCard} />)
    fireEvent.click(getByRole("button", { name: "Log pull day" }))
    flush()
    fireEvent.click(getByRole("button", { name: "Submit" }))
    flush()

    await waitFor(() => expect(seen).toHaveLength(1))
    expect(seen[0]).toBe("Log a pull day.")
    stop()
  })

  // Picks alone are a complete answer too — no action chip required.
  it("submits picks alone on a card that also has actions", async () => {
    const bothCard: GenUICardValue = {
      ...hobbiesCard,
      uiId: "ui_both2",
      actions: [
        {
          id: "a",
          label: "A",
          kind: "respond",
          response: "A.",
          style: "primary",
        },
        {
          id: "b",
          label: "B",
          kind: "respond",
          response: "B.",
          style: "secondary",
        },
      ],
    }
    const seen: string[] = []
    const stop = onGenUIResponse(async (request) => {
      seen.push(request.response)
      return { status: "started" }
    })

    const { getByRole } = render(() => <GenUICard value={bothCard} />)
    fireEvent.click(getByRole("button", { name: /Music/ }))
    flush()
    fireEvent.click(getByRole("button", { name: "Submit" }))
    flush()

    await waitFor(() => expect(seen).toHaveLength(1))
    expect(seen[0]).toContain("Music")
    stop()
  })

  // A sent card must stop looking answerable.
  it("stops offering picks once the card is sent", async () => {
    const stop = onGenUIResponse(async () => ({ status: "started" }))
    const { getByRole, container } = render(() => (
      <GenUICard value={hobbiesCard} />
    ))
    fireEvent.click(getByRole("button", { name: /Reading/ }))
    flush()
    fireEvent.click(getByRole("button", { name: /Share hobbies/ }))
    flush()

    await waitFor(() =>
      expect(getByRole("button", { name: "Sent" })).toBeInTheDocument()
    )
    expect(
      container.querySelectorAll(".gen-ui-item.is-selectable")
    ).toHaveLength(0)
    stop()
  })
})

describe("local card actions", () => {
  it("keeps completed capability actions usable", async () => {
    const card: GenUICardValue = {
      ...reviewCard,
      state: "complete",
      actions: [
        {
          id: "open",
          label: "Open settings",
          kind: "invoke",
          action: "openSettingsTab",
          args: { tab: "general" },
          style: "primary",
        },
      ],
    }
    const view = render(() => <GenUICard value={card} />)
    fireEvent.click(view.getByRole("button", { name: "Open settings" }))
    flush()
    await waitFor(() =>
      expect(invokeHost.openSettingsTab).toHaveBeenCalledWith("general")
    )
  })

  it("asks again when another account confirms", async () => {
    invokeHost.cancelTask.mockClear()
    setGenUIDraftAccount("a")
    const view = render(() => (
      <GenUICard
        value={{
          ...reviewCard,
          actions: [
            {
              id: "stop",
              label: "Stop",
              kind: "invoke",
              action: "cancelTask",
              args: { jobId: "job-1" },
              style: "destructive",
            },
          ],
        }}
      />
    ))
    // As pressed from the keyboard, so no double-click guard applies.
    const press = async () => {
      fireEvent.click(
        await view.findByRole("button", { name: /^(Stop|Confirm stop)$/ }),
        { detail: 0 }
      )
      await Promise.resolve()
      flush()
    }
    await press()
    await view.findByRole("button", { name: "Confirm stop" })
    setGenUIDraftAccount("b")
    await press()
    expect(invokeHost.cancelTask).not.toHaveBeenCalled()
    await press()
    await waitFor(() => expect(invokeHost.cancelTask).toHaveBeenCalledOnce())
    setGenUIDraftAccount("")
  })

  it("requires a second explicit confirmation before stopping a task", async () => {
    invokeHost.cancelTask.mockClear()
    const card: GenUICardValue = {
      ...reviewCard,
      actions: [
        {
          id: "stop",
          label: "Stop",
          kind: "invoke",
          action: "cancelTask",
          args: { jobId: "job-1" },
          style: "destructive",
        },
      ],
    }
    const view = render(() => <GenUICard value={card} />)
    fireEvent.click(view.getByRole("button", { name: "Stop" }), { detail: 1 })
    flush()
    const confirm = await view.findByRole("button", { name: "Confirm stop" })
    // The second click of a double-click doesn't confirm.
    fireEvent.click(confirm, { detail: 2 })
    flush()
    expect(invokeHost.cancelTask).not.toHaveBeenCalled()
    const later = createEvent.click(confirm, { detail: 1 })
    Object.defineProperty(later, "timeStamp", { value: later.timeStamp + 600 })
    fireEvent(confirm, later)
    flush()
    await waitFor(() =>
      expect(invokeHost.cancelTask).toHaveBeenCalledExactlyOnceWith("job-1")
    )
  })
})

it("shows a ready reply, reveals its earlier source and asks in one tap", async () => {
  const request = vi.fn(async () => ({
    status: "queued" as const,
    turnID: "turn",
  }))
  const stop = onGenUIResponse(request)
  try {
    const mount = () =>
      render(() => (
        <GenUICard
          value={{
            ...reviewCard,
            uiId: "gmail-recall-mail-123",
            state: "attention",
            sections: [
              {
                type: "text",
                title: "Suggested reply",
                body: "I’ll include pricing on slide one.",
                items: [],
              },
              {
                type: "text",
                title: "Dec 1 · Atlas",
                body: "Please include pricing on slide one.",
                items: [],
              },
            ],
            actions: [
              {
                kind: "respond",
                label: "What else should I know?",
                response: "Show earlier context.",
                style: "primary",
                id: "recall_context",
              },
            ],
          }}
        />
      ))
    let view = mount()
    expect(view.getByText("I’ll include pricing on slide one.")).toBeTruthy()
    await fireEvent.click(view.getByText("Dec 1 · Atlas"))
    expect(view.getByText("Please include pricing on slide one.")).toBeTruthy()
    await fireEvent.click(view.getByRole("button", { name: "Edit" }))
    flush()
    await fireEvent.input(view.getByLabelText("Edit reply"), {
      target: { value: "Unsent edit" },
    })
    flush()
    view.unmount()
    view = mount()
    expect(view.getByText("Unsent edit")).toBeTruthy()
    await fireEvent.click(view.getByText("Copy reply"))
    await waitFor(() => expect(copied).toHaveBeenCalledWith("Unsent edit"))
    expect(tracked).toHaveBeenCalledWith("Gmail Recall Copied", {
      source: "mail",
    })
    expect(request).not.toHaveBeenCalled()
    await fireEvent.click(view.getByText("What else should I know?"))
    await waitFor(() =>
      expect(tracked).toHaveBeenCalledWith("Gmail Recall Follow Up", {
        source: "mail",
      })
    )
    expect(request).toHaveBeenCalledTimes(1)
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        actionId: "recall_context",
        response: "Show earlier context.",
      })
    )
  } finally {
    stop()
  }
})

describe("waiting for the person", () => {
  const waits = (value: GenUICardValue) => {
    const cards = createWaiting()
    render(() => (
      <WaitingContext value={cards.join}>
        <GenUICard value={value} />
      </WaitingContext>
    ))
    flush()
    return cards.waiting()
  }

  it("counts a card that only has buttons to answer with", () => {
    expect(waits(reviewCard)).toBe(true)
  })

  it("leaves out decided cards and ones that only inform", () => {
    expect(waits({ ...reviewCard, state: "complete" })).toBe(false)
    expect(waits({ ...reviewCard, actions: [] })).toBe(false)
  })
})

describe("skipping a question", () => {
  const watcherCard: GenUICardValue = {
    ...reviewCard,
    uiId: "ui_watcher",
    state: "attention",
    title: "Set up the SN118 watcher",
    actions: [
      {
        id: "save",
        label: "Save",
        kind: "respond",
        response: "Save the watcher.",
        style: "primary",
      },
    ],
    inputs: ["Signal", "Frequency"].map((label) => ({
      id: label.toLowerCase(),
      label,
      kind: "text" as const,
      placeholder: "",
      help: "",
      required: true,
      value: "",
      options: [],
      group: "",
      allowOther: false,
    })),
  }
  afterEach(() => clearGenUIAnswers())

  it("sends no answers and ignores empty required fields", async () => {
    saveGenUIDraft("ui_watcher", { fields: { signal: ["price"] } })
    const submitted = vi.fn()
    const requests: GenUIResponseRequest[] = []
    const stop = onGenUIResponse(async (request) => {
      requests.push(request)
      return { status: "queued", turnID: "turn_skip" }
    })
    const view = render(() => (
      <GenUICard value={watcherCard} onSubmitted={submitted} />
    ))
    await fireEvent.click(view.getByRole("button", { name: "Skip" }))
    await waitFor(() => expect(submitted).toHaveBeenCalledOnce())
    stop()

    expect(requests).toHaveLength(1)
    expect(requests[0].actionId).toBe("skip_question")
    expect(requests[0].a2uiAction.action.context.actionId).toBe("skip_question")
    expect(requests[0].response).not.toContain("price")
    expect(requests[0].response).not.toContain("Save the watcher")
    expect(view.queryByRole("button", { name: "Skip" })).toBeNull()
  })

  it("keeps the form usable when the skip could not be sent", async () => {
    const stop = onGenUIResponse(async () => ({
      status: "blocked",
      reason: "The account is still switching.",
    }))
    const view = render(() => <GenUICard value={watcherCard} />)
    await fireEvent.click(view.getByRole("button", { name: "Skip" }))
    await waitFor(() =>
      expect(view.getByRole("alert")).toHaveTextContent("still switching")
    )
    stop()
    expect(view.getByRole("button", { name: "Skip" })).toBeEnabled()
    expect(view.getByRole("button", { name: "Save" })).toBeEnabled()
  })

  it("says it skips every question on a paged form", () => {
    const view = render(() => <GenUICard value={watcherCard} pageQuestions />)
    expect(
      view.getByRole("button", { name: "Skip all questions" })
    ).toBeTruthy()
  })

  it("remembers a skipped card as skipped, not answered", () => {
    registerGenUIAnswer("ui_watcher", {
      label: "Skip",
      response: "I'm skipping this question.",
      actionId: "skip_question",
    })
    const view = render(() => <GenUICard value={watcherCard} />)
    expect(view.getByText("You skipped this")).toBeTruthy()
    expect(view.queryByText(/You answered/)).toBeNull()
    expect(view.queryByRole("button", { name: /skip/i })).toBeNull()
  })

  it("offers Skip on a question asked in prose, but not where nothing is asked", () => {
    const prose = { ...watcherCard, inputs: [], actions: [] }
    const skipOn = (value: GenUICardValue) => {
      const view = render(() => <GenUICard value={value} />)
      const found = view.queryByRole("button", { name: "Skip" }) !== null
      view.unmount()
      return found
    }
    expect(skipOn(prose)).toBe(true)
    expect(skipOn({ ...prose, state: "working" })).toBe(false)
    expect(skipOn({ ...watcherCard, state: "complete" })).toBe(false)
    expect(
      skipOn({
        ...prose,
        actions: [
          {
            id: "cancel",
            label: "Stop task",
            kind: "invoke",
            action: "cancelTask",
            args: {},
            style: "destructive",
          },
        ],
      })
    ).toBe(false)
  })
})
