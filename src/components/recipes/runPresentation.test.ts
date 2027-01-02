import { describe, expect, it } from "vitest"
import type {
  InputParam,
  Recipe,
  RecipeProposedAction,
  RecipeRun,
  RecipeRunEvent,
  RecipeStepRun,
} from "@/api/recipes"
import {
  elapsedMs,
  emptyRunTone,
  findNextSteps,
  findSavedFiles,
  firstRunCheckSummary,
  formatDuration,
  hasBranching,
  humanize,
  isFirstCompletedRun,
  outputPreview,
  outputToMarkdown,
  readableRunError,
  reconnectTarget,
  runAgainFixes,
  runDecision,
  runFailure,
  runInputLines,
  runInputs,
  runInputSummary,
  runProgress,
  runTriggerLabel,
  selectFinalOutput,
  selectResultStep,
  shortenText,
  sortRuns,
  stepToolNames,
  stoppedAtLine,
  toolLabel,
  triggerLabel,
  upcomingSteps,
} from "./runPresentation"

const identity = (k: string) => k

const step = (over: Partial<RecipeStepRun>): RecipeStepRun => ({
  id: "sr",
  recipeRunId: "run",
  stepId: "s",
  position: 0,
  name: "Step",
  kind: "agentic",
  status: "completed",
  inputTokens: 0,
  outputTokens: 0,
  costMillicents: 0,
  toolCalls: 0,
  iteration: 0,
  edgeTaken: "",
  errorMessage: "",
  createdAt: "2026-09-27T10:00:00Z",
  ...over,
})

const recipe = (kinds: string[], edgeKinds: string[] = []): Recipe =>
  ({
    id: "r",
    userId: "u",
    name: "Weekly digest",
    steps: kinds.map((kind, i) => ({
      id: `s${i}`,
      position: i,
      name: `Step ${i + 1}`,
      kind,
    })),
    edges: edgeKinds.map((kind) => ({ kind })),
  }) as unknown as Recipe

const event = (type: string, payload: unknown): RecipeRunEvent => ({
  id: Math.random().toString(36),
  stepRunId: "sr",
  type,
  payload,
  createdAt: "2026-09-27T10:00:00Z",
})

describe("formatDuration", () => {
  it("reads compactly at every scale", () => {
    expect(formatDuration(0)).toBe("0s")
    expect(formatDuration(400)).toBe("<1s")
    expect(formatDuration(18_400)).toBe("18s")
    expect(formatDuration(125_000)).toBe("2m 05s")
    expect(formatDuration(3_780_000)).toBe("1h 03m")
  })

  it("renders nothing for a nonsensical duration", () => {
    expect(formatDuration(-5)).toBe("")
    expect(formatDuration(Number.NaN)).toBe("")
  })
})

describe("elapsedMs", () => {
  it("measures between start and finish", () => {
    expect(elapsedMs("2026-09-27T10:00:00Z", "2026-09-27T10:00:18Z")).toBe(
      18_000
    )
  })

  it("measures to now while still running", () => {
    const now = Date.parse("2026-09-27T10:01:00Z")
    expect(elapsedMs("2026-09-27T10:00:00Z", null, now)).toBe(60_000)
  })

  it("is null without a usable start", () => {
    expect(elapsedMs(null, null)).toBeNull()
    expect(elapsedMs("not a date", null)).toBeNull()
  })
})

describe("labels", () => {
  it("names the trigger in the user's words", () => {
    expect(triggerLabel("manual")).toBe("Started by you")
    expect(triggerLabel("scheduled")).toBe("Scheduled")
    expect(triggerLabel("chat")).toBe("Started from chat")
  })

  // DITTO-5186: a sub-workflow's run is stored as "manual".
  it("says another workflow started a run that has a parent", () => {
    for (const trigger of ["manual", "repeat"])
      expect(runTriggerLabel({ trigger, parentRunId: "run-1" })).toBe(
        "Started by another workflow"
      )
    expect(runTriggerLabel({ trigger: "manual", parentRunId: "" })).toBe(
      "Started by you"
    )
  })

  it("uses a known tool label, else humanizes the wire name", () => {
    expect(toolLabel("read_links", identity)).toBe("Read web pages")
    expect(toolLabel("save_artifact", identity)).toBe("Save a file")
    expect(toolLabel("create_linear_issue", identity)).toBe(
      "Create linear issue"
    )
    expect(humanize("gmail__send_message")).toBe("Gmail: send message")
  })
})

