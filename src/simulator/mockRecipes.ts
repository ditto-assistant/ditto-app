import {
  OUTCOME_DECISION_NO_ACTION,
  RecipeSchema,
  type RecipeWriteSpec,
} from "@/api/recipes"
import { scriptToolCalls } from "@/components/recipes/stepDescription"
import { simulatorSessions } from "./mockChatState"
import { SIMULATOR_RECIPE_SEED_TIME } from "./simulatorConfig"
import {
  DOCS_GUIDE_RECIPE_ID,
  DOCS_REVIEW_RECIPE_ID,
  docsGuideRecipe,
  docsReviewRecipe,
  isWorkflowsDocsInteractiveScenario,
} from "./scenarios/workflowsDocs"
import {
  isWorkflowQuestionsScenario,
  WQ_PLAN_RECIPE_ID,
  WQ_REVIEW_RECIPE_ID,
  wqPlanRecipe,
  wqReviewRecipe,
} from "./scenarios/workflowQuestions"
import { simulatorScenario } from "./simulatorScenario"
import {
  DECISION_RECIPE_ID,
  decisionRecipe,
  decisionRecipeWarnings,
  isWorkflowDecisionScenario,
} from "./scenarios/workflowDecision"

const STORAGE_KEY = "ditto-simulator-recipes"
const SEEDED_USERS_KEY = `${STORAGE_KEY}-seeded-users`
const timestamp = SIMULATOR_RECIPE_SEED_TIME
const recipes = new Map<string, ReturnType<typeof RecipeSchema.parse>>()
const seededUsers = new Set<string>()
let hydrated = false

function hydrate() {
  if (hydrated) return
  hydrated = true
  try {
    const users: unknown = JSON.parse(
      sessionStorage.getItem(SEEDED_USERS_KEY) || "[]"
    )
    if (Array.isArray(users))
      for (const user of users)
        if (typeof user === "string") seededUsers.add(user)
    const saved: unknown = JSON.parse(
      sessionStorage.getItem(STORAGE_KEY) || "[]"
    )
    if (!Array.isArray(saved)) return
    for (const value of saved) {
      const parsed = RecipeSchema.safeParse(value)
      if (parsed.success) {
        recipes.set(parsed.data.id, parsed.data)
        seededUsers.add(parsed.data.userId)
      }
    }
  } catch {
    // Session persistence is optional for isolated simulator runs.
  }
}

function persist() {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify([...recipes.values()]))
    sessionStorage.setItem(SEEDED_USERS_KEY, JSON.stringify([...seededUsers]))
  } catch {
    // The in-memory fixture still supports navigation and reopening.
  }
}

// A person's write lands after the seed, and after their previous write, so
// the Workflows list (newest-updated first) puts what they just made on top,
// as the backend's updated_at does. The seed keeps its fixed time.
let lastWriteAt = Date.parse(timestamp)
function writeTime(): string {
  lastWriteAt = Math.max(Date.now(), lastWriteAt + 1)
  return new Date(lastWriteAt).toISOString()
}

// The instruction a next-steps step runs with (recipes/nextsteps.go). It is
// stored with the step and never sent back to a client.
const NEXT_STEPS_INSTRUCTION = "Finish with your answer as JSON:"

type StoredRecipe = ReturnType<typeof RecipeSchema.parse>

/**
 * A step as the backend answers with it: as its author wrote it. A step that
 * finishes with suggested next steps has its goal alone, `suggestNextSteps:
 * true` and no output schema (recipes.AuthoredRecipe). What decides whether
 * it is one, as on save (applyNextSteps, keepNextSteps): `suggestNextSteps`
 * true turns it on and false off; left out, a step sent with its id keeps
 * what the stored step had, and a goal that still carries the instruction
 * counts as on. Only an AI step without a schema of its own qualifies.
 */
