import { useQueryClient } from "@tanstack/solid-query"
import { createEffect, createMemo, onCleanup, untrack } from "solid-js"
import { useAuth } from "@/hooks/useAuth"
import {
  hasAcceptedCurrentTOS,
  useTermsOfService,
} from "@/hooks/useTermsOfService"
import { isBlockedAccountError } from "@/lib/blockedAccount"
import { writeTermsConsentSnapshot } from "@/lib/tosConsentSnapshot"
import {
  answerTermsRetry,
  markTermsSendHoldSync,
  publishTermsSendHold,
  type TermsSendState,
} from "./conversationalOnboardingState"

const skipTOSForLocalTesting = () =>
  import.meta.env.DEV &&
  typeof window !== "undefined" &&
  new URLSearchParams(window.location.search).get("skipTos") === "1"

/** Backoff between automatic re-reads while the Terms read is failing. */
export const TERMS_RETRY_DELAYS_MS = [2_000, 5_000, 10_000, 30_000, 60_000]

/**
 * Publishes whether the signed-in account has accepted the current Terms, so
 * every composer holds its send until it has (chatHeldForConsent,
 * DITTO-2776). Still loading is `unknown`; a failed read with nothing cached
 * is `error`. Both hold, because the backend does not enforce consent on
 * prompts yet (DITTO-2938), but `error` keeps Home usable and is re-read
 * with backoff (and on the hint's Retry) until it resolves. Mounted once, for
 * the signed-in app (FullApp). Renders nothing.
 */
export default function TermsSendHoldSync() {
  const { user } = useAuth()
  const tos = useTermsOfService()
  const queryClient = useQueryClient()
  markTermsSendHoldSync()

  const retry = () => {
    void queryClient.refetchQueries({ queryKey: ["tosStatus"] })
    void queryClient.refetchQueries({ queryKey: ["termsOfService"] })
  }
  onCleanup(answerTermsRetry(retry))

  // A failed read stays `error` through its own re-reads until an answer
  // (accepted or owed) arrives. A query with no data goes back to pending,
  // its error cleared, while it refetches; reading that as `unknown` swapped
  // Home's dashboard for its skeleton on every retry (remounting it, losing
  // a typed question) and restarted the backoff each time.
  let erroredFor: string | null = null

  // A memo, so the effect below (and its backoff) wakes only when the account
  // or its Terms state changes. A Solid 2 effect has no equality check: fed
  // straight from this compute, it re-ran on every refetch, and its cleanup
  // restarted the backoff at the first delay each time.
  const key = createMemo((): string | null => {
    const uid = user()?.uid
    if (!uid) return null
    if (skipTOSForLocalTesting()) return `accepted:${uid}`
    // `status` is null until it is known for this account (a cached
    // acceptance counts at once; a cached refusal is re-checked first).
    const status = tos.status
    const current = tos.tos
    let terms: TermsSendState
    if (status && current) {
      erroredFor = null
      terms = hasAcceptedCurrentTOS(status, current, uid) ? "accepted" : "owed"
    } else if (tos.error) {
      erroredFor = uid
      terms = "error"
    } else terms = erroredFor === uid ? "error" : "unknown"
    return `${terms}:${uid}`
  })

  createEffect(key, (key) => {
    if (!key) {
      publishTermsSendHold(null)
      return
    }
    const split = key.indexOf(":")
    const terms = key.slice(0, split) as TermsSendState
    const uid = key.slice(split + 1)
    publishTermsSendHold({ uid, terms })
    if (terms === "accepted") {
      const version = untrack(() => tos.tos?.version)
      if (version) writeTermsConsentSnapshot(uid, "consented", version)
    } else if (terms === "owed") {
      writeTermsConsentSnapshot(uid, "owed")
    }
    if (terms !== "error") return
    if (isBlockedAccountError(untrack(() => tos.error))) return
    // Re-read with backoff while the read keeps failing; an answer stops it.
    let attempt = 0
    let timer: ReturnType<typeof setTimeout>
    const schedule = () => {
      const delay =
        TERMS_RETRY_DELAYS_MS[
          Math.min(attempt, TERMS_RETRY_DELAYS_MS.length - 1)
        ]
      timer = setTimeout(() => {
        attempt += 1
        retry()
        schedule()
      }, delay)
    }
    schedule()
    // Reconnected: read now rather than at the end of a long delay. The query
    // client does not do it for a page that was opened offline.
    const reconnected = () => {
      clearTimeout(timer)
      attempt = 0
      retry()
      schedule()
    }
    window.addEventListener("online", reconnected)
    return () => {
      clearTimeout(timer)
      window.removeEventListener("online", reconnected)
    }
  })
  onCleanup(() => publishTermsSendHold(null))
  return null
}
