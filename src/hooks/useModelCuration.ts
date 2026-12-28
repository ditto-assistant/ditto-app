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

/**
 * Loads the account's saved answers. A failed load stays an error: an empty list
 * would say that nothing was ever answered.
 */
export function useUserAcknowledgements() {
  return useDittoQuery({
    queryKey: USER_ACKNOWLEDGEMENTS_QUERY_KEY,
    url: "/api/v5/user-acknowledgements",
    schema: UserAcknowledgementsResponseSchema,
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

/**
 * Loads the saved answers and returns a check for event handlers: whether a key was
 * answered, or `undefined` while that isn't known. It reads the cache, because
 * `.data` throws in a handler while the query fetches again.
 */
export function useAcknowledgementCheck() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  useUserAcknowledgements()

  return (acknowledgementKey: string): boolean | undefined =>
    queryClient
      .getQueryData<UserAcknowledgementsResponse>([
        USER_ACKNOWLEDGEMENTS_QUERY_KEY,
        user()?.uid,
      ])
      ?.acknowledgements.some(
        (item) => item.acknowledgementKey === acknowledgementKey
      )
}

/**
 * Returns a function that saves an answer. The answer is in the cache before the
 * request goes out, so the same thing isn't asked twice in a row, and leaves it again
 * when the save fails.
 *
 * Not a `useMutation`: its `mutate()` is a Solid action, which would hold back the
 * closing dialog and the chosen model until the server answers.
 */
export function useSaveUserAcknowledgement() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return async (input: SaveUserAcknowledgementInput) => {
    // The account that answered, also if another one signs in meanwhile.
    const queryKey = [USER_ACKNOWLEDGEMENTS_QUERY_KEY, user()?.uid]
    const replaceCached = (answer?: UserAcknowledgement) =>
      queryClient.setQueryData<UserAcknowledgementsResponse>(
        queryKey,
        (cached) =>
          cached && {
            acknowledgements: [
              ...cached.acknowledgements.filter(
                (item) => item.acknowledgementKey !== input.acknowledgementKey
              ),
              ...(answer ? [answer] : []),
            ],
          }
      )
    // A load already on its way doesn't have this answer yet.
    await queryClient.cancelQueries({ queryKey })
    replaceCached(input)
    try {
      replaceCached(await saveUserAcknowledgement(input))
    } catch (error) {
      replaceCached()
      throw error
    }
  }
}