export function authoredStep(
  step: RecipeWriteSpec["steps"][number],
  stored?: StoredRecipe
) {
  const rawGoal = step.goal ?? ""
  const at = rawGoal.indexOf(NEXT_STEPS_INSTRUCTION)
  const goal = at >= 0 ? rawGoal.slice(0, at).trimEnd() : rawGoal
  const declaresSchema = step.outputSchema != null
  const had =
    !!step.id && !!stored?.steps.find((s) => s.id === step.id)?.suggestNextSteps
  const asked =
    typeof step.suggestNextSteps === "boolean"
      ? step.suggestNextSteps
      : at >= 0 || had
  const on = asked && step.kind === "agentic" && !declaresSchema
  const { suggestNextSteps: _flag, ...rest } = step
  return {
    ...rest,
    ...(step.goal === undefined ? {} : { goal }),
    ...(on ? { suggestNextSteps: true } : {}),
  }
}

function writeRecipe(
  userId: string,
  id: string,
  spec: RecipeWriteSpec,
  at = writeTime(),
  kgId?: string
) {
  const existing = recipes.get(id)
  const steps = spec.steps.map((step, index) => ({
    ...authoredStep(step, existing),
    id: step.id || `${id}-step-${index + 1}`,
    recipeId: id,
    position: index,
    allowedTools: step.allowedTools ?? [],
    autoApproveTools: step.autoApproveTools ?? [],
    createdAt: existing?.steps[index]?.createdAt ?? at,
    updatedAt: at,
  }))
  const stepId = (key: string) => {
    const index = spec.steps.findIndex(
      (step) => step.key === key || step.id === key
    )
    return index >= 0 ? steps[index].id : key
  }
  // The backend stores `source` (create only) as sourceSessionId/sourcePairIds,
  // and resolves `ownerAgentId` into the durable `owner` object.
  const { source, ownerAgentId, ...fields } = spec
  const resolvedOwner = ownerAgentId?.trim()
    ? { agentId: ownerAgentId.trim(), agentUserId: userId }
    : fields.owner
  const recipe = RecipeSchema.parse({
    ...existing,
    ...fields,
    ...(resolvedOwner ? { owner: resolvedOwner } : {}),
    ...(source && !existing
      ? { sourceSessionId: source.sessionId, sourcePairIds: source.pairIds }
      : {}),
    id,
    userId,
    kgId: existing?.kgId ?? kgId ?? "",
    // Every write stores the plan it was given, or none: a plan never
    // outlives the steps it was assembled into.
    plan: spec.plan ?? null,
    enabled: spec.enabled ?? existing?.enabled ?? true,
    createdAt: existing?.createdAt ?? at,
    updatedAt: at,
    steps,
    edges: (spec.edges ?? []).map((edge) => ({
      ...edge,
      recipeId: id,
      fromStepId: stepId(edge.from),
      toStepId: stepId(edge.to),
    })),
  })
  recipes.set(id, recipe)
  persist()
  return recipe
}

// ---------------------------------------------------------------------------
// Save-time lint, as the backend's (pkg/services/recipes/scriptlint.go): a
// script step that calls a tool needing approval without pre-authorizing it
// fails on every run, so a non-draft write is refused with workflow_invalid.
// ---------------------------------------------------------------------------

// First-party tools gated by default (pkg/tooltier isGatedBuiltin).
const GATED_BUILTINS = new Set([
  "delete_memory",
  "publish_memory",
  "unpublish_memory",
  "set_knowledge_graph_sharing",
  "execute_agent_job",
  "execute_agent_workflow",
  "approve_agent_workflow",
  "create_image",
  "edit_image",
  "read_links",
])
const READ_VERBS = new Set([
  "list",
  "get",
  "search",
  "read",
  "fetch",
  "find",
  "query",
  "describe",
  "count",
  "view",
  "lookup",
])

function needsApproval(name: string): boolean {
  if (GATED_BUILTINS.has(name) || name.startsWith("set_")) return true
  // A connected app's tool ("slack__send_message"): gated unless it reads.
  const local = name.includes("__") ? name.split("__").pop()! : ""
  return !!local && !READ_VERBS.has(local.split("_")[0].toLowerCase())
}

/** The tools a Code Mode script calls (shared with the app's step summaries). */
export { scriptToolCalls }

