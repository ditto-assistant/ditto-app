import { queryData } from "@/lib/queryData"
import { useLocation } from "@solidjs/router"
import { createEffect, createMemo, For, lazy, Loading, Show } from "solid-js"
import { FLAG_CHAT_CONNECTORS, FLAG_CHAT_ONBOARDING } from "@/api/features"
import { ConnectorListSchema } from "@/api/connectors"
import { WELCOME_SUGGESTION_FALLBACKS } from "@/api/welcomeSuggestions"
import { ChatAppConnectionsCard } from "@/components/chat-message/ChatAppConnectionsCard"
import { useComposeContext } from "@/contexts/ComposeContext"
import { BrandIcon } from "@/components/shell/Brand"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useRunningJobCount } from "@/hooks/useAgentJobs"
import { requestAgentTasksContextual } from "@/hooks/useAgentTaskNavigation"
import { useAuth } from "@/hooks/useAuth"
import { useFeature } from "@/hooks/useFeatures"
import { useHasConnectedApps } from "@/hooks/useHasConnectedApps"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { useWelcomeSuggestions } from "@/hooks/useWelcomeSuggestions"
import { useWorkflowStarter } from "@/hooks/useWorkflowRecommendations"
import { msg, useT } from "@/i18n"
import { starterLabel } from "@/lib/workflowRecommendations"
import { pendingAgentThread } from "@/hooks/usePendingAgentThread"
import { DESKTOP_MEDIA_QUERY } from "@/lib/shell"
import { isMainAgentID } from "@/lib/mainAgentIdentity"
import { canAccessAuthenticatedRoutes } from "@/lib/authAccess"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { parsePathToView } from "@/lib/viewRoutes"
import { useThreads } from "@/hooks/useThreads"
import { activeBotFor } from "./activeBot"
import {
  botStarters,
  CHAT_ONBOARDING_APPS,
  connectAppsStarters,
} from "./botStarters"
import AgentAvatar from "./AgentAvatar"

const ContinueHome = lazy(() => import("@/components/continuity/ContinueHome"))

export default function HomeSurface() {
  const location = useLocation()
  const liveHome = () =>
    new URLSearchParams(location.search).get("continueHome") === "1" &&
    !pendingAgentThread()
  return (
    <Show when={liveHome()} fallback={<ChatHomeSurface />}>
      <div
        class="absolute inset-0 overflow-y-auto overscroll-contain bg-background"
        data-continue-home-scroll
      >
        <Loading
          fallback={
            <div
              class="h-80 animate-pulse rounded-3xl bg-muted"
              aria-label="Loading your home"
            />
          }
        >
          <ContinueHome />
        </Loading>
      </div>
    </Show>
  )
}

function ChatHomeSurface() {
  const { count: runningJobCount } = useRunningJobCount()
  const isDesktop = useMediaQuery(DESKTOP_MEDIA_QUERY)

  return (
    <section class="home-surface" aria-label="Chats home">
      <Show
        when={!pendingAgentThread()}
        fallback={
          <ThreadEmptyState
            heading={
              pendingAgentThread()?.agentId === "main"
                ? "What can I help with?"
                : `Message ${pendingAgentThread()?.agentName ?? "Ditto"}`
            }
          />
        }
      >
        <Show when={isDesktop()} fallback={<NarrowChatHome />}>
          <Show when={runningJobCount() > 0}>
            <button
              type="button"
              class="whats-next"
              onClick={requestAgentTasksContextual}
            >
              <strong>
                {runningJobCount()} {runningJobCount() === 1 ? "task" : "tasks"}{" "}
                in progress
              </strong>
              <span>View tasks</span>
            </button>
          </Show>
          <ThreadEmptyState />
        </Show>
      </Show>
    </section>
  )
}

