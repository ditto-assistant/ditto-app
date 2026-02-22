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
