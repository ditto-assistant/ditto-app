/**
 * Trying a workflow once before saving it (backend §11.2):
 *
 *   POST /recipes/rehearse            → 202 { rehearsalId }
 *   GET  /recipe-rehearsals/:id       → running, then the settled try
 *
 * A scripted progression, so every state can be seen and tested: each try is
 * "running" for REHEARSAL_RUNNING_MS, then settles by the script. The default
 * script is the one end-to-end testing found: the first try falls short and
 * comes back repaired but still partial, the next one passes. The script and
 * an "unavailable" switch (`workflow_rehearsal_unavailable`, the flag off)
 * are set through `window.__dittoSimulator`.
 */
import type { RecipeStepSpec, RecipeWriteSpec } from "@/api/recipes"
import { reply, route, type SimulatorRoute } from "./router"

const USER = "/api/v2/users/:userId"

/** How long a try reads as running before it settles. */
export const REHEARSAL_RUNNING_MS = 2_500

/** How a try settles: fall short and come back repaired, pass, or fail. */
export type RehearsalOutcome = "repair" | "passed" | "failed"

const DEFAULT_SCRIPT: RehearsalOutcome[] = ["repair", "passed"]
let script: RehearsalOutcome[] = [...DEFAULT_SCRIPT]
let tries = 0
let unavailable = false
let counter = 0

interface Try {
  id: string
  startedAt: number
  spec: RecipeWriteSpec
  outcome: RehearsalOutcome
}
const rehearsals = new Map<string, Try>()

/** Script the next tries (cycling through the list); resets the count. */
export function setSimulatorRehearsalScript(next: RehearsalOutcome[]) {
  script = next.length ? [...next] : [...DEFAULT_SCRIPT]
  tries = 0
}

/** Play a backend with trying switched off. */
export function setSimulatorRehearsalUnavailable(off: boolean) {
  unavailable = off
}

export function resetSimulatorRehearsals() {
  script = [...DEFAULT_SCRIPT]
  tries = 0
  unavailable = false
  rehearsals.clear()
}

const unavailableReply = () =>
  reply(
    {
      code: "workflow_rehearsal_unavailable",
      error: "Trying a workflow is not available.",
      message: "Trying a workflow is not available.",
      status: 404,
    },
    404
  )

const isDigest = (spec: RecipeWriteSpec) =>
  /PR digest/i.test(spec.name) ||
  spec.steps.some((s) =>
    (s.allowedTools ?? []).includes("github__list_pull_requests")
  )

/** Tools that reach outward: a try holds them instead of running them. */
const OUTWARD = /^(slack__send|gmail_send|send_|.*__(send|post|create|delete))/

function held(spec: RecipeWriteSpec) {
  return spec.steps.flatMap((step) =>
    [
      ...new Set([
        ...(step.allowedTools ?? []),
        ...(step.autoApproveTools ?? []),
      ]),
    ]
      .filter((tool) => OUTWARD.test(tool))
      .map((tool) => ({
        step: step.name,
        tool,
        effect: "send",
        note: `[rehearsal: would send or post with ${tool}]`,
      }))
  )
}

/**
 * The repair: the first step that gathers with a script becomes an AI step
 * that searches, reads and judges in one goal (backend §11.1).
 */
function repairedSpec(spec: RecipeWriteSpec): RecipeWriteSpec {
  const digest = isDigest(spec)
  let changed = false
  const steps: RecipeStepSpec[] = spec.steps.map((step) => {
    if (changed || step.kind !== "script") return step
    changed = true
    return {
      ...step,
      kind: "agentic",
      script: undefined,
      name: digest
        ? "Find merged pull requests and read their notes"
        : step.name,
      goal: digest
        ? "Find every pull request merged into inputs.repository in the last inputs.days_back days. For each one that bumps a dependency, open and read its release notes. Report each pull request with its title, link and what its notes say."
        : `${step.name}: find every item, read each one, and report what you found. Don't stop at the first.`,
      allowedTools: [
        ...new Set([...(step.allowedTools ?? []), "search_web", "read_links"]),
      ],
    }
  })
  if (!changed && steps[0])
    steps[0] = {
      ...steps[0],
      goal: `${steps[0].goal ?? ""} Cover every item; don't stop at the first.`.trim(),
    }
  return { ...spec, steps }
}

