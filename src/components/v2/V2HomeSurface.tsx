import { createEffect, createMemo, For, Show, untrack } from "solid-js"
import { WELCOME_SUGGESTION_FALLBACKS } from "@/api/welcomeSuggestions"
import { useComposeContext } from "@/contexts/ComposeContext"
import { V2Icon } from "@/components/v2/V2Brand"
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
import { useWelcomeSuggestions } from "@/hooks/useWelcomeSuggestions"
import { pendingAgentThread } from "@/hooks/usePendingAgentThread"
import { V2_DESKTOP_MEDIA_QUERY } from "@/lib/v2Shell"
import { canAccessAuthenticatedRoutes } from "@/lib/authAccess"

export default function V2HomeSurface() {
  const { count: runningJobCount } = useRunningJobCount()
  const isDesktop = useMediaQuery(V2_DESKTOP_MEDIA_QUERY)

  return (
    <section class="v2-home-surface" aria-label="Chats home">
      <Show
        when={!pendingAgentThread()}
        fallback={
          <V2ThreadEmptyState
            heading={
              pendingAgentThread()?.agentId === "main"
                ? "What can I help with?"
                : `Message ${pendingAgentThread()?.agentName ?? "Ditto"}`
            }
          />
        }
      >
        <Show when={isDesktop()} fallback={<V2NarrowChatHome />}>
          <Show when={runningJobCount() > 0} fallback={<V2ThreadEmptyState />}>
            <button
              type="button"
              class="v2-whats-next"
              onClick={requestAgentTasksContextual}
            >
              <strong>
                {runningJobCount()} {runningJobCount() === 1 ? "task" : "tasks"}{" "}
                in progress
              </strong>
              <span>View tasks</span>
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

export function V2ThreadEmptyState(props: { heading?: string } = {}) {
  const auth = useAuth()
  const compose = useComposeContext()
  const welcomeSuggestions = useWelcomeSuggestions()
  const starters = createMemo(() =>
    welcomeSuggestions.isPending
      ? WELCOME_SUGGESTION_FALLBACKS
      : (welcomeSuggestions.data?.suggestions ?? WELCOME_SUGGESTION_FALLBACKS)
  )
  const starterIcons = ["memory-dropdown", "doc", "search"] as const

  // Skipping a setup card should never be a one-way door. An account that put
  // setup off gets it back here — the one screen it is guaranteed to return to.
  const canResumeSetup = () => {
    v2OnboardingStateRevision()
    return hasUnfinishedV2OnboardingWork(auth.user()?.uid ?? "")
  }

  return (
    <section class="v2-thread-zero" aria-label="Start a conversation">
      <div class="v2-thread-zero-compact">
        <Show
          when={
            !pendingAgentThread() || pendingAgentThread()?.agentId === "main"
          }
        >
          <span class="v2-studio-home-mark" role="img" aria-label="Ditto" />
        </Show>
        <div class="v2-thread-zero-copy">
          <h2>{props.heading ?? "What can I help with?"}</h2>
          <Show when={!compose.message().trim()}>
            <div
              class="v2-chat-starters"
              role="group"
              aria-label="Start with a prompt"
            >
              <For each={starters()}>
                {(starter, index) => (
                  <button
                    type="button"
                    onClick={() => {
                      // User supplies the subject; nothing is sent until they submit.
                      if (compose.message().trim()) return
                      compose.setMessage(starter.prompt)
                      compose.focusMainInput()
                    }}
                  >
                    <V2Icon
                      name={starterIcons[index()] ?? "memory-dropdown"}
                      size={16}
                    />
                    <span>{starter.label}</span>
                  </button>
                )}
              </For>
            </div>
          </Show>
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
