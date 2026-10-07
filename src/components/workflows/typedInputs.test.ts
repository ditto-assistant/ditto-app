import { describe, expect, test } from "vitest"
import { type InputParam, InputParamSchema } from "@/api/recipes"
import { GEN_UI_OTHER_VALUE } from "@/components/chat-message/genUIProtocol"
import {
  emptyTypedDraft,
  isTypedInput,
  liveTypedDraft,
  toGenUIInput,
  typedAnswer,
  typedAnswerFromText,
  typedDraftFrom,
  typedProblem,
} from "./typedInputs"

const input = (p: Partial<InputParam> & { name: string }): InputParam =>
  InputParamSchema.parse(p)

const tone = input({
  name: "tone",
  label: "Tone",
  kind: "select",
  options: [{ value: "warm", label: "Warm" }, { value: "brief" }],
  allowOther: true,
})
const areas = input({
  name: "areas",
  type: "array",
  kind: "multiselect",
  options: [{ value: "ai" }, { value: "energy" }],
  allowOther: true,
})

describe("typed workflow inputs", () => {
  test("an input without a kind keeps the plain field", () => {
    expect(isTypedInput(input({ name: "topic" }))).toBe(false)
    expect(isTypedInput(tone)).toBe(true)
  })

  test("a kind this build does not know reads as no kind", () => {
    const p = InputParamSchema.parse({ name: "x", kind: "slider" })
    expect(p.kind).toBeUndefined()
  })

  test("the question carries label, choices and bounds", () => {
    const q = toGenUIInput(tone)
    expect(q.id).toBe("tone")
    expect(q.label).toBe("Tone")
    expect(q.options.map((o) => o.label)).toEqual(["Warm", "brief"])
    expect(q.allowOther).toBe(true)
    const n = toGenUIInput(input({ name: "n", kind: "number", min: 1, max: 5 }))
    expect([n.min, n.max]).toEqual([1, 5])
  })

  test("one choice round-trips, and an unlisted usual value is Other", () => {
    expect(typedDraftFrom(tone, "brief")).toEqual({
      values: ["brief"],
      otherText: "",
    })
    const other = typedDraftFrom(tone, "formal")
    expect(other).toEqual({ values: [GEN_UI_OTHER_VALUE], otherText: "formal" })
    expect(typedAnswer(tone, other)).toBe("formal")
    expect(typedAnswer(tone, emptyTypedDraft)).toBeUndefined()
  })

  test("several choices are a list, with the other answer in it", () => {
    const draft = typedDraftFrom(areas, ["ai", "shipping"])
    expect(draft.values).toEqual(["ai", GEN_UI_OTHER_VALUE])
    expect(typedAnswer(areas, draft)).toEqual(["ai", "shipping"])
    expect(typedAnswer(areas, { values: [], otherText: "" })).toBeUndefined()
  })

  test("yes or no, numbers and dates are sent as their own type", () => {
    const send = input({ name: "send", kind: "boolean" })
    expect(typedAnswer(send, typedDraftFrom(send, false))).toBe(false)
    expect(typedAnswer(send, { values: ["yes"], otherText: "" })).toBe(true)
    const n = input({ name: "n", kind: "number" })
    expect(typedAnswer(n, { values: ["2.5"], otherText: "" })).toBe(2.5)
    expect(typedAnswer(n, { values: ["abc"], otherText: "" })).toBeUndefined()
    const day = input({ name: "day", kind: "date" })
    expect(typedAnswer(day, { values: ["2026-10-06"], otherText: "" })).toBe(
      "2026-10-06"
    )
  })

  test("problems: nothing given, Other left empty, out of bounds", () => {
    expect(typedProblem(tone, emptyTypedDraft, true)).toBe("missing")
    expect(typedProblem(tone, emptyTypedDraft, false)).toBeUndefined()
    expect(
      typedProblem(
        tone,
        { values: [GEN_UI_OTHER_VALUE], otherText: " " },
        false
      )
    ).toBe("otherEmpty")
    const n = input({ name: "n", kind: "number", min: 1, max: 5 })
    expect(typedProblem(n, { values: ["0"], otherText: "" }, true)).toBe(
      "tooLow"
    )
    expect(typedProblem(n, { values: ["6"], otherText: "" }, true)).toBe(
      "tooHigh"
    )
    expect(
      typedProblem(n, { values: ["3"], otherText: "" }, true)
    ).toBeUndefined()
  })

  test("a typed line is read as the input's answer", () => {
    expect(typedAnswerFromText(tone, " WARM ")).toBe("warm")
    expect(typedAnswerFromText(tone, "formal")).toBe("formal")
    const strict = input({
      name: "s",
      kind: "radio",
      options: [{ value: "a", label: "Alpha" }],
    })
    expect(typedAnswerFromText(strict, "alpha")).toBe("a")
    expect(typedAnswerFromText(strict, "beta")).toBeUndefined()
    expect(typedAnswerFromText(areas, "ai, Shipping")).toEqual([
      "ai",
      "Shipping",
    ])
    const send = input({ name: "send", kind: "boolean" })
    expect(typedAnswerFromText(send, "No")).toBe(false)
    expect(typedAnswerFromText(send, "maybe")).toBeUndefined()
    const day = input({ name: "day", kind: "date" })
    expect(typedAnswerFromText(day, "2026-10-06")).toBe("2026-10-06")
    expect(typedAnswerFromText(day, "tomorrow")).toBeUndefined()
    const n = input({ name: "n", kind: "number", min: 1 })
    expect(typedAnswerFromText(n, "0")).toBeUndefined()
    expect(typedAnswerFromText(n, "4")).toBe(4)
  })

  // Several unlisted values share the one "Other" box; they are still several.
  test("several unlisted choices round-trip through the Other box", () => {
    const draft = typedDraftFrom(areas, ["ai", "x", "New York, NY"])
    expect(draft.values).toEqual(["ai", GEN_UI_OTHER_VALUE])
    expect(draft.otherText).toBe("x, New York, NY")
    expect(typedAnswer(areas, draft)).toEqual(["ai", "x", "New York, NY"])
  })

  // The box holds one answer: a comma typed into it does not make two.
  test("what is typed as the other answer is one answer, commas and all", () => {
    const typed = { values: [GEN_UI_OTHER_VALUE], otherText: "New York, NY" }
    expect(typedAnswer(areas, typed)).toEqual(["New York, NY"])
    expect(typedAnswer(tone, typed)).toBe("New York, NY")
    // So is the shown text once the person has changed it.
    const edited = {
      ...typedDraftFrom(areas, ["x", "y"]),
      otherText: "x, y, z",
    }
    expect(typedAnswer(areas, edited)).toEqual(["x, y, z"])
  })

  test("a choice the input no longer lists is no longer shown as picked", () => {
    const stale = { values: ["ai", "retired"], otherText: "" }
    expect(liveTypedDraft(areas, stale).values).toEqual(["ai"])
    const fine = { values: ["ai", GEN_UI_OTHER_VALUE], otherText: "x" }
    expect(liveTypedDraft(areas, fine)).toBe(fine)
    // Nor is another answer, once the input stops taking one.
    const strict = { ...areas, allowOther: false }
    const other = { values: ["ai", GEN_UI_OTHER_VALUE], otherText: "x" }
    expect(liveTypedDraft(strict, other).values).toEqual(["ai"])
    expect(typedAnswer(strict, other)).toEqual(["ai"])
    const text = { values: ["anything"], otherText: "" }
    expect(liveTypedDraft(input({ name: "note", kind: "text" }), text)).toBe(
      text
    )
  })

  test("only separators is not a list of choices", () => {
    expect(typedAnswerFromText(areas, ",,")).toBeUndefined()
    expect(typedAnswerFromText(areas, " , ")).toBeUndefined()
    expect(typedAnswerFromText(areas, "ai,,energy")).toEqual(["ai", "energy"])
  })

  test("a picked choice the input no longer lists is not an answer", () => {
    const stale = { values: ["retired"], otherText: "" }
    expect(typedAnswer(tone, stale)).toBeUndefined()
    expect(typedProblem(tone, stale, true)).toBe("missing")
    expect(
      typedAnswer(areas, { values: ["ai", "retired"], otherText: "" })
    ).toEqual(["ai"])
    // Another answer, when allowed, is still free.
    expect(
      typedAnswer(tone, {
        values: [GEN_UI_OTHER_VALUE],
        otherText: "retired",
      })
    ).toBe("retired")
  })
})
