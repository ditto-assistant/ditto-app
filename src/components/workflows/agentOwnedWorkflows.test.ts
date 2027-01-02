import { describe, expect, it } from "vitest"
import type { Automation } from "@/api/automations"
import type { Recipe } from "@/api/recipes"
import { buildAgentOwnedWorkflows } from "./agentOwnedWorkflows"
import {
  isWorkflowOwnedByAgent,
  resolveWorkflowOwnerAgentId,
} from "./workflowOwner"

const identityT = (key: string, vars?: Record<string, string | number>) =>
  vars
    ? key.replace(/\{\{(\w+)\}\}/g, (_, name: string) =>
        String(vars[name] ?? "")
      )
    : key

function makeRecipe(overrides: Partial<Recipe> = {}): Recipe {
  return {
    id: "rec-1",
    userId: "user-1",
    name: "Weekly digest",
    description: "",
    enabled: true,
    status: "active",
    createdAt: "2026-12-01T10:00:00Z",
    updatedAt: "2026-12-07T10:00:00Z",
    steps: [],
    edges: [],
    inputSchema: [],
    lastRunAt: "2026-12-07T09:00:00Z",
    lastRunStatus: "completed",
    lastRunOutcome: "ok",
    pendingActionsCount: 0,
    issues: [],
    ...overrides,
  }
}

function makeAutomation(overrides: Partial<Automation> = {}): Automation {
  return {
    id: "auto-1",
    userId: "user-1",
    kgId: "",
    name: "Weekly digest",
    description: "",
    enabled: true,
    status: "active",
    triggerType: "cron",
    cronExpr: "0 9 * * *",
    timezone: "UTC",
    runAt: null,
    nextRunAt: "2026-12-08T09:00:00Z",
    lastRunAt: "2026-12-07T09:00:00Z",
    lastRunStatus: "completed",
    attention: "",
    attentionDetail: "",
    failingSince: null,
    executionMode: "recipe",
    goal: "",
    script: "",
    model: "",
    recipeId: "rec-1",
    allowedTools: [],
    autoApproveTools: [],
    maxCostMillicents: 0,
    timeoutSeconds: 180,
    maxToolCalls: 64,
    maxTurns: 8,
    budgetMillicents: 0,
    spentMillicents: 0,
    maxRuns: 0,
    runCount: 1,
    consecutiveFailures: 0,
    disableOnFailureCount: 0,
    startAt: null,
    expiresAt: null,
    concurrencyPolicy: "skip",
    createdAt: "2026-12-01T10:00:00Z",
    updatedAt: "2026-12-07T10:05:00Z",
    ...overrides,
  }
}

describe("resolveWorkflowOwnerAgentId", () => {
  it("prefers explicit owner.agentId over author.agentId", () => {
    expect(
      resolveWorkflowOwnerAgentId({
        owner: { agentUserId: "u1", agentId: "agent-owner" },
        author: { kind: "agent", agentUserId: "u1", agentId: "agent-author" },
      })
    ).toBe("agent-owner")
  })

  it("falls back to legacy author.agentId when owner is unset", () => {
    expect(
      resolveWorkflowOwnerAgentId({
        owner: null,
        author: { kind: "agent", agentUserId: "u1", agentId: "agent-author" },
      })
    ).toBe("agent-author")
  })

  it("ignores author.agentId when author.kind is user and falls back to main", () => {
    expect(
      resolveWorkflowOwnerAgentId({
        owner: undefined,
        author: { kind: "user", agentUserId: "", agentId: "stale-id" },
      })
    ).toBe("main")
  })

  it("falls back to main when both owner and author are absent", () => {
    expect(resolveWorkflowOwnerAgentId({})).toBe("main")
  })
})

describe("isWorkflowOwnedByAgent", () => {
  it("excludes draft workflows even when owned by the agent", () => {
    const draft = makeRecipe({
      status: "draft",
      owner: { agentUserId: "u1", agentId: "agent-research" },
    })
    expect(isWorkflowOwnedByAgent(draft, { agentId: "agent-research" })).toBe(
      false
    )
  })

  it("matches space-scoped main agent ids against main fallbacks", () => {
    const fallbackMain = makeRecipe({ owner: null, author: null })
    const spaceMain = makeRecipe({
      owner: { agentUserId: "u1", agentId: "main:app_space_u1" },
    })
    expect(
      isWorkflowOwnedByAgent(fallbackMain, {
        agentId: "main:app_space_u1",
        isMain: true,
      })
    ).toBe(true)
    expect(
      isWorkflowOwnedByAgent(spaceMain, {
        agentId: "main",
        isMain: true,
      })
    ).toBe(true)
    expect(
      isWorkflowOwnedByAgent(fallbackMain, {
        agentId: "agent-research",
      })
    ).toBe(false)
  })
})

