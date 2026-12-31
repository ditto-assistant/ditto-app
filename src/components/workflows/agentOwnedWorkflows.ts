import type { Automation } from "@/api/automations"
import type { DecisionOutcome, Recipe } from "@/api/recipes"
import { fmtShortDateTime } from "@/components/automations/automationsShared"
import { formatCron } from "@/components/automations/cronFormat"
import { msg, type TranslateFn } from "@/i18n"
import { isMainAgentID } from "@/lib/mainAgentIdentity"
import { recipeSchedules } from "./recipeSchedules"
import { isCompletedByLimit, isOneTimeDone } from "./runBudget"
import { attentionFor } from "./workflowAttention"
import type { WorkflowTarget } from "./workflowNavigation"
import {
  lastRunDecision,
  lastRunFoundNothing,
  needsApproval,
  runStateForAutomation,
  runStateForRecipe,
  type WorkflowRunState,
} from "./workflowRunState"

export type AgentWorkflowStateTone =
  | "active"
  | "paused"
  | "completed"
  | "warning"
  | "critical"
  | "disabled"

export interface AgentOwnedWorkflowItem {
  id: string
  name: string
  stateLabel: string
  stateTone: AgentWorkflowStateTone
  scheduleLabel: string
  runState: WorkflowRunState
  foundNothing: boolean
  // What the last run's decision step did, when that is why it shows nothing.
  decision: DecisionOutcome | null
  needsApproval: boolean
  target: WorkflowTarget
  href: string
  updatedAt: string
}

/**
 * Resolve the effective owning agent ID for a workflow recipe using the
 * existing list payload, matching backend `Recipe.EffectiveOwner()` and
 * `workflows_status.go` fallback rules:
 * 1. Explicit `recipe.owner.agentId` when set.
 * 2. Legacy `recipe.author.agentId` when authored by an agent (`kind === "agent"`
 *    or omitted on older/minimal payloads).
 * 3. `"main"` (the active space's Main agent) when neither is present.
 */
export function resolveWorkflowOwnerAgentId(
  recipe: Pick<Recipe, "owner" | "author">
): string {
  const explicitOwner = recipe.owner?.agentId?.trim()
  if (explicitOwner) return explicitOwner
  const authorKind = recipe.author?.kind?.trim()
  if (!authorKind || authorKind === "agent") {
    const authorAgentId = recipe.author?.agentId?.trim()
    if (authorAgentId) return authorAgentId
  }
  return "main"
}

/**
 * Reports whether a workflow belongs to the given agent in the active space.
 * Drafts are excluded. Main agent targets match both `"main"` and space-scoped
 * `"main:<kgID>"` owners (including workflows that fall back to Main).
 */
export function isWorkflowOwnedByAgent(
  recipe: Pick<Recipe, "status" | "owner" | "author">,
  target: { agentId: string; isMain?: boolean }
): boolean {
  if (recipe.status === "draft") return false
  const targetId = target.agentId.trim()
  if (!targetId) return false
  const ownerId = resolveWorkflowOwnerAgentId(recipe)
  if (target.isMain || isMainAgentID(targetId)) {
    return ownerId === targetId || isMainAgentID(ownerId)
  }
  return ownerId === targetId
}

function parseTimeMs(value: string | undefined): number {
  if (!value) return 0
  const parsed = Date.parse(value)
  return Number.isNaN(parsed) ? 0 : parsed
}

type PrimaryScheduleResult =
  | { known: false; schedule?: undefined }
  | { known: true; schedule?: Automation }

function primaryScheduleForRecipe(
  recipeId: string,
  mainAutomations: readonly Automation[] | undefined,
  activeAutomations: readonly Automation[] | undefined
): PrimaryScheduleResult {
  const linked = recipeSchedules(recipeId, mainAutomations, activeAutomations)
  if (linked === undefined) return { known: false }
  if (linked.length === 0) return { known: true, schedule: undefined }
  const live = linked.filter((item) => item.status !== "draft")
  if (live.length === 0) return { known: true, schedule: undefined }
  return {
    known: true,
    schedule: [...live].sort((a, b) => {
      const enabledDiff = Number(b.enabled) - Number(a.enabled)
      if (enabledDiff !== 0) return enabledDiff
      const activeDiff =
        Number(b.status === "active") - Number(a.status === "active")
      if (activeDiff !== 0) return activeDiff
      return parseTimeMs(b.updatedAt) - parseTimeMs(a.updatedAt)
    })[0],
  }
}

