import { describe, expect, it } from "vitest"
import type { StepCondition } from "@/api/recipes"
import { neverTaken, nextDecisionGuard } from "./branchReach"

const c = (key: string, op: StepCondition["op"], value = "") => ({
  key,
  op,
  value,
})
const answer = {
  outputKey: "triage",
  schema: {
    type: "object",
    properties: {
      act: { type: "boolean" },
      kind: { type: "string", enum: ["Spam", "abuse"] },
      why: { type: "string" },
    },
    required: ["act", "kind", "why"],
  },
}
const only = (name: "act" | "kind" | "why", required = [name]) => ({
  outputKey: "triage",
  schema: {
    type: "object",
    properties: { [name]: answer.schema.properties[name] },
    required,
  },
})

describe("neverTaken", () => {
  it.each([
    [c("a.b", "truthy"), c("a.b", "truthy")],
    [c("a.b", "equals", " Deep "), c(" a.b", "equals", "deep")],
    [c("a.b", "gt", "7"), c("a.b", "gt", "7.0")],
  ])("names the earlier branch with the same condition: %o", (own, before) => {
    expect(neverTaken(own, [c("x", "exists"), before])).toEqual({ sameAs: 1 })
  })

  it.each([
    [c("a.b", "truthy"), c("a.b", "falsy")],
    [c("a.b", "truthy"), c("a.c", "truthy")],
    [c("a.b", "equals", "x"), c("a.b", "equals", "y")],
    [c("a.b", "gt", "7"), c("a.b", "lt", "7")],
    // Still being filled in.
    [c("a.b", "equals", ""), c("a.b", "equals", "")],
    [c("", "truthy"), c("", "truthy")],
  ])("leaves a branch that can still match: %o", (own, before) => {
    expect(neverTaken(own, [before])).toBeNull()
  })

  it("sees when the earlier branches leave nothing over", () => {
    expect(
      neverTaken(c("z", "exists"), [c("a", "truthy"), c("a", "falsy")])
    ).toBe("covered")
    const values = [
      c("triage.kind", "equals", "spam"),
      c("triage.kind", "equals", "Abuse"),
    ]
    expect(neverTaken(c("triage.why", "exists"), values, answer)).toBe(
      "covered"
    )
    // An answer that may leave the field out can still get past them.
    expect(
      neverTaken(c("triage.x", "exists"), values, only("kind", []))
    ).toBeNull()
  })

  it("reads “is equal to true” on a yes/no answer as yes, and only there", () => {
    const same = [c("triage.act", "equals", "true")]
    expect(neverTaken(c("triage.act", "truthy"), same, answer)).toEqual({
      sameAs: 0,
    })
    expect(neverTaken(c("triage.act", "truthy"), same)).toBeNull()
  })
})

describe("nextDecisionGuard", () => {
  const add = (a: typeof answer | ReturnType<typeof only>, n: number) => {
    const taken: StepCondition[] = []
    for (let i = 0; i < n; i++) taken.push(nextDecisionGuard(a, taken)!)
    return taken.map((g) => [g.key, g.op, g.value].join(" ").trim())
  }

  it("goes from yes to no", () => {
    expect(add(only("act"), 2)).toEqual([
      "triage.act truthy",
      "triage.act falsy",
    ])
  })

  it("takes the next unused value, then the next field", () => {
    expect(add(only("kind"), 2)).toEqual([
      "triage.kind equals Spam",
      "triage.kind equals abuse",
    ])
    expect(add(answer, 3)[2]).toBe("triage.kind equals Spam")
  })

  it("fills the gap a changed or removed branch left", () => {
    expect(nextDecisionGuard(answer, [c("triage.act", "falsy")])?.op).toBe(
      "truthy"
    )
    expect(
      nextDecisionGuard(answer, [c("triage.act", "equals", "true")])?.op
    ).toBe("falsy")
  })

  it("starts nowhere without a name or fields", () => {
    expect(nextDecisionGuard({ ...answer, outputKey: " " }, [])).toBeNull()
    expect(nextDecisionGuard({ outputKey: "x", schema: null }, [])).toBeNull()
  })
})