describe("buildAgentOwnedWorkflows", () => {
  it("joins linked schedule metadata and prefers recipe run state over dispatch trigger status", () => {
    const recipe = makeRecipe({
      id: "rec-triage",
      name: "Inbox triage",
      owner: { agentUserId: "u1", agentId: "agent-comms" },
      lastRunStatus: "awaiting_approval",
      lastRunAt: "2026-12-07T14:30:00Z",
      pendingActionsCount: 2,
    })
    const schedule = makeAutomation({
      id: "auto-triage",
      name: "Inbox triage",
      recipeId: "rec-triage",
      enabled: true,
      cronExpr: "0 9 * * *",
      timezone: "UTC",
      // Trigger dispatch completed in 25ms, but the recipe run is parked.
      lastRunStatus: "completed",
    })
    const otherRecipe = makeRecipe({
      id: "rec-other",
      name: "Unrelated workflow",
      owner: { agentUserId: "u1", agentId: "agent-other" },
    })

    const items = buildAgentOwnedWorkflows({
      agentId: "agent-comms",
      recipes: [recipe, otherRecipe],
      automations: [schedule],
      mainAutomations: [schedule],
      t: identityT,
    })

    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      id: "rec-triage",
      name: "Inbox triage",
      stateLabel: "Active",
      stateTone: "active",
      scheduleLabel: "Daily at 9:00 AM (UTC)",
      needsApproval: true,
      target: { automationId: "auto-triage" },
      href: "/settings/workflows?a=auto-triage",
    })
    expect(items[0].runState.status).toBe("awaiting_approval")
  })

  it("formats standalone, paused, completed, event, and empty-outcome workflows", () => {
    const standalone = makeRecipe({
      id: "rec-manual",
      name: "Manual check",
      enabled: true,
      owner: { agentUserId: "u1", agentId: "agent-ops" },
      lastRunStatus: "completed",
      lastRunOutcome: "empty",
      updatedAt: "2026-12-07T08:00:00Z",
    })
    const pausedRecipe = makeRecipe({
      id: "rec-paused",
      name: "Event watcher",
      owner: { agentUserId: "u1", agentId: "agent-ops" },
      lastRunStatus: "failed",
      updatedAt: "2026-12-07T11:00:00Z",
    })
    const pausedAuto = makeAutomation({
      id: "auto-paused",
      name: "Event watcher",
      recipeId: "rec-paused",
      enabled: false,
      triggerType: "event",
      updatedAt: "2026-12-07T11:00:00Z",
    })
    const completedRecipe = makeRecipe({
      id: "rec-done",
      name: "Bounded sweep",
      owner: { agentUserId: "u1", agentId: "agent-ops" },
      lastRunStatus: null,
      lastRunAt: null,
      updatedAt: "2026-12-07T12:00:00Z",
    })
    const completedAuto = makeAutomation({
      id: "auto-done",
      name: "Bounded sweep",
      recipeId: "rec-done",
      enabled: false,
      status: "completed_by_limit",
      triggerType: "once",
      runAt: null,
      lastRunStatus: "",
      lastRunAt: null,
      updatedAt: "2026-12-07T12:00:00Z",
    })

    const items = buildAgentOwnedWorkflows({
      agentId: "agent-ops",
      recipes: [standalone, pausedRecipe, completedRecipe],
      automations: [pausedAuto, completedAuto],
      mainAutomations: [pausedAuto, completedAuto],
      t: identityT,
    })

    expect(items.map((item) => item.id)).toEqual([
      "rec-done",
      "rec-paused",
      "rec-manual",
    ])
    expect(items[0]).toMatchObject({
      stateLabel: "Completed",
      stateTone: "completed",
      scheduleLabel: "Once",
    })
    expect(items[0].runState.status).toBe("")
    expect(items[1]).toMatchObject({
      stateLabel: "Paused",
      stateTone: "paused",
      scheduleLabel: "When an event arrives",
    })
    expect(items[1].runState.status).toBe("failed")
    expect(items[2]).toMatchObject({
      stateLabel: "Active",
      stateTone: "active",
      scheduleLabel: "Runs on demand",
      foundNothing: true,
      target: { recipeId: "rec-manual" },
      href: "/settings/workflows?r=rec-manual",
    })
  })

  it("renders neutral placeholders instead of Active / Runs on demand when main automations have not loaded", () => {
    const recipe = makeRecipe({
      id: "rec-unknown-schedule",
      name: "Scheduled digest",
      enabled: true,
      owner: { agentUserId: "u1", agentId: "agent-ops" },
    })

    const items = buildAgentOwnedWorkflows({
      agentId: "agent-ops",
      recipes: [recipe],
      automations: [],
      mainAutomations: undefined,
      t: identityT,
    })

    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      stateLabel: "Status unavailable",
      stateTone: "disabled",
      scheduleLabel: "Schedule unavailable",
    })
  })
})
