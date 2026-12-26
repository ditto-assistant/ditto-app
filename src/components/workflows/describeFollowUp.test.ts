import { describe, expect, it } from "vitest"
import type {
  RecipeSynthesis,
  RecipeWriteSpec,
  WorkflowBrief,
} from "@/api/recipes"
import {
  autoApproveFor,
  briefOutcome,
  currentForChange,
  identityFor,
  outcomeOf,
  planSteps,
  specHasContent,
} from "./describeFollowUp"

const spec = (steps: RecipeWriteSpec["steps"]): RecipeWriteSpec => ({
  name: "Weekly recap",
  status: "active",
  steps,
  edges: [],
  inputSchema: [],
})

const reply = (over: Partial<RecipeSynthesis>): RecipeSynthesis => ({
  name: "",
  description: "",
  steps: [],
  edges: [],
  inputSchema: [],
  issues: [],
  model: "",
  attempts: 1,
  ok: false,
  unmet: [],
  question: "",
  assembled: false,
  review: null,
  repaired: false,
  chargedCredits: 0,
  outline: [],
  ...over,
})

describe("specHasContent", () => {
  it("is false for the blank first step of a new workflow", () => {
    expect(specHasContent(null)).toBe(false)
    expect(
      specHasContent(spec([{ name: "Step 1", kind: "agentic", goal: " " }]))
    ).toBe(false)
  })

  it("is true once a step says what to do", () => {
    expect(
      specHasContent(spec([{ name: "Step 1", kind: "agentic", goal: "Recap" }]))
    ).toBe(true)
    expect(
      specHasContent(
        spec([{ name: "Step 1", kind: "script", script: "return 1" }])
      )
    ).toBe(true)
  })
})

describe("currentForChange", () => {
  it("sends the workflow without ids or models, keyed so a kept step is found again", () => {
    const { current, identity } = currentForChange(
      spec([
        {
          id: "step-a",
          name: "Gather",
          kind: "agentic",
          goal: "Gather notes",
          outputKey: "notes",
          model: "anthropic/claude-sonnet-5.5",
          autoApproveTools: ["send_email"],
        },
        { name: "Write", kind: "agentic", goal: "Write it up" },
      ])
    )
    expect(current).toEqual({
      name: "Weekly recap",
      description: "",
      steps: [
        {
          name: "Gather",
          kind: "agentic",
          goal: "Gather notes",
          outputKey: "notes",
          autoApproveTools: ["send_email"],
          key: "notes",
        },
        { name: "Write", kind: "agentic", goal: "Write it up", key: "step2" },
      ],
      edges: [],
      inputSchema: [],
    })
    expect(identity.get("notes")).toEqual({
      id: "step-a",
      model: "anthropic/claude-sonnet-5.5",
      autoApproveTools: ["send_email"],
      limits: {
        timeoutSeconds: undefined,
        maxToolCalls: undefined,
        maxTurns: undefined,
        budgetMillicents: undefined,
      },
    })
  })

  it("never gives a step without a key the key another step has", () => {
    const { current, identity } = currentForChange(
      spec([
        {
          id: "step-a",
          name: "Send",
          kind: "agentic",
          goal: "s",
          key: "step2",
        },
        { id: "step-b", name: "Write", kind: "agentic", goal: "w" },
      ])
    )
    const keys = (current as { steps: { key: string }[] }).steps.map(
      (s) => s.key
    )
    expect(keys).toEqual(["step2", "step2_"])
    expect(identity.get("step2")?.id).toBe("step-a")
    expect(identity.get("step2_")?.id).toBe("step-b")
  })

  it("gives a kept step its identity back and a new step none", () => {
    const { identity } = currentForChange(
      spec([
        {
          id: "step-a",
          name: "Gather",
          kind: "agentic",
          goal: "g",
          outputKey: "notes",
        },
      ])
    )
    const kept = reply({}).steps
    expect(kept).toEqual([])
    expect(
      identityFor(
        { key: "notes" } as RecipeSynthesis["steps"][number],
        identity
      ).id
    ).toBe("step-a")
    expect(
      identityFor(
        { key: "added" } as RecipeSynthesis["steps"][number],
        identity
      )
    ).toEqual({})
  })
})

describe("outcomeOf", () => {
  const step = { key: "a" } as RecipeSynthesis["steps"][number]
  it("reads a reply with steps as a draft, even with a stand-in", () => {
    expect(
      outcomeOf(
        reply({
          steps: [step],
          unmet: [
            {
              need: "text you",
              kind: "not_possible",
              app: "",
              appSlug: "",
              appProvider: "",
              instead: "alerts you",
            },
          ],
        })
      )
    ).toBe("drafted")
  })
  it("reads no steps plus a question as a question", () => {
    expect(outcomeOf(reply({ question: "What should I track?" }))).toBe(
      "question"
    )
  })
  it("reads no steps plus unmet needs as declined", () => {
    expect(
      outcomeOf(
        reply({
          unmet: [
            {
              need: "read your email",
              kind: "connect_app",
              app: "Gmail",
              appSlug: "gmail",
              appProvider: "composio",
              instead: "",
            },
          ],
        })
      )
    ).toBe("declined")
  })
  it("reads nothing at all as empty", () => {
    expect(outcomeOf(reply({}))).toBe("empty")
  })
})

const brief = (over: Partial<WorkflowBrief>): WorkflowBrief => ({
  outcome: "build",
  name: "",
  task: "",
  gatherName: "",
  reasonName: "",
  deliverName: "",
  delivery: "",
  window: "",
  cron: "",
  unmet: [],
  question: "",
  outline: [],
  ...over,
})

describe("a plan", () => {
  it("lists only the steps it names", () => {
    expect(
      planSteps(
        brief({
          gatherName: "Check your calendar",
          reasonName: " ",
          deliverName: "Send it to you",
        })
      )
    ).toEqual(["Check your calendar", "Send it to you"])
  })
  it("reads a question, a refusal and a go-ahead", () => {
    expect(
      briefOutcome(brief({ outcome: "ask", question: "What should I track?" }))
    ).toBe("question")
    expect(
      briefOutcome(
        brief({
          outcome: "decline",
          unmet: [
            {
              need: "read your email",
              kind: "connect_app",
              app: "Gmail",
              appSlug: "gmail",
              appProvider: "composio",
              instead: "",
            },
          ],
        })
      )
    ).toBe("declined")
    expect(briefOutcome(brief({}))).toBe("drafted")
  })
  it("carries on when a question or refusal has nothing to show", () => {
    expect(briefOutcome(brief({ outcome: "ask", question: "" }))).toBe(
      "drafted"
    )
    expect(briefOutcome(brief({ outcome: "decline", unmet: [] }))).toBe(
      "drafted"
    )
  })
})

describe("a redrafted step's pre-authorized tools", () => {
  it("keeps the ones a kept step had, even when the draft lists none", () => {
    expect(autoApproveFor([], { autoApproveTools: ["send_email"] })).toEqual([
      "send_email",
    ])
  })
  it("adds the ones the draft says a kept step now needs", () => {
    expect(
      autoApproveFor(["send_email", "read_links"], {
        autoApproveTools: ["send_email"],
      })
    ).toEqual(["send_email", "read_links"])
  })
  it("is the draft's own list for a new step", () => {
    expect(autoApproveFor(["read_links"], {})).toEqual(["read_links"])
    expect(autoApproveFor(["read_links"], undefined)).toEqual(["read_links"])
  })
})