describe("outputToMarkdown", () => {
  it("passes prose through", () => {
    expect(outputToMarkdown("  # Hi\n\nThere ")).toBe("# Hi\n\nThere")
  })

  it("prefers a well-known text field of an object", () => {
    expect(outputToMarkdown({ summary: "All good", count: 3 })).toBe("All good")
  })

  it("lists an array of strings", () => {
    expect(outputToMarkdown(["a", "b"])).toBe("- a\n- b")
  })

  it("fences JSON only when there is nothing to lay out", () => {
    expect(outputToMarkdown({})).toBe("```json\n{}\n```")
    expect(outputToMarkdown({ note: null })).toBe(
      '```json\n{\n  "note": null\n}\n```'
    )
  })

  it("lays out loose fields as labelled lines", () => {
    expect(outputToMarkdown({ count: 3, weekOf: "Sep 28" })).toBe(
      "**Count:** 3  \n**Week of:** Sep 28"
    )
  })

  it("renders a digest as a summary with sections and a checklist", () => {
    const md = outputToMarkdown({
      summary: "Two things need you this week.",
      reminders: [
        { title: "Renew passport", due: "Oct 3", done: false },
        { title: "Call the dentist", reason: "Overdue check-up", done: true },
      ],
      action_items: ["Reply to Sam", "Book flights"],
      highlights: [{ name: "Launch", details: "Shipped on Tuesday" }],
    })
    expect(md).toBe(
      [
        "Two things need you this week.",
        "",
        "### Reminders",
        "",
        "- [ ] **Renew passport**",
        "  - **Due:** Oct 3",
        "- [x] **Call the dentist** — Overdue check-up",
        "",
        "### Action items",
        "",
        "- [ ] Reply to Sam",
        "- [ ] Book flights",
        "",
        "### Highlights",
        "",
        "- **Launch** — Shipped on Tuesday",
      ].join("\n")
    )
    expect(md).not.toContain("```")
  })

  it("checks off lists named for actions, not look-alikes", () => {
    expect(
      outputToMarkdown({
        suggestedActions: ["Pay rent"],
        transactions: ["Coffee"],
      })
    ).toBe(
      [
        "### Suggested actions",
        "",
        "- [ ] Pay rent",
        "",
        "### Transactions",
        "",
        "- Coffee",
      ].join("\n")
    )
  })

  it("leaves suggested next steps to the Next steps list", () => {
    expect(
      outputToMarkdown({
        summary: "Done.",
        suggestions: [{ title: "Share it", reason: "", prompt: "Share" }],
      })
    ).toBe("Done.")
  })

  it("groups a nested object and caps depth with inline JSON", () => {
    expect(
      outputToMarkdown({
        stats: { sent: 4, byDay: { mon: { a: { b: 1 } } } },
      })
    ).toBe(
      [
        "### Stats",
        "",
        "- **Sent:** 4",
        "- **By day:**",
        "  - **Mon:**",
        '    - **A:** `{"b":1}`',
      ].join("\n")
    )
  })

  it("lists an array of records", () => {
    expect(
      outputToMarkdown([
        { title: "A", url: "https://a.example" },
        { url: "https://b.example" },
      ])
    ).toBe(
      [
        "- **A**",
        "  - **Url:** https://a.example",
        "- **Url:** https://b.example",
      ].join("\n")
    )
  })

  it("lays out a record with only nested fields once", () => {
    expect(outputToMarkdown([{ metadata: { a: 1 }, tags: ["x"] }])).toBe(
      ["- **Metadata:**", "  - **A:** 1", "  - **Tags:**", "    - x"].join("\n")
    )
  })

  it("keeps backticks inside inline JSON", () => {
    expect(
      outputToMarkdown({ stats: { a: { b: { c: ["run `bun test`"] } } } })
    ).toContain('`` ["run `bun test`"] ``')
  })

  it("keeps a multi-line headline on its bullet line", () => {
    expect(outputToMarkdown([{ title: "A\n# B", note: "x\n\ny" }])).toBe(
      "- **A # B** — x y"
    )
  })

  it("is empty for no output", () => {
    expect(outputToMarkdown(null)).toBe("")
    expect(outputToMarkdown([])).toBe("")
    expect(outputToMarkdown(undefined)).toBe("")
    expect(outputToMarkdown("   ")).toBe("")
  })
})

describe("selectFinalOutput", () => {
  it("picks the last step that produced output", () => {
    const steps = [
      step({ id: "a", output: "first" }),
      step({ id: "b", output: "second" }),
      step({ id: "c", output: "" }),
    ]
    expect(selectFinalOutput(steps)?.id).toBe("b")
  })

  it("passes over routers and skipped steps", () => {
    const steps = [
      step({ id: "a", output: "answer" }),
      step({ id: "b", kind: "router", output: { branch: "yes" } }),
      step({ id: "c", status: "skipped", output: "stale" }),
    ]
    expect(selectFinalOutput(steps)?.id).toBe("a")
  })

  it("passes over a trailing empty list", () => {
    const steps = [
      step({ id: "a", output: { summary: "answer" } }),
      step({ id: "b", output: [] }),
    ]
    expect(selectFinalOutput(steps)?.id).toBe("a")
  })

  it("is null when nothing produced output", () => {
    expect(selectFinalOutput([step({ output: undefined })])).toBeNull()
  })
})

