import { getErrorStatus } from "@/types/errors"
import type {
  AutomationRun,
  getAutomationRun,
  listAutomationRuns,
  ProposedAction,
} from "@/api/automations"
import { localQueries } from "./deviceRecall"

// Only list/detail can be retried. A receipt failure is always terminal.
export function checkPollError(error: Error) {
  const status = getErrorStatus(error)
  if (
    status === 408 ||
    status === 429 ||
    (status !== undefined && status >= 500) ||
    (status === undefined && error instanceof TypeError)
  )
    return
  throw error
}
export const recallWindow = 15 * 60_000

export function repeatQueries(action: ProposedAction) {
  if (action.status !== "applied") return
  return localQueries({ ...action, status: "pending" })
}

interface Gate {
  now: () => number
  current: () => boolean
  runs: typeof listAutomationRuns
  detail: typeof getAutomationRun
  execute: (action: ProposedAction) => Promise<string[]>
}

// One in-memory authorization. Never retry an ambiguous receipt or use an
// authorization for a different workflow, owner, tool or query.
export function waitForRecall(template: ProposedAction, gate: Gate) {
  const queries = repeatQueries(template)
  const { userId, automationId, runId, id } = template
  if (!queries || !userId || !automationId || !runId || !id)
    throw new Error("Unsupported search")
  const start = gate.now()
  let busy = false
  let spent = false
  const valid = () =>
    gate.current() && gate.now() >= start && gate.now() < start + recallWindow
  const eligible = (r: AutomationRun) =>
    r.id !== runId &&
    r.userId === userId &&
    r.automationId === automationId &&
    r.trigger === "scheduled" &&
    r.status === "awaiting_approval" &&
    !!r.startedAt &&
    Date.parse(r.startedAt) > start &&
    Date.parse(r.startedAt) < start + recallWindow
  return async () => {
    if (!valid() || spent || busy) return
    busy = true
    try {
      const response = await gate.runs(userId, automationId)
      if (!valid()) return
      if (response.err) return checkPollError(response.err)
      const next = response.ok.runs
        .filter(eligible)
        .sort((a, b) => Date.parse(a.startedAt!) - Date.parse(b.startedAt!))[0]
      if (!next) return
      const detail = await gate.detail(userId, next.id)
      if (!valid()) return
      if (detail.err) return checkPollError(detail.err)
      const { run, actions } = detail.ok
      if (!eligible(run) || run.id !== next.id || actions.length !== 1) return
      const action = actions[0]
      if (
        !action.id ||
        action.id === id ||
        action.userId !== userId ||
        action.automationId !== automationId ||
        action.runId !== run.id ||
        !(
          Date.parse(action.createdAt) > start &&
          Date.parse(action.createdAt) < start + recallWindow
        ) ||
        JSON.stringify(localQueries(action)) !== JSON.stringify(queries)
      )
        return
      spent = true
      const result = await gate.execute(action)
      if (valid()) return result
    } finally {
      busy = false
    }
  }
}
