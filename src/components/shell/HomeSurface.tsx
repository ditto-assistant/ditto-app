import { queryData } from "@/lib/queryData"
import { createMemo, createUniqueId, For, lazy, Loading, Show } from "solid-js"
import {
  FLAG_CHAT_CONNECTORS,
  FLAG_CHAT_ONBOARDING,
  FLAG_INBOX_FIRST_SETUP,
} from "@/api/features"
import { ConnectorListSchema } from "@/api/connectors"
import { WELCOME_SUGGESTION_FALLBACKS } from "@/api/welcomeSuggestions"
import { ChatAppConnectionsCard } from "@/components/chat-message/ChatAppConnectionsCard"
import {
  awaitingConsent,
  homeSurfaceView,
  markWelcomeOnScreen,
  useConversationalOnboarding,
  useSetupSteps,
  useTermsSendState,
} from "@/components/onboarding/conversationalOnboardingState"
import { connectStepOpen } from "@/components/onboarding/setupConnectStep"
import { useComposeContext } from "@/contexts/ComposeContext"
import { BrandIcon } from "@/components/shell/Brand"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useFeature } from "@/hooks/useFeatures"
import { useHasConnectedApps } from "@/hooks/useHasConnectedApps"
import { useWelcomeSuggestions } from "@/hooks/useWelcomeSuggestions"
import { useWorkflowStarter } from "@/hooks/useWorkflowRecommendations"
import { msg, useT } from "@/i18n"
import { starterLabel } from "@/lib/workflowRecommendations"
import { pendingAgentThread } from "@/hooks/usePendingAgentThread"
import { isMainAgentID } from "@/lib/mainAgentIdentity"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { useThreads } from "@/hooks/useThreads"
import { activeBotFor } from "./activeBot"
import {
  botStarters,
  CHAT_ONBOARDING_APPS,
  noAppsStarters,
  type StarterChip,
} from "./botStarters"
import AgentAvatar from "./AgentAvatar"
import type { JSX } from "@solidjs/web"

const ContinueHome = lazy(() => import("@/components/continuity/ContinueHome"))
// Only an account in its first run ever sees it.
const ConversationalWelcome = lazy(
  () => import("@/components/onboarding/ConversationalWelcome")
)

