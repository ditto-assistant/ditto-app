import { type Accessor, createEffect, createSignal } from "solid-js"
import { useAuth } from "@/hooks/useAuth"
import { deepData } from "@/lib/queryData"
import { hasErrorStatus } from "@/types/errors"

type ResettableQuery<D> = {
  isSuccess: boolean
  isRefetchError?: boolean
  data?: D
  error?: unknown
}

/**
 * Keep a settled same-user query value in an effect-owned signal. Reading a
 * Solid Query resource from a render memo can suspend the whole surface during
 * a reset, replacing open forms, drafts and scroll position.
 *
 * A successful empty response replaces the retained value; auth loss/change and
 * explicit auth failures clear it so data cannot cross accounts.
 */
export function useRetainedQueryData<Q extends ResettableQuery<unknown>>(
  query: Q
): Accessor<Q["data"] | undefined> {
  type D = Q["data"]
  const { user } = useAuth()
  const [value, setValue] = createSignal<D>()
  let uid = user()?.uid
  createEffect(
    () => {
      const nextUID = user()?.uid
      return {
        nextUID,
        error: query.error,
        data:
          query.isSuccess && nextUID ? (deepData(query.data) as D) : undefined,
      }
    },
    ({ nextUID, error, data }) => {
      if (!nextUID || nextUID !== uid) {
        uid = nextUID
        setValue(undefined)
      }
      if (!nextUID) return
      if (hasErrorStatus(error, 401) || hasErrorStatus(error, 403)) {
        setValue(undefined)
        return
      }
      if (data === undefined) return
      setValue(() => data)
    }
  )
  return value
}
