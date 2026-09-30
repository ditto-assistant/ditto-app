import { RecipeSchema, type RecipeWriteSpec } from "@/api/recipes"

const STORAGE_KEY = "ditto-simulator-recipes"
const SEEDED_USERS_KEY = `${STORAGE_KEY}-seeded-users`
const timestamp = "2026-09-19T12:00:00.000Z"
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

function writeRecipe(userId: string, id: string, spec: RecipeWriteSpec) {
  const existing = recipes.get(id)
  const steps = spec.steps.map((step, index) => ({
    ...step,
    id: step.id || `${id}-step-${index + 1}`,
    recipeId: id,
    position: index,
    allowedTools: step.allowedTools ?? [],
    autoApproveTools: step.autoApproveTools ?? [],
    createdAt: existing?.steps[index]?.createdAt ?? timestamp,
    updatedAt: timestamp,
  }))
  const stepId = (key: string) => {
    const index = spec.steps.findIndex(
      (step) => step.key === key || step.id === key
    )
    return index >= 0 ? steps[index].id : key
  }
  // The backend stores `source` (create only) as sourceSessionId/sourcePairIds.
  const { source, ...fields } = spec
  const recipe = RecipeSchema.parse({
    ...existing,
    ...fields,
    ...(source && !existing
      ? { sourceSessionId: source.sessionId, sourcePairIds: source.pairIds }
      : {}),
    id,
    userId,
    enabled: spec.enabled ?? existing?.enabled ?? true,
    createdAt: existing?.createdAt ?? timestamp,
    updatedAt: timestamp,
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
    match[2] === "synthesize-from-thread"
  )
    return
  hydrate()
  const userId = decodeURIComponent(match[1])
  const id = match[2] ? decodeURIComponent(match[2]) : undefined
  const method = options.method ?? "GET"
  const seedId = `sim-recipe-review-${userId}`
  if (!seededUsers.has(userId)) {
    seededUsers.add(userId)
    writeRecipe(userId, seedId, {
      name: "Review project updates",
      status: "active",
      steps: [
        {
          name: "Summarize updates",
          kind: "agentic",
          goal: "Summarize project updates and open questions.",
        },
      ],
    })
  }
  if (!id && method === "GET")
    return {
      handled: true,
      status: 200,
      body: {
        recipes: [...recipes.values()].filter(
          (recipe) => recipe.userId === userId
        ),
      },
    }
  if (!id && method === "POST") {
    const newId = `sim-created-recipe-${crypto.randomUUID()}`
    return {
      handled: true,
      status: 200,
      body: writeRecipe(userId, newId, options.body as RecipeWriteSpec),
    }
  }
  const recipe = id ? recipes.get(id) : undefined
  if (!recipe || recipe.userId !== userId)
    return { handled: true, status: 404, body: { error: "Recipe not found" } }
  if (method === "GET") return { handled: true, status: 200, body: recipe }
  if (method === "PATCH" || method === "PUT")
    return {
      handled: true,
      status: 200,
      body: writeRecipe(userId, recipe.id, options.body as RecipeWriteSpec),
    }
  if (method === "DELETE") {
    recipes.delete(recipe.id)
    persist()
    return { handled: true, status: 200, body: { deleted: true } }
  }
  return { handled: true, status: 405, body: { error: "Method not supported" } }
}