describe("selectResultStep", () => {
  const digest = "## Digest\n\n- one\n- two"
  const steps = [
    step({ id: "write", output: digest }),
    step({ id: "save", output: "Saved the digest to `d/w39.md`." }),
  ]

  it("leads with the substance when the last step only confirms a save", () => {
    expect(selectResultStep(steps, true)?.id).toBe("write")
  })

  it("keeps the final output when nothing was saved", () => {
    expect(selectResultStep(steps, false)?.id).toBe("save")
  })

  it("leads with the AI step over a trailing script's confirmation", () => {
    const run = [
      step({ id: "gather", kind: "script", output: { memories: [] } }),
      step({ id: "write", output: digest }),
      step({ id: "save", kind: "script", output: "saved" }),
    ]
    expect(selectResultStep(run, false)?.id).toBe("write")
  })

  // Seen on production: a workflow that ends by sending an alert showed
  // "done" as its Result, because the answer before it was one short line.
  it("leads with a short answer over the send step's acknowledgement", () => {
    const run = [
      step({ id: "search", kind: "script", output: { results: [] } }),
      step({ id: "pick", output: "None of the results list a rating." }),
      step({ id: "send", kind: "script", output: "done" }),
    ]
    expect(selectResultStep(run, false)?.id).toBe("pick")
    // A script's "saved" between the answer and the "done" is not the answer.
    expect(
      selectResultStep(
        [
          step({ id: "pick", output: "None found." }),
          step({ id: "save", kind: "script", output: "saved" }),
          step({ id: "send", kind: "script", output: "done" }),
        ],
        false
      )?.id
    ).toBe("pick")
    // A short script result is an answer, not a confirmation.
    expect(
      selectResultStep(
        [
          step({ id: "count", kind: "script", output: "42" }),
          step({ id: "send", output: "done" }),
        ],
        false
      )?.id
    ).toBe("count")
    // An AI step that ends on "done" is looked past the same way.
    expect(
      selectResultStep(
        [
          step({ id: "pick", output: "None of the results list a rating." }),
          step({ id: "send", output: "done" }),
        ],
        false
      )?.id
    ).toBe("pick")
    // With nothing said before it, the acknowledgement is all there is.
    expect(
      selectResultStep(
        [step({ id: "send", kind: "script", output: "done" })],
        false
      )?.id
    ).toBe("send")
  })

  it("treats a returned save record as a confirmation", () => {
    const record = { id: "a", path: "p.md", revision: 1, status: "saved" }
    const run = [
      step({ id: "write", output: digest }),
      step({ id: "save", kind: "script", output: record }),
    ]
    expect(selectResultStep(run, true)?.id).toBe("write")
    expect(
      selectResultStep([step({ kind: "script", output: record })], true)
    ).toBeNull()
  })

  it("keeps a lone script step's own short answer", () => {
    const only = [
      step({ id: "count", kind: "script", output: "Busiest: work" }),
    ]
    expect(selectResultStep(only, false)?.id).toBe("count")
  })

  it("keeps a substantial final output even when a file was saved", () => {
    const long = [...steps, step({ id: "report", output: digest })]
    expect(selectResultStep(long, true)?.id).toBe("report")
  })
})

describe("findSavedFiles", () => {
  const saved = {
    id: "art-1",
    path: "digests/w39.md",
    revision: 1,
    status: "saved",
  }

  it("reads the tool result recorded in a model turn's input", () => {
    const events = [
      event("agent_turn", {
        input: [
          {
            role: "tool",
            name: "save_artifact",
            content: JSON.stringify(saved),
          },
          {
            role: "tool",
            name: "search_web",
            content: '{"id":"x","path":"y"}',
          },
        ],
      }),
    ]
    expect(findSavedFiles([], [], events)).toEqual([
      { id: "art-1", path: "digests/w39.md" },
    ])
  })

  it("reads the tool_result event a save records", () => {
    const events = [
      event("tool_result", { tool: "save_artifact", result: saved }),
      event("tool_result", { tool: "search_web", result: saved }),
      event("tool_result", { tool: "save_artifact", result: saved }),
    ]
    expect(findSavedFiles([], [], events)).toEqual([
      { id: "art-1", path: "digests/w39.md" },
    ])
  })

  it("reads an applied action and a script output, deduplicated", () => {
    const action = {
      toolName: "save_artifact",
      status: "applied",
      result: saved,
    } as unknown as RecipeProposedAction
    const steps = [step({ output: { ok: true, file: saved } })]
    expect(findSavedFiles(steps, [action], [])).toEqual([
      { id: "art-1", path: "digests/w39.md" },
    ])
  })

  it("ignores a rejected action", () => {
    const action = {
      toolName: "save_artifact",
      status: "rejected",
      result: saved,
    } as unknown as RecipeProposedAction
    expect(findSavedFiles([], [action], [])).toEqual([])
  })
})

