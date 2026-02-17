/**
 * useGoals - TanStack Query hooks for backend-backed goal management
 *
 * Wraps /api/v4/users/{id}/goals endpoints with reactive query/mutation hooks.
 * Also keeps the in-memory goals cache in sync for synchronous LLM context access.
 */

import { createMutation, useQueryClient } from "@tanstack/solid-query"
import { createEffect } from "solid-js"
import { toast } from "sonner-solid"
import {
  createGoal as apiCreateGoal,
  deleteGoal as apiDeleteGoal,
  getGoals as apiGetGoals,
  swapGoalPriorities as apiSwapGoalPriorities,
  updateGoal as apiUpdateGoal,
  type Goal,
  GoalsPageResponseSchema,
  refreshGoalsCache,
} from "@/api/goals"
import { useDittoQuery } from "@/lib/useDittoQuery"

// ============================================================================
// Query keys
// ============================================================================

export const GOALS_QUERY_KEY = "goals" as const

// ============================================================================
// Queries
// ============================================================================

/**
 * Fetch all goals (active + completed) for the current user.
 * Also keeps the in-memory LLM context cache updated reactively.
 */
export function useGoals() {
  const query = useDittoQuery({
    queryKey: GOALS_QUERY_KEY,
    url: (userId) => `/api/v4/users/${userId}/goals`,
    schema: GoalsPageResponseSchema,
    transform: (data) => data.items ?? [],
    fallback: [] as Goal[],
    staleTime: 60 * 1000, // 1 minute
  })

  // Keep in-memory cache in sync for synchronous getGoalsContext()
  createEffect(() => {
    if (!query.isLoading && query.data) {
      refreshGoalsCache(query.data)
    }
  })

  return query
}

// ============================================================================
// Mutations
// ============================================================================

/**
 * Create a new goal.
 */
export function useCreateGoal() {
  const queryClient = useQueryClient()

  return createMutation(() => ({
    mutationFn: (text: string) => apiCreateGoal(text),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [GOALS_QUERY_KEY] })
    },
    onError: (error) => {
      console.error("Failed to create goal:", error)
      toast.error("Failed to add goal")
    },
  }))
}

/**
 * Update a goal's text, completed state, or priority.
 */
export function useUpdateGoal() {
  const queryClient = useQueryClient()

  return createMutation(() => ({
    mutationFn: ({
      goalId,
      updates,
    }: {
      goalId: number
      updates: { text?: string; completed?: boolean; priority?: number }
    }) => apiUpdateGoal(goalId, updates),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [GOALS_QUERY_KEY] })
    },
    onError: (error) => {
      console.error("Failed to update goal:", error)
      toast.error("Failed to update goal")
    },
  }))
}

/**
 * Swap priorities between two goals (reorder).
 */
export function useSwapGoalPriorities() {
  const queryClient = useQueryClient()

  return createMutation(() => ({
    mutationFn: ({ goalId1, goalId2 }: { goalId1: number; goalId2: number }) =>
      apiSwapGoalPriorities(goalId1, goalId2),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [GOALS_QUERY_KEY] })
    },
    onError: (error) => {
      console.error("Failed to reorder goals:", error)
      toast.error("Failed to reorder goals")
    },
  }))
}

/**
 * Delete a goal permanently.
 */
export function useDeleteGoal() {
  const queryClient = useQueryClient()

  return createMutation(() => ({
    mutationFn: (goalId: number) => apiDeleteGoal(goalId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [GOALS_QUERY_KEY] })
    },
    onError: (error) => {
      console.error("Failed to delete goal:", error)
      toast.error("Failed to delete goal")
    },
  }))
}
