/** Settings > Receipts suggestions: one of each kind, answered in memory. */
import type { UsageTip } from "@/api/usageTips"
import { noContent, reply, route, type SimulatorRoute } from "./router"

const TIPS: UsageTip[] = [
  {
    id: "failing_workflow:sim-invoice-sync",
    kind: "failing_workflow",
    workflowId: "sim-invoice-sync",
    workflowName: "Invoice sync",
    count: 5,
    answered: 0,
    saving: { basis: "week", percent: 1.1 },
  },
  {
    id: "unread_workflow:sim-market-digest",
    kind: "unread_workflow",
    workflowId: "sim-market-digest",
    workflowName: "Morning market digest",
    count: 11,
    answered: 0,
    saving: { basis: "week", percent: 6.2 },
  },
  {
    id: "expensive_model:anthropic/claude-opus-5.6",
    kind: "expensive_model",
    model: "anthropic/claude-opus-5.6",
    count: 84,
    answered: 0,
    saving: { basis: "week", percent: 18 },
  },
  {
    id: "chatty_agent:sim-inbox-watch",
    kind: "chatty_agent",
    workflowId: "sim-inbox-watch",
    workflowName: "Inbox watch",
    count: 23,
    answered: 1,
    saving: { basis: "week", percent: 2.4 },
  },
]

let answered = new Map<string, string>()

export function resetSimulatorUsageTips(): void {
  answered = new Map()
}

const answer = (kind: "approve" | "dismiss" | "undo") =>
  route("POST", `/api/v5/me/usage-tips/${kind}`, ({ body }) => {
    const id = String(body.id ?? "")
    const known = TIPS.some((tip) => tip.id === id)
    if (kind === "undo" ? answered.get(id) !== "approve" : !known) {
      const code =
        kind === "undo" ? "usage_tip_nothing_to_undo" : "usage_tip_gone"
      return reply({ status: 409, code, error: code }, 409)
    }
    if (kind === "undo") answered.delete(id)
    else answered.set(id, kind)
    return noContent()
  })

export const usageTipRoutes: SimulatorRoute[] = [
  route("GET", "/api/v5/me/usage-tips", () => ({
    tips: TIPS.filter((tip) => !answered.has(tip.id)),
    windowDays: 28,
  })),
  answer("approve"),
  answer("dismiss"),
  answer("undo"),
]
