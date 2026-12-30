import { describe, expect, it } from "vitest"
import {
  blankEditorInput,
  defaultToText,
  type EditorInput,
  editorInputsToSchema,
  exposeInputs,
  goalPieces,
  goalWithInputLabels,
  humanizeInputName,
  inputLabel,
  inputNameFromLabel,
  inputProblems,
  inputShape,
  insertToken,
  optionsToText,
  parseDefault,
  relabelInput,
  renameInputRefs,
  shapeTypeAndKind,
  stepUsesInput,
  textToOptions,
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

  it("keeps a derived name clear of the names already taken", () => {
    expect(inputNameFromLabel("Topic", ["topic"])).toBe("topic_2")
    expect(inputNameFromLabel("Topic", ["topic", "topic_2"])).toBe("topic_3")
  })

  it("shows a label, or a legacy input's name in plain words", () => {
    expect(inputLabel({ name: "repo_name", label: "Repository" })).toBe(
      "Repository"
    )
    expect(inputLabel({ name: "repo_name" })).toBe("Repo name")
    expect(inputLabel({ name: "repo_name", label: "  " })).toBe("Repo name")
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

  it("writes a new input with its label and its kind's value", () => {
    const fresh = {
      ...blankEditorInput(1),
      label: "Max items",
      name: "max_items",
      type: "number" as const,
      defaultText: "5",
    }
    expect(editorInputsToSchema([fresh])).toEqual([
      {
        name: "max_items",
        label: "Max items",
        type: "number",
        required: false,
        default: 5,
        description: "",
      },
    ])
  })
})

describe("labels and names", () => {
  it("shows a legacy input's name in plain words and saves it untouched", () => {
    const legacy = param({ name: "repo_name", required: true })
    const i = toEditorInput(legacy, 1)
    expect(i.label).toBe("Repo name")
    expect(i.nameFixed).toBe(true)
    // No label is invented for it on save.
    const [out] = editorInputsToSchema([i])
    expect(out).toBe(legacy)
    expect(out).not.toHaveProperty("label")
  })

  it("gives a legacy input a label only when the person edits it", () => {
    const legacy = param({ name: "repo_name", description: "Which repo" })
    const i = toEditorInput(legacy, 1)
    const renamed = { ...i, ...relabelInput(i, "Repository", []) }
    expect(renamed.name).toBe("repo_name")
    expect(editorInputsToSchema([renamed])).toEqual([
      { ...legacy, label: "Repository" },
    ])
    // A default edit alone adds no label.
    const retyped = { ...i, defaultText: "x", defaultEdited: true }
    expect(editorInputsToSchema([retyped])[0]).not.toHaveProperty("label")
  })

  it("keeps a saved input's name when its label changes", () => {
    const saved = param({ name: "topic", label: "Topic" })
    const i = toEditorInput(saved, 1)
    expect(i.label).toBe("Topic")
    const patch = relabelInput(i, "Research subject", [])
    expect(patch).not.toHaveProperty("name")
    expect(editorInputsToSchema([{ ...i, ...patch }])).toEqual([
      { ...saved, label: "Research subject" },
    ])
  })

  it("lets a new input's name follow its label until it is fixed", () => {
    let i = blankEditorInput(1)
    i = { ...i, ...relabelInput(i, "Repo", ["topic"]) }
    expect(i.name).toBe("repo")
    i = { ...i, ...relabelInput(i, "Repository", ["topic"]) }
    expect(i.name).toBe("repository")
    // Clear of the others' names.
    const clash = relabelInput(blankEditorInput(2), "Topic", ["topic"])
    expect(clash.name).toBe("topic_2")
    // Once the person has finished typing it, only the label changes here:
    // the editor moves the name and the steps that read it together.
    i = { ...i, nameSettled: true }
    i = { ...i, ...relabelInput(i, "GitHub repository", []) }
    expect(i).toMatchObject({ name: "repository", label: "GitHub repository" })
  })
})

describe("renameInputRefs", () => {
  const step = (over: object) => ({
    type: "agentic" as const,
    goal: "",
    script: "",
    ...over,
  })

  it("renames every way a step reads the input, and nothing else", () => {
    expect(
      renameInputRefs(
        step({
          goal: 'On inputs.topic, not inputs.topics or myinputs.topic: inputs["topic"].',
          inputMapping: { a: "inputs.topic", b: "inputs.topic.x", c: "topic" },
          condition: { key: "inputs.topic", op: "exists" },
        }),
        "topic",
        "subject"
      )
    ).toEqual({
      goal: 'On inputs.subject, not inputs.topics or myinputs.topic: inputs["subject"].',
      script: "",
      inputMapping: {
        a: "inputs.subject",
        b: "inputs.subject.x",
        c: "topic",
      },
      condition: { key: "inputs.subject", op: "exists" },
    })
    expect(
      renameInputRefs(
        step({ type: "script", script: "return context.inputs.topic" }),
        "topic",
        "subject"
      )?.script
    ).toBe("return context.inputs.subject")
  })

  it("refuses code that may read the input another way", () => {
    expect(
      renameInputRefs(
        step({
          type: "script",
          script: "const { topic } = context.inputs\nreturn topic",
        }),
        "topic",
        "subject"
      )
    ).toBeNull()
  })
})

describe("inputProblems", () => {
  const input = (label: string, extra = {}) => ({
    ...blankEditorInput(1),
    label,
    name: inputNameFromLabel(label),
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

  it("flags two inputs with the same label even when their names differ", () => {
    expect(
      inputProblems([input("Topic"), input("topic ", { name: "topic_2" })])
    ).toEqual([{ kind: "duplicate", index: 1, label: "topic" }])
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

describe("goals as a person reads them", () => {
  const inputs = [
    { name: "repository", label: "Repository" },
    { name: "since_date" },
  ]

  it("shows each input reference as the input's name", () => {
    expect(
      goalPieces(
        "List PRs in inputs.repository opened after context.inputs.since_date.",
        inputs
      )
    ).toEqual([
      { text: "List PRs in " },
      { input: "Repository" },
      { text: " opened after " },
      { input: "Since date" },
      { text: "." },
    ])
    expect(
      goalWithInputLabels('Check inputs["repository"] daily', inputs)
    ).toBe("Check Repository daily")
  })

  it("leaves other text alone, and names an undeclared input in plain words", () => {
    expect(
      goalWithInputLabels("myinputs.x stays; inputs.old_topic", inputs)
    ).toBe("myinputs.x stays; Old topic")
    expect(goalPieces("No inputs here", inputs)).toEqual([
      { text: "No inputs here" },
    ])
  })
})

describe("review fixes", () => {
  it("keeps a list default that the text form would change as JSON", () => {
    expect(defaultToText("array", [1, 2])).toBe("[1,2]")
    expect(defaultToText("array", [true, false])).toBe("[true,false]")
    expect(defaultToText("array", ["", "b"])).toBe('["","b"]')
    for (const v of [
      [1, 2],
      [true, false],
      ["", "b"],
      ["a", "b"],
    ]) {
      const back = parseDefault("array", defaultToText("array", v))
      expect(back).toEqual({ ok: true, value: v })
    }
  })

  it("reports a bracket-style reference to a removed input", () => {
    const step = {
      type: "script" as const,
      goal: "",
      script: `return inputs["topic"] + inputs['kept'] + inputs.gone`,
    }
    expect(unknownInputRefs(step, ["kept"]).sort()).toEqual(["gone", "topic"])
    // A name that is not an identifier can only be read with brackets.
    expect(
      unknownInputRefs(
        { type: "script", goal: "", script: `return inputs["my-input"]` },
        []
      )
    ).toEqual(["my-input"])
  })

  it("re-reads the usual value when an input's type changes", () => {
    const loaded = toEditorInput(
      param({ name: "tags", type: "array", default: ["a", "b"] }),
      1
    )
    const [saved] = editorInputsToSchema([{ ...loaded, type: "string" }])
    expect(saved.type).toBe("string")
    expect(saved.default).toBe("a, b")
    // Untouched, it is saved exactly as loaded.
    expect(editorInputsToSchema([loaded])[0].default).toEqual(["a", "b"])
  })

  it("lets two loaded inputs share a label the app derived", () => {
    const loaded = [
      toEditorInput(param({ name: "user_id" }), 1),
      toEditorInput(param({ name: "userId" }), 2),
    ]
    expect(loaded[0].label).toBe(loaded[1].label)
    expect(inputProblems(loaded)).toEqual([])
    // A label someone chose still may not repeat.
    const typed = [loaded[0], { ...loaded[1], labelEdited: true }]
    expect(inputProblems(typed).map((p) => p.kind)).toEqual(["duplicate"])
  })
})

describe("how an input is answered", () => {
  const saved: InputParam = {
    name: "tone",
    label: "Tone",
    type: "string",
    kind: "radio",
    options: [{ value: "warm", label: "Warm" }, { value: "brief" }],
    required: false,
    default: "warm",
    description: "",
  }

  it("shows a saved choice as one of a list, with its choices as people read them", () => {
    const i = toEditorInput(saved, 1)
    expect(inputShape(i)).toBe("choice")
    expect(i.optionsText).toBe("Warm, brief")
    expect(optionsToText([])).toBe("")
  })

  it("returns an untouched choice exactly as loaded", () => {
    expect(editorInputsToSchema([toEditorInput(saved, 1)])[0]).toBe(saved)
  })

  it("keeps a choice's value when its text is retyped, and adds new ones", () => {
    expect(textToOptions("warm, Formal, formal,  ", saved.options)).toEqual([
      { value: "warm", label: "Warm" },
      { value: "Formal" },
    ])
    const i = {
      ...toEditorInput(saved, 1),
      optionsText: "Warm, Formal",
      answerEdited: true,
    }
    const out = editorInputsToSchema([i])[0]
    expect(out.kind).toBe("radio")
    expect(out.options).toEqual([
      { value: "warm", label: "Warm" },
      { value: "Formal" },
    ])
    expect(out.default).toBe("warm")
  })

  it("keeps saved choices that differ only by case", () => {
    const both = [{ value: "AI" }, { value: "ai" }]
    expect(textToOptions("AI, ai", both)).toEqual(both)
    // A newly typed repeat in another case is still one choice.
    expect(textToOptions("Yes, yes")).toEqual([{ value: "Yes" }])
    expect(textToOptions("AI, ai", [{ value: "AI" }])).toEqual([
      { value: "AI" },
    ])
  })

  // The text is comma-separated, so a saved choice with a comma in it cannot
  // be read back from it. Left unedited, the choices stay as loaded.
  it("keeps a choice with a comma when another answer setting changes", () => {
    const comma: InputParam = {
      ...saved,
      options: [{ value: "ny", label: "New York, NY" }, { value: "sf" }],
      default: "ny",
    }
    const i = {
      ...toEditorInput(comma, 1),
      allowOther: true,
      answerEdited: true,
    }
    const out = editorInputsToSchema([i])[0]
    expect(out.options).toEqual(comma.options)
    expect(out.allowOther).toBe(true)
    expect(out.default).toBe("ny")
    expect(inputProblems([i])).toEqual([])
  })

  it("does not save a usual value made only of separators", () => {
    const many: InputParam = {
      name: "areas",
      type: "array",
      kind: "multiselect",
      options: [{ value: "ai" }, { value: "energy" }],
      required: true,
      description: "",
    }
    const i = {
      ...toEditorInput(many, 1),
      defaultText: ",,",
      defaultEdited: true,
    }
    expect(editorInputsToSchema([i])[0].default).toBeUndefined()
    expect(inputProblems([i]).map((p) => p.kind)).toEqual(["badDefault"])
  })

  it("drops a usual value that is no longer a choice", () => {
    const i = {
      ...toEditorInput(saved, 1),
      optionsText: "Brief",
      answerEdited: true,
    }
    expect(inputProblems([i])).toEqual([
      { kind: "badDefault", index: 0, label: "Tone", type: "string" },
    ])
    expect(editorInputsToSchema([i])[0].default).toBeUndefined()
  })

  it("writes a new choice, several choices, a date and long text", () => {
    const make = (
      label: string,
      shape: Parameters<typeof shapeTypeAndKind>[0],
      extra: Partial<EditorInput> = {}
    ): EditorInput => ({
      ...blankEditorInput(1),
      label,
      name: inputNameFromLabel(label),
      ...shapeTypeAndKind(shape),
      answerEdited: true,
      ...extra,
    })
    const [one, many, day, long] = editorInputsToSchema([
      make("Depth", "choice", {
        optionsText: "quick, deep",
        defaultText: "Deep",
        allowOther: true,
      }),
      make("Areas", "choices", {
        optionsText: "ai, energy",
        defaultText: "ai, energy",
      }),
      make("Day", "date", { defaultText: "2026-10-06" }),
      make("Notes", "longtext"),
    ])
    expect(one).toMatchObject({
      type: "string",
      kind: "select",
      options: [{ value: "quick" }, { value: "deep" }],
      allowOther: true,
      default: "deep",
    })
    expect(many).toMatchObject({
      type: "array",
      kind: "multiselect",
      default: ["ai", "energy"],
    })
    expect(many.allowOther).toBeUndefined()
    expect(day).toMatchObject({ kind: "date", default: "2026-10-06" })
    expect(long).toMatchObject({ type: "string", kind: "textarea" })
    expect(long.options).toBeUndefined()
  })

  it("turning a choice back into text removes its choices", () => {
    const i = {
      ...toEditorInput({ ...saved, allowOther: true }, 1),
      ...shapeTypeAndKind("text"),
      answerEdited: true,
    }
    const out = editorInputsToSchema([i])[0]
    expect(out.kind).toBeUndefined()
    expect(out.options).toBeUndefined()
    expect(out.allowOther).toBeUndefined()
  })

  it("flags a list of choices with none, and a date that is not a day", () => {
    const blank = { ...blankEditorInput(1), label: "Tone", name: "tone" }
    expect(
      inputProblems([{ ...blank, ...shapeTypeAndKind("choice") }])
    ).toEqual([{ kind: "noChoices", index: 0, label: "Tone" }])
    expect(
      inputProblems([
        { ...blank, ...shapeTypeAndKind("date"), defaultText: "soon" },
      ])
    ).toEqual([{ kind: "badDefault", index: 0, label: "Tone", type: "string" }])
  })
})
