import { PageHeading } from "@/components/shell/PageHeading"
import { useAuth } from "@/hooks/useAuth"
import { pendingCrew } from "@/lib/crewPlan"
import { createMemo, For, lazy, Loading, Show } from "solid-js"
import {
  markWelcomeOnScreen,
  useConversationalOnboarding,
} from "@/components/onboarding/conversationalOnboardingState"
import { useComposeContext } from "@/contexts/ComposeContext"
import { msg, useT } from "@/i18n"
import { pendingAgentThread } from "@/hooks/usePendingAgentThread"
import { isMainAgentID } from "@/lib/mainAgentIdentity"
import { useThreads } from "@/hooks/useThreads"
import { activeGraphCanChat, useActiveGraphState } from "@/hooks/useActiveGraph"
import { activeBotFor } from "./activeBot"
import type { JSX } from "@solidjs/web"

// Only an account in its first run ever sees it.
const ConversationalWelcome = lazy(
  () => import("@/components/onboarding/ConversationalWelcome")
)

const CrewSetup = lazy(() => import("@/components/onboarding/CrewSetup"))

const MAIN_CHAT_STARTERS = [
  msg("Remember something for me"),
  msg("Plan a small surprise"),
  msg("Draft a card"),
] as const

export default function HomeSurface() {
  const t = useT()
  return (
    <section class="home-surface" aria-label={t(msg("Chats home"))}>
      <EmptyThread />
    </section>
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
  const { user } = useAuth()
  // HomeScreen swaps the composer for a read-only notice on the same gate, so a
  // starter here would prefill a composer that is not there (#1966).
  const activeGraph = useActiveGraphState()
  const canChat = () => activeGraphCanChat(activeGraph())
  const personalChat = () =>
    !bot() &&
    (!pendingAgentThread() || isMainAgentID(pendingAgentThread()?.agentId))

  const welcomeConversation = () => onboardingPhase() !== null && personalChat()
  const crewOwner = () => {
    const uid = user()?.uid
    const phase = onboardingPhase()
    return uid &&
      (phase === null || phase === "agreed") &&
      personalChat() &&
      pendingCrew(uid)
      ? uid
      : undefined
  }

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
      <Show keyed when={crewOwner()}>
        {(owner) => (
          <Loading fallback={null}>
            <CrewSetup uid={owner} />
          </Loading>
        )}
      </Show>
      <Show
        when={welcomeConversation()}
        fallback={
          <section
            class="chat-empty-hero"
            aria-label={t(msg("Start a conversation"))}
            data-testid="chat-empty-hero"
          >
            <PageHeading class="chat-empty-hero-title">
              {t(msg("What's on your mind?"))}
            </PageHeading>
            <p class="chat-empty-hero-subtitle">
              {t(
                msg(
                  "Tell it once. It remembers, so you never explain yourself twice."
                )
              )}
            </p>
            <Show when={canChat()}>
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
            </Show>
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
