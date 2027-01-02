import { onAccountStorageForgotten } from "@/lib/accountStorage"
import { crewLooks, finalRole } from "./crewLooks"
import { apps, jobs, modes } from "./crewCatalog"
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
  if (intent?.startsWith("crew-v4-four-")) return worldPlan(intent)
  for (const [goal, team, task] of teams) {
    for (const [channel, source] of sources) {
      if (
        intent === `crew-v3-${goal}-${channel}` ||
        intent === `crew-v4-two-${goal}-${channel}`
      ) {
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

onAccountStorageForgotten((uid, unsavedWork) => {
  if (unsavedWork === "forget") memory.delete(uid)
})

export function clearCrew(uid: string) {
  memory.delete(uid)
  try {
    sessionStorage.removeItem(key(uid))
  } catch {
    /* Tab memory only. */
  }
  refresh((n) => n + 1)
}

// Decode only canonical choices. A URL never supplies text, tools or permissions.
function worldPlan(intent: string) {
  const match =
    /^crew-v4-four-([a-z]+)-([012])-([gsmchn]{1,6})-([a-z]+)(?:-p([0-5]{2}(?:[0-5]{2})?))?$/.exec(
      intent
    )
  if (!match || match[0] !== intent) return null
  const [, goal, index, channels, cadence, styles] = match
  if (!Object.hasOwn(jobs, goal) || !Object.hasOwn(modes, cadence)) return null
  const chosen = (Object.keys(apps) as (keyof typeof apps)[]).filter((key) =>
    channels.includes(key)
  )
  if (chosen.join("") !== channels) return null
  const job = jobs[goal as keyof typeof jobs]
  const [title, first, second] = job.outcomes[Number(index)]
  const source = chosen.map((key) => apps[key]).join(", ")
  const full = styles?.length === 4
  const [specialist, check] = finalRole[goal as keyof typeof finalRole]
  const roles = full ? ["Ditto", ...job.team, specialist] : job.team
  const team = roles.join(" + ")
  const members = styles
    ? roles.map((name, i) => ({ name, look: crewLooks[Number(styles[i])] }))
    : undefined
  const timing =
    cadence === "once"
      ? "Prepare a single run only."
      : `Propose a recurring workflow for ${modes[cadence as keyof typeof modes].toLowerCase()}. Confirm the time and time zone before scheduling. On later runs show only changes and unresolved items.`
  const request = [
    full
      ? `Ditto, coordinate my three agents for this goal: ${title}. Bring me the results for approval.`
      : `Set up my ${team} team. Goal: ${title}.`,
    `Use only these sources: ${source}. Ask which accounts and scope I approve. If a source is unavailable, ask for the missing context.`,
    `1. ${job.team[0]}: ${first} Include source links and dates where available.`,
    `2. ${job.team[1]}: ${second} Use the first agent’s findings. Separate confirmed facts from gaps.`,
    full ? `3. ${specialist}: ${check}` : "",
    goal === "billing"
      ? "Verify payment status with me before drafting a reminder."
      : "",
    timing,
    members
      ?.map(
        ({ name, look }) =>
          "Use a " + look.color + " " + look.shape + " avatar for " + name + "."
      )
      .join(" "),
    "Show me a preview with next steps. Ask before connecting, scheduling, sending or making changes.",
  ]
    .filter(Boolean)
    .join(" ")
  return { intent, team, source, request, members }
}
