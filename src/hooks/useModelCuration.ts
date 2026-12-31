import type { User } from "firebase/auth"
import {
  type QueryClient,
  useMutation,
  useQueryClient,
} from "@tanstack/solid-query"
import {
  ModelCurationResponse,
  ModelCurationResponseSchema,
  saveUserAcknowledgement,
  SaveUserAcknowledgementInput,
  starModel,
  StarModelResponse,
  unstarModel,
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

type AnswerState = "saving" | "saved" | "failed"

/**
 * Answers given since the app was opened, per account. A failed save stays here, so
 * the same question isn't asked again and again while saving doesn't work.
 */
const answersHere = new WeakMap<QueryClient, Map<string, AnswerState>>()

/**
 * The account's answers, for event handlers. `answered` reads the cache, because
 * `.data` throws in a handler while the query fetches again.
 *
 * `save` is not a `useMutation`: its `mutate()` is a Solid action, which would hold
 * back the closing dialog and the chosen model until the server answers.
 */
export function useAcknowledgements() {
  const queryClient = useQueryClient()
  useUserAcknowledgements()

  const here = () => {
    let answers = answersHere.get(queryClient)
    if (!answers) answersHere.set(queryClient, (answers = new Map()))
    return answers
  }
  const id = (user: User, key: string) => `${user.uid}\n${key}`

  /**
   * Whether the account answered, or `undefined` while that isn't known. "unsaved"
   * is an answer whose save failed.
   */
  const answered = (
    user: User,
    key: string
  ): boolean | "unsaved" | undefined => {
    const saved = queryClient
      .getQueryData<UserAcknowledgementsResponse>([
        USER_ACKNOWLEDGEMENTS_QUERY_KEY,
        user.uid,
      ])
      ?.acknowledgements.some((item) => item.acknowledgementKey === key)
    const given = here().get(id(user, key))
    if (saved || !given) return saved
    return given === "failed" ? "unsaved" : true
  }

  /** Saves an answer with the token of the account that gave it. */
  const save = async (user: User, input: SaveUserAcknowledgementInput) => {
    const answer = id(user, input.acknowledgementKey)
    here().set(answer, "saving")
    try {
      const saved = await saveUserAcknowledgement(input, user)
      here().set(answer, "saved")
      // A successful reply can be empty. The answer is remembered above, so the
      // loaded list stays as it is.
      if (!saved) return
      queryClient.setQueryData<UserAcknowledgementsResponse>(
        [USER_ACKNOWLEDGEMENTS_QUERY_KEY, user.uid],
        (cached) =>
          cached && {
            acknowledgements: [
              ...cached.acknowledgements.filter(
                (item) => item.acknowledgementKey !== input.acknowledgementKey
              ),
              saved,
            ],
          }
      )
    } catch (error) {
      here().set(answer, "failed")
      throw error
    }
  }

  return { answered, save }
}
