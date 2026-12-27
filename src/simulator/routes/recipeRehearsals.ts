/**
 * Trying a workflow once before saving it (backend §11.2):
 *
 *   POST /recipes/rehearse            → 202 { rehearsalId }
 *   GET  /recipe-rehearsals/:id       → running, then the settled try
 *
 * As the backend: a try only starts when the request says
 * `initiatedBy: "user"` (400 `workflow_rehearsal_not_user_initiated`
 * otherwise, so an app that starts one by itself fails here), it is refused
 * with 404 `workflow_rehearsal_unavailable` when the `workflow_from_chat` flag
 * is off, and a repair never adds a tool or an approval the first draft
 * didn't have. The repair note is one plain sentence on what changed, and
 * the repaired spec's steps are as authored (no next-steps instruction on a
 * goal).
 *
 * A scripted progression, so every state can be seen and tested: each try is
 * "running" for REHEARSAL_RUNNING_MS, then settles by the script. The default
 * script is the one end-to-end testing found: the first try falls short and
 * comes back with a fix on offer, the next one passes. Other outcomes: a try
 * that fails, one with no fix ("Couldn't fix it automatically."), one that
 * never settles ("stuck", for Cancel and the timeout), and the two refusals
 * ("limit": 429 `workflow_rehearsal_daily_limit` with Retry-After; "busy":
 * 429 `workflow_rehearsal_busy`). The script is set through
 * `window.__dittoSimulator.setRehearsalScript`.
 */
import type { RecipeStepSpec, RecipeWriteSpec } from "@/api/recipes"
import { scriptToolCalls } from "@/components/recipes/stepDescription"
import { authoredStep } from "../mockRecipes"
import { reply, route, type SimulatorRoute } from "./router"

const USER = "/api/v2/users/:userId"

/** How long a try reads as running before it settles. */
export const REHEARSAL_RUNNING_MS = 2_500

/**
 * How a try goes: fall short and come back with a fix on offer, pass, fail,
 * fall short with no fix, never settle, or be refused (the daily limit, two
 * already running).
 */
export type RehearsalOutcome =
  | "repair"
  | "passed"
  | "failed"
  | "nofix"
  | "stuck"
  | "limit"
  | "busy"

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

/** Play a backend that cannot try workflows (one older than this app). */
export function setSimulatorRehearsalUnavailable(off: boolean) {
  unavailable = off
}

const isUnavailable = () => unavailable

/** Test aid: the bodies of the tries this page started, oldest first. */
const started: Record<string, unknown>[] = []
export const simulatorRehearsalRequests = (): readonly Record<
  string,
  unknown
>[] => started

export function resetSimulatorRehearsals() {
  script = [...DEFAULT_SCRIPT]
  tries = 0
  unavailable = false
  rehearsals.clear()
  started.length = 0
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
 * that searches, reads and judges in one goal (backend §11.1). It may only
 * use what the draft already could: the script's own tools become the step's
 * tools, and nothing is added to what runs without asking.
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
        ...new Set([
          ...(step.allowedTools ?? []),
          ...scriptToolCalls(step.script ?? ""),
        ]),
      ],
    }
  })
  if (!changed && steps[0])
    steps[0] = {
      ...steps[0],
      goal: `${steps[0].goal ?? ""} Cover every item; don't stop at the first.`.trim(),
    }
  // As every spec the backend returns: each step as its author wrote it. A
  // step that finishes with suggested next steps says `suggestNextSteps:
  // true`, with no instruction on the end of its goal and no output schema.
  return { ...spec, steps: steps.map((step) => authoredStep(step)) }
}

/** What a try can't cover, in the backend's sentences (§11.2). */
function limits(spec: RecipeWriteSpec): string[] {
  if (!isDigest(spec)) return []
  const reads = spec.steps.find((step) =>
    [
      ...(step.allowedTools ?? []),
      ...scriptToolCalls(step.script ?? ""),
    ].includes("read_links")
  )
  return reads
    ? [
        `"${reads.name}" was tried on the first 2 of 4 items. A real run does all of them.`,
      ]
    : []
}

