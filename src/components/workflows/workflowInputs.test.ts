import { describe, expect, it } from "vitest"
import {
  blankEditorInput,
  defaultToText,
  editorInputsToSchema,
  exposeInputs,
  humanizeInputName,
  inputNameFromLabel,
  inputProblems,
  insertToken,
  parseDefault,
  renameInputRefs,
  stepUsesInput,
  toEditorInput,
  unknownInputRefs,
} from "./workflowInputs"
import type { InputParam } from "@/api/recipes"

const param = (p: Partial<InputParam> & { name: string }): InputParam => ({
  type: "string",
  required: false,
  description: "",
  ...p,
})

describe("input names", () => {
  it("reads a machine name as a label", () => {
    expect(humanizeInputName("spreadsheet_id")).toBe("Spreadsheet id")
    expect(humanizeInputName("repoUrl")).toBe("Repo url")
    expect(humanizeInputName("topic")).toBe("Topic")
  })

  it("derives a name code can read from any label", () => {
    expect(inputNameFromLabel("Topic")).toBe("topic")
    expect(inputNameFromLabel("  Repo URL (GitHub) ")).toBe("repo_url_github")
    expect(inputNameFromLabel("Café menu")).toBe("cafe_menu")
    // A leading digit is not a valid identifier after `inputs.`.
    expect(inputNameFromLabel("2nd reviewer")).toBe("input_2nd_reviewer")
    expect(inputNameFromLabel("   ")).toBe("")
  })

  it("falls back to a free input_N for a label with no usable letters", () => {
    expect(inputNameFromLabel("日付")).toBe("input_1")
    expect(inputNameFromLabel("日付", ["input_1", "input_2"])).toBe("input_3")
  })

  it("round-trips a snake_case name through its label", () => {
    for (const name of ["topic", "spreadsheet_id", "repo_url"])
      expect(inputNameFromLabel(humanizeInputName(name))).toBe(name)
  })
})

describe("usual values", () => {
  it("shows each kind as plain text", () => {
    expect(defaultToText("array", ["a", "b"])).toBe("a, b")
    // An item holding a comma cannot be written comma-separated.
    expect(defaultToText("array", ["a, b"])).toBe('["a, b"]')
    expect(defaultToText("boolean", false)).toBe("false")
    expect(defaultToText("number", 3)).toBe("3")
    expect(defaultToText("string", undefined)).toBe("")
  })

  it("reads text back as its kind, and says when it does not fit", () => {
    expect(parseDefault("number", "2.5")).toEqual({ ok: true, value: 2.5 })
    expect(parseDefault("number", "ten")).toEqual({ ok: false })
    expect(parseDefault("boolean", "true")).toEqual({ ok: true, value: true })
    expect(parseDefault("array", "a, b ,, c")).toEqual({
      ok: true,
      value: ["a", "b", "c"],
    })
    expect(parseDefault("array", '["x, y"]')).toEqual({
      ok: true,
      value: ["x, y"],
    })
    expect(parseDefault("array", "[oops")).toEqual({ ok: false })
    expect(parseDefault("string", " as typed ")).toEqual({
      ok: true,
      value: " as typed ",
    })
    // Empty means "no usual value", for every kind.
    expect(parseDefault("number", "  ")).toEqual({ ok: true, value: undefined })
  })
})

describe("editorInputsToSchema", () => {
  it("returns untouched inputs exactly as loaded", () => {
    const loaded = [
      param({
        name: "channels",
        type: "array",
        required: true,
        default: ["a, b", "c"],
        description: "Slack channels to read",
      }),
      param({ name: "config", type: "object", default: { depth: 2 } }),
      param({ name: "threshold", type: "number", default: 25 }),
    ]
    const out = editorInputsToSchema(loaded.map((p, i) => toEditorInput(p, i)))
    expect(out).toEqual(loaded)
    // The same objects, not re-parsed copies.
    out.forEach((p, i) => expect(p).toBe(loaded[i]))
  })

  it("keeps the fields it does not edit when one is changed", () => {
    const loaded = param({
      name: "topic",
      default: "AI",
      description: "What to research",
      required: true,
    })
    const edited = {
      ...toEditorInput(loaded, 1),
      defaultText: "Robotics",
      defaultEdited: true,
    }
    expect(editorInputsToSchema([edited])).toEqual([
      { ...loaded, default: "Robotics" },
    ])
    const cleared = { ...edited, defaultText: "" }
    expect(editorInputsToSchema([cleared])[0]).not.toHaveProperty("default")
  })

  it("writes a new input with its kind's value", () => {
    const fresh = {
      ...blankEditorInput(1),
      label: "Max items",
      name: "max_items",
      refName: "max_items",
      type: "number" as const,
      defaultText: "5",
    }
    expect(editorInputsToSchema([fresh])).toEqual([
      {
        name: "max_items",
        type: "number",
        required: false,
        default: 5,
        description: "",
      },
    ])
  })
})

