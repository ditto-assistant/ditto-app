import { createSignal, untrack } from "solid-js"

// Match landing-astro CrewQuiz. Never render or submit arbitrary link text.
const teams = [
  [
    "sales",
    "Research + Sales",
    "Find what we promised each lead and draft personal follow-ups for review.",
  ],
  [
    "support",
    "Support + Product",
    "Match customer questions to release notes and draft replies for review.",
  ],
  [
    "billing",
    "Bookkeeping + Sales",
    "Flag invoices that may be overdue and draft reminders for review. Ask me to verify payment first.",
  ],
] as const
const sources = [
  ["email", "email"],
  ["slack", "Slack messages"],
  ["notes", "meeting notes"],
] as const

export function crewPlan(intent?: string) {
  for (const [goal, team, task] of teams) {
    for (const [channel, source] of sources) {
      if (intent === `crew-v3-${goal}-${channel}`) {
        return {
          intent,
          team,
          source,
          request: `Help me set up my ${team} agents. Use my ${source} as the starting point. ${task} Ask before connecting an app or sending anything.`,
        }
      }
    }
  }
  return null
}

export function signupCrew(destination: string) {
  if (!destination.startsWith("/onboarding?")) return null
  const params = new URLSearchParams(destination.slice("/onboarding?".length))
  if (params.getAll("intent").length !== 1) return null
  return crewPlan(params.get("intent") ?? undefined)
}

// The attribution note is removed when the server acknowledges it. Keep
// the separate, user-facing choice through that transition and tab reloads.
const [revision, refresh] = createSignal(0)
const memory = new Map<string, string>()
const key = (uid: string) => "ditto.crew.v3." + uid
export function stageCrew(uid: string, intent?: string) {
  if (!uid || !intent || !crewPlan(intent) || untrack(() => pendingCrew(uid)))
    return
  const raw = JSON.stringify({ intent, at: Date.now() })
  memory.set(uid, raw)
  try {
    sessionStorage.setItem(key(uid), raw)
  } catch {
    /* Tab memory only. */
  }
  refresh((n) => n + 1)
}

export function pendingCrew(uid?: string) {
  revision()
  if (!uid) return null
  try {
    const raw = memory.get(uid) ?? sessionStorage.getItem(key(uid))
    if (!raw) return null
    const { intent, at } = JSON.parse(raw)
    const age = Date.now() - at
    if (!Number.isFinite(at) || age < 0 || age > 86400000) return null
    return crewPlan(intent)
  } catch {
    return null
  }
}

export function clearCrew(uid: string) {
  memory.delete(uid)
  try {
    sessionStorage.removeItem(key(uid))
  } catch {
    /* Tab memory only. */
  }
  refresh((n) => n + 1)
}
