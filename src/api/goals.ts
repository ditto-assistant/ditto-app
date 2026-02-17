/**
 * Goals API - Backend storage for user goal tracking
 *
 * Goals are stored in the backend (SQLite via Turso) under /api/v4/users/{id}/goals
 * and piped to the LLM on each prompt as context so Ditto can reference and support them.
 *
 * Endpoints:
 *   POST   /api/v4/users/{user_id}/goals                    - Create goal
 *   GET    /api/v4/users/{user_id}/goals                    - List all goals (paginated)
 *   GET    /api/v4/users/{user_id}/goals/active?limit=N     - List active goals only
 *   PATCH  /api/v4/users/{user_id}/goals/{goal_id}          - Update goal
 *   POST   /api/v4/users/{user_id}/goals/swap-priorities    - Swap goal priorities
 *   DELETE /api/v4/users/{user_id}/goals/{goal_id}          - Delete goal
 */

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

export const GetGoalsResponseSchema = z.object({
  goals: z.array(GoalSchema),
})

// Paginated list response (GET /goals uses pagination wrapper)
export const GoalsPageResponseSchema = z.object({
  items: z.array(GoalSchema).nullable(),
  page: z.number().optional(),
  pageSize: z.number().optional(),
  nextPage: z.number().optional().nullable(),
  prevPage: z.number().optional().nullable(),
})

export type Goal = z.infer<typeof GoalSchema>
export type GetGoalsResponse = z.infer<typeof GetGoalsResponseSchema>

export const MAX_GOALS = 10

// ============================================================================
// API Functions
// ============================================================================

/**
 * Fetch all goals for the current user (active + completed).
 */
export async function getGoals(): Promise<Goal[]> {
  const data = await fetchDittoAPIOrThrow(
    (userId) => `/api/v4/users/${userId}/goals`,
    GoalsPageResponseSchema
  )
  return data.items ?? []
}

/**
 * Fetch only active (non-completed) goals, sorted by priority.
 */
export async function getActiveGoals(limit = MAX_GOALS): Promise<Goal[]> {
  const data = await fetchDittoAPIOrThrow(
    (userId) => `/api/v4/users/${userId}/goals/active?limit=${limit}`,
    GetGoalsResponseSchema
  )
  return data.goals
}

/**
 * Create a new goal.
 */
export async function createGoal(text: string): Promise<Goal> {
  return await fetchDittoAPIOrThrow(
    (userId) => `/api/v4/users/${userId}/goals`,
    GoalSchema,
    {
      method: "POST",
      body: { text },
    }
  )
}

/**
 * Update a goal's text, completed state, and/or priority.
 */
export async function updateGoal(
  goalId: number,
  updates: {
    text?: string
    completed?: boolean
    priority?: number
  }
): Promise<Goal> {
  return await fetchDittoAPIOrThrow(
    (userId) => `/api/v4/users/${userId}/goals/${goalId}`,
    GoalSchema,
    {
      method: "PATCH",
      body: updates,
    }
  )
}

/**
 * Swap priorities between two goals (for reordering).
 */
export async function swapGoalPriorities(
  goalId1: number,
  goalId2: number
): Promise<void> {
  await fetchDittoAPIOrThrow(
    (userId) => `/api/v4/users/${userId}/goals/swap-priorities`,
    z.unknown(),
    {
      method: "POST",
      body: { goal_id_1: goalId1, goal_id_2: goalId2 },
    }
  )
}

/**
 * Delete a goal permanently.
 */
export async function deleteGoal(goalId: number): Promise<void> {
  await fetchDittoAPIOrThrow(
    (userId) => `/api/v4/users/${userId}/goals/${goalId}`,
    z.unknown(),
    { method: "DELETE" }
  )
}

// ============================================================================
// LLM context helpers
// ============================================================================

/**
 * Returns the top N active goals as a formatted string for LLM context injection.
 * Returns empty string if no active goals exist.
 *
 * NOTE: This is called synchronously in SendMessage. Goals are pre-fetched by
 * the useGoals hook and cached in the TanStack Query cache. This function reads
 * from a module-level cache populated by useGoals / refreshGoalsCache().
 *
 * Used by SendMessage to pipe user goals into each conversation turn,
 * so Ditto can reference and support them when relevant.
 */
let _cachedActiveGoals: Goal[] = []

/**
 * Update the in-memory goals cache. Called by useGoals whenever fresh data arrives.
 * This enables synchronous access to goals at prompt time.
 */
export function refreshGoalsCache(goals: Goal[]): void {
  _cachedActiveGoals = goals
    .filter((g) => !g.completed)
    .sort((a, b) => a.priority - b.priority)
    .slice(0, MAX_GOALS)
}

export function getGoalsContext(maxGoals = MAX_GOALS): string {
  const active = _cachedActiveGoals.slice(0, maxGoals)
  if (active.length === 0) return ""
  const list = active.map((g, i) => `${i + 1}. ${g.text}`).join("\n")
  return `User's current goals (remind them when relevant):\n${list}`
}
