import { createEffect, onCleanup } from "solid-js"
import { useAuth } from "@/hooks/useAuth"
import {
  hasAcceptedCurrentTOS,
  useTermsOfService,
} from "@/hooks/useTermsOfService"
import {
  markTermsSendHoldSync,
  publishTermsSendHold,
} from "./conversationalOnboardingState"

const skipTOSForLocalTesting = () =>
  import.meta.env.DEV &&
  typeof window !== "undefined" &&
  new URLSearchParams(window.location.search).get("skipTos") === "1"

/**
 * Publishes whether the signed-in account has accepted the current Terms, so
 * every composer holds its send until it has (chatHeldForConsent,
 * DITTO-2776). Status still loading, or failed to load, holds: a send never
 * leaves on the assumption that consent was given. Mounted once, for the
 * signed-in app (FullApp). Renders nothing.
 */
export default function TermsSendHoldSync() {
  const { user } = useAuth()
  const tos = useTermsOfService()
  markTermsSendHoldSync()

  createEffect(
    () => {
      const uid = user()?.uid
      if (!uid) return null
      if (skipTOSForLocalTesting()) return { uid, terms: "accepted" as const }
      // `status` is null until it is known for this account (a cached
      // acceptance counts at once; a cached refusal is re-checked first).
      const status = tos.status
      const current = tos.tos
      if (!status || !current) return { uid, terms: "unknown" as const }
      return {
        uid,
        terms: hasAcceptedCurrentTOS(status, current, uid)
          ? ("accepted" as const)
          : ("owed" as const),
      }
    },
    (next) => {
      publishTermsSendHold(next)
    }
  )
  onCleanup(() => publishTermsSendHold(null))
  return null
}