export default function HomeSurface() {
  const t = useT()
  const onboardingPhase = useConversationalOnboarding()
  const terms = useTermsSendState()
  const view = () =>
    homeSurfaceView({
      pendingThread: !!pendingAgentThread(),
      phase: onboardingPhase(),
      terms: terms(),
    })
  const loadingHome = () => (
    <div
      class="mx-auto w-full max-w-[1180px] space-y-7 px-4 py-10 sm:px-7 lg:px-9"
      role="status"
      aria-label={t(msg("Loading your home"))}
    >
      <div class="h-9 w-52 animate-pulse rounded-xl bg-muted" />
      <div class="grid gap-5 md:grid-cols-2">
        <div class="h-64 animate-pulse rounded-3xl bg-muted" />
        <div class="h-64 animate-pulse rounded-3xl bg-muted" />
      </div>
    </div>
  )
  return (
    <Show
      when={view() !== "chat"}
      fallback={
        <section class="home-surface" aria-label={t(msg("Chats home"))}>
          <ThreadEmptyState
            heading={
              pendingAgentThread()?.agentId === "main"
                ? t(msg("What can I help with?"))
                : t(msg("Message {{name}}"), {
                    name: pendingAgentThread()?.agentName ?? "Ditto",
                  })
            }
          />
        </section>
      }
    >
      <div
        class="absolute inset-0 overflow-y-auto overscroll-contain bg-background"
        data-continue-home-scroll
      >
        {/* Terms not known yet: Home's own loading state, never the
            dashboard and its composer (DITTO-2776). */}
        <Show when={view() === "dashboard"} fallback={loadingHome()}>
          <Loading fallback={loadingHome()}>
            <ContinueHome />
          </Loading>
        </Show>
      </div>
    </Show>
  )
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
  // The first-use greeting is Ditto's own, so it wins over the generic heading
  // a pending Main chat passes in (the phone layout always opens one).
  const heading = () =>
    greetNewUser()
      ? t(msg("Hey, I'm Ditto"))
      : (props.heading ??
        (bot()
          ? t(msg("Message {{name}}"), { name: bot()!.name })
          : t(msg("What can I help with?"))))
  const surfaces = useSurfaceCoordinator()
  const hasConnectedApps = useHasConnectedApps()
  // Inbox-first setup (DITTO-2777) replaces the static no-apps task: with
  // nothing connected, "Plan tomorrow morning" can only give a generic answer.
  const inboxFirst = useFeature(FLAG_INBOX_FIRST_SETUP)
  // A no-app task is safe before the connection reads settle, including when
  // either read fails. Only the optional setup nudge needs a confirmed empty
  // catalog, so existing connections never flash a setup request.
  const offerNoAppsStarter = () =>
    !inboxFirst() &&
    !bot() &&
    (!pendingAgentThread() || isMainAgentID(pendingAgentThread()?.agentId)) &&
    hasConnectedApps() !== true
  const nudgeConnectApps = () => !bot() && hasConnectedApps() === false
  // Connections remain optional; the first useful task needs no apps.
  const chatOnboarding = useFeature(FLAG_CHAT_ONBOARDING)
  // Only Main's own chat: a pending draft for another agent keeps that
  // agent's heading and gets no connect tiles.
  const greetNewUser = () =>
    (!pendingAgentThread() || isMainAgentID(pendingAgentThread()?.agentId)) &&
    nudgeConnectApps() &&
    chatOnboarding()
  // Conversational onboarding (DITTO-2776): Ditto's own chat greets a new
  // account and asks for consent in place of the heading and starters.
  const onboardingPhase = useConversationalOnboarding()
  const welcomeConversation = () =>
    onboardingPhase() !== null &&
    !bot() &&
    (!pendingAgentThread() || isMainAgentID(pendingAgentThread()?.agentId))
  const chatConnectors = useFeature(FLAG_CHAT_CONNECTORS)
  // The setup chat's connect step offers the same apps (DITTO-2778).
  const setupConnect = () =>
    welcomeConversation() && onboardingPhase() === "agreed"
  const loadOnboardingConnectors = createMemo(
    () => (greetNewUser() || setupConnect()) && chatConnectors()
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
  // Until the account's own catalog answers, a native tile could promise a
  // connector it does not have; a failed read offers what needs none.
  const onboardingAppsLoading = () =>
    loadOnboardingConnectors() && connectors.isPending
  const setupSteps = useSetupSteps()
  // The starters wait for the connect step: one thing at a time.
  const setupConnectOpen = () =>
    connectStepOpen(
      onboardingAppsLoading() ? undefined : onboardingApps(),
      setupSteps()
    )
  const botDescription = () => {
    const value = bot()?.metadata.description
    if (typeof value === "string" && value.trim()) return value.trim()
    // The task itself is named on its button, so this line only sets the
    // expectation: something useful now, apps later if ever.
    return offerNoAppsStarter()
      ? t(
          msg(
            "I'm Ditto, your main agent. Start with a small task, no connected apps needed."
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
  const starters = createMemo((): readonly StarterChip[] => {
    // A bot's chat starts from what that bot does, not Main's suggestions.
    const current = bot()
    if (current) return botStarters(current, t)
    if (offerNoAppsStarter()) return noAppsStarters(t)
    const list = welcomeSuggestions.isPending
      ? WELCOME_SUGGESTION_FALLBACKS
      : (queryData(welcomeSuggestions)?.suggestions ??
        WELCOME_SUGGESTION_FALLBACKS)
    return suggestedWorkflow() ? list.slice(0, 2) : list
  })
  const starterIcons = ["memory-dropdown", "doc", "search"] as const
  const drafting = () => !!compose.message().trim()
  // While the chat asks for consent there is no composer to fill.
  const starterRow = () => (
    <Show when={!awaitingConsent(onboardingPhase())}>
      {/* Starters step aside while a draft exists but keep their space,
      so the greeting does not jump on the first keystroke. */}
      <div
        class="chat-starters"
        role="group"
        aria-label={t(msg("Start with a prompt"))}
        data-drafting={drafting() ? "true" : undefined}
        aria-hidden={drafting() ? "true" : undefined}
        inert={drafting()}
      >
        <For each={starters()}>
          {(starter, index) => {
            const detailID = createUniqueId()
            return (
              <button
                type="button"
                // The app-free first task is the one thing to do here,
                // so it is drawn as the primary action.
                data-primary-starter={starter.detail ? "" : undefined}
                // Named by the task alone; the detail line is read as
                // its description rather than run into the name.
                aria-label={starter.detail ? starter.label : undefined}
                aria-describedby={starter.detail ? detailID : undefined}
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
                <span class="chat-starter-text">
                  <span class="chat-starter-label">{starter.label}</span>
                  <Show when={starter.detail}>
                    {(detail) => (
                      <span id={detailID} class="chat-starter-detail">
                        {detail()}
                      </span>
                    )}
                  </Show>
                </span>
              </button>
            )
          }}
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
    </Show>
  )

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
      <Show
        when={!welcomeConversation()}
        fallback={
          <WelcomeHold>
            <section
              class="thread-zero-welcome"
              aria-label={t(msg("Welcome to Ditto"))}
            >
              <Loading fallback={null}>
                <ConversationalWelcome
                  phase={onboardingPhase() ?? "consent"}
                  apps={onboardingApps()}
                  appsLoading={onboardingAppsLoading()}
                />
              </Loading>
              {/* Nothing to start until the person has agreed and answered
                  the connect step. Inbox-first setup has none at all: Ditto
                  carries on in Main. */}
              <Show
                when={
                  onboardingPhase() === "agreed" &&
                  !setupConnectOpen() &&
                  !inboxFirst()
                }
              >
                <div class="thread-zero-welcome-starters">{starterRow()}</div>
              </Show>
            </section>
          </WelcomeHold>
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
                greetNewUser()
              }
            >
              <Show
                when={bot()}
                fallback={
                  <span
                    class="studio-home-mark"
                    role="img"
                    aria-label="Ditto"
                  />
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
              {starterRow()}
              {/* Setup is optional and comes after the first task: the app
                tiles stay folded, and the two Settings links are drawn as
                quiet secondary actions rather than as more starters. */}
              <Show when={nudgeConnectApps()}>
                <div
                  class="thread-zero-optional"
                  role="group"
                  aria-label={t(msg("Optional setup"))}
                  data-optional-setup
                >
                  <Show when={greetNewUser()}>
                    <details
                      class="thread-zero-connect"
                      data-chat-onboarding-apps
                    >
                      <summary>{t(msg("Connect an app (optional)"))}</summary>
                      <ChatAppConnectionsCard
                        apps={onboardingApps()}
                        flag={FLAG_CHAT_ONBOARDING}
                        title={t(msg("Available apps"))}
                      />
                    </details>
                  </Show>
                  {/* These step aside with the starters while drafting. Both
                      open Settings, which onboarding keeps shut (DITTO-2778). */}
                  <Show when={onboardingPhase() === null}>
                    <div
                      class="thread-zero-optional-links"
                      data-drafting={drafting() ? "true" : undefined}
                      aria-hidden={drafting() ? "true" : undefined}
                      inert={drafting()}
                    >
                      {/* Same destination as Connect apps in the launcher. */}
                      <button
                        type="button"
                        data-connect-apps-starter
                        onClick={() => surfaces.openSettings("apps")}
                      >
                        <BrandIcon name="plug" size={16} />
                        <span>
                          {greetNewUser()
                            ? t(msg("More apps"))
                            : t(msg("Connect apps"))}
                        </span>
                      </button>
                      {/* The other way round: Ditto's memory inside the AI app
                      someone already uses. Without it the only way in was two
                      levels down in Settings (DITTO-2651). */}
                      <button
                        type="button"
                        data-use-ditto-elsewhere-starter
                        onClick={() => surfaces.openSettings("ditto-mcp")}
                      >
                        <BrandIcon name="link" size={16} />
                        <span>{t(msg("Use Ditto in ChatGPT or Claude"))}</span>
                      </button>
                    </div>
                  </Show>
                </div>
              </Show>
            </div>
          </div>
        </section>
      </Show>
    </Show>
  )
}

/**
 * Holds the app-update notice from the moment the welcome's place in the
 * chat mounts, not once its lazy chunk has loaded (see AppToaster).
 */
function WelcomeHold(props: { children: JSX.Element }) {
  markWelcomeOnScreen()
  return <>{props.children}</>
}
