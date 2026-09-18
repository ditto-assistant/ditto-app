import { createEffect, Show, untrack } from "solid-js"
import { V2Glyph, V2Icon } from "@/components/v2/V2Brand"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import {
  hasUnfinishedV2OnboardingWork,
  resumeV2Onboarding,
  v2OnboardingStateRevision,
} from "@/components/v2/v2OnboardingState"
import { useRunningJobCount } from "@/hooks/useAgentJobs"
import { requestAgentTasksContextual } from "@/hooks/useAgentTaskNavigation"
import { useAuth } from "@/hooks/useAuth"
import { requestMainAgent } from "@/hooks/useHomeScreen"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { pendingAgentThread } from "@/hooks/usePendingAgentThread"
import { V2_DESKTOP_MEDIA_QUERY } from "@/lib/v2Shell"
import { canAccessAuthenticatedRoutes } from "@/lib/authAccess"
import { T } from "@/i18n"

export default function V2HomeSurface() {
  const { count: runningJobCount } = useRunningJobCount()
  const isDesktop = useMediaQuery(V2_DESKTOP_MEDIA_QUERY)

  return (
    <section class="v2-home-surface" aria-label="Chats home">
      <Show
        when={!pendingAgentThread()}
        fallback={
          <section class="v2-thread-zero" aria-label="New chat">
            <span class="v2-thread-zero-avatar" aria-hidden="true">
              <V2Glyph />
            </span>
            <h2>New chat in {pendingAgentThread()?.agentName}</h2>
            <p>
              <T>Your first message starts a separate chat with this Ditto.</T>
            </p>
          </section>
        }
      >
        <Show when={isDesktop()} fallback={<V2NarrowChatHome />}>
          <Show when={runningJobCount() > 0} fallback={<V2ThreadEmptyState />}>
            <button
              type="button"
              class="v2-whats-next"
              onClick={requestAgentTasksContextual}
            >
              <span>What’s next</span>
              <strong>
                {runningJobCount()}{" "}
                {runningJobCount() === 1 ? "task is" : "tasks are"} in progress
              </strong>
              <small>
                Open the real task queue without leaving this workspace behind.
              </small>
            </button>
          </Show>
        </Show>
      </Show>
    </section>
  )
}

function V2NarrowChatHome() {
  const surfaces = useSurfaceCoordinator()
  const auth = useAuth()
  // Only an empty home entry mounts this adapter. Opening the drawer, changing
  // filters, or refreshing auth cannot replace an existing chat/draft target.
  let entered = false
  createEffect(() => {
    if (
      entered ||
      auth.isLoading() ||
      !canAccessAuthenticatedRoutes(auth.user())
    )
      return
    if (surfaces.activeThreadId() || pendingAgentThread()) return
    entered = true
    untrack(() => surfaces.openNewChat())
  })
  return <V2ThreadEmptyState />
}

export function V2ThreadEmptyState() {
  const auth = useAuth()

  // Skipping a setup card should never be a one-way door. An account that put
  // setup off gets it back here — the one screen it is guaranteed to return to.
  const canResumeSetup = () => {
    v2OnboardingStateRevision()
    return hasUnfinishedV2OnboardingWork(auth.user()?.uid ?? "")
  }

  return (
    <section class="v2-thread-zero" aria-label="Start a conversation">
      <div class="v2-thread-zero-compact">
        <div class="v2-thread-zero-copy">
          <span class="v2-thread-zero-avatar" aria-hidden="true">
            <V2Glyph />
          </span>
          <h2>Start with what you need</h2>
          <p>
            Ask Ditto to find something, make something, or take the next step.
          </p>
          <Show when={canResumeSetup()}>
            <button
              type="button"
              class="v2-onboarding-resume"
              onClick={() => {
                resumeV2Onboarding(auth.user()?.uid ?? "")
                requestMainAgent()
              }}
            >
              <V2Icon name="card-stack-check" />
              Finish setting up Ditto
            </button>
          </Show>
        </div>
      </div>
    </section>
  )
}
