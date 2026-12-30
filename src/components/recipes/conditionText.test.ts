import { describe, expect, it } from "vitest"
import { CONDITION_OPS } from "@/api/recipes"
import {
  CONDITION_OP_LABELS,
  conditionText,
  isUnknownContextKey,
} from "./conditionText"

const english = (text: string) => text

describe("conditionText", () => {
  it("names every operator in words, never by its raw name", () => {
    for (const op of CONDITION_OPS) {
      expect(CONDITION_OP_LABELS[op]).toBeTruthy()
      expect(CONDITION_OP_LABELS[op]).not.toMatch(/_|truthy|falsy|^gt$|^lt$/)
    }
  })

  it("reads as a sentence, with the value only where one is compared", () => {
    expect(
      conditionText({ key: "review.score", op: "gt", value: "7" }, english)
    ).toBe("review.score is greater than 7")
    expect(
      conditionText({ key: "review", op: "truthy", value: "7" }, english)
    ).toBe("review is yes or not empty")
    expect(conditionText({ key: " ", op: "gt", value: "7" }, english)).toBe("")
    expect(conditionText(null, english)).toBe("")
  })
})

describe("isUnknownContextKey", () => {
  const keys = ["inputs.topic", "step1", "triage", "triage.urgent"]

  it("knows results, fields inside them, inputs and the event", () => {
    for (const key of ["", "step1", " step1 ", "step1.a.b", "triage.other"])
      expect(isUnknownContextKey(key, keys)).toBe(false)
    expect(isUnknownContextKey("inputs.topic", keys)).toBe(false)
    expect(isUnknownContextKey("event.issue.title", keys)).toBe(false)
  })

  it("flags a name nothing in the workflow provides", () => {
    expect(isUnknownContextKey("nothing here", keys)).toBe(true)
    expect(isUnknownContextKey("inputs.gone", keys)).toBe(true)
    expect(isUnknownContextKey("step1", [])).toBe(true)
  })
})
