import { flush } from "solid-js"
import { setShowTechnicalDetails } from "./technicalDetails"
import { describe, expect, it } from "vitest"
import {
  isRehearsalBusy,
  isRehearsalDailyLimit,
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
  repairChanges,
  repairedDraft,
  repairWidensAuthority,
  tryInputs,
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
  it("changes when an input becomes required", () => {
    const input = { name: "topic", type: "string" as const, description: "" }
    expect(
      rehearsalKey(spec({ inputSchema: [{ ...input, required: false }] }))
    ).not.toBe(
      rehearsalKey(spec({ inputSchema: [{ ...input, required: true }] }))
    )
  })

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
    // Absent on an older backend: no limits, never undefined.
    expect(r.limits).toEqual([])
    expect(fellShort(r)).toBe(true)
    expect(
      RecipeRehearsalSchema.parse({ id: "r", status: "weird" }).status
    ).toBe("running")
  })

  it("reads a step's plain failure reason, and the first try's steps when sent", () => {
    const r = RecipeRehearsalSchema.parse({
      id: "r1",
      status: "passed",
      summary: "Found all 4 providers",
      steps: [
        { name: "Gather", status: "completed", outputPreview: "4 pages" },
      ],
      repairNote: "Rewrote step 1 so it covers every service in the list.",
      repairedSpec: { name: "Pricing", steps: [] },
      firstTry: {
        status: "failed",
        summary: 'It stopped at "Gather".',
        steps: [
          {
            name: "Gather",
            status: "failed",
            error: "output_format: the answer was not JSON",
            failureReason:
              "Ditto finished the work but couldn't format the result. Run it again.",
          },
          { nonsense: true },
        ],
      },
    })
    expect(r.repairNote).toBe(
      "Rewrote step 1 so it covers every service in the list."
    )
    expect(r.steps[0].failureReason).toBe("")
    expect(r.firstTry?.steps).toHaveLength(2)
    expect(r.firstTry?.steps[0]).toMatchObject({
      status: "failed",
      failureReason:
        "Ditto finished the work but couldn't format the result. Run it again.",
    })
    // An older backend sends the first try as a status and a summary alone.
    const today = RecipeRehearsalSchema.parse({
      id: "r2",
      status: "partial",
      firstTry: { status: "failed", summary: "Read none of the notes" },
    })
    expect(today.firstTry).toEqual({
      status: "failed",
      summary: "Read none of the notes",
      steps: [],
      held: [],
      limits: [],
    })
  })

  it("takes a repaired spec as authored: the goal as written and the flag", () => {
    const d = repairedDraft(
      {
        name: "Pricing",
        steps: [
          {
            name: "Research and compare pricing",
            kind: "agentic",
            goal: "Compare what each service charges.",
            suggestNextSteps: true,
          },
        ],
      },
      "x"
    )
    expect(d?.steps[0]).toMatchObject({
      goal: "Compare what each service charges.",
      suggestNextSteps: true,
    })
    expect(d?.spec.steps[0].suggestNextSteps).toBe(true)
    expect(d?.steps[0].outputSchema).toBeUndefined()
  })

  it("keeps what a try couldn't cover, as sentences only", () => {
    const r = RecipeRehearsalSchema.parse({
      id: "r1",
      status: "partial",
      limits: [
        '"Check each provider" was tried on the first 2 of 4 items. A real run does all of them.',
        "",
        42,
        null,
      ],
    })
    expect(r.limits).toEqual([
      '"Check each provider" was tried on the first 2 of 4 items. A real run does all of them.',
    ])
  })

  it("tells the two refusals apart from switched off and from each other", () => {
    const limit = new DittoHTTPError(429, "limit", {
      payload: { code: "workflow_rehearsal_daily_limit" },
    })
    const busy = new DittoHTTPError(429, "busy", {
      payload: { code: "workflow_rehearsal_busy" },
    })
    expect(isRehearsalDailyLimit(limit)).toBe(true)
    expect(isRehearsalBusy(limit)).toBe(false)
    expect(isRehearsalBusy(busy)).toBe(true)
    expect(isRehearsalDailyLimit(busy)).toBe(false)
    expect(isRehearsalUnavailable(limit)).toBe(false)
    expect(isRehearsalUnavailable(busy)).toBe(false)
  })

  it("treats the flag-off 404 as unavailable", () => {
    const off = new DittoHTTPError(404, "not available", {
      payload: { code: "workflow_rehearsal_unavailable" },
    })
    expect(isRehearsalUnavailable(off)).toBe(true)
    expect(isRehearsalUnavailable(new DittoHTTPError(429, "busy"))).toBe(false)
  })
})

