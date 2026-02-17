import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

// ============================================================================
// Types
// ============================================================================

export const GoalSchema = z.object({
  id: z.number(),
  user_id: z.number(),
  text: z.string(),
  completed: z.boolean(),
  priority: z.number(),
  created_at: z.string(),
  updated_at: z.string(),
  completed_at: z.string().nullable().optional(),
})

export type Goal = z.infer<typeof GoalSchema>

const GetGoalsResponseSchema = z.object({
  items: z.array(GoalSchema),
  page: z.number(),
  nextPage: z.number(),
  prevPage: z.number().optional(),
  pageSize: z.number(),
})

// ============================================================================
// Goals API
// ============================================================================

/**
 * Create a new goal
 * @example
 * const goal = await createGoal({ text: "Learn SolidJS" })
 */
export async function createGoal(data: { text: string }) {
  const url = (userId: string) => `/api/v4/users/${userId}/goals`
  return await fetchDittoAPIOrThrow(url, GoalSchema, {
    method: "POST",
    body: data,
  })
}

/**
 * Get all goals for the current user (active goals first, then completed, sorted by priority)
 * Supports pagination for users with many completed goals
 * @example
 * const { items: goals } = await getGoals()
 * const page2 = await getGoals(2, 50)
 */
export async function getGoals(page = 1, pageSize = 100) {
  const url = (userId: string) =>
    `/api/v4/users/${userId}/goals?page=${page}&pageSize=${pageSize}`
  return await fetchDittoAPIOrThrow(url, GetGoalsResponseSchema)
}

/**
 * Get active goals only (up to specified limit, default 10)
 * @example
 * const { goals } = await getActiveGoals(5)
 */
export async function getActiveGoals(limit = 10) {
  const url = (userId: string) =>
    `/api/v4/users/${userId}/goals/active?limit=${limit}`
  return await fetchDittoAPIOrThrow(url, GetGoalsResponseSchema)
}

/**
 * Update a goal's text, completed status, or priority
 * @example
 * const updated = await updateGoal(123, { text: "Learn SolidJS thoroughly" })
 * const completed = await updateGoal(123, { completed: true })
 */
export async function updateGoal(
  goalId: number,
  data: { text?: string; completed?: boolean; priority?: number }
) {
  const url = (userId: string) => `/api/v4/users/${userId}/goals/${goalId}`
  return await fetchDittoAPIOrThrow(url, GoalSchema, {
    method: "PATCH",
    body: data,
  })
}

/**
 * Swap priorities of two goals (for reordering)
 * @example
 * await swapGoalPriorities(123, 456)
 */
export async function swapGoalPriorities(goalId1: number, goalId2: number) {
  const url = (userId: string) =>
    `/api/v4/users/${userId}/goals/swap-priorities`
  return await fetchDittoAPIOrThrow(url, z.void(), {
    method: "POST",
    body: { goal_id_1: goalId1, goal_id_2: goalId2 },
  })
}

/**
 * Delete a goal
 * @example
 * await deleteGoal(123)
 */
export async function deleteGoal(goalId: number) {
  const url = (userId: string) => `/api/v4/users/${userId}/goals/${goalId}`
  return await fetchDittoAPIOrThrow(url, z.void(), { method: "DELETE" })
}

/**
 * Format active goals as context string for LLM
 * @example
 * const context = formatGoalsContext(goals)
 */
export function formatGoalsContext(goals: Goal[], maxGoals = 10): string {
  const active = goals
    .filter((g) => !g.completed)
    .sort((a, b) => a.priority - b.priority)
    .slice(0, maxGoals)

  if (active.length === 0) return ""

  const list = active.map((g, i) => `${i + 1}. ${g.text}`).join("\n")
  return `User's current goals (remind them when relevant):\n${list}`
}

/**
 * Get all goals unpaginated (for backwards compatibility and simple use cases)
 * @example
 * const goals = await getAllGoals()
 */
export async function getAllGoals(): Promise<Goal[]> {
  const result = await getGoals(1, 1000) // Large pageSize to get all
  return result.items
}