describe("stepToolNames", () => {
  it("collects distinct tools in first-use order", () => {
    expect(
      stepToolNames([
        event("agent_turn", { toolCalls: [{ name: "search_web" }] }),
        event("tool_call", { tool: "search_web" }),
        event("action_auto_applied", { tool: "read_links" }),
        event("run_started", { trigger: "manual" }),
      ])
    ).toEqual(["search_web", "read_links"])
  })
})

describe("progress", () => {
  it("counts step N of M for a linear recipe", () => {
    const r = recipe(["agentic", "agentic", "script"])
    const p = runProgress(
      [
        step({ id: "a", stepId: "s0" }),
        step({ id: "b", stepId: "s1", status: "running" }),
      ],
      r
    )
    expect(p.current?.id).toBe("b")
    expect(p.index).toBe(2)
    expect(p.total).toBe(3)
    expect(p.completed).toBe(1)
    expect(upcomingSteps([step({ stepId: "s0" })], r).map((s) => s.id)).toEqual(
      ["s1", "s2"]
    )
  })

  it("has no total and no upcoming list for a branching graph", () => {
    const r = recipe(["agentic", "router", "agentic"], ["branch"])
    expect(hasBranching(r)).toBe(true)
    expect(runProgress([], r).total).toBe(0)
    expect(upcomingSteps([], r)).toEqual([])
  })

  it("treats a straight chain of steps as linear", () => {
    expect(hasBranching(recipe(["agentic", "script"], ["seq"]))).toBe(false)
    expect(hasBranching(undefined)).toBe(false)
  })
})

describe("findNextSteps", () => {
  const step = (output: unknown) =>
    ({ output, status: "completed", kind: "agentic" }) as never
  it("reads the latest step's suggestions and drops incomplete ones", () => {
    const got = findNextSteps([
      step({
        summary: "One open promise.",
        suggestions: [
          {
            title: "Email Sam",
            reason: "Promised on the 18th.",
            prompt: "Draft an email to Sam",
          },
          { title: "", reason: "x", prompt: "y" },
        ],
      }),
      step("saved"),
    ])
    expect(got).toEqual([
      {
        title: "Email Sam",
        reason: "Promised on the 18th.",
        prompt: "Draft an email to Sam",
      },
    ])
  })
  it("is empty for a run without suggestions", () => {
    expect(findNextSteps([step("plain text")])).toEqual([])
  })
})

describe("JSON text and previews", () => {
  const raw = JSON.stringify({
    reasoning: "",
    results: [
      { name: "Pinecone", detail: "$70 a month" },
      { name: "Qdrant", detail: "free tier" },
    ],
  })

  it("lays out a step that answered in JSON text, never raw JSON", () => {
    const md = outputToMarkdown(raw)
    expect(md).not.toContain('{"')
    expect(md).toContain("### Results")
    expect(md).toContain("**Pinecone** — $70 a month")
    // A blank reasoning field says nothing.
    expect(md).not.toMatch(/reasoning/i)
  })

  it("keeps text that only looks like JSON as text", () => {
    expect(outputToMarkdown("{not json")).toBe("{not json")
  })

  it("previews output as one short plain line", () => {
    expect(outputPreview(raw)).toBe(
      "Results: Pinecone — $70 a month · Qdrant — free tier"
    )
    expect(
      outputPreview(
        "## Digest\n\n- **Fixes**: three\n- [the notes](https://x) read"
      )
    ).toBe("Digest: Fixes: three · the notes read")
    const long = outputPreview("word ".repeat(80), 40)
    expect(long.length).toBeLessThanOrEqual(41)
    expect(long.endsWith("…")).toBe(true)
    expect(outputPreview(null)).toBe("")
    // A send step's acknowledgement and JSON cut off before it could be read
    // are not previews: the row falls back to what the step is.
    expect(outputPreview("done")).toBe("")
    // A yes/no answer is a result, not an acknowledgement.
    expect(outputPreview(true)).toBe("true")
    expect(outputPreview('{"Everyone" is invited, the report is below.')).toBe(
      '{"Everyone" is invited, the report is below.'
    )
    expect(outputPreview('{"news":{"queries":[{"query":"ChatGPT mem')).toBe("")
    expect(outputPreview("[Docs](https://example.com) were updated")).toBe(
      "Docs were updated"
    )
    expect(outputPreview('[[{"query":"ChatGPT mem')).toBe("")
    expect(outputPreview("[[Note]] The report was updated")).toBe(
      "[[Note]] The report was updated"
    )
    expect(outputPreview('```json\n{"news":{"queries":[{"query":"Chat')).toBe(
      ""
    )
    // A closed fence does not hide the words after it.
    expect(
      outputPreview('```json\n{"n":4}\n```\nAll four providers replied.')
    ).toBe("All four providers replied.")
  })
})

