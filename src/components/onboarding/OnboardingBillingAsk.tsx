import { lazy, Loading, Show } from "solid-js"
import { FLAG_ONBOARDING_CARD_TOP_UP } from "@/api/features"
import { OptionalLazyBoundary } from "@/components/ChatFeedErrorBoundary"
import { useAuth } from "@/hooks/useAuth"
import { useCachedFeature, useCachedRolloutHalf } from "@/hooks/useFeatures"
import { pendingAgentThread } from "@/hooks/usePendingAgentThread"
import { useThreads } from "@/hooks/useThreads"
import { resolveMainAgentIdentity } from "@/lib/mainAgentIdentity"
import { isNativePlatform } from "@/lib/platform"

const OnboardingBillingCard = lazy(() => import("./OnboardingBillingCard"))

/**
 * Where the card ask may appear (DITTO-2144): on the web, in the person's own
 * Main conversation. The card decides whether it does. It loads on its own,
 * after the chat, and a failure there never touches the composer below it.
 *
 * During a percentage rollout the half without the card runs the same rules and
 * draws nothing, so that both halves report the moment they would be asked.
 */
export default function OnboardingBillingAsk(props: {
  /** The active Space is the person's own, not a shared or company one. */
  personal: boolean
}) {
  const flag = useCachedFeature(FLAG_ONBOARDING_CARD_TOP_UP)
  const half = useCachedRolloutHalf(FLAG_ONBOARDING_CARD_TOP_UP)
  const { user } = useAuth()
  const { activeThreadId, sessions, sidebarAgents } = useThreads()
  const onMain = () => {
    const id = activeThreadId()
    // No thread open is Main, unless a new chat is being drafted.
    if (!id) return !pendingAgentThread()
    return (
      id === "main" ||
      id ===
        resolveMainAgentIdentity("", sidebarAgents(), sessions()).mainThreadId
    )
  }
  return (
    <Show
      when={
        !isNativePlatform() && (flag() || half()) && props.personal && onMain()
          ? user()?.uid
          : undefined
      }
      keyed
    >
      {(uid) => (
        <OptionalLazyBoundary name="OnboardingBillingCard">
          <Loading fallback={null}>
            <OnboardingBillingCard uid={uid} offered={flag()} />
          </Loading>
        </OptionalLazyBoundary>
      )}
    </Show>
  )
}