function formatScheduleText(
  recipe: Recipe,
  scheduleResult: PrimaryScheduleResult,
  t: TranslateFn
): string {
  if (!scheduleResult.known) {
    return t(msg("Schedule unavailable"))
  }
  const schedule = scheduleResult.schedule
  if (!schedule) {
    return recipe.runsInChat ? t(msg("Runs in chat")) : t(msg("Runs on demand"))
  }
  if (schedule.triggerType === "event") {
    return t(msg("When an event arrives"))
  }
  if (schedule.triggerType === "once") {
    return schedule.runAt
      ? t(msg("Once at {{time}}"), { time: fmtShortDateTime(schedule.runAt) })
      : t(msg("Once"))
  }
  return formatCron(schedule.cronExpr, schedule.timezone) || t(msg("Scheduled"))
}

function resolveWorkflowState(
  recipe: Recipe,
  scheduleResult: PrimaryScheduleResult,
  t: TranslateFn
): { label: string; tone: AgentWorkflowStateTone } {
  if (!scheduleResult.known) {
    return !recipe.enabled
      ? { label: t(msg("Disabled")), tone: "disabled" }
      : { label: t(msg("Status unavailable")), tone: "disabled" }
  }
  const schedule = scheduleResult.schedule
  if (schedule) {
    if (isCompletedByLimit(schedule)) {
      return { label: t(msg("Completed")), tone: "completed" }
    }
    const attention = attentionFor(schedule)
    if (attention) {
      return { label: t(attention.chip), tone: attention.tone }
    }
    if (isOneTimeDone(schedule)) {
      return { label: t(msg("Finished")), tone: "completed" }
    }
    if (!schedule.enabled) {
      return { label: t(msg("Paused")), tone: "paused" }
    }
    return { label: t(msg("Active")), tone: "active" }
  }
  if (!recipe.enabled) {
    return { label: t(msg("Disabled")), tone: "disabled" }
  }
  return { label: t(msg("Active")), tone: "active" }
}

export function workflowHrefForTarget(target: WorkflowTarget): string {
  if (target.automationId) {
    return `/settings/workflows?a=${encodeURIComponent(target.automationId)}`
  }
  if (target.recipeId) {
    return `/settings/workflows?r=${encodeURIComponent(target.recipeId)}`
  }
  return "/settings/workflows"
}

/**
 * Builds the read-only list of workflows owned by an agent from the existing
 * recipes and automations list caches.
 */
export function buildAgentOwnedWorkflows(input: {
  agentId: string
  isMain?: boolean
  recipes: readonly Recipe[]
  automations?: readonly Automation[]
  mainAutomations?: readonly Automation[]
  t: TranslateFn
}): AgentOwnedWorkflowItem[] {
  const { agentId, isMain, recipes, automations, mainAutomations, t } = input
  const items: AgentOwnedWorkflowItem[] = []

  for (const recipe of recipes) {
    if (!isWorkflowOwnedByAgent(recipe, { agentId, isMain })) continue
    const scheduleResult = primaryScheduleForRecipe(
      recipe.id,
      mainAutomations,
      automations
    )
    const schedule = scheduleResult.schedule
    const state = resolveWorkflowState(recipe, scheduleResult, t)
    const runState = schedule
      ? runStateForAutomation(schedule, recipe)
      : runStateForRecipe(recipe)
    const target: WorkflowTarget = schedule
      ? { automationId: schedule.id }
      : { recipeId: recipe.id }
    const name =
      (schedule?.name || recipe.name).trim() || t(msg("Untitled workflow"))
    const updatedAt =
      parseTimeMs(schedule?.updatedAt) > parseTimeMs(recipe.updatedAt)
        ? schedule!.updatedAt
        : recipe.updatedAt

    items.push({
      id: recipe.id,
      name,
      stateLabel: state.label,
      stateTone: state.tone,
      scheduleLabel: formatScheduleText(recipe, scheduleResult, t),
      runState,
      foundNothing: lastRunFoundNothing(runState),
      decision: lastRunDecision(runState),
      needsApproval: needsApproval(runState),
      target,
      href: workflowHrefForTarget(target),
      updatedAt,
    })
  }

  return items.sort((a, b) => {
    const timeDiff = parseTimeMs(b.updatedAt) - parseTimeMs(a.updatedAt)
    if (timeDiff !== 0) return timeDiff
    const nameDiff = a.name.localeCompare(b.name)
    if (nameDiff !== 0) return nameDiff
    return a.id.localeCompare(b.id)
  })
}
