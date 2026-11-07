import { flush } from "solid-js"
/// <reference lib="dom" />
import { fireEvent, render, screen } from "@solidjs/testing-library"

import { describe, expect, it, vi } from "vitest"
import { AskFormSchema, pendingQuestion, type RecipeRun } from "@/api/recipes"

vi.mock("@/i18n", () => ({
  msg: (text: string) => text,
  useT: () => (text: string, vars?: Record<string, unknown>) =>
    text.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(vars?.[k] ?? "")),
  T: (props: { children: JSX.Element }) => props.children,
  Var: (props: { children: JSX.Element }) => props.children,
  Plural: () => null,
}))

import { RunQuestionForm, shownLines } from "./RunQuestionForm"
import type { JSX } from "@solidjs/web"

const form = AskFormSchema.parse({
  prompt: "Which of these are business?",
  show: ["Lunch $18", "Flight $240"],
  questions: [
    {
      name: "keep",
      label: "Keep",
      type: "array",
      kind: "multiselect",
      options: [{ value: "lunch", label: "Lunch" }, { value: "flight" }],
      required: true,
    },
    { name: "note", label: "Note", type: "string", default: "none" },
    { name: "count", label: "How many", type: "number" },
  ],
})

describe("RunQuestionForm", () => {
  it("shows the question and what was found, and sends the answer by type", () => {
    const onAnswer = vi.fn()
    render(() => (
      <RunQuestionForm form={form} pending={false} onAnswer={onAnswer} />
    ))
    expect(screen.getByText("Which of these are business?")).toBeTruthy()
    expect(screen.getByText("Flight $240")).toBeTruthy()
    const send = screen.getByRole("button", { name: "Send answer" })
    // The needed question has no answer yet.
    expect(send).toHaveProperty("disabled", true)

    fireEvent.click(screen.getByRole("checkbox", { name: "Lunch" }))
    flush()
    expect(send).toHaveProperty("disabled", false)
    fireEvent.input(screen.getByLabelText("How many"), {
      target: { value: "2" },
    })
    flush()
    fireEvent.click(send)
    flush()
    // The untouched question goes with its usual value, already filled in.
    expect(onAnswer).toHaveBeenCalledWith({
      keep: ["lunch"],
      note: "none",
      count: 2,
    })
  })

  it("does not send while an answer is on its way", () => {
    const onAnswer = vi.fn()
    render(() => <RunQuestionForm form={form} pending onAnswer={onAnswer} />)
    expect(screen.getByRole("button", { name: "Send answer" })).toHaveProperty(
      "disabled",
      true
    )
  })

  it("shows an earlier result as plain lines, capped", () => {
    expect(shownLines(undefined)).toEqual({ lines: [], more: 0 })
    expect(shownLines("one line").lines).toEqual(["one line"])
    expect(shownLines([{ id: 1 }, "b"]).lines).toEqual(['{"id":1}', "b"])
    const many = shownLines(Array.from({ length: 20 }, (_, i) => `row ${i}`))
    expect(many.lines).toHaveLength(12)
    expect(many.more).toBe(8)
  })
})

describe("pendingQuestion", () => {
  const stepRun = (over: Record<string, unknown>) => ({
    id: "s1",
    recipeRunId: "r1",
    position: 1,
    name: "Pick",
    kind: "ask",
    status: "awaiting_input",
    input: { prompt: "Which?", questions: [{ name: "keep" }] },
    ...over,
  })
  const run = (stepRuns: unknown[]) =>
    ({ stepRuns }) as unknown as Pick<RecipeRun, "stepRuns">

  it("finds the question a run is stopped on", () => {
    const q = pendingQuestion(run([stepRun({})]))
    expect(q?.stepRun.id).toBe("s1")
    expect(q?.form.questions[0].name).toBe("keep")
  })

  it("ignores an answered question, another kind of step, and an unreadable form", () => {
    expect(
      pendingQuestion(run([stepRun({ status: "completed" })]))
    ).toBeUndefined()
    expect(pendingQuestion(run([stepRun({ kind: "script" })]))).toBeUndefined()
    expect(pendingQuestion(run([stepRun({ input: "nope" })]))).toBeUndefined()
    expect(pendingQuestion(undefined)).toBeUndefined()
  })
})