describe("values for a try", () => {
  const topic = {
    name: "topic",
    label: "Topic",
    type: "string" as const,
    required: true,
    description: "",
  }
  const days = {
    name: "days_back",
    type: "number" as const,
    required: true,
    default: 7,
    description: "",
  }

  it("uses the usual values, plus what was typed for a needed input with none", () => {
    expect(tryInputs([topic, days])).toEqual({ ok: false, missing: [topic] })
    expect(tryInputs([topic, days], { topic: "  " })).toMatchObject({
      ok: false,
    })
    expect(tryInputs([topic, days], { topic: "AI news" })).toEqual({
      ok: true,
      inputs: { topic: "AI news", days_back: 7 },
    })
  })

  it("reads what was typed as the input's kind, and waits when it doesn't fit", () => {
    const count = {
      name: "count",
      type: "number" as const,
      required: true,
      description: "",
    }
    const list = {
      name: "repos",
      type: "array" as const,
      required: true,
      description: "",
    }
    expect(tryInputs([count], { count: "three" })).toMatchObject({
      ok: false,
    })
    expect(
      tryInputs([count, list], { count: "3", repos: "backend, app" })
    ).toEqual({ ok: true, inputs: { count: 3, repos: ["backend", "app"] } })
  })

  it("never asks for an input a run doesn't need", () => {
    expect(
      tryInputs([
        { name: "note", type: "string", required: false, description: "" },
      ])
    ).toEqual({ ok: true, inputs: {} })
  })
})

describe("a fix never widens what a workflow may do", () => {
  const script = {
    kind: "script",
    name: "Gather",
    script:
      "const r = tools.read_links({ urls: [] }); return tools.github__list_pull_requests({})",
    autoApproveTools: ["read_links"],
  }
  const writer = {
    kind: "agentic",
    name: "Write",
    goal: "Write it",
    allowedTools: ["slack__send_message"],
  }

  it("allows a script turned into an AI step that uses the same tools", () => {
    expect(
      repairWidensAuthority(
        [script, writer],
        [
          {
            kind: "agentic",
            name: "Gather and read",
            allowedTools: ["github__list_pull_requests", "read_links"],
            autoApproveTools: ["read_links"],
          },
          writer,
        ]
      )
    ).toBe(false)
    // Steps may merge: the comparison is against the whole first draft.
    expect(
      repairWidensAuthority(
        [script, writer],
        [
          {
            kind: "agentic",
            allowedTools: ["read_links", "slack__send_message"],
          },
        ]
      )
    ).toBe(false)
  })

  it("counts a step with no tools at all as fewer, not a new tool", () => {
    expect(
      repairWidensAuthority(
        [{ kind: "agentic", allowedTools: ["search_memories"] }],
        [{ kind: "agentic", allowedTools: ["none"] }]
      )
    ).toBe(false)
    expect(
      repairWidensAuthority(
        [{ kind: "agentic", allowedTools: ["none"] }],
        [{ kind: "agentic", allowedTools: [] }]
      )
    ).toBe(true)
    // A tool saved beside "none" never ran, so turning it on is a new tool.
    expect(
      repairWidensAuthority(
        [{ kind: "agentic", allowedTools: ["none", "gmail_send"] }],
        [{ kind: "agentic", allowedTools: ["gmail_send"] }]
      )
    ).toBe(true)
  })

  it("lets an AI step name tools when the draft had a step free to use any", () => {
    const open = { kind: "agentic", allowedTools: [] }
    expect(
      repairWidensAuthority(
        [open],
        [{ kind: "agentic", allowedTools: ["search_memories"] }]
      )
    ).toBe(false)
    // Still refused: skipping an approval, and a script calling a new tool.
    expect(
      repairWidensAuthority(
        [open],
        [
          {
            kind: "agentic",
            allowedTools: ["read_links"],
            autoApproveTools: ["read_links"],
          },
        ]
      )
    ).toBe(true)
    expect(
      repairWidensAuthority(
        [open],
        [{ kind: "script", script: "return tools.gmail_send({})" }]
      )
    ).toBe(true)
  })

  it("refuses a tool, an approval, or a free-for-all step the draft didn't have", () => {
    const fixed = (over: Record<string, unknown>) => [
      {
        kind: "agentic",
        allowedTools: ["read_links"],
        autoApproveTools: ["read_links"],
        ...over,
      },
      writer,
    ]
    expect(
      repairWidensAuthority(
        [script, writer],
        fixed({ allowedTools: ["read_links", "search_memories"] })
      )
    ).toBe(true)
    expect(
      repairWidensAuthority(
        [script, writer],
        fixed({ autoApproveTools: ["read_links", "slack__send_message"] })
      )
    ).toBe(true)
    // A tool only its new script calls counts too.
    expect(
      repairWidensAuthority(
        [script, writer],
        [{ kind: "script", script: "return tools.gmail_send({})" }, writer]
      )
    ).toBe(true)
    // An AI step with no tool list may use anything.
    expect(
      repairWidensAuthority([script, writer], fixed({ allowedTools: [] }))
    ).toBe(true)
    // …unless the draft already had one.
    expect(
      repairWidensAuthority(
        [script, { kind: "agentic", goal: "Anything" }],
        [
          { kind: "agentic", goal: "Gather" },
          { kind: "agentic", goal: "x" },
        ]
      )
    ).toBe(false)
  })
})