function settled(t: Try) {
  const digest = isDigest(t.spec)
  const base = {
    id: t.id,
    output: null,
    held: held(t.spec),
    costMillicents: 2_400,
    createdAt: new Date(t.startedAt).toISOString(),
    finishedAt: new Date(t.startedAt + REHEARSAL_RUNNING_MS).toISOString(),
  }
  const stepRows = (spec: RecipeWriteSpec, short: boolean) =>
    spec.steps.map((step, i) => {
      const last = i === spec.steps.length - 1
      return {
        name: step.name,
        status: "completed",
        outputPreview: digest
          ? [
              "5 merged pull requests: #412 Bump zod to 3.24, #415 Fix login redirect, …",
              short
                ? "Read the notes for 2 of 4 dependency bumps; 2 links didn't open."
                : "Read the notes for all 4 dependency bumps: one deprecation to watch.",
              "A digest of Features, Fixes and Dependencies, 180 words.",
            ][Math.min(i, 2)]
          : last
            ? "A short write-up of what it found."
            : short
              ? "Found 2 of 3 things it looks for."
              : "Found everything it looks for.",
      }
    })
  if (t.outcome === "failed") {
    const first = t.spec.steps[0]
    return {
      ...base,
      status: "failed",
      summary: `It stopped at "${first?.name ?? "Step 1"}".`,
      checks: [],
      steps: t.spec.steps.map((step, i) =>
        i === 0
          ? {
              name: step.name,
              status: "failed",
              outputPreview: "",
              error: "The page didn't open in time.",
            }
          : { name: step.name, status: "skipped", outputPreview: "" }
      ),
    }
  }
  if (t.outcome === "passed")
    return {
      ...base,
      status: "passed",
      summary: digest
        ? "Found all 5 merged pull requests and their release notes"
        : "Found everything it looks for",
      checks: [{ label: "Covers what the chat covered", ok: true }],
      steps: stepRows(t.spec, false),
    }
  const repaired = repairedSpec(t.spec)
  return {
    ...base,
    status: "partial",
    summary: digest
      ? "Found all 5 pull requests, but read only 2 of 4 release notes"
      : "Found 2 of 3 things it looks for",
    checks: [
      { label: "Lists every merged pull request", ok: true },
      { label: "Says what each dependency bump changes", ok: false },
    ],
    steps: stepRows(repaired, true),
    repairedSpec: repaired,
    repairNote: digest
      ? "Made the first step an AI step, so it reads every release note instead of stopping at the first."
      : "Made the first step an AI step, so it reads every item instead of stopping at the first.",
    firstTry: {
      status: "failed",
      summary: digest
        ? "Found the pull requests, but read none of their release notes"
        : "Found 1 of 3 things it looks for",
    },
  }
}

export const recipeRehearsalRoutes: SimulatorRoute[] = [
  route("POST", `${USER}/recipes/rehearse`, ({ body }) => {
    if (unavailable) return unavailableReply()
    // As over the wire: a copy, never the app's own (store-backed) objects.
    const spec = (
      body.spec ? JSON.parse(JSON.stringify(body.spec)) : undefined
    ) as RecipeWriteSpec | undefined
    if (!spec || !Array.isArray(spec.steps) || spec.steps.length === 0)
      return reply(
        {
          code: "workflow_invalid",
          error: "A workflow needs at least one step.",
          status: 400,
        },
        400
      )
    counter += 1
    const id = `sim-rehearsal-${counter}`
    const outcome = script[tries % script.length] ?? "passed"
    tries += 1
    rehearsals.set(id, { id, startedAt: Date.now(), spec, outcome })
    return reply({ rehearsalId: id }, 202)
  }),

  route("GET", `${USER}/recipe-rehearsals/:id`, ({ params }) => {
    if (unavailable) return unavailableReply()
    const t = rehearsals.get(params.id)
    if (!t)
      return reply(
        { error: "No such try.", message: "No such try.", status: 404 },
        404
      )
    if (Date.now() - t.startedAt < REHEARSAL_RUNNING_MS)
      return {
        id: t.id,
        status: "running",
        summary: "",
        checks: [],
        steps: [],
        held: [],
        costMillicents: 0,
        createdAt: new Date(t.startedAt).toISOString(),
      }
    return settled(t)
  }),
]
