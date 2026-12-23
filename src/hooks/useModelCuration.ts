import { useMutation, useQueryClient } from "@tanstack/solid-query"
import {
  ModelCurationResponse,
  ModelCurationResponseSchema,
  saveUserAcknowledgement,
  SaveUserAcknowledgementInput,
  starModel,
  StarModelResponse,
  unstarModel,
  UserAcknowledgement,
  UserAcknowledgementsResponse,
  UserAcknowledgementsResponseSchema,
} from "@/api/modelCuration"
import { useAuth } from "@/hooks/useAuth"
import { useDittoQuery } from "@/lib/useDittoQuery"

const EMPTY_MODEL_CURATION: ModelCurationResponse = {
  dittoPicks: [],
  starredModelIds: [],
}

const EMPTY_ACKNOWLEDGEMENTS: UserAcknowledgementsResponse = {
  acknowledgements: [],
}

export const MODEL_CURATION_QUERY_KEY = "modelCuration"
export const USER_ACKNOWLEDGEMENTS_QUERY_KEY = "userAcknowledgements"

export function useModelCuration(options: { fallbackOnError?: boolean } = {}) {
  return useDittoQuery({
    queryKey:
      options.fallbackOnError === false
        ? [MODEL_CURATION_QUERY_KEY, "collections"]
        : MODEL_CURATION_QUERY_KEY,
    url: "/api/v5/models/preferences",
    schema: ModelCurationResponseSchema,
    fallback:
      options.fallbackOnError === false ? undefined : EMPTY_MODEL_CURATION,
    staleTime: 30 * 1000,
    retry: 2,
  })
}

export function useUserAcknowledgements() {
  return useDittoQuery({
    queryKey: USER_ACKNOWLEDGEMENTS_QUERY_KEY,
    url: "/api/v5/user-acknowledgements",
    schema: UserAcknowledgementsResponseSchema,
    fallback: EMPTY_ACKNOWLEDGEMENTS,
    staleTime: 30 * 1000,
    retry: 2,
  })
}

function useInvalidateModelCuration() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return () => {
    const userId = user()?.uid
    queryClient.invalidateQueries({ queryKey: [MODEL_CURATION_QUERY_KEY] })
    if (userId) {
      queryClient.invalidateQueries({
        queryKey: [MODEL_CURATION_QUERY_KEY, userId],
      })
    }
  }
}

export function useStarModel() {
  const invalidate = useInvalidateModelCuration()

  return useMutation<StarModelResponse, Error, string>(() => ({
    mutationFn: (modelId: string) => starModel(modelId),
    onSuccess: invalidate,
  }))
}

export function useUnstarModel() {
  const invalidate = useInvalidateModelCuration()

  return useMutation<StarModelResponse, Error, string>(() => ({
    mutationFn: (modelId: string) => unstarModel(modelId),
    onSuccess: invalidate,
  }))
}

export function useSaveUserAcknowledgement() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return useMutation<UserAcknowledgement, Error, SaveUserAcknowledgementInput>(
    () => ({
      mutationFn: (input: SaveUserAcknowledgementInput) =>
        saveUserAcknowledgement(input),
      onSuccess: () => {
        const userId = user()?.uid
        queryClient.invalidateQueries({
          queryKey: [USER_ACKNOWLEDGEMENTS_QUERY_KEY],
        })
        if (userId) {
          queryClient.invalidateQueries({
            queryKey: [USER_ACKNOWLEDGEMENTS_QUERY_KEY, userId],
          })
        }
      },
    })
  )
}
