import { describe, expect, it } from "vitest"
import {
  isRehearsalUnavailable,
  RecipeRehearsalSchema,
} from "@/api/recipeRehearsals"
import type { RecipeWriteSpec } from "@/api/recipes"
import { DittoHTTPError } from "@/types/errors"
import {
  changedStepIndexes,
  defaultInputs,
  fellShort,
  heldSentence,
  missingUsualValues,
  rehearsalKey,
  repairedDraft,
} from "./workflowRehearsal"

const t = (text: string, vars?: Record<string, unknown>) =>
  text.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(vars?.[k] ?? ""))

const spec = (over: Partial<RecipeWriteSpec> = {}): RecipeWriteSpec => ({
  name: "Pricing",
  steps: [{ name: "Gather", kind: "script", script: "return 1" }],
  inputSchema: [],
  ...over,
})

describe("rehearsalKey", () => {
  it("ignores the name, and changes with what runs", () => {
    expect(rehearsalKey(spec())).toBe(rehearsalKey(spec({ name: "Renamed" })))
    expect(rehearsalKey(spec())).not.toBe(
      rehearsalKey(
        spec({
          steps: [{ name: "Gather", kind: "script", script: "return 2" }],
        })
      )
    )
  })
})

describe("usual values", () => {
  const params = [
    {
      name: "a",
      type: "string" as const,
      required: true,
      default: "x",
      description: "",
    },
    { name: "b", type: "string" as const, required: true, description: "" },
    {
      name: "c",
      type: "string" as const,
      required: false,
      default: "",
      description: "",
    },
  ]
  it("tries with the usual values and knows what a try would stop on", () => {
    expect(defaultInputs(params)).toEqual({ a: "x" })
    expect(missingUsualValues(params).map((p) => p.name)).toEqual(["b"])
  })
})

describe("heldSentence", () => {
  it("names what the try held back, once each, in plain words", () => {
    const held = (tool: string) => ({
      step: "s",
      tool,
      effect: "send",
      note: "",
    })
    expect(heldSentence([held("slack__send_message")], t)).toBe(
      "Didn't actually post to Slack while trying."
    )
    expect(
      heldSentence(
        [held("slack__send_message"), held("slack__send_message")],
        t
      )
    ).toBe("Didn't actually post to Slack while trying.")
    expect(heldSentence([], t)).toBe("")
  })
})

describe("repairs", () => {
  it("reads a repaired spec as a draft, and only a usable one", () => {
    const d = repairedDraft(
      {
        name: "Pricing",
        steps: [
          {
            name: "Find and read",
            kind: "agentic",
            goal: "Read each page.",
            outputKey: "gathered",
          },
        ],
        edges: [],
        inputSchema: [],
      },
      "Fallback"
    )
    expect(d?.steps[0]).toMatchObject({
      type: "agentic",
      name: "Find and read",
    })
    expect(repairedDraft(null, "x")).toBeNull()
    expect(repairedDraft({ steps: [] }, "x")).toBeNull()
    expect(repairedDraft({ steps: "nope" }, "x")).toBeNull()
  })

  it("marks only the steps a repair changed or added", () => {
    const before = [
      { kind: "script", name: "Gather", script: "x" },
      { kind: "agentic", name: "Compare", goal: "g" },
    ]
    const after = [
      { kind: "agentic", name: "Find and read", goal: "read" },
      { kind: "agentic", name: "Compare", goal: "g" },
      { kind: "agentic", name: "Check", goal: "c" },
    ]
    expect(changedStepIndexes(before, after)).toEqual([0, 2])
  })
})

describe("the rehearsal answer", () => {
  it("parses a settled try leniently", () => {
    const r = RecipeRehearsalSchema.parse({
      id: "r1",
      status: "partial",
      summary: "Only found 1 of 4 providers",
      checks: [{ label: "Covers all four", ok: false }, { bad: true }],
      steps: [
        { name: "Gather", status: "completed", outputPreview: "Pinecone" },
      ],
      output: null,
      held: [
        {
          step: "Post",
          tool: "slack__send_message",
          effect: "send",
          note: "n",
        },
      ],
      repairNote: null,
      costMillicents: 2400,
      createdAt: "2026-09-30T00:00:00Z",
    })
    expect(r.checks).toHaveLength(1)
    expect(r.steps[0].error).toBe("")
    expect(fellShort(r)).toBe(true)
    expect(
      RecipeRehearsalSchema.parse({ id: "r", status: "weird" }).status
    ).toBe("running")
  })

  it("treats the flag-off 404 as unavailable", () => {
    const off = new DittoHTTPError(404, "not available", {
      payload: { code: "workflow_rehearsal_unavailable" },
    })
    expect(isRehearsalUnavailable(off)).toBe(true)
    expect(isRehearsalUnavailable(new DittoHTTPError(429, "busy"))).toBe(false)
  })
})