describe("a step preview's separators", () => {
  it("keeps the values of a structured output apart", () => {
    expect(
      outputPreview({
        city: "Denver",
        note: "first step done",
        items: [1, 2, 3],
      })
    ).toBe("City: Denver · Note: first step done · Items: 1 · 2 · 3")
  })

  it("adds none after punctuation, or around a single line", () => {
    expect(outputPreview("All sent.\nNothing failed!\nBye")).toBe(
      "All sent. Nothing failed! Bye"
    )
    expect(outputPreview("## Digest")).toBe("Digest")
    expect(outputPreview("- one")).toBe("one")
  })

  it("keeps a # that belongs to a heading, and drops closing ones", () => {
    expect(outputPreview("## Learning C#\n\nDay one")).toBe(
      "Learning C#: Day one"
    )
    expect(outputPreview("## Plan ##\n\nDay one")).toBe("Plan: Day one")
  })

  it("never ends on a separator when cut", () => {
    expect(outputPreview("- one two\n- three four", 12)).toBe("one two…")
  })

  it("leaves out a table's rule and keeps math in one piece", () => {
    expect(outputPreview("| A | B |\n|---|:-:|\n| 1 | 2 |")).toBe(
      "| A | B | · | 1 | 2 |"
    )
    expect(outputPreview("Sum\n$$\n1 + 2\n$$")).toBe("Sum · 1 + 2")
  })
})

describe("a run that found nothing", () => {
  const run = (over: Record<string, unknown> = {}) =>
    ({
      id: "run-2",
      createdAt: "2026-10-07T09:00:00Z",
      firstRunCheck: null,
      ...over,
    }) as Parameters<typeof isFirstCompletedRun>[0]
  const earlier = {
    id: "run-1",
    createdAt: "2026-09-30T09:00:00Z",
    status: "completed" as const,
  }
  const self = {
    id: "run-2",
    createdAt: "2026-10-07T09:00:00Z",
    status: "completed" as const,
  }

  it("knows a first completed run from a later one", () => {
    expect(isFirstCompletedRun(run(), undefined)).toBeUndefined()
    expect(isFirstCompletedRun(run(), [self])).toBe(true)
    expect(isFirstCompletedRun(run(), [self, earlier])).toBe(false)
    // An earlier run that never completed doesn't count as having worked.
    expect(
      isFirstCompletedRun(run(), [self, { ...earlier, status: "failed" }])
    ).toBe(true)
    // The check is only ever on the first completed run.
    expect(
      isFirstCompletedRun(
        run({ firstRunCheck: { verdict: "passed", summary: "" } }),
        undefined
      )
    ).toBe(true)
    // A history long enough to be cut off proves nothing about "first".
    const long = Array.from({ length: 50 }, (_, i) => ({
      id: `r${i}`,
      createdAt: `2026-11-${String((i % 28) + 1).padStart(2, "0")}T00:00:00Z`,
      status: "completed" as const,
    }))
    expect(
      isFirstCompletedRun(
        run({ id: "r0", createdAt: "2026-01-01T00:00:00Z" }),
        long
      )
    ).toBe(false)
  })

  it("reads a first empty run, or a failed check, as a fault; a later one as quiet", () => {
    expect(emptyRunTone(run(), true)).toBe("fault")
    expect(emptyRunTone(run(), false)).toBe("quiet")
    // Not known yet: no false alarm.
    expect(emptyRunTone(run(), undefined)).toBe("quiet")
    expect(
      emptyRunTone(
        run({ firstRunCheck: { verdict: "failed", summary: "" } }),
        undefined
      )
    ).toBe("fault")
    expect(
      emptyRunTone(
        run({ firstRunCheck: { verdict: "passed", summary: "" } }),
        true
      )
    ).toBe("fault")
  })

  it("has a plain sentence for a check with no summary", () => {
    const t = (text: string) => text
    expect(
      firstRunCheckSummary({ verdict: "partial", summary: " 1 of 4 " }, t)
    ).toBe("1 of 4")
    expect(firstRunCheckSummary({ verdict: "passed", summary: "" }, t)).toBe(
      "It did what was asked."
    )
    expect(firstRunCheckSummary({ verdict: "partial", summary: "" }, t)).toBe(
      "It missed part of what was asked."
    )
    expect(firstRunCheckSummary({ verdict: "failed", summary: "" }, t)).toBe(
      "It didn't do what was asked."
    )
  })
})