// Web reading and private data don't mix unattended (backend §11.5): a step
// that opens web pages without asking must not also hold a tool that reads
// the person's own data. The simulator checks the clear cases, the reads
// whose names say so (memories, Google Workspace, Slack reads); the backend's
// rule is wider (an unknown tool counts as private, and data handed on from
// an earlier step counts too).
const isOutboundFetch = (name: string) =>
  name === "read_links" || name === "read_link" || name.startsWith("browser_")
const PRIVATE_READS = new Set([
  "search_memories",
  "search_memories_in_subjects",
  "fetch_memories",
  "list_memories",
  "list_my_memories",
  "get_memory_network",
  "search_subjects",
])
const holdsPrivateData = (name: string) =>
  PRIVATE_READS.has(name) ||
  /^(gmail|calendar|docs|sheets|drive)_(get|list|search|read|fetch)/.test(
    name
  ) ||
  /^slack__(get|list|search|read|fetch)/.test(name)

function webAndPrivateMessage(spec: RecipeWriteSpec): string | undefined {
  for (const [i, step] of spec.steps.entries()) {
    const fetches = (step.autoApproveTools ?? []).filter(isOutboundFetch)
    if (!fetches.length) continue
    const tools = [
      ...(step.allowedTools ?? []),
      ...scriptToolCalls(step.script ?? ""),
    ]
    if (!tools.some(holdsPrivateData)) continue
    return (
      `step ${i + 1} (${step.name.trim() || `Step ${i + 1}`}): it opens web pages without asking (${fetches.join(", ")}) ` +
      "and can also read your private data. A web page could then trick it into sending that data out. " +
      `Read the web in an earlier step, before your private data is read, or stop ${fetches.join(", ")} running without asking on this step.`
    )
  }
  return undefined
}

/** The first step the backend would refuse to save, as its 400 message. */
export function workflowInvalidMessage(
  spec: RecipeWriteSpec
): string | undefined {
  const mixed = webAndPrivateMessage(spec)
  if (mixed) return mixed
  for (const [i, step] of spec.steps.entries()) {
    if (step.kind !== "script") continue
    const allowed = step.autoApproveTools ?? []
    const unauthorized = scriptToolCalls(step.script ?? "").filter(
      (name) => needsApproval(name) && !allowed.includes(name)
    )
    if (unauthorized.length)
      return (
        `step ${i + 1} (${step.name.trim() || `Step ${i + 1}`}): this script calls ${unauthorized.join(", ")}, ` +
        "which needs approval before it runs. A script cannot pause to ask, so the step would fail on every run. " +
        "List it in the step's autoApproveTools to let it run unattended (the user is asked to agree when they save), " +
        "or make that call from an agentic step, which can wait for approval."
      )
  }
  return undefined
}

// Recipes created under an idempotency key, for this page.
const idempotencyKeys = new Map<string, string>()

const WRITES_KEY = "ditto-simulator-recipe-writes"

/** Every recipe create/update body this tab sent, oldest first (test aid). */
function recordWrite(method: string, id: string | undefined, body: unknown) {
  try {
    const writes: unknown[] = JSON.parse(
      sessionStorage.getItem(WRITES_KEY) || "[]"
    )
    writes.push({ method, id: id ?? null, body })
    sessionStorage.setItem(WRITES_KEY, JSON.stringify(writes.slice(-20)))
  } catch {
    // Optional, like the recipe store itself.
  }
}

function refuseInvalid(spec: RecipeWriteSpec) {
  if (spec.status === "draft") return undefined
  const message = workflowInvalidMessage(spec)
  if (!message) return undefined
  return {
    handled: true as const,
    status: 400,
    body: {
      code: "workflow_invalid",
      action: "fix_input",
      status: 400,
      error: message,
      message,
    },
  }
}

/** The saved guides: workflows that run as a conversation in chat. */
export function simulatorGuides() {
  hydrate()
  return [...recipes.values()].filter((recipe) => recipe.runsInChat)
}

/** Recipe state shared with src/simulator/routes/agentsRecipes.ts. */
export function findSimulatorRecipe(id: string) {
  hydrate()
  return recipes.get(id)
}

export function saveSimulatorRecipe(
  recipe: ReturnType<typeof RecipeSchema.parse>
) {
  hydrate()
  recipes.set(recipe.id, recipe)
  persist()
  return recipe
}

