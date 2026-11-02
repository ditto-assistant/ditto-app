import {
  type Accessor,
  createEffect,
  createSignal,
  snapshot,
  untrack,
} from "solid-js"
import { queryData } from "@/lib/queryData"
import { hasErrorStatus } from "@/types/errors"

/**
 * A query's last successful value, retained across same-account resets so a
 * background reset never empties a list, and never carried across an account
 * switch.
 *
 * Query resources are read by effects so background resets cannot register
 * the Settings Suspense boundary. Keep the last successful value while a
 * same-user reset fetches; a settled empty response remains authoritative.
 */
export function retainedQueryData<D>(
  accountUID: Accessor<string | undefined>,
  query: {
    isSuccess: boolean
    dataUpdatedAt: number
    isRefetchError: boolean
    isPlaceholderData?: boolean
    data: D | undefined
    error?: unknown
  }
): Accessor<D | undefined> {
  const [value, setValue] = createSignal<D>()
  let uid = accountUID()
  // What the previous account last saw, while an account switch settles.
  let previousAccountData: string | undefined
  createEffect(
    () => ({
      nextUID: accountUID(),
      updatedAt: query.dataUpdatedAt,
      error: query.error,
      placeholder: !!query.isPlaceholderData,
      data: query.isSuccess ? snapshot(queryData(query)) : undefined,
    }),
    ({ nextUID, error, placeholder, data }) => {
      if (!nextUID || nextUID !== uid) {
        uid = nextUID
        const shown = untrack(value)
        previousAccountData =
          shown === undefined ? undefined : JSON.stringify(shown)
        setValue(undefined)
      }
      if (!nextUID) return
      if (hasErrorStatus(error, 401) || hasErrorStatus(error, 403)) {
        setValue(undefined)
        return
      }
      // Placeholder data is another key's answer, possibly another
      // account's; only a settled answer for this key is published.
      if (placeholder || data === undefined) return
      // Query data reconciles in place across key changes, so right after
      // an account switch it can still be the previous account's. Never
      // republish exactly what that account saw; anything else is this
      // account's own answer.
      if (previousAccountData !== undefined) {
        if (JSON.stringify(data) === previousAccountData) return
        previousAccountData = undefined
      }
      setValue(() => data)
    }
  )
  return value
}