describe("a failed run", () => {
  const t = (text: string, vars?: Record<string, unknown>) =>
    text.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(vars?.[k] ?? ""))
  const DETAIL =
    "output_format: the step's answer did not match its declared output: the answer was not JSON"
  const REASON =
    "Ditto finished the work but couldn't format the result. Run it again."
  const failed = (over: Partial<RecipeStepRun> = {}) =>
    step({
      id: "sr1",
      stepId: "st1",
      name: "Research and compare pricing",
      status: "failed",
      errorMessage: DETAIL,
      ...over,
    })

  it("reads the plain reason and code, and never calls a step step 0", () => {
    const f = runFailure(
      {
        errorMessage: `step 0 (Research and compare pricing) failed: ${DETAIL}`,
        failureCode: "output_format",
        failureReason: REASON,
      },
      [failed()]
    )
    expect(f).toEqual({
      reason: REASON,
      code: "output_format",
      codeStep: false,
      step: { number: 1, name: "Research and compare pricing" },
      // The step is named above it; the detail is what went wrong.
      detail: DETAIL,
    })
    expect(runAgainFixes(f)).toBe(true)
    expect(stoppedAtLine(f, t)).toBe(
      "Stopped at step 1: Research and compare pricing."
    )
  })

  it("offers to run again when no provider could answer", () => {
    expect(runAgainFixes({ code: "no_zero_retention_provider" })).toBe(true)
    expect(runAgainFixes({ code: "app_reconnect_required" })).toBe(false)
  })

  it("takes the reason from the failed step when the run carries none", () => {
    const f = runFailure({ errorMessage: "" }, [
      failed({ failureCode: "output_format", failureReason: REASON }),
    ])
    expect(f.reason).toBe(REASON)
    expect(f.code).toBe("output_format")
    expect(f.detail).toBe(DETAIL)
  })

  it("numbers the step as the editor lists it, whatever the runner called it", () => {
    const linear = {
      ...recipe(["agentic", "agentic"]),
      steps: [
        { id: "st2", position: 5, name: "Write it up", kind: "agentic" },
        { id: "st1", position: 2, name: "Research", kind: "agentic" },
      ],
    } as unknown as Recipe
    // The editor lists steps in position order: st1 first, st2 second.
    const f = runFailure(
      { errorMessage: "step 5 (Write it up) failed: boom" },
      [failed({ stepId: "st2", position: 5, name: "Write it up" })],
      linear
    )
    expect(f.step).toEqual({ number: 2, name: "Write it up" })
    expect(f.detail).toBe("boom")
    // With no workflow loaded, the step run's own place, counted from one.
    expect(
      runFailure({ errorMessage: "" }, [
        failed({ position: 2, name: "Write it up" }),
      ]).step
    ).toEqual({ number: 3, name: "Write it up" })
  })

  it("names the step from the error text when no step run failed", () => {
    const f = runFailure(
      { errorMessage: "step 0 (Find news (weekly)) failed: timed out" },
      []
    )
    expect(f.step).toEqual({ number: 1, name: "Find news (weekly)" })
    expect(f.detail).toBe("timed out")
    expect(f.reason).toBe("")
    expect(runAgainFixes(f)).toBe(false)
  })

  it.each([
    ["step 0 (Step 1) failed: boom", "step 1 (Step 1) failed: boom"],
    ["step 9 (A (b)) failed: x", "step 10 (A (b)) failed: x"],
    [
      "step 0 (Send) failed after approval: x",
      "step 1 (Send) failed after approval: x",
    ],
    [
      'sub-workflow "Digest" child failed: step 1 (Read) failed: x',
      'sub-workflow "Digest" child failed: step 2 (Read) failed: x',
    ],
    // Only the runner's own prefix counts from zero.
    ["step 1 (Read): needs a goal", "step 1 (Read): needs a goal"],
    ["Error: step 0 (Read) failed: x", "Error: step 0 (Read) failed: x"],
    ["", ""],
  ])("numbers the step from one in %j", (stored, shown) => {
    expect(readableRunError(stored)).toBe(shown)
  })

  it("has no step to name for a failure outside any step", () => {
    const f = runFailure({ errorMessage: "context deadline exceeded" }, [])
    expect(f.step).toBeNull()
    expect(f.detail).toBe("context deadline exceeded")
    expect(stoppedAtLine(f, t)).toBe("")
  })

  it("only offers running again as the remedy for a format failure", () => {
    expect(runAgainFixes({ code: "output_format" })).toBe(true)
    expect(runAgainFixes({ code: "" })).toBe(false)
    expect(runAgainFixes({ code: "budget_exceeded" })).toBe(false)
  })

  it("reads the inputs a run was started with", () => {
    expect(
      runInputs({ context: { inputs: { repo: "a/b", days: 7 }, merged: [] } })
    ).toEqual({ repo: "a/b", days: 7 })
    expect(runInputs({ context: { inputs: {} } })).toBeUndefined()
    expect(
      runInputs({ context: { merged: [] }, currentStep: 1 })
    ).toBeUndefined()
    expect(runInputs({ context: undefined })).toBeUndefined()
    expect(runInputs({ context: "inputs" })).toBeUndefined()
  })

  // DITTO-5128: such a run keeps the values as they were sent, for good.
  it("reads the inputs of a run that failed at its first step", () => {
    const failed = { currentStep: 0, frontier: null }
    expect(
      runInputs({ ...failed, context: { city: "Boston", event: { id: 1 } } })
    ).toEqual({ city: "Boston" })
    expect(runInputs({ ...failed, context: { event: {} } })).toBeUndefined()
    expect(
      runInputs({ context: { city: "Boston" }, frontier: ["s2"] })
    ).toBeUndefined()
  })

  it("lists a run's inputs by label, in the workflow's order", () => {
    const param = (name: string, over: Partial<InputParam> = {}) =>
      ({
        name,
        type: "string",
        required: false,
        description: "",
        ...over,
      }) as InputParam
    const params = [
      param("city", { label: "City" }),
      param("urgent", { type: "boolean" }),
      param("notes"),
    ]
    const inputs = {
      old_name: ["a", "b"],
      notes: " ",
      urgent: false,
      city: "Boston",
    }
    const lines = runInputLines({ context: { inputs } }, params, t)
    expect(lines.map((l) => [l.label, l.value])).toEqual([
      ["City", "Boston"],
      ["Urgent", "No"],
      ["Old name", "a, b"],
    ])
    expect(runInputSummary(lines)).toBe(
      "City: Boston · Urgent: No · Old name: a, b"
    )
    // Values not yet sorted into "inputs" may hold things nobody typed.
    expect(
      runInputLines({ context: inputs }, params, t).map((l) => l.name)
    ).toEqual(["city", "urgent"])
  })

  it("keeps a long input to a short line", () => {
    const line = (value: string) => [{ name: "n", label: "Notes", value }]
    expect(runInputSummary(line("one\n\ntwo"))).toBe("Notes: one two")
    expect(runInputSummary(line("x".repeat(500)))).toBe(
      `Notes: ${"x".repeat(120)}…`
    )
    // Not through the middle of an emoji.
    expect(shortenText("ab😀cd", 3)).toBe("ab…")
  })

  describe("reconnectTarget", () => {
    // The backend's stored text, wrapped by the runner (DITTO-1968).
    const stored = (target: string) =>
      `step 1 (Send the digest) failed: app_reconnect_required[${target}]: Gmail didn't allow this. (reference req_abc123)`

    it("opens the Composio app's own panel", () => {
      const f = runFailure(
        {
          errorMessage: stored("composio:gmail:send"),
          failureCode: "app_reconnect_required",
          failureReason: "Gmail didn't allow this.",
        },
        []
      )
      expect(reconnectTarget(f)).toEqual({
        href: "/settings/apps?connect=gmail&connectSource=composio",
        app: "Gmail",
      })
      expect(runAgainFixes(f)).toBe(false)
    })

    it("opens the Google account panel for the native connection", () => {
      const f = runFailure(
        {
          errorMessage: stored("google:gmail:send"),
          failureCode: "app_reconnect_required",
        },
        []
      )
      expect(reconnectTarget(f)).toEqual({
        href: "/settings/apps?connect=google&connectSource=ditto",
        app: "Google",
      })
    })

    it("falls back to Apps & services when the app can't be read", () => {
      expect(
        reconnectTarget({ code: "app_reconnect_required", detail: "boom" })
      ).toEqual({ href: "/settings/apps", app: "" })
      expect(
        reconnectTarget({
          code: "app_reconnect_required",
          detail: "app_reconnect_required[composio:notion:]: x (reference r)",
        })
      ).toEqual({
        href: "/settings/apps?connect=notion&connectSource=composio",
        app: "",
      })
    })

    it("is only offered for a reconnect failure", () => {
      expect(
        reconnectTarget({
          code: "output_format",
          detail: "app_reconnect_required[composio:gmail:send]: x",
        })
      ).toBeUndefined()
      expect(reconnectTarget({ code: "", detail: "" })).toBeUndefined()
    })
  })
})

