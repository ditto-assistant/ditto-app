/**
 * useThoughtTrains - TanStack Query hooks for thought train management
 *
 * Wraps /api/v4/users/{id}/thought-trains endpoints with reactive query/mutation hooks.
 */

import { createMutation, useQueryClient } from "@tanstack/solid-query"
import { createMemo } from "solid-js"
import { toast } from "sonner-solid"
import {
  addThoughtTrainItem as apiAddThoughtTrainItem,
  createThoughtTrain as apiCreateThoughtTrain,
  deleteThoughtTrain as apiDeleteThoughtTrain,
  removeThoughtTrainItem as apiRemoveThoughtTrainItem,
  reorderThoughtTrainItems as apiReorderThoughtTrainItems,
  setActiveThoughtTrain as apiSetActiveThoughtTrain,
  updateThoughtTrain as apiUpdateThoughtTrain,
  GetThoughtTrainsResponseSchema,
  type ThoughtTrain,
} from "@/api/thoughtTrains"
import { useDittoQuery } from "@/lib/useDittoQuery"

// ============================================================================
// Query keys
// ============================================================================

export const THOUGHT_TRAINS_QUERY_KEY = "thought-trains" as const

// ============================================================================
// Queries
// ============================================================================

/**
 * Fetch all thought trains for the current user.
 */
export function useThoughtTrains() {
  return useDittoQuery({
    queryKey: THOUGHT_TRAINS_QUERY_KEY,
    url: (userId) => `/api/v4/users/${userId}/thought-trains`,
    schema: GetThoughtTrainsResponseSchema,
    transform: (data) => data.thought_trains,
    fallback: [] as ThoughtTrain[],
    staleTime: 60 * 1000, // 1 minute
  })
}

/**
 * Derived accessor: the currently active thought train (or null).
 */
export function useActiveThoughtTrain() {
  const query = useThoughtTrains()
  const active = createMemo(() => {
    if (query.isLoading) return null
    const trains = (query.data ?? []) as ThoughtTrain[]
    return trains.find((t) => t.is_active) ?? null
  })
  return { active, query }
}

// ============================================================================
// Mutations
// ============================================================================

/**
 * Create a new thought train.
 */
export function useCreateThoughtTrain() {
  const queryClient = useQueryClient()

  return createMutation(() => ({
    mutationFn: (name: string) => apiCreateThoughtTrain(name),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [THOUGHT_TRAINS_QUERY_KEY] })
    },
    onError: (error: Error) => {
      console.error("Failed to create thought train:", error)
      toast.error("Failed to create thought train")
    },
  }))
}

/**
 * Update a thought train's name.
 */
export function useUpdateThoughtTrain() {
  const queryClient = useQueryClient()

  return createMutation(() => ({
    mutationFn: ({
      trainId,
      updates,
    }: {
      trainId: number
      updates: { name?: string }
    }) => apiUpdateThoughtTrain(trainId, updates),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [THOUGHT_TRAINS_QUERY_KEY] })
    },
    onError: (error: Error) => {
      console.error("Failed to update thought train:", error)
      toast.error("Failed to update thought train")
    },
  }))
}

/**
 * Delete a thought train permanently.
 */
export function useDeleteThoughtTrain() {
  const queryClient = useQueryClient()

  return createMutation(() => ({
    mutationFn: (trainId: number) => apiDeleteThoughtTrain(trainId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [THOUGHT_TRAINS_QUERY_KEY] })
    },
    onError: (error: Error) => {
      console.error("Failed to delete thought train:", error)
      toast.error("Failed to delete thought train")
    },
  }))
}

/**
 * Add an item (subject or memory) to a thought train.
 */
export function useAddThoughtTrainItem() {
  const queryClient = useQueryClient()

  return createMutation(() => ({
    mutationFn: ({
      trainId,
      item,
    }: {
      trainId: number
      item: {
        item_type: "subject" | "memory"
        reference_id: string
        label: string
      }
    }) => apiAddThoughtTrainItem(trainId, item),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [THOUGHT_TRAINS_QUERY_KEY] })
    },
    onError: (error: Error) => {
      console.error("Failed to add item to thought train:", error)
      toast.error("Failed to add item")
    },
  }))
}

/**
 * Remove an item from a thought train.
 */
export function useRemoveThoughtTrainItem() {
  const queryClient = useQueryClient()

  return createMutation(() => ({
    mutationFn: ({
      trainId,
      itemId,
    }: {
      trainId: number
      itemId: number
    }) => apiRemoveThoughtTrainItem(trainId, itemId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [THOUGHT_TRAINS_QUERY_KEY] })
    },
    onError: (error: Error) => {
      console.error("Failed to remove item from thought train:", error)
      toast.error("Failed to remove item")
    },
  }))
}

/**
 * Reorder items within a thought train.
 */
export function useReorderThoughtTrainItems() {
  const queryClient = useQueryClient()

  return createMutation(() => ({
    mutationFn: ({
      trainId,
      itemIds,
    }: {
      trainId: number
      itemIds: number[]
    }) => apiReorderThoughtTrainItems(trainId, itemIds),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [THOUGHT_TRAINS_QUERY_KEY] })
    },
    onError: (error: Error) => {
      console.error("Failed to reorder thought train items:", error)
      toast.error("Failed to reorder items")
    },
  }))
}

/**
 * Set or clear the active thought train.
 */
export function useSetActiveThoughtTrain() {
  const queryClient = useQueryClient()

  return createMutation(() => ({
    mutationFn: (trainId: number | null) => apiSetActiveThoughtTrain(trainId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [THOUGHT_TRAINS_QUERY_KEY] })
    },
    onError: (error: Error) => {
      console.error("Failed to set active thought train:", error)
      toast.error("Failed to update active thought train")
    },
  }))
}
