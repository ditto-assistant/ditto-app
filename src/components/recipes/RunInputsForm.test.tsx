/// <reference lib="dom" />
import { fireEvent, render, screen } from "@solidjs/testing-library"
import type { JSX } from "solid-js"
import { describe, expect, it, vi } from "vitest"
import type { InputParam } from "@/api/recipes"

vi.mock("@/i18n", () => ({
  msg: (text: string) => text,
  useT: () => (text: string, vars?: Record<string, unknown>) =>
    text.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(vars?.[k] ?? "")),
  T: (props: { children: JSX.Element }) => props.children,
  Var: (props: { children: JSX.Element }) => props.children,
  Plural: () => null,
}))

import { RunInputsForm } from "./RecipeDetail"

const params: InputParam[] = [
  {
    name: "repo_name",
    label: "Repository",
    type: "string",
    required: true,
    description: "",
  },
  // Saved before labels existed.
  { name: "max_items", type: "number", required: false, description: "" },
]

describe("RunInputsForm", () => {
  it("asks for each input by its label and sends values by name", () => {
    const onRun = vi.fn()
    render(() => (
      <RunInputsForm
        params={params}
        pending={false}
        onRun={onRun}
        onCancel={() => {}}
      />
    ))
    // Labels, a legacy name in plain words, and no raw "name (type)".
    expect(screen.getByText("Repository")).toBeTruthy()
    expect(screen.getByText("Max items")).toBeTruthy()
    expect(screen.queryByText(/repo_name/)).toBeNull()
    expect(screen.queryByText(/\(string/)).toBeNull()
    // A missing required input is named the way the person knows it.
    expect(screen.getByRole("status").textContent).toContain("Repository")

    fireEvent.input(screen.getByLabelText(/Repository/), {
      target: { value: "ditto/backend" },
    })
    fireEvent.input(screen.getByLabelText(/Max items/), {
      target: { value: "5" },
    })
    fireEvent.click(screen.getByRole("button", { name: /Run/ }))
    expect(onRun).toHaveBeenCalledWith({
      repo_name: "ditto/backend",
      max_items: 5,
    })
  })
})