describe("sortRuns", () => {
  const r = (
    id: string,
    status: RecipeRun["status"],
    at: string,
    started?: string | null
  ) =>
    ({ id, status, createdAt: at, startedAt: started }) as Pick<
      RecipeRun,
      "id" | "status" | "startedAt" | "createdAt"
    >
  const runs = [
    r("a", "completed", "2026-10-01T00:00:00Z"),
    r("b", "failed", "2026-10-03T00:00:00Z"),
    // Queued first but started last: when it started is when it ran.
    r("c", "running", "2026-09-30T00:00:00Z", "2026-10-04T00:00:00Z"),
    r("d", "awaiting_input", "2026-10-02T00:00:00Z"),
  ]
  const ids = (xs: { id: string }[]) => xs.map((x) => x.id)

  it("orders newest first by start time", () => {
    expect(ids(sortRuns(runs, "newest"))).toEqual(["c", "b", "d", "a"])
  })
  it("orders oldest first", () => {
    expect(ids(sortRuns(runs, "oldest"))).toEqual(["a", "d", "b", "c"])
  })
  it("orders by status, then newest first", () => {
    const more = [...runs, r("e", "failed", "2026-10-05T00:00:00Z")]
    expect(ids(sortRuns(more, "status"))).toEqual(["d", "e", "b", "c", "a"])
  })
  it("leaves the list it was given alone", () => {
    const copy = [...runs]
    sortRuns(runs, "newest")
    expect(runs).toEqual(copy)
  })
})

