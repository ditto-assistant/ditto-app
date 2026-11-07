import { flush } from "solid-js"
import { afterEach, describe, expect, it } from "vitest"
import {
  clearGenUIAnswers,
  genUIAnswerFor,
  registerGenUIAnswer,
} from "./genUIAnswers"

afterEach(() => clearGenUIAnswers())

describe("genUIAnswers", () => {
  it("stores and retrieves the answer for a card", () => {
    registerGenUIAnswer("ui_1", { label: "Hold", response: "Hold it." })
    flush()
    expect(genUIAnswerFor("ui_1")).toEqual({
      label: "Hold",
      response: "Hold it.",
    })
    expect(genUIAnswerFor("ui_other")).toBeUndefined()
  })

  it("ignores empty ids and empty responses", () => {
    registerGenUIAnswer("", { label: "x", response: "y" })
    registerGenUIAnswer("ui_2", { label: "x", response: "" })
    flush()
    expect(genUIAnswerFor("ui_2")).toBeUndefined()
  })

  it("a newer answer replaces the old one", () => {
    registerGenUIAnswer("ui_3", { label: "A", response: "first" })
    registerGenUIAnswer("ui_3", { label: "B", response: "second" })
    flush()
    expect(genUIAnswerFor("ui_3")?.response).toBe("second")
  })
})
