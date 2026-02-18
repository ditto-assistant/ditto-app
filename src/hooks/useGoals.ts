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
    onMutate: async (text) => {
      // Cancel outgoing refetches to avoid race conditions
      await queryClient.cancelQueries({ queryKey: [GOALS_QUERY_KEY] })

      // Snapshot previous value for rollback
      const previous = queryClient.getQueryData([GOALS_QUERY_KEY])

      // Optimistically insert new goal
      queryClient.setQueryData([GOALS_QUERY_KEY], (old: Goal[] | undefined) => {
        const existingGoals = old ?? []
        const now = new Date().toISOString()
        return [
          ...existingGoals,
          {
            id: -Date.now(), // Temporary negative ID (backend will assign real ID)
            user_id: -1, // Placeholder - backend will assign real user_id
            text,
            completed: false,
            priority: existingGoals.length + 1,
            created_at: now,
            updated_at: now,
          } satisfies Goal,
        ]
      })

      return { previous }
    },
    onError: (error, _text, context) => {
      // Rollback to previous state on error
      if (context?.previous !== undefined) {
        queryClient.setQueryData([GOALS_QUERY_KEY], context.previous)
      }
      console.error("Failed to create goal:", error)
      toast.error("Failed to add goal")
    },
    onSettled: () => {
      // Refetch to sync with backend (fixes temp ID → real ID)
      queryClient.invalidateQueries({ queryKey: [GOALS_QUERY_KEY] })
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
    onMutate: async ({ goalId, updates }) => {
      await queryClient.cancelQueries({ queryKey: [GOALS_QUERY_KEY] })
      const previous = queryClient.getQueryData([GOALS_QUERY_KEY])

      // Optimistically update the goal in cache
      queryClient.setQueryData(
        [GOALS_QUERY_KEY],
        (old: Goal[] | undefined) =>
          old?.map((goal) =>
            goal.id === goalId ? { ...goal, ...updates } : goal
          ) ?? []
      )

      return { previous }
    },
    onError: (error, _vars, context) => {
      if (context?.previous !== undefined) {
        queryClient.setQueryData([GOALS_QUERY_KEY], context.previous)
      }
      console.error("Failed to update goal:", error)
      toast.error("Failed to update goal")
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: [GOALS_QUERY_KEY] })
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
    onMutate: async ({ goalId1, goalId2 }) => {
      await queryClient.cancelQueries({ queryKey: [GOALS_QUERY_KEY] })
      const previous = queryClient.getQueryData([GOALS_QUERY_KEY])

      // Optimistically swap priorities
      queryClient.setQueryData([GOALS_QUERY_KEY], (old: Goal[] | undefined) => {
        if (!old) return []

        const goal1 = old.find((g) => g.id === goalId1)
        const goal2 = old.find((g) => g.id === goalId2)
        if (!goal1 || !goal2) return old

        return old.map((goal) => {
          if (goal.id === goalId1) return { ...goal, priority: goal2.priority }
          if (goal.id === goalId2) return { ...goal, priority: goal1.priority }
          return goal
        })
      })

      return { previous }
    },
    onError: (error, _vars, context) => {
      if (context?.previous !== undefined) {
        queryClient.setQueryData([GOALS_QUERY_KEY], context.previous)
      }
      console.error("Failed to reorder goals:", error)
      toast.error("Failed to reorder goals")
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: [GOALS_QUERY_KEY] })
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
    onMutate: async (goalId) => {
      await queryClient.cancelQueries({ queryKey: [GOALS_QUERY_KEY] })
      const previous = queryClient.getQueryData([GOALS_QUERY_KEY])

      // Optimistically remove goal from cache
      queryClient.setQueryData(
        [GOALS_QUERY_KEY],
        (old: Goal[] | undefined) =>
          old?.filter((goal) => goal.id !== goalId) ?? []
      )

      return { previous }
    },
    onError: (error, _goalId, context) => {
      if (context?.previous !== undefined) {
        queryClient.setQueryData([GOALS_QUERY_KEY], context.previous)
      }
      console.error("Failed to delete goal:", error)
      toast.error("Failed to delete goal")
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: [GOALS_QUERY_KEY] })
    },
  }))
}