function settled(t: Try) {
  const digest = isDigest(t.spec)
  const base = {
    id: t.id,
    output: null,
    held: held(t.spec),
    limits: limits(t.spec),
    costMillicents: 2_400,
    createdAt: new Date(t.startedAt).toISOString(),
    finishedAt: new Date(t.startedAt + REHEARSAL_RUNNING_MS).toISOString(),
  }
  const stepRows = (
    spec: RecipeWriteSpec,
    short: boolean,
    answer = "A short write-up of what it found."
  ) =>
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
            ? answer
            : short
              ? "Found 2 of 3 things it looks for."
              : "Found everything it looks for.",
        // What the step came back with, for the outline: a count per fetch
        // on the first step, the first words of the answer on the last.
        facts: last
          ? [{ key: "", text: answer }]
          : [
              { key: "", text: short ? "2 found" : "7 found" },
              { key: "updates", text: short ? "2 found" : "7 found" },
            ],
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
  if (t.outcome === "nofix")
    return {
      ...base,
      status: "partial",
      summary: digest
        ? "Found all 5 pull requests, but read only 2 of 4 release notes"
        : "Found 2 of 3 things it looks for",
      checks: [{ label: "Says what each dependency bump changes", ok: false }],
      steps: stepRows(t.spec, true),
      repairNote: "Couldn't fix it automatically.",
    }
  const repaired = repairedSpec(t.spec)
  return {
    ...base,
    held: held(repaired),
    limits: limits(repaired),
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
      steps: stepRows(t.spec, true, "Only part of it."),
      held: held(t.spec),
      limits: limits(t.spec),
    },
  }
}

export const recipeRehearsalRoutes: SimulatorRoute[] = [
  route("POST", `${USER}/recipes/rehearse`, ({ body }) => {
    if (isUnavailable()) return unavailableReply()
    // Only when the person asked: the backend writes and queues nothing.
    if (body.initiatedBy !== "user")
      return reply(
        {
          code: "workflow_rehearsal_not_user_initiated",
          error:
            "A try only starts when you ask for one. Tap Try it once to start.",
          message:
            "A try only starts when you ask for one. Tap Try it once to start.",
          status: 400,
        },
        400
      )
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
    const outcome = script[tries % script.length] ?? "passed"
    tries += 1
    started.push(JSON.parse(JSON.stringify(body)) as Record<string, unknown>)
    if (outcome === "limit")
      return reply(
        {
          code: "workflow_rehearsal_daily_limit",
          error:
            "You've tried workflows 5 times in the last 24 hours, which is the limit. You can still create this workflow, and try again later.",
          message:
            "You've tried workflows 5 times in the last 24 hours, which is the limit. You can still create this workflow, and try again later.",
          status: 429,
        },
        429
      )
    if (outcome === "busy")
      return reply(
        {
          code: "workflow_rehearsal_busy",
          error:
            "You already have 2 tries running. Wait for one to finish, then try again.",
          message:
            "You already have 2 tries running. Wait for one to finish, then try again.",
          status: 429,
        },
        429
      )
    counter += 1
    const id = `sim-rehearsal-${counter}`
    rehearsals.set(id, { id, startedAt: Date.now(), spec, outcome })
    return reply({ rehearsalId: id }, 202)
  }),

  route("GET", `${USER}/recipe-rehearsals/:id`, ({ params }) => {
    if (isUnavailable()) return unavailableReply()
    const t = rehearsals.get(params.id)
    if (!t)
      return reply(
        { error: "No such try.", message: "No such try.", status: 404 },
        404
      )
    if (
      t.outcome === "stuck" ||
      Date.now() - t.startedAt < REHEARSAL_RUNNING_MS
    )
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
