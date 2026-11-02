import { flush } from "solid-js"
/// <reference lib="dom" />
import { fireEvent, render, screen } from "@solidjs/testing-library"

import { describe, expect, it, vi } from "vitest"

import { NodeControlSchema } from "@/api/recipes"

vi.mock("@/i18n", () => ({
  msg: (text: string) => text,
  useT: () => (text: string, vars?: Record<string, unknown>) =>
    text.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(vars?.[k] ?? "")),
  T: (props: { children: JSX.Element }) => props.children,
  Var: (props: { children: JSX.Element }) => props.children,
  Plural: () => null,
}))

import { QuestionStepCard } from "./QuestionStepCard"
import { simpleStepsToSpec } from "./simpleStepSpec"
import { templateEditorSeed, type WorkflowTemplate } from "./workflowTemplates"
import fixture from "@/simulator/fixtures/workflowTemplates.json"
import type { JSX } from "@solidjs/web"

const control = NodeControlSchema.parse({
  prompt: "A few quick questions.",
  questions: [
    {
      name: "energy",
      label: "How was your energy?",
      type: "string",
      kind: "radio",
      options: [{ value: "Low" }, { value: "Good" }],
    },
    { name: "note", label: "Anything else?", type: "string", kind: "textarea" },
  ],
})

describe("a question step in the plain editor", () => {
  it("keeps its questions when the control is parsed", () => {
    flush()
    expect(control.questions).toHaveLength(2)

    flush()
    expect(control.questions?.[0].options?.[1].value).toBe("Good")
  })

  it("is saved as an ask step with its form and the key later steps read", () => {
    const [ask, next] = simpleStepsToSpec([
      {
        type: "ask",
        goal: "",
        script: "",
        name: "Ask how your week went",
        outputKey: "answers",
        control,
      },
      { type: "agentic", goal: "Write it up", script: "" },
    ])

    flush()
    expect(ask).toMatchObject({
      kind: "ask",
      name: "Ask how your week went",
      outputKey: "answers",
      control,
    })

    flush()
    expect(ask.goal).toBeUndefined()

    flush()
    expect(ask.script).toBeUndefined()

    flush()
    expect(next.control).toBeUndefined()
  })

  it("opens a question template in the plain editor with the question as a step", () => {
    const templates = (fixture as unknown as { templates: WorkflowTemplate[] })
      .templates
    const t = templates.find((x) => x.id === "weekly-review-interview")

    flush()
    expect(t).toBeTruthy()
    const seed = templateEditorSeed(t!)

    flush()
    expect(seed.advancedSpec).toBeUndefined()

    flush()
    expect(seed.steps?.[0].type).toBe("ask")

    flush()
    expect(seed.steps?.[0].control?.questions).toHaveLength(4)

    flush()
    expect(seed.steps?.[0].outputKey).toBe("answers")
  })

  it("shows what will be asked and how, and can be removed", () => {
    const onRemove = vi.fn()
    render(() => (
      <QuestionStepCard
        number={1}
        title="Ask how your week went"
        titleId="q1"
        control={control}
        showsResult={false}
        onRemove={onRemove}
      />
    ))

    flush()
    expect(screen.getByText("A few quick questions.")).toBeTruthy()

    flush()
    expect(screen.getByText("How was your energy?")).toBeTruthy()

    flush()
    expect(screen.getByText(/pick one: Low, Good/)).toBeTruthy()

    flush()
    expect(screen.getByText(/a few sentences/)).toBeTruthy()

    fireEvent.click(screen.getByRole("button", { name: "Remove step 1" }))
    flush()

    flush()
    expect(onRemove).toHaveBeenCalled()
  })
})