/** A change made in another tab: nothing on this page hears about it. */
export function changeSimulatorRecipeElsewhere(
  id: string,
  change: { name?: string; description?: string; goals?: string[] }
) {
  const recipe = findSimulatorRecipe(id)
  if (!recipe) return
  const { goals, ...fields } = change
  return saveSimulatorRecipe({
    ...recipe,
    ...fields,
    steps: recipe.steps.map((step, i) => ({
      ...step,
      goal: goals?.[i] ?? step.goal,
    })),
    updatedAt: writeTime(),
  })
}

/** Deleted in another tab: nothing on this page hears about it. */
export function deleteSimulatorRecipeElsewhere(id: string) {
  hydrate()
  recipes.delete(id)
  persist()
}

/**
 * The workflows an account starts with, written the first time anything asks
 * for its recipes.
 */
function seedRecipes(userId: string) {
  hydrate()
  const seedId = `sim-recipe-review-${userId}`
  if (!seededUsers.has(userId)) {
    seededUsers.add(userId)
    writeRecipe(
      userId,
      seedId,
      {
        name: "Review project updates",
        status: "active",
        steps: [
          {
            name: "Summarize updates",
            kind: "agentic",
            goal: "Summarize project updates and open questions.",
          },
        ],
      },
      timestamp
    )
    // workflow-from-chat: the "Weekly AI news" workflow end-to-end testing
    // caught finishing with nothing (see agentsRecipes SIM_AI_NEWS_RECIPE_ID).
    if (simulatorScenario() === "workflow-from-chat") {
      writeRecipe(
        userId,
        "sim-recipe-ai-news",
        {
          name: "Weekly AI news",
          description: "Finds the week's AI news and writes a short briefing.",
          status: "active",
          steps: [
            {
              name: "Find this week's AI news",
              kind: "script",
              script:
                'const r = await tools.search_web({ queries: ["AI news this week"] })\nreturn { results: r.results ?? [], count: (r.results ?? []).length }',
              allowedTools: ["search_web"],
              outputKey: "news",
            },
            {
              name: "Write the briefing",
              kind: "agentic",
              goal: "Write a five-line briefing from news.results, newest first.",
              outputKey: "briefing",
              condition: {
                key: "news.count",
                op: "gt",
                value: "0",
                otherwise: "skip",
              },
            },
          ],
        },
        timestamp
      )
      const news = recipes.get("sim-recipe-ai-news")!
      recipes.set(news.id, {
        ...news,
        lastRunAt: "2026-09-28T09:00:00.000Z",
        lastRunStatus: "completed",
        lastRunOutcome: "empty",
      })
      // "Pricing comparison": the failure a real preview run hit. Its first
      // step declares the fields it answers with, and its first run can't
      // put the answer in that shape (see agentsRecipes
      // SIM_PRICING_RECIPE_ID). Its last step finishes with suggested next
      // steps, in the form the backend returns: the goal as written and
      // `suggestNextSteps: true`, with no output schema.
      writeRecipe(
        userId,
        "sim-recipe-pricing",
        {
          name: "Pricing comparison",
          description:
            "Compares what three services charge and says which fits.",
          status: "active",
          steps: [
            {
              name: "Research and compare pricing",
              kind: "agentic",
              goal: "Look up the current plans for each service, open its pricing page, and compare price, limits and what each plan leaves out.",
              allowedTools: ["search_web"],
              outputKey: "pricing",
              outputSchema: {
                type: "object",
                properties: {
                  services: { type: "array", items: { type: "object" } },
                },
                required: ["services"],
              },
            },
            {
              name: "Recommend one",
              kind: "agentic",
              goal: "Say which service fits best and why, in a short write-up.",
              outputKey: "recommendation",
              inputMapping: { pricing: "pricing" },
              suggestNextSteps: true,
            },
          ],
        },
        timestamp
      )
      persist()
    }
    // workflows-docs-interactive: a workflow that asks questions, and a guide
    // (see scenarios/workflowsDocs.ts).
    if (isWorkflowsDocsInteractiveScenario()) {
      writeRecipe(userId, DOCS_REVIEW_RECIPE_ID, docsReviewRecipe, timestamp)
      writeRecipe(userId, DOCS_GUIDE_RECIPE_ID, docsGuideRecipe, timestamp)
    }
    // workflow-questions: two ready-made workflows that ask questions (see
    // scenarios/workflowQuestions.ts).
    if (isWorkflowQuestionsScenario()) {
      writeRecipe(userId, WQ_REVIEW_RECIPE_ID, wqReviewRecipe, timestamp)
      writeRecipe(userId, WQ_PLAN_RECIPE_ID, wqPlanRecipe, timestamp)
    }
    // workflow-decision: a workflow with a decision step whose last run
    // decided nothing needed doing (see scenarios/workflowDecision.ts).
    if (isWorkflowDecisionScenario()) {
      const saved = writeRecipe(
        userId,
        DECISION_RECIPE_ID,
        decisionRecipe,
        timestamp
      )
      recipes.set(saved.id, {
        ...saved,
        lastRunAt: new Date(Date.now() - 2 * 60 * 60_000).toISOString(),
        lastRunStatus: "completed",
        lastRunOutcome: "empty",
        lastRunOutcomeReason: OUTCOME_DECISION_NO_ACTION,
        warnings: decisionRecipeWarnings,
      })
      persist()
    }
  }
}