describe("what a fix changes", () => {
  const before = [
    { kind: "script", name: "Gather", script: "return 1" },
    { kind: "agentic", name: "Write", goal: "Write it" },
  ]

  it("says each change in one short line", () => {
    expect(
      repairChanges(
        before,
        [
          { kind: "agentic", name: "Find and read", goal: "Find them" },
          { kind: "agentic", name: "Write", goal: "Write it" },
        ],
        t
      )
    ).toEqual(["Step 1 is rewritten: Find and read"])
    // How it is run is only said to someone who asked for the details.
    setShowTechnicalDetails(true)
    flush()
    try {
      expect(
        repairChanges(
          before,
          [
            { kind: "agentic", name: "Find and read", goal: "Find them" },
            { kind: "agentic", name: "Write", goal: "Write it" },
          ],
          t
        )
      ).toEqual(["Step 1 becomes an AI step: Find and read"])
    } finally {
      setShowTechnicalDetails(false)
      flush()
    }
    expect(
      repairChanges(
        before,
        [
          before[0],
          { kind: "agentic", name: "Write", goal: "Write all of it" },
          { kind: "agentic", name: "Check", goal: "Check it" },
        ],
        t
      )
    ).toEqual(["Step 2 is rewritten", "Adds step 3: Check"])
    expect(repairChanges(before, [before[0]], t)).toEqual([
      "Removes the last step",
    ])
    // A step taken from the middle is named; the ones after it are not
    // called rewritten.
    const three = [...before, { kind: "agentic", name: "Check", goal: "c" }]
    expect(repairChanges(three, [three[0], three[2]], t)).toEqual([
      "Removes step 2",
    ])
    expect(changedStepIndexes(three, [three[0], three[2]])).toEqual([])
  })

  it("keeps the list short", () => {
    const many = Array.from({ length: 7 }, (_, i) => ({
      kind: "agentic",
      name: `Step ${i}`,
      goal: `Goal ${i}`,
    }))
    const lines = repairChanges([], many, t)
    expect(lines).toHaveLength(4)
    expect(lines[3]).toBe("And 4 more changes")
  })
})
