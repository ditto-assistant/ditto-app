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
  // What the previous scope last saw, while a scope switch settles.
  let previousAccountData: string | undefined
  let previousUpdatedAt: number | undefined
  let lastUpdatedAt: number | undefined
  let sawPendingSinceSwitch = false
  createEffect(
    () => ({
      nextUID: accountUID(),
      updatedAt: query.dataUpdatedAt,
      error: query.error,
      placeholder: !!query.isPlaceholderData,
      data: query.isSuccess ? snapshot(queryData(query)) : undefined,
    }),
    ({ nextUID, updatedAt, error, placeholder, data }) => {
      if (!nextUID || nextUID !== uid) {
        uid = nextUID
        const shown = untrack(value)
        if (shown !== undefined) {
          previousAccountData = JSON.stringify(shown)
          previousUpdatedAt = lastUpdatedAt
        } else if (!nextUID) {
          previousAccountData = undefined
          previousUpdatedAt = undefined
        }
        sawPendingSinceSwitch = false
        setValue(undefined)
      }
      if (!nextUID) return
      if (hasErrorStatus(error, 401) || hasErrorStatus(error, 403)) {
        setValue(undefined)
        return
      }
      // Placeholder data is another key's answer, possibly another
      // account's; only a settled answer for this key is published.
      if (placeholder || data === undefined) {
        sawPendingSinceSwitch = true
        return
      }
      // Query data reconciles in place across key changes, so right after
      // a scope switch it can still be the previous scope's. Suppress an
      // identical payload only while the query has neither gone pending nor
      // produced a different dataUpdatedAt; once the new scope settles, an
      // equal payload (such as two empty spaces returning `[]`) is real.
      if (previousAccountData !== undefined) {
        const samePayload = JSON.stringify(data) === previousAccountData
        const stillSameSnapshot =
          !sawPendingSinceSwitch &&
          (updatedAt === previousUpdatedAt || updatedAt === 0)
        if (samePayload && stillSameSnapshot) return
        previousAccountData = undefined
        previousUpdatedAt = undefined
      }
      lastUpdatedAt = updatedAt
      setValue(() => data)
    }
  )
  return value
}