function NarrowChatHome() {
  const surfaces = useSurfaceCoordinator()
  const auth = useAuth()
  const location = useLocation()
  // Only an empty home entry mounts this adapter. Opening the drawer, changing
  // filters, or refreshing auth cannot replace an existing chat/draft target.
  // Home is also the default surface while a cold load hydrates its route, so
  // a deep link (a 560px-wide app-connection popup returning to
  // /settings/apps) mounts this before the route applies. Enter only when the
  // URL itself resolves home, or the draft would replace the requested page.
  let entered = false
  createEffect(
    () =>
      parsePathToView(location.pathname, location.search).surface ===
        "new-chat" &&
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
  return <ThreadEmptyState />
}

export function ThreadEmptyState(props: { heading?: string } = {}) {
  // An empty chat with another bot introduces that bot, not Ditto.
  const threads = useThreads()
  const bot = createMemo(() =>
    activeBotFor(
      threads.activeThreadId(),
      threads.sessions(),
      threads.sidebarAgents?.() ?? []
    )
  )
  // The connect greeting is Ditto's own, so it wins over the generic heading
  // a pending Main chat passes in (the phone layout always opens one).
  const heading = () =>
    greetToConnect()
      ? t(msg("Hey, I'm Ditto"))
      : (props.heading ??
        (bot()
          ? t(msg("Message {{name}}"), { name: bot()!.name })
          : t(msg("What can I help with?"))))
  const surfaces = useSurfaceCoordinator()
  const hasConnectedApps = useHasConnectedApps()
  // Ditto's own chat pushes setup until the first app is connected. Unknown
  // (still loading) is not "none": the nudge never flashes at an account that
  // already has apps.
  const nudgeConnectApps = () => !bot() && hasConnectedApps() === false
  // Chat-first onboarding: the greeting asks what to connect and carries the
  // connect tiles; Ditto replies in this chat once one is connected.
  const chatOnboarding = useFeature(FLAG_CHAT_ONBOARDING)
  // Only Main's own chat: a pending draft for another agent keeps that
  // agent's heading and gets no connect tiles.
  const greetToConnect = () =>
    (!pendingAgentThread() || isMainAgentID(pendingAgentThread()?.agentId)) &&
    nudgeConnectApps() &&
    chatOnboarding()
  const chatConnectors = useFeature(FLAG_CHAT_CONNECTORS)
  const loadOnboardingConnectors = createMemo(
    () => greetToConnect() && chatConnectors()
  )
  // The same account-scoped catalog Settings uses owns provider flags and
  // operator readiness. A static tile must not promise an unavailable setup.
  const connectors = useDittoQuery({
    queryKey: "onboarding-connectors",
    url: (uid) => `/api/v5/users/${encodeURIComponent(uid)}/connectors`,
    schema: ConnectorListSchema,
    transform: (data) => data.connectors,
    enabled: loadOnboardingConnectors,
    staleTime: 30_000,
  })
  const onboardingApps = createMemo(() => {
    const available = chatConnectors() ? (queryData(connectors) ?? []) : []
    return CHAT_ONBOARDING_APPS.filter(
      (app) =>
        app.source === "composio" ||
        available.some(
          (connector) =>
            connector.id === app.slug &&
            connector.enabled &&
            !connector.comingSoon
        )
    )
  })
  const botDescription = () => {
    const value = bot()?.metadata.description
    if (typeof value === "string" && value.trim()) return value.trim()
    if (greetToConnect())
      return t(
        msg(
          "I'm Ditto, your main agent. What do you want to connect first? Pick one and I'll take a look as soon as it's connected."
        )
      )
    return nudgeConnectApps()
      ? t(
          msg(
            "I'm Ditto, your main agent. Connect an app and I can work with your messages, email and calendar too."
          )
        )
      : ""
  }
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
    if (nudgeConnectApps()) return connectAppsStarters(list, t)
    return suggestedWorkflow() ? list.slice(0, 2) : list
  })
  const starterIcons = ["memory-dropdown", "doc", "search"] as const

  return (
    <Show
      when={!compose.departingPrompt?.()}
      fallback={
        // Enter was pressed; the chat it opens is still being placed. Show the
        // message where it will land so the feed is never empty in between.
        <section class="thread-departing" aria-label="Sending your message">
          <p class="thread-departing__bubble">{compose.departingPrompt?.()}</p>
        </section>
      }
    >
      <section class="thread-zero" aria-label="Start a conversation">
        <div class="thread-zero-compact">
          {/* The connect greeting is Ditto speaking, so it carries Ditto's
              mark in a Space Main too; otherwise only the personal Main
              draft does, as before. */}
          <Show
            when={
              !pendingAgentThread() ||
              pendingAgentThread()?.agentId === "main" ||
              greetToConnect()
            }
          >
            <Show
              when={bot()}
              fallback={
                <span class="studio-home-mark" role="img" aria-label="Ditto" />
              }
            >
              {(bot) => <AgentAvatar agent={bot()} size={56} />}
            </Show>
          </Show>
          <div class="thread-zero-copy">
            <h2>{heading()}</h2>
            <Show when={botDescription()}>
              <p class="thread-zero-bot">{botDescription()}</p>
            </Show>
            <Show when={greetToConnect()}>
              <div class="thread-zero-connect" data-chat-onboarding-apps>
                <ChatAppConnectionsCard
                  apps={onboardingApps()}
                  flag={FLAG_CHAT_ONBOARDING}
                  title={t(msg("Connect an app"))}
                />
              </div>
            </Show>
            {/* Starters step aside while a draft exists but keep their space,
              so the greeting does not jump on the first keystroke. */}
            <div
              class="chat-starters"
              role="group"
              aria-label="Start with a prompt"
              data-drafting={compose.message().trim() ? "true" : undefined}
              aria-hidden={compose.message().trim() ? "true" : undefined}
              inert={!!compose.message().trim()}
            >
              <Show when={nudgeConnectApps()}>
                {/* Same destination as Connect apps in the launcher. */}
                <button
                  type="button"
                  data-connect-apps-starter
                  onClick={() => surfaces.openSettings("apps")}
                >
                  <BrandIcon name="plug" size={16} />
                  <span>
                    {greetToConnect()
                      ? t(msg("More apps"))
                      : t(msg("Connect apps"))}
                  </span>
                </button>
              </Show>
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
                    <BrandIcon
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
                  <span class="chat-starter-dismissible">
                    <button
                      type="button"
                      data-workflow-starter
                      onClick={() => workflowStarter.open(recommendation())}
                    >
                      <BrandIcon name="workflow" size={16} />
                      <span>{starterLabel(recommendation().title, t)}</span>
                    </button>
                    <button
                      type="button"
                      class="chat-starter-dismiss"
                      data-workflow-starter-dismiss
                      aria-label={t(msg("Don't show this suggestion"))}
                      title={t(msg("Don't show this suggestion"))}
                      onClick={() => workflowStarter.dismiss(recommendation())}
                    >
                      <BrandIcon name="close" size={12} />
                    </button>
                  </span>
                )}
              </Show>
            </div>
          </div>
        </div>
      </section>
    </Show>
  )
}
