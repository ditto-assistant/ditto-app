/// <reference lib="dom" />
import { flush } from "solid-js"
import { fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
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
// The module also holds the workflow page, whose own reads need no client here.
vi.mock("@/hooks/useAutomations", () => ({ useAutomationTools: vi.fn() }))

import { RunInputsForm } from "./RecipeDetail"
import type { JSX } from "@solidjs/web"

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
    flush()
    fireEvent.input(screen.getByLabelText(/Max items/), {
      target: { value: "5" },
    })
    flush()
    fireEvent.click(screen.getByRole("button", { name: /Run/ }))
    flush()
    expect(onRun).toHaveBeenCalledWith({
      repo_name: "ditto/backend",
      max_items: 5,
    })
  })

  it("starts each field at its usual value and asks only for what has none", () => {
    const onRun = vi.fn()
    const withUsual: InputParam[] = [
      {
        name: "providers",
        label: "Providers",
        type: "array",
        required: true,
        default: ["Pinecone", "Weaviate"],
        description: "",
      },
      {
        name: "days_back",
        label: "Days to look back",
        type: "number",
        required: true,
        default: 7,
        description: "",
      },
      {
        name: "channel",
        label: "Channel",
        type: "string",
        required: true,
        description: "",
      },
    ]
    render(() => (
      <RunInputsForm
        params={withUsual}
        pending={false}
        onRun={onRun}
        onCancel={() => {}}
      />
    ))
    const providers = screen.getByLabelText(/Providers/) as HTMLInputElement
    expect(providers.value).toBe("Pinecone, Weaviate")
    expect(providers.placeholder).not.toMatch(/default/)
    expect(
      (screen.getByLabelText(/Days to look back/) as HTMLInputElement).value
    ).toBe("7")
    // No "(required)" anywhere; "(needed)" only beside the one with no value.
    expect(screen.queryByText("(required)")).toBeNull()
    expect(screen.getAllByText("(needed)")).toHaveLength(1)
    expect(screen.getByText("Channel").parentElement?.textContent).toContain(
      "(needed)"
    )

    fireEvent.input(screen.getByLabelText(/Channel/), {
      target: { value: "#eng" },
    })
    flush()
    fireEvent.input(providers, { target: { value: "Pinecone, Qdrant" } })
    flush()
    fireEvent.click(screen.getByRole("button", { name: /Run/ }))
    flush()
    expect(onRun).toHaveBeenCalledWith({
      providers: ["Pinecone", "Qdrant"],
      days_back: 7,
      channel: "#eng",
    })
  })

  it("asks a choice, several choices and a date with their own controls", () => {
    const onRun = vi.fn()
    const typed: InputParam[] = [
      {
        name: "tone",
        label: "Tone",
        type: "string",
        kind: "select",
        options: [{ value: "warm", label: "Warm" }, { value: "brief" }],
        required: true,
        description: "",
      },
      {
        name: "areas",
        label: "Areas",
        type: "array",
        kind: "multiselect",
        options: [{ value: "ai" }, { value: "energy" }],
        allowOther: true,
        required: false,
        description: "",
      },
      {
        name: "day",
        label: "Day",
        type: "string",
        kind: "date",
        required: false,
        default: "2026-10-06",
        description: "",
      },
      { name: "note", type: "string", required: false, description: "" },
    ]
    render(() => (
      <RunInputsForm
        params={typed}
        pending={false}
        onRun={onRun}
        onCancel={() => {}}
      />
    ))
    const run = screen.getByRole("button", { name: "Run" })
    // The choice is needed and nothing is picked yet.
    expect(run).toHaveProperty("disabled", true)
    fireEvent.click(screen.getByRole("radio", { name: "Warm" }))
    flush()
    expect(run).toHaveProperty("disabled", false)

    fireEvent.click(screen.getByRole("checkbox", { name: "ai" }))
    flush()
    fireEvent.click(screen.getByRole("checkbox", { name: "Something else" }))
    flush()
    // "Something else" with nothing typed cannot be sent.
    expect(run).toHaveProperty("disabled", true)
    fireEvent.input(screen.getByLabelText("Areas — other"), {
      target: { value: "shipping" },
    })
    flush()
    expect(run).toHaveProperty("disabled", false)

    fireEvent.click(run)
    flush()
    expect(onRun).toHaveBeenCalledWith({
      tone: "warm",
      areas: ["ai", "shipping"],
      day: "2026-10-06",
    })
  })

  // The form opens from a list row and stays mounted while the fetched
  // workflow replaces it, so a typed input can arrive, or change its usual
  // value, after the first render.
  it("follows a typed input's usual value when the inputs load after it mounts", () => {
    const onRun = vi.fn()
    const tone = (def: string): InputParam => ({
      name: "tone",
      label: "Tone",
      type: "string",
      kind: "select",
      options: [{ value: "warm", label: "Warm" }, { value: "brief" }],
      required: true,
      default: def,
      description: "",
    })
    const depth: InputParam = {
      name: "depth",
      label: "Depth",
      type: "string",
      kind: "radio",
      options: [{ value: "quick" }, { value: "deep" }],
      required: false,
      default: "deep",
      description: "",
    }
    const [live, setLive] = createSignal<InputParam[]>([tone("warm")])
    render(() => (
      <RunInputsForm
        params={live()}
        pending={false}
        onRun={onRun}
        onCancel={() => {}}
      />
    ))
    setLive([tone("brief"), depth])
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Run" }))
    flush()
    expect(onRun).toHaveBeenCalledWith({ tone: "brief", depth: "deep" })
  })

  const input = (over: Partial<InputParam>): InputParam => ({
    name: "x",
    label: "Amount",
    type: "string",
    required: false,
    description: "",
    ...over,
  })
  const open = (list: InputParam[]) => {
    const onRun = vi.fn()
    const { container } = render(() => (
      <RunInputsForm
        params={list}
        pending={false}
        onRun={onRun}
        onCancel={() => {}}
      />
    ))
    flush()
    return { onRun, form: container.querySelector("form")! }
  }
  const type = (label: string, value: string) => {
    fireEvent.input(screen.getByLabelText(label), { target: { value } })
    flush()
  }

  // DITTO-5251: the run used the usual value without a word.
  it.each([
    ["with a usual value", { default: 2.5 }],
    ["without a usual value", {}],
    ["saved with the number kind", { kind: "number" as const, default: 2.5 }],
  ])("refuses text that isn't a number, %s", (_, over) => {
    const { onRun, form } = open([input({ type: "number", ...over })])
    type("Amount", "10,5 km")
    expect(screen.getByRole("alert").textContent).toBe(
      "Use a number here, like 10 or 2.5."
    )
    expect(screen.getByLabelText("Amount")).toHaveAttribute(
      "aria-invalid",
      "true"
    )
    fireEvent.submit(form)
    expect(onRun).not.toHaveBeenCalled()

    type("Amount", "10.5")
    expect(screen.queryByRole("alert")).toBeNull()
    fireEvent.submit(form)
    expect(onRun).toHaveBeenCalledExactlyOnceWith({ x: 10.5 })
  })

  it("keeps a number inside its bounds", () => {
    const { onRun, form } = open([input({ type: "number", min: 1, max: 5 })])
    type("Amount", "9")
    expect(screen.getByRole("alert").textContent).toBe("Use 5 or less.")
    fireEvent.submit(form)
    expect(onRun).not.toHaveBeenCalled()
  })

  // DITTO-5252: cleared answers came back without a word.
  it("says which usual value a cleared answer runs with", () => {
    const { onRun, form } = open([
      input({ name: "n", type: "number", default: 2.5 }),
      input({ name: "l", label: "List", type: "array", default: ["a", "b"] }),
      input({
        name: "c",
        label: "Color",
        kind: "select",
        options: [
          { value: "r", label: "Red" },
          { value: "b", label: "Blue" },
        ],
        default: "b",
      }),
      input({
        name: "m",
        label: "Several",
        type: "array",
        kind: "multiselect",
        options: [{ value: "One" }, { value: "Two" }],
        default: ["One"],
      }),
    ])
    expect(screen.queryByText(/Left blank/)).toBeNull()
    type("Amount", "")
    type("List", " , ")
    fireEvent.click(screen.getByRole("radio", { name: "Blue" }))
    flush()
    fireEvent.click(screen.getByRole("checkbox", { name: "One" }))
    flush()
    expect(
      screen
        .getAllByText(/Left blank/)
        .map((e) => e.textContent?.split(": ")[1])
    ).toEqual(["2.5", "a, b", "Blue", "One"])
    const described = screen
      .getByLabelText("Amount")
      .getAttribute("aria-describedby")!
    expect(document.getElementById(described)?.textContent).toMatch(/2\.5$/)
    fireEvent.submit(form)
    // The same values a scheduled run gives a missing answer.
    expect(onRun.mock.calls[0][0]).toMatchObject({ n: 2.5, l: ["a", "b"] })
    expect(onRun.mock.calls[0][0]).not.toHaveProperty("c")
    expect(onRun.mock.calls[0][0]).not.toHaveProperty("m")
  })

  it("lets a yes or no stay unanswered, and asks for a needed one", () => {
    const { onRun, form } = open([input({ type: "boolean" })])
    const select = screen.getByLabelText<HTMLSelectElement>("Amount")
    expect(select.value).toBe("")
    fireEvent.submit(form)
    expect(onRun).toHaveBeenLastCalledWith({})
    fireEvent.change(select, { target: { value: "false" } })
    flush()
    fireEvent.submit(form)
    expect(onRun).toHaveBeenLastCalledWith({ x: false })
  })

  it("does not run with a needed yes or no unanswered", () => {
    const { onRun, form } = open([input({ type: "boolean", required: true })])
    fireEvent.submit(form)
    expect(onRun).not.toHaveBeenCalled()
  })

  it("starts a yes or no at its usual value", () => {
    const { onRun, form } = open([input({ type: "boolean", default: true })])
    const select = screen.getByLabelText<HTMLSelectElement>("Amount")
    expect(select.value).toBe("true")
    expect(select.options).toHaveLength(2)
    fireEvent.submit(form)
    expect(onRun).toHaveBeenCalledWith({ x: true })
  })

  // DITTO-5129: the form ignored the keyboard.
  describe("from the keyboard", () => {
    const field = () => screen.getByLabelText<HTMLInputElement>(/Repository/)
    const open = (over: { pending?: boolean; params?: InputParam[] } = {}) => {
      const onRun = vi.fn()
      const { container } = render(() => (
        <RunInputsForm
          params={over.params ?? params}
          pending={over.pending ?? false}
          onRun={onRun}
          onCancel={() => {}}
        />
      ))
      flush()
      return { onRun, form: container.querySelector("form")! }
    }

    it("starts in the first field, with its usual value selected", () => {
      open({ params: [{ ...params[0], default: "ditto/backend" }] })
      expect(document.activeElement).toBe(field())
      expect(field().selectionStart).toBe(0)
      expect(field().selectionEnd).toBe("ditto/backend".length)
    })

    it("runs on Return, and not while something is missing or a run starts", () => {
      const { onRun, form } = open()
      // Return in a field submits its form through this button.
      expect(screen.getByRole("button", { name: /Run/ })).toHaveAttribute(
        "type",
        "submit"
      )
      expect(screen.getByRole("button", { name: "Cancel" })).toHaveAttribute(
        "type",
        "button"
      )
      fireEvent.submit(form)
      expect(onRun).not.toHaveBeenCalled()

      fireEvent.input(field(), { target: { value: "ditto/backend" } })
      flush()
      fireEvent.submit(form)
      expect(onRun).toHaveBeenCalledExactlyOnceWith({
        repo_name: "ditto/backend",
      })
    })

    it("does not start another run while one is starting", () => {
      const { onRun, form } = open({
        pending: true,
        params: [{ ...params[0], default: "ditto/backend" }],
      })
      fireEvent.submit(form)
      expect(onRun).not.toHaveBeenCalled()
    })

    it("ignores a Return that is held down", () => {
      open()
      // fireEvent answers false when the key's own action was stopped.
      expect(fireEvent.keyDown(field(), { key: "Enter" })).toBe(true)
      expect(fireEvent.keyDown(field(), { key: "Enter", repeat: true })).toBe(
        false
      )
    })
  })
})
