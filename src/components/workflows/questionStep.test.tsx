/// <reference lib="dom" />
import { fireEvent, render, screen } from "@solidjs/testing-library"
import type { JSX } from "solid-js"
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
    expect(control.questions).toHaveLength(2)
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
    expect(ask).toMatchObject({
      kind: "ask",
      name: "Ask how your week went",
      outputKey: "answers",
      control,
    })
    expect(ask.goal).toBeUndefined()
    expect(ask.script).toBeUndefined()
    expect(next.control).toBeUndefined()
  })

  it("opens a question template in the plain editor with the question as a step", () => {
    const templates = (fixture as unknown as { templates: WorkflowTemplate[] })
      .templates
    const t = templates.find((x) => x.id === "weekly-review-interview")
    expect(t).toBeTruthy()
    const seed = templateEditorSeed(t!)
    expect(seed.advancedSpec).toBeUndefined()
    expect(seed.steps?.[0].type).toBe("ask")
    expect(seed.steps?.[0].control?.questions).toHaveLength(4)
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
    expect(screen.getByText("A few quick questions.")).toBeTruthy()
    expect(screen.getByText("How was your energy?")).toBeTruthy()
    expect(screen.getByText(/pick one: Low, Good/)).toBeTruthy()
    expect(screen.getByText(/a few sentences/)).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Remove step 1" }))
    expect(onRemove).toHaveBeenCalled()
  })
})
