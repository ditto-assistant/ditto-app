import { describe, expect, it } from "vitest"
import type { RecipeRehearsal } from "@/api/recipeRehearsals"
import type { OutlineBlock } from "@/api/recipes"
import { blockResult, outlineForRun, runAsTried } from "./outlineResults"

const block = (over: Partial<OutlineBlock>): OutlineBlock => ({
  id: "b",
  kind: "get",
  parts: [],
  detail: "",
  step: "",
  stepNo: 0,
  field: "",
  children: [],
  ...over,
})

type Tried = Pick<RecipeRehearsal, "steps" | "held">
const step = (
  name: string,
  over: Partial<Tried["steps"][number]> = {}
): Tried["steps"][number] => ({
  name,
  status: "completed",
  outputPreview: "",
  error: "",
  failureReason: "",
  facts: [],
  ...over,
})

const names = ["Check your calendar", "Write the agenda", "Send it to you"]
const tried: Tried = {
  steps: [
    step(names[0], {
      facts: [
        { key: "events", text: "3 found" },
        { key: "mail", text: "Nothing found" },
      ],
    }),
    step(names[1], {
      facts: [
        { key: "", text: "You have three meetings today." },
        { key: "alert", text: "No" },
      ],
    }),
    step(names[2]),
  ],
  held: [{ step: names[2], tool: "notify_me", effect: "", note: "" }],
}

describe("blockResult", () => {
  it("puts each fetch's count on its own block", () => {
    expect(
      blockResult(block({ stepNo: 1, field: "events" }), tried, names)
    ).toEqual({ tone: "found", text: "3 found" })
    expect(
      blockResult(block({ stepNo: 1, field: "mail" }), tried, names)
    ).toEqual({ tone: "empty", text: "Nothing found" })
  })

  it("reads an answer, or a watch's yes or no, off the thinking step", () => {
    expect(
      blockResult(block({ kind: "think", stepNo: 2 }), tried, names)?.text
    ).toBe("You have three meetings today.")
    expect(
      blockResult(
        block({ kind: "decide", stepNo: 2, field: "alert" }),
        tried,
        names
      )?.text
    ).toBe("No")
  })

  it("says a send was held back, and nothing for one that was not", () => {
    expect(blockResult(block({ kind: "do", stepNo: 3 }), tried, names)).toEqual(
      { tone: "held", text: "" }
    )
    expect(
      blockResult(
        block({ kind: "do", stepNo: 3 }),
        { ...tried, held: [] },
        names
      )
    ).toBeUndefined()
  })

  it("says when a step failed or was skipped", () => {
    const broke: Tried = {
      steps: [
        step(names[0], {
          status: "failed",
          failureReason: "Google Calendar isn't connected.",
        }),
        step(names[1], { status: "skipped" }),
      ],
      held: [],
    }
    expect(
      blockResult(block({ stepNo: 1, field: "events" }), broke, names)
    ).toEqual({ tone: "failed", text: "Google Calendar isn't connected." })
    expect(blockResult(block({ stepNo: 2 }), broke, names)?.tone).toBe(
      "skipped"
    )
  })

  it("gives two steps with one name each their own result", () => {
    const twice = ["Look up", "Look up"]
    const both: Tried = {
      steps: [
        step("Look up", { facts: [{ key: "a", text: "1 found" }] }),
        step("Look up", { facts: [{ key: "a", text: "5 found" }] }),
      ],
      held: [],
    }
    const second = block({ kind: "get", stepNo: 2, field: "a" })
    expect(blockResult(second, both, twice)?.text).toBe("5 found")
    // Held and waiting come by name alone, so neither is pinned on one of
    // two steps that share it.
    const send = block({ kind: "do", stepNo: 2 })
    expect(
      blockResult(
        send,
        {
          ...both,
          held: [{ step: "Look up", tool: "send_email" }] as Tried["held"],
        },
        twice
      )
    ).toBeUndefined()
    expect(
      blockResult(send, { ...both, real: true, waiting: ["Look up"] }, twice)
        ?.tone
    ).toBe("done")
    // Only one of the two reported: no telling which, so nothing is said.
    expect(
      blockResult(second, { steps: [both.steps[0]], held: [] }, twice)
    ).toBeUndefined()
  })

  it("says nothing when the try has nothing certain for the block", () => {
    // Not a step of its own (an "only if").
    expect(blockResult(block({ kind: "when" }), tried, names)).toBeUndefined()
    // A field the step did not return a fact for.
    expect(
      blockResult(block({ stepNo: 1, field: "notes" }), tried, names)
    ).toBeUndefined()
    // A step the try never reached, or one renamed since.
    expect(blockResult(block({ stepNo: 3 }), tried, ["a", "b"])).toBeUndefined()
    expect(
      blockResult(block({ stepNo: 1, field: "events" }), tried, ["Renamed"])
    ).toBeUndefined()
  })
})

describe("a real run on the outline", () => {
  const run = runAsTried([
    {
      name: names[0],
      status: "completed",
      facts: [{ key: "events", text: "4 found" }],
    },
    { name: names[1], status: "running" },
    { name: names[2], status: "awaiting_approval" },
  ])

  it("shows what finished, and nothing for what is still running", () => {
    expect(
      blockResult(block({ stepNo: 1, field: "events" }), run, names)
    ).toEqual({ tone: "found", text: "4 found" })
    expect(
      blockResult(block({ kind: "think", stepNo: 2 }), run, names)
    ).toBeUndefined()
  })

  it("says a send is waiting for an OK, and done once it has run", () => {
    expect(
      blockResult(block({ kind: "do", stepNo: 3 }), run, names)?.tone
    ).toBe("waiting")
    const finished = runAsTried([{ name: names[2], status: "completed" }])
    expect(
      blockResult(block({ kind: "do", stepNo: 3 }), finished, names)?.tone
    ).toBe("done")
  })
})

describe("the outline that stands for a run", () => {
  const blocks = [block({ id: "get1", stepNo: 1 })]
  const recipe = (updatedAt: string) => ({
    plan: { outline: blocks },
    steps: [{ name: "Gather" }, { name: "Write" }],
    updatedAt,
  })
  const run = { createdAt: "2026-10-05T09:00:00Z", startedAt: null }
  type Workflow = Parameters<typeof outlineForRun>[0]

  it("is the workflow's while it has not been saved since the run began", () => {
    expect(
      outlineForRun(recipe("2026-10-04T09:00:00Z") as Workflow, run, [
        { name: "Gather" },
      ])
    ).toBe(blocks)
  })

  it("is not shown once the workflow was saved after the run", () => {
    expect(
      outlineForRun(recipe("2026-10-05T10:00:00Z") as Workflow, run, [
        { name: "Gather" },
      ])
    ).toBeUndefined()
  })

  it("is not shown when the run ran a step the workflow no longer has", () => {
    expect(
      outlineForRun(recipe("2026-10-04T09:00:00Z") as Workflow, run, [
        { name: "Fetch" },
      ])
    ).toBeUndefined()
  })

  it("is not shown for a workflow with no plan", () => {
    expect(
      outlineForRun(
        { ...recipe("2026-10-04T09:00:00Z"), plan: null } as Workflow,
        run,
        []
      )
    ).toBeUndefined()
  })
})
