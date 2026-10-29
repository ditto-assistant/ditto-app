import { queryData } from "@/lib/queryData"
import { useNavigate } from "@solidjs/router"
import { createEffect, createMemo, For, Show } from "solid-js"
import { WELCOME_SUGGESTION_FALLBACKS } from "@/api/welcomeSuggestions"
import { useComposeContext } from "@/contexts/ComposeContext"
import { V2Icon } from "@/components/v2/V2Brand"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useRunningJobCount } from "@/hooks/useAgentJobs"
import { requestAgentTasksContextual } from "@/hooks/useAgentTaskNavigation"
import { useAuth } from "@/hooks/useAuth"
import { useOnboardingProfile } from "@/hooks/useOnboardingProfile"
import {
  effectiveOnboardingProfile,
  onboardingLocalRevision,
} from "@/lib/onboardingLocalState"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { useWelcomeSuggestions } from "@/hooks/useWelcomeSuggestions"
import { useWorkflowStarter } from "@/hooks/useWorkflowRecommendations"
import { msg, useT } from "@/i18n"
import { starterLabel } from "@/lib/workflowRecommendations"
import { pendingAgentThread } from "@/hooks/usePendingAgentThread"
import { V2_DESKTOP_MEDIA_QUERY } from "@/lib/v2Shell"
import { canAccessAuthenticatedRoutes } from "@/lib/authAccess"
import { useThreads } from "@/hooks/useThreads"
import { activeBotFor } from "./v2ActiveBot"
import { botStarters } from "./v2BotStarters"
import V2AgentAvatar from "./V2AgentAvatar"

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
          <Show when={runningJobCount() > 0}>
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
          <V2ThreadEmptyState />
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
  createEffect(
    () =>
      !auth.isLoading() &&
      canAccessAuthenticatedRoutes(auth.user()) &&
      !surfaces.activeThreadId() &&
      !pendingAgentThread(),
    (canEnter) => {
      if (entered || !canEnter) return
      entered = true
      surfaces.openNewChat()
    }
  )
  return <V2ThreadEmptyState />
}

/**
 * The router's navigate when this surface is mounted under one (the app), or a
 * full navigation when it is not (isolated mounts). The empty state should not
 * depend on where it is hosted just to offer a way back into setup.
 */
function useOptionalNavigate(): (path: string) => void {
  try {
    const navigate = useNavigate()
    return (path) => navigate(path)
  } catch {
    return (path) => window.location.assign(path)
  }
}

export function V2ThreadEmptyState(props: { heading?: string } = {}) {
  // An empty chat with another bot introduces that bot, not Ditto.
  const threads = useThreads()
  const bot = createMemo(() =>
    activeBotFor(
      threads.activeThreadId(),
      threads.sessions(),
      threads.sidebarAgents?.() ?? []
    )
  )
  const heading = () =>
    props.heading ??
    (bot()
      ? t(msg("Message {{name}}"), { name: bot()!.name })
      : t(msg("What can I help with?")))
  const botDescription = () => {
    const value = bot()?.metadata.description
    return typeof value === "string" ? value.trim() : ""
  }
  const auth = useAuth()
  const navigate = useOptionalNavigate()
  const onboarding = useOnboardingProfile()
  const compose = useComposeContext()
  const welcomeSuggestions = useWelcomeSuggestions()
  const t = useT()
  // At most one a week: a suggested workflow the person keeps asking for,
  // in place of the last everyday starter so the row stays three long.
  const workflowStarter = useWorkflowStarter()
  const suggestedWorkflow = () =>
    !bot() &&
    (!pendingAgentThread() || pendingAgentThread()?.agentId === "main")
      ? workflowStarter.recommendation()
      : undefined
  const starters = createMemo(() => {
    // A bot's chat starts from what that bot does, not Main's suggestions.
    const current = bot()
    if (current) return botStarters(current, t)
    const list = welcomeSuggestions.isPending
      ? WELCOME_SUGGESTION_FALLBACKS
      : (queryData(welcomeSuggestions)?.suggestions ??
        WELCOME_SUGGESTION_FALLBACKS)
    return suggestedWorkflow() ? list.slice(0, 2) : list
  })
  const starterIcons = ["memory-dropdown", "doc", "search"] as const

  // Skipping a setup card should never be a one-way door. An account that put
  // setup off gets it back here — the one screen it is guaranteed to return to.
  const canResumeSetup = () => {
    onboardingLocalRevision()
    if (!onboarding.settled()) return false
    const profile = effectiveOnboardingProfile(
      auth.user()?.uid ?? "",
      onboarding.profile(),
      onboarding.unavailable()
    )
    if (!profile.exists || profile.completedAt) return false
    return (
      !!profile.dismissedAt || Object.values(profile.steps).includes("skipped")
    )
  }

  return (
    <Show
      when={!compose.departingPrompt?.()}
      fallback={
        // Enter was pressed; the chat it opens is still being placed. Show the
        // message where it will land so the feed is never empty in between.
        <section class="v2-thread-departing" aria-label="Sending your message">
          <p class="v2-thread-departing__bubble">
            {compose.departingPrompt?.()}
          </p>
        </section>
      }
    >
      <section class="v2-thread-zero" aria-label="Start a conversation">
        <div class="v2-thread-zero-compact">
          <Show
            when={
              !pendingAgentThread() || pendingAgentThread()?.agentId === "main"
            }
          >
            <Show
              when={bot()}
              fallback={
                <span
                  class="v2-studio-home-mark"
                  role="img"
                  aria-label="Ditto"
                />
              }
            >
              {(bot) => <V2AgentAvatar agent={bot()} size={56} />}
            </Show>
          </Show>
          <div class="v2-thread-zero-copy">
            <h2>{heading()}</h2>
            <Show when={botDescription()}>
              <p class="v2-thread-zero-bot">{botDescription()}</p>
            </Show>
            {/* Starters step aside while a draft exists but keep their space,
              so the greeting does not jump on the first keystroke. */}
            <div
              class="v2-chat-starters"
              role="group"
              aria-label="Start with a prompt"
              data-drafting={compose.message().trim() ? "true" : undefined}
              aria-hidden={compose.message().trim() ? "true" : undefined}
              inert={!!compose.message().trim()}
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
              <Show when={suggestedWorkflow()}>
                {(recommendation) => (
                  // One chip, two buttons: the prompt, and a small × that
                  // closes it for good (remembered for this suggestion).
                  <span class="v2-chat-starter-dismissible">
                    <button
                      type="button"
                      data-workflow-starter
                      onClick={() => workflowStarter.open(recommendation())}
                    >
                      <V2Icon name="workflow" size={16} />
                      <span>{starterLabel(recommendation().title, t)}</span>
                    </button>
                    <button
                      type="button"
                      class="v2-chat-starter-dismiss"
                      data-workflow-starter-dismiss
                      aria-label={t(msg("Don't show this suggestion"))}
                      title={t(msg("Don't show this suggestion"))}
                      onClick={() => workflowStarter.dismiss(recommendation())}
                    >
                      <V2Icon name="close" size={12} />
                    </button>
                  </span>
                )}
              </Show>
            </div>
            <Show when={canResumeSetup()}>
              <button
                type="button"
                class="v2-onboarding-resume"
                onClick={() => navigate("/onboarding?resume=1")}
              >
                <V2Icon name="card-stack-check" />
                Finish setting up Ditto
              </button>
            </Show>
          </div>
        </div>
      </section>
    </Show>
  )
}
