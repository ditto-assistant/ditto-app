import { createMemo, For, lazy, Loading, Show } from "solid-js"
import {
  homeSurfaceView,
  markWelcomeOnScreen,
  useConversationalOnboarding,
  useTermsSendState,
} from "@/components/onboarding/conversationalOnboardingState"
import { useComposeContext } from "@/contexts/ComposeContext"
import { msg, useT } from "@/i18n"
import { pendingAgentThread } from "@/hooks/usePendingAgentThread"
import { isMainAgentID } from "@/lib/mainAgentIdentity"
import { useThreads } from "@/hooks/useThreads"
import { activeBotFor } from "./activeBot"
import type { JSX } from "@solidjs/web"
import { homeConstellationEnabled } from "@/lib/homeConcept"

const ContinueHome = lazy(() => import("@/components/continuity/ContinueHome"))
// Review-only concept (DITTO-2926), loaded only behind ?homeConcept=constellation.
const HomeConstellation = lazy(
  () => import("@/components/home/HomeConstellation")
)
// Only an account in its first run ever sees it.
const ConversationalWelcome = lazy(
  () => import("@/components/onboarding/ConversationalWelcome")
)

const MAIN_CHAT_STARTERS = [
  msg("Remember something for me"),
  msg("Plan a small surprise"),
  msg("Draft a card"),
] as const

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
          <EmptyThread />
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
            <Show when={homeConstellationEnabled} fallback={<ContinueHome />}>
              <HomeConstellation />
            </Show>
          </Loading>
        </Show>
      </div>
    </Show>
  )
}

/**
 * Clean main-chat hero matching the Pixel chat redesign: calm headline,
 * short memory tagline, and quick starter pills that prefill the composer.
 * Preserves first-run consent and departing prompt transitions.
 */
export function EmptyThread() {
  const t = useT()
  const compose = useComposeContext()
  const threads = useThreads()
  const onboardingPhase = useConversationalOnboarding()
  // The consent conversation is Ditto's own; another bot's chat never shows it.
  const bot = createMemo(() =>
    activeBotFor(
      threads.activeThreadId(),
      threads.sessions(),
      threads.sidebarAgents?.() ?? []
    )
  )
  const welcomeConversation = () =>
    onboardingPhase() !== null &&
    !bot() &&
    (!pendingAgentThread() || isMainAgentID(pendingAgentThread()?.agentId))

  const pickStarter = (promptText: string) => {
    compose.setMessage(promptText)
    compose.focusMainInput()
  }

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
        when={welcomeConversation()}
        fallback={
          <section
            class="chat-empty-hero"
            aria-label={t(msg("Start a conversation"))}
            data-testid="chat-empty-hero"
          >
            <h1 class="chat-empty-hero-title">
              {t(msg("What's on your mind?"))}
            </h1>
            <p class="chat-empty-hero-subtitle">
              {t(
                msg(
                  "Tell it once. It remembers, so you never explain yourself twice."
                )
              )}
            </p>
            <div
              class="chat-empty-hero-chips"
              role="group"
              aria-label={t(msg("Suggested prompts"))}
            >
              <For each={MAIN_CHAT_STARTERS}>
                {(starter) => {
                  const text = () => t(starter)
                  return (
                    <button
                      type="button"
                      class="chat-empty-hero-chip"
                      onClick={() => pickStarter(text())}
                    >
                      {text()}
                    </button>
                  )
                }}
              </For>
            </div>
          </section>
        }
      >
        <WelcomeHold>
          <section
            class="thread-zero-welcome"
            aria-label={t(msg("Welcome to Ditto"))}
          >
            <Loading fallback={null}>
              <ConversationalWelcome phase={onboardingPhase() ?? "consent"} />
            </Loading>
          </section>
        </WelcomeHold>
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
