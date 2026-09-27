import { createEffect, createSignal } from "solid-js"
import { useAuth } from "@/hooks/useAuth"
import { hasErrorStatus } from "@/types/errors"

type ResettableQuery<D> = {
  isSuccess: boolean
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
export function useRetainedQueryData<D>(query: ResettableQuery<D>) {
  const { user } = useAuth()
  const [value, setValue] = createSignal<D>()
  let uid = user()?.uid
  let lastData: D | undefined
  let dataUID = uid
  createEffect(() => {
    const nextUID = user()?.uid
    const error = query.error
    const data = query.isSuccess && nextUID ? query.data : undefined
    if (!nextUID || nextUID !== uid) {
      uid = nextUID
      setValue(undefined)
    }
    if (!nextUID) return
    if (hasErrorStatus(error, 401) || hasErrorStatus(error, 403)) {
      setValue(undefined)
      return
    }
    if (data === undefined || (data === lastData && nextUID !== dataUID)) return
    lastData = data
    dataUID = nextUID
    setValue(() => data)
  })
  return value
}
