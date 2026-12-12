import { describe, expect, it } from "vitest"
import type { StepCondition } from "@/api/recipes"
import {
  decisionFieldsOf,
  decisionGuardKeys,
  decisionGuardProblem,
  decisionGuardValues,
  decisionSchemaOf,
  decisionSchemaProblem,
  isStarterDecisionSchema,
  starterDecisionSchema,
} from "./decisionSchema"

// The decision the backend's own example saves (decision.go).
const triage = {
  type: "object",
  additionalProperties: false,
  properties: {
    worth_acting: { type: "boolean" },
    reason: { type: "string", description: "Why" },
    category: {
      type: "string",
      enum: ["spam", "abuse", "actionable", "other"],
    },
  },
  required: ["worth_acting", "reason", "category"],
}

const guard = (key: string, op: string, value = ""): StepCondition => ({
  key,
  // An unknown operator is one of the cases under test.
  op: op as StepCondition["op"],
  value,
  otherwise: "skip",
})

describe("decision answer fields", () => {
  it("reads a schema into fields and writes the same schema back", () => {
    const fields = decisionFieldsOf(triage)
    expect(fields.map((f) => [f.name, f.type, f.enum, f.required])).toEqual([
      ["worth_acting", "boolean", [], true],
      ["reason", "string", [], true],
      ["category", "string", ["spam", "abuse", "actionable", "other"], true],
    ])
    // Keywords the editor does not show (additionalProperties) are kept.
    expect(decisionSchemaOf(fields, triage)).toEqual(triage)
  })

  it("leaves out a field with no name and a repeated name", () => {
    const fields = decisionFieldsOf(triage)
    const schema = decisionSchemaOf([
      ...fields,
      { ...fields[0], name: "" },
      { ...fields[1] },
    ])
    expect(Object.keys(schema.properties as object)).toEqual([
      "worth_acting",
      "reason",
      "category",
    ])
  })

  it("keeps the values of a field type it doesn't edit, as written", () => {
    const schema = {
      type: "object",
      properties: { priority: { type: "integer", enum: [1, 2, 3] } },
      required: ["priority"],
    }
    const fields = decisionFieldsOf(schema)
    expect(fields[0].enum).toEqual([])
    expect(decisionSchemaOf(fields, schema)).toEqual(schema)
    // Made a text field, it answers in the text values it is given instead.
    expect(
      decisionSchemaOf([{ ...fields[0], type: "string", enum: ["high"] }])
        .properties
    ).toEqual({ priority: { type: "string", enum: ["high"] } })
  })

  it("keeps a yes/no field's enum through a save", () => {
    const schema = {
      type: "object",
      properties: { urgent: { type: "boolean", enum: [true] } },
      required: ["urgent"],
    }
    expect(decisionSchemaOf(decisionFieldsOf(schema), schema)).toEqual(schema)
  })

  it("keeps allowed values only on a text field", () => {
    const [field] = decisionFieldsOf(triage).slice(2)
    const schema = decisionSchemaOf([{ ...field, type: "boolean" }])
    expect(schema.properties).toEqual({ category: { type: "boolean" } })
  })

  it("asks whether there is an answer at all with the bare key", () => {
    expect(
      decisionGuardProblem("triage", triage, guard("triage", "exists"))
    ).toBeNull()
  })

  it("knows the starter answer whatever order its keys come back in", () => {
    const starter = starterDecisionSchema()
    const reordered = JSON.parse(
      JSON.stringify({
        required: starter.required,
        properties: starter.properties,
        type: starter.type,
      })
    )
    expect(isStarterDecisionSchema(reordered)).toBe(true)
    expect(isStarterDecisionSchema(triage)).toBe(false)
  })

  it("starts a new decision with a valid answer", () => {
    expect(decisionSchemaProblem(starterDecisionSchema())).toBeNull()
  })

  it("names what a guard can read and compare with", () => {
    expect(decisionGuardKeys("triage", triage)).toEqual([
      "triage.worth_acting",
      "triage.reason",
      "triage.category",
    ])
    expect(decisionGuardValues("triage", triage, "triage.category")).toEqual([
      "spam",
      "abuse",
      "actionable",
      "other",
    ])
    expect(
      decisionGuardValues("triage", triage, "triage.worth_acting")
    ).toEqual(["true", "false"])
    expect(decisionGuardValues("triage", triage, "triage.reason")).toEqual([])
    expect(decisionGuardValues("triage", triage, "other.category")).toEqual([])
  })
})

describe("decision schema problems", () => {
  it.each([
    ["no schema", undefined],
    ["not an object schema", { type: "string" }],
    ["no fields", { type: "object", properties: {} }],
  ])("refuses %s", (_, schema) => {
    expect(decisionSchemaProblem(schema)).not.toBeNull()
  })
})

describe("decision branch guards (as the backend checks them)", () => {
  it.each([
    ["a yes/no field that is true", guard("triage.worth_acting", "truthy")],
    ["an allowed value", guard("triage.category", "equals", "spam")],
    [
      "an allowed value in another case",
      guard("triage.category", "equals", "Spam"),
    ],
    [
      "a yes/no field equal to false",
      guard("triage.worth_acting", "equals", "false"),
    ],
    ["free text it contains", guard("triage.reason", "contains", "billing")],
  ])("accepts %s", (_, g) => {
    expect(decisionGuardProblem("triage", triage, g)).toBeNull()
  })

  it.each([
    [
      "another step's output",
      guard("report.category", "equals", "spam"),
      /this decision's answer/,
    ],
    [
      "a field the answer doesn't have",
      guard("triage.severity", "equals", "high"),
      /not one of/,
    ],
    [
      "a value the answer can't be",
      guard("triage.category", "equals", "bug"),
      /can't be/,
    ],
    [
      "a yes/no field compared with a word",
      guard("triage.worth_acting", "equals", "yes"),
      /true or false/,
    ],
    [
      "a comparison with no value",
      guard("triage.category", "equals"),
      /needs a value/,
    ],
    [
      "an unknown comparison",
      guard("triage.category", "matches", "spam"),
      /unknown comparison/,
    ],
    ["no field at all", guard("", "truthy"), /needs the answer field/],
    [
      "the whole answer compared with a value",
      guard("triage", "equals", "spam"),
      /a field of the answer/,
    ],
  ])("refuses %s", (_, g, why) => {
    expect(decisionGuardProblem("triage", triage, g)).toMatch(why)
  })
})