/** Seeds the account's starting workflows now (a scenario that needs them). */
export const ensureSimulatorRecipeSeed = seedRecipes

// What a workflow applied as code answers when a step runs, by recipe id and
// step key (see workflowApply.ts).
const appliedOutputs = new Map<string, Map<string, unknown>>()

export function setSimulatorAppliedStepOutputs(
  recipeId: string,
  outputs: Map<string, unknown>
) {
  appliedOutputs.set(recipeId, outputs)
}

/** The output an applied step was given, when it has one. */
export function simulatorAppliedStepOutput(
  recipeId: string,
  stepKey: string
): { found: boolean; output?: unknown } {
  const byStep = appliedOutputs.get(recipeId)
  if (!byStep?.has(stepKey)) return { found: false }
  return { found: true, output: byStep.get(stepKey) }
}

/**
 * Writes a workflow under an id the caller chose, as an update when it
 * exists: steps sent with their ids keep them, so its runs stay linked.
 * Used by workflowApply.ts (apply_workflow, matched by slug).
 */
export function writeSimulatorRecipe(
  userId: string,
  id: string,
  spec: RecipeWriteSpec
) {
  hydrate()
  seedRecipes(userId)
  return writeRecipe(userId, id, spec)
}

function normalizeRecipeKg(userId: string, rawKg: string): string {
  const trimmed = rawKg.trim()
  if (
    trimmed === "" ||
    trimmed === "main" ||
    trimmed === `user_memories_${userId}`
  )
    return ""
  return trimmed
}

function resolveSourceChatKg(userId: string, sessionId: string): string {
  const session = simulatorSessions.find((s) => s.id === sessionId)
  const raw = String(session?.kgID ?? session?.metadata?.kgId ?? "")
  return normalizeRecipeKg(userId, raw)
}

/** GET …/recipes/{id}/callers: the live workflows that run one as a step. */
export function handleMockRecipeCallers(
  path: string
): { handled: true; status: number; body: unknown } | undefined {
  const match = path.match(
    /^\/api\/v2\/users\/([^/]+)\/recipes\/([^/?]+)\/callers$/
  )
  if (!match) return
  hydrate()
  const userId = decodeURIComponent(match[1])
  const id = decodeURIComponent(match[2])
  seedRecipes(userId)
  if (recipes.get(id)?.userId !== userId)
    return { handled: true, status: 404, body: { error: "Recipe not found" } }
  const callers = [...recipes.values()]
    .filter(
      (recipe) =>
        recipe.userId === userId &&
        recipe.id !== id &&
        !recipe.archivedAt &&
        recipe.steps?.some(
          (step) => step.kind === "subrecipe" && step.control?.recipeId === id
        )
    )
    .map(({ id, name }) => ({ id, name }))
  return { handled: true, status: 200, body: { callers } }
}