describe("inputProblems", () => {
  const input = (label: string, extra = {}) => ({
    ...blankEditorInput(1),
    label,
    name: inputNameFromLabel(label),
    refName: inputNameFromLabel(label),
    ...extra,
  })

  it("flags an unnamed input, a shared name, and a usual value of the wrong kind", () => {
    expect(inputProblems([input("")])).toEqual([{ kind: "unnamed", index: 0 }])
    expect(inputProblems([input("Repo"), input("repo!")])).toEqual([
      { kind: "duplicate", index: 1, label: "repo!" },
    ])
    expect(
      inputProblems([input("Limit", { type: "number", defaultText: "lots" })])
    ).toEqual([
      { kind: "badDefault", index: 0, label: "Limit", type: "number" },
    ])
  })

  it("accepts a required input with no usual value (it is asked at run time)", () => {
    expect(inputProblems([input("Topic", { required: true })])).toEqual([])
  })
})

describe("how steps reference inputs", () => {
  const ai = (goal: string, inputMapping?: unknown) => ({
    type: "agentic" as const,
    goal,
    script: "",
    inputMapping,
  })
  const code = (script: string, inputMapping?: unknown) => ({
    type: "script" as const,
    goal: "",
    script,
    inputMapping,
  })

  it("finds a reference in a goal, in code, and in an input mapping", () => {
    expect(
      stepUsesInput(ai("Summarize news about inputs.topic."), "topic")
    ).toBe(true)
    expect(stepUsesInput(code("return context.inputs.topic"), "topic")).toBe(
      true
    )
    expect(stepUsesInput(code('return inputs["topic"]'), "topic")).toBe(true)
    expect(stepUsesInput(ai("Go", { t: "inputs.topic" }), "topic")).toBe(true)
    expect(stepUsesInput(ai("Go", { t: "inputs.topic.name" }), "topic")).toBe(
      true
    )
  })

  it("does not mistake a longer name or another object for a reference", () => {
    expect(stepUsesInput(ai("Use inputs.topics"), "topic")).toBe(false)
    expect(stepUsesInput(code("myinputs.topic"), "topic")).toBe(false)
    // An AI step's references live in its goal; its hidden script is ignored.
    expect(
      stepUsesInput(
        { type: "agentic", goal: "", script: "context.inputs.topic" },
        "topic"
      )
    ).toBe(false)
  })

  it("names references left behind by a removed input", () => {
    expect(
      unknownInputRefs(code("const a = context.inputs.repo + inputs.topic"), [
        "topic",
      ])
    ).toEqual(["repo"])
    expect(unknownInputRefs(ai("x", { r: "inputs.repo" }), [])).toEqual([
      "repo",
    ])
  })

  it("moves every reference along when an input is renamed", () => {
    expect(
      renameInputRefs(
        code(
          'const t = context.inputs.topic; const u = inputs["topic"]; inputs.topics'
        ),
        "topic",
        "subject"
      )?.script
    ).toBe(
      'const t = context.inputs.subject; const u = inputs["subject"]; inputs.topics'
    )
    expect(
      renameInputRefs(
        ai("About inputs.topic", { t: "inputs.topic", o: "step1" }),
        "topic",
        "subject"
      )
    ).toEqual({
      goal: "About inputs.subject",
      script: "",
      inputMapping: { t: "inputs.subject", o: "step1" },
    })
    expect(renameInputRefs(ai("No references"), "topic", "subject")).toBeNull()
  })

  it("lets a step that picks its inputs see them", () => {
    expect(exposeInputs(undefined)).toBeUndefined()
    expect(exposeInputs({})).toEqual({})
    expect(exposeInputs({ items: "news" })).toEqual({
      items: "news",
      inputs: "inputs",
    })
    const already = { all: "inputs" }
    expect(exposeInputs(already)).toBe(already)
  })
})

describe("insertToken", () => {
  it("inserts at the caret with a space where it would run into a word", () => {
    expect(insertToken("Summarize", 9, 9, "inputs.topic")).toEqual({
      text: "Summarize inputs.topic",
      caret: 22,
    })
    expect(insertToken("About now", 5, 6, "inputs.topic")).toEqual({
      text: "About inputs.topic now",
      caret: 18,
    })
    expect(insertToken("", 0, 0, "inputs.topic").text).toBe("inputs.topic")
    expect(insertToken("About .", 6, 6, "inputs.topic").text).toBe(
      "About inputs.topic."
    )
  })
})