// A decision step can leave a completed run with nothing to show in two ways
// that mean different things: it had no usable answer, or it answered that
// nothing needed doing. Neither is "found nothing".
describe("runDecision", () => {
  const decided = step({
    id: "d",
    kind: "decision",
    name: "Triage",
    output: { worth_acting: false, reason: "duplicate" },
  })
  const failed = step({
    id: "d",
    kind: "decision",
    name: "Triage",
    status: "failed",
    failureCode: "decision_invalid",
    failureReason: "Ditto couldn't get a clear decision from this step.",
  })
  const skipped = step({ id: "f", name: "File it", status: "skipped" })
  const done = (over: Partial<RecipeRun> = {}) =>
    ({ status: "completed", outcome: "empty", ...over }) as RecipeRun

  it("reads the reason the backend recorded", () => {
    expect(
      runDecision(done({ outcomeReason: "decision_unusable" }), [])
    ).toEqual({ outcome: "unusable", step: null, reason: "" })
    expect(
      runDecision(done({ outcomeReason: "decision_no_action" }), [])?.outcome
    ).toBe("no_action")
  })

  it("says why a decision had no usable answer, from its step", () => {
    expect(runDecision(done(), [step({}), failed, skipped])).toEqual({
      outcome: "unusable",
      step: failed,
      reason: "Ditto couldn't get a clear decision from this step.",
    })
  })

  it("reads a decision that ran last as having decided nothing needed doing", () => {
    expect(runDecision(done(), [step({}), decided, skipped])).toMatchObject({
      outcome: "no_action",
      step: decided,
    })
  })

  it("leaves a run alone when its decision chose a path that ran", () => {
    expect(
      runDecision(done({ outcome: "ok" }), [
        decided,
        step({ id: "f", output: "filed" }),
      ])
    ).toBeNull()
    // An empty run whose last step was not the decision found nothing.
    expect(
      runDecision(done(), [decided, step({ id: "f", output: "" })])
    ).toBeNull()
    // A failed decision on one path doesn't explain another path's result.
    expect(
      runDecision(done({ outcome: "ok" }), [
        failed,
        step({ id: "f", output: "the digest" }),
      ])
    ).toBeNull()
  })

  it("says nothing about a run that has not completed", () => {
    expect(
      runDecision(
        { status: "failed", outcome: null, outcomeReason: "decision_unusable" },
        [failed]
      )
    ).toBeNull()
  })

  it("makes running it again the remedy for no usable decision", () => {
    expect(runAgainFixes({ code: "decision_invalid" })).toBe(true)
  })

  it("passes over a decision that took a branch when picking the result", () => {
    expect(
      selectFinalOutput([
        step({ id: "a", output: "the report" }),
        step({
          id: "d",
          kind: "decision",
          output: { ok: true },
          edgeTaken: "e1",
        }),
        step({ id: "f", status: "skipped" }),
      ])?.id
    ).toBe("a")
  })
})