/** Minimal stateful CRUD, so UI draft/exit tests exercise real recipe schemas. */
export function handleMockRecipes(
  path: string,
  options: { method?: string; body?: unknown }
): { handled: true; status: number; body: unknown } | undefined {
  const match = path.match(
    /^\/api\/v2\/users\/([^/]+)\/recipes(?:\/([^/?]+))?(?:\?.*)?$/
  )
  if (
    !match ||
    match[2] === "synthesize" ||
    match[2] === "outline" ||
    match[2] === "replan" ||
    match[2] === "brief" ||
    match[2] === "check" ||
    match[2] === "synthesize-from-thread" ||
    match[2] === "import-skill" ||
    match[2] === "rehearse"
  )
    return
  hydrate()
  const userId = decodeURIComponent(match[1])
  const id = match[2] ? decodeURIComponent(match[2]) : undefined
  const queryIndex = path.indexOf("?")
  const searchParams =
    queryIndex >= 0 ? new URLSearchParams(path.slice(queryIndex + 1)) : null
  const rawKg = searchParams?.get("kg") ?? ""
  const includeArchived = searchParams?.get("include_archived") === "true"
  const kg = normalizeRecipeKg(userId, rawKg)
  const method = options.method ?? "GET"
  seedRecipes(userId)
  if (!id && method === "GET")
    return {
      handled: true,
      status: 200,
      body: {
        recipes: [...recipes.values()].filter(
          (recipe) =>
            recipe.userId === userId &&
            (recipe.kgId ?? "") === kg &&
            (includeArchived || !recipe.archivedAt)
        ),
      },
    }
  if (method === "POST" || method === "PATCH" || method === "PUT")
    recordWrite(method, id, options.body)
  if (!id && method === "POST") {
    const spec = options.body as RecipeWriteSpec
    const invalid = refuseInvalid(spec)
    if (invalid) return invalid
    // A create repeated under the same key returns the workflow already
    // made, never a second one (backend: recipes.idempotency_key).
    const key = spec.idempotencyKey ? `${userId}:${spec.idempotencyKey}` : ""
    const made = key ? recipes.get(idempotencyKeys.get(key) ?? "") : undefined
    if (made) return { handled: true, status: 200, body: made }
    const newId = `sim-created-recipe-${crypto.randomUUID()}`
    if (key) idempotencyKeys.set(key, newId)
    const sourceSessionId = spec.source?.sessionId?.trim()
    const createKg = sourceSessionId
      ? resolveSourceChatKg(userId, sourceSessionId)
      : kg
    return {
      handled: true,
      status: 200,
      body: writeRecipe(userId, newId, spec, undefined, createKg),
    }
  }
  const recipe = id ? recipes.get(id) : undefined
  if (!recipe || recipe.userId !== userId)
    return { handled: true, status: 404, body: { error: "Recipe not found" } }
  if (method === "GET") return { handled: true, status: 200, body: recipe }
  if (method === "PATCH" || method === "PUT") {
    const { onlyIfDraft, ifUnchangedSince, ...spec } =
      options.body as RecipeWriteSpec
    // Saved elsewhere since it was read (backend: recipes.ErrChangedSince).
    if (ifUnchangedSince && ifUnchangedSince !== recipe.updatedAt)
      return {
        handled: true,
        status: 400,
        body: {
          code: "workflow_invalid",
          status: 400,
          message:
            "this workflow was changed since it was read, so the edit was not saved",
        },
      }
    // Created in another tab: a draft's late write leaves it alone.
    if ((spec.status === "draft" || onlyIfDraft) && recipe.status !== "draft") {
      const message = "This workflow was already created."
      return {
        handled: true,
        status: 409,
        body: { code: "workflow_already_created", status: 409, message },
      }
    }
    const invalid = refuseInvalid(spec)
    if (invalid) return invalid
    return {
      handled: true,
      status: 200,
      body: writeRecipe(userId, recipe.id, spec),
    }
  }
  if (method === "DELETE") {
    recipes.delete(recipe.id)
    persist()
    return { handled: true, status: 200, body: { deleted: true } }
  }
  return {
    handled: true,
    status: 405,
    body: { error: "Method not supported" },
  }
}
