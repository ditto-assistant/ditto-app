import { flush } from "solid-js"
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"

import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return {
    Check: Icon,
    CircleSlash: Icon,
    MessageCircleQuestion: Icon,
    PenLine: Icon,
  }
})

import { AskUserQuestionToolCard } from "./AskUserQuestionCard"
import type { JSX } from "@solidjs/web"

afterEach(cleanup)

const call = JSON.stringify({
  questions: [
    {
      question: "Which backend should the preview point at?",
      header: "Backend target",
      multiSelect: false,
      options: [
        {
          label: "Shared QA staging lane (Recommended)",
          description: "Reserve one prod-2 compatibility lane.",
        },
        {
          label: "Production, with guardrails",
          description: "Reverses both prod locks.",
        },
      ],
    },
  ],
})

describe("AskUserQuestionCard", () => {
  it("shows the question and the answer, with the ballot one click away", () => {
    render(() => (
      <AskUserQuestionToolCard
        args={call}
        result={
          'Your questions have been answered: "Which backend should the preview point at?"="Shared QA staging lane (Recommended)". You can now continue with these answers in mind.'
        }
      />
    ))

    expect(screen.getByText("You answered 1 question")).toBeInTheDocument()
    expect(screen.getByText("Backend target")).toBeInTheDocument()
    expect(
      screen.getByText("Which backend should the preview point at?")
    ).toBeInTheDocument()
    expect(screen.getByTestId("ask-user-answer").textContent).toContain(
      "Shared QA staging lane (Recommended)"
    )

    // The options the person did not pick stay out of the way until asked for.
    expect(screen.queryByTestId("ask-user-options")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: /options offered/i }))
    flush()
    const options = screen.getByTestId("ask-user-options")
    expect(options.textContent).toContain("Production, with guardrails")
    expect(options.textContent).toContain(
      "Reserve one prod-2 compatibility lane."
    )
  })

  it("shows what was typed when no option was chosen", () => {
    render(() => (
      <AskUserQuestionToolCard
        args={call}
        result={
          'The user answered: "Which backend should the preview point at?"=(no option selected) notes: whatever keeps prod data untouched. Read the answers carefully — they may request clarification, changes, or that you not proceed — and follow what they actually say.'
        }
      />
    ))

    expect(screen.getByTestId("ask-user-answer").textContent).toContain(
      "whatever keeps prod data untouched"
    )
  })

  it("shows the options while the question is still open", () => {
    render(() => <AskUserQuestionToolCard args={call} />)

    expect(screen.getByText("Asked you a question")).toBeInTheDocument()
    expect(screen.getByText("Waiting for your answer")).toBeInTheDocument()
    expect(screen.getByTestId("ask-user-options").textContent).toContain(
      "Production, with guardrails"
    )
  })

  it("says so when the question never reached the person", () => {
    render(() => (
      <AskUserQuestionToolCard
        args={call}
        result="Tool permission request failed: AbortError: Tool permission stream closed before response received"
      />
    ))

    expect(screen.getByText("Question never reached you")).toBeInTheDocument()
    expect(screen.getByText("No answer recorded")).toBeInTheDocument()
  })

  it("renders nothing for a tool call that is not a question", () => {
    const { container } = render(() => (
      <AskUserQuestionToolCard args='{"file_path":"a.ts"}' />
    ))
    expect(
      container.querySelector("[data-testid=ask-user-question]")
    ).toBeNull()
  })
})
