import { describe, expect, it } from "vitest"
import { parseRecipeApprovalProposal } from "./recipeApprovalCardProtocol"

/**
 * Incremental edits in chat. Two separate flows land on this card:
 *
 *  1. The user edits a workflow that is already SAVED. update_workflow returns a
 *     recipe_update_proposal carrying the target recipeId, and Apply PATCHes it
 *     instead of creating a second workflow.
 *  2. The user asks for a change to a proposal they have NOT applied yet. The
 *     model re-proposes and names the earlier card in `supersedes`, so that card
 *     stops offering Apply — otherwise the thread holds two buttons that each
 *     create a separate workflow.
 *
 * Both hinge on the parser keeping the new fields, so pin them here.
 */

const baseSpec = {
  name: "Morning digest",
  steps: [
    { key: "gather", name: "Gather", kind: "script", script: "return 1" },
    { key: "write", name: "Write", kind: "agentic", goal: "summarize" },
  ],
  edges: [{ from: "gather", to: "write", kind: "seq", ordinal: 0 }],
}

describe("recipe update proposals", () => {
  it("parses an update proposal and keeps the target workflow id", () => {
    const parsed = parseRecipeApprovalProposal({
      kind: "recipe_update_proposal",
      status: "awaiting_confirmation",
      spec: baseSpec,
      recipeId: "wf-123",
    })
    expect(parsed).not.toBeNull()
    expect(parsed!.kind).toBe("recipe_update_proposal")
    // Without this the card would POST and create a duplicate instead of
    // editing the workflow the user asked about.
    expect(parsed!.recipeId).toBe("wf-123")
  })

  it("keeps the full replacement spec on an update", () => {
    const parsed = parseRecipeApprovalProposal({
      kind: "recipe_update_proposal",
      status: "awaiting_confirmation",
      spec: baseSpec,
      recipeId: "wf-123",
    })
    // An update is a full replace, so anything dropped here is deleted from the
    // user's workflow on Apply.
    expect(parsed!.spec.steps).toHaveLength(2)
    expect(parsed!.spec.edges).toHaveLength(1)
    expect(parsed!.spec.edges[0]).toMatchObject({
      from: "gather",
      to: "write",
      kind: "seq",
    })
  })

  it("carries the supersedes pointer on a revised proposal", () => {
    const parsed = parseRecipeApprovalProposal({
      kind: "recipe_proposal",
      status: "awaiting_confirmation",
      spec: baseSpec,
      supersedes: "call_earlier",
    })
    expect(parsed).not.toBeNull()
    expect(parsed!.supersedes).toBe("call_earlier")
  })

  it("still parses a plain create proposal with neither field", () => {
    // Cards already sitting in chat history predate both fields and must keep
    // rendering exactly as before.
    const parsed = parseRecipeApprovalProposal({
      kind: "recipe_proposal",
      status: "awaiting_confirmation",
      spec: baseSpec,
    })
    expect(parsed).not.toBeNull()
    expect(parsed!.recipeId ?? "").toBe("")
    expect(parsed!.supersedes ?? "").toBe("")
  })

  it("rejects an unrelated proposal kind", () => {
    expect(
      parseRecipeApprovalProposal({
        kind: "recipe_run_proposal",
        status: "awaiting_confirmation",
        spec: baseSpec,
      })
    ).toBeNull()
  })
})

describe("scheduling as a workflow property", () => {
  const scheduled = {
    kind: "recipe_update_proposal" as const,
    status: "awaiting_confirmation",
    spec: baseSpec,
    recipeId: "wf-123",
    automationId: "auto-9",
  }

  it("keeps the existing schedule when an edit does not mention it", () => {
    // The safety property: editing steps must never silently unschedule a
    // workflow that runs every morning.
    const parsed = parseRecipeApprovalProposal({
      ...scheduled,
      scheduleAction: "",
      schedule: { runMode: "cron", cronExpr: "0 9 * * *", summary: "Runs 9am" },
    })
    expect(parsed!.scheduleAction ?? "").toBe("")
    // The backend still reports the current schedule so the card can say so.
    expect(parsed!.schedule?.summary).toBe("Runs 9am")
    expect(parsed!.automationId).toBe("auto-9")
  })

  it("carries a schedule change", () => {
    const parsed = parseRecipeApprovalProposal({
      ...scheduled,
      scheduleAction: "set",
      schedule: { runMode: "cron", cronExpr: "0 7 * * 1", summary: "Runs Mon" },
    })
    expect(parsed!.scheduleAction).toBe("set")
    expect(parsed!.schedule?.cronExpr).toBe("0 7 * * 1")
  })

  it("carries an unschedule with no schedule attached", () => {
    const parsed = parseRecipeApprovalProposal({
      ...scheduled,
      scheduleAction: "clear",
    })
    expect(parsed!.scheduleAction).toBe("clear")
    expect(parsed!.schedule ?? null).toBeNull()
    // The backing row still has to be identifiable so Apply can delete it.
    expect(parsed!.automationId).toBe("auto-9")
  })

  it("parses a create proposal that carries no schedule fields", () => {
    const parsed = parseRecipeApprovalProposal({
      kind: "recipe_proposal",
      status: "awaiting_confirmation",
      spec: baseSpec,
    })
    expect(parsed).not.toBeNull()
    expect(parsed!.scheduleAction ?? "").toBe("")
    expect(parsed!.automationId ?? "").toBe("")
  })
})
