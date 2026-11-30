import { Show } from "solid-js"
import { useQueryClient } from "@tanstack/solid-query"
import { FLAG_INBOX_FIRST_SETUP } from "@/api/features"
import { BrandIcon } from "@/components/shell/Brand"
import { useAuth } from "@/hooks/useAuth"
import { useFeature } from "@/hooks/useFeatures"
import { useOnboardingProfile } from "@/hooks/useOnboardingProfile"
import { useTermsOfService } from "@/hooks/useTermsOfService"
import { useUser } from "@/hooks/useUser"
import { T, Var } from "@/i18n"
import {
  CONVERSATIONAL_ONBOARDING_MARKER,
  SETUP_EMAIL_STEP,
  SETUP_NAME_STEP,
  setupStale,
} from "@/lib/conversationalOnboarding"
import {
  effectiveOnboardingProfile,
  onboardingLocalRevision,
  readOnboardingEmail,
} from "@/lib/onboardingLocalState"
import { connectedStarterCopy } from "./InboxFirstSetup"
import { formatUserDisplayName } from "./SetupNameStep"
import "./conversationalWelcome.css"

/**
 * Persists the initial conversational onboarding bubbles above real messages
 * in the personal Main chat once the first real agent message arrives.
 *
 * Before any real message lands, EmptyThread renders ConversationalWelcome.
 * The moment the first real message arrives (e.g. Gmail/Calendar connected,
 * encryption card, or first prompt), ChatFeed switches from EmptyThread to
 * MessagesList. Without this transcript header, those opening welcome and
 * setup bubbles vanished abruptly from the top of the conversation.
 *
 * Driven purely from the persisted onboarding profile (`account_onboarding.steps`),
 * so it survives reloads, setup completion, and device switches without
 * writing synthetic pairs into the memory graph.
 */
export default function PersistedSetupTranscript() {
  const { user } = useAuth()
  const profile = useOnboardingProfile()
  const tos = useTermsOfService()
  const setupChat = useFeature(FLAG_INBOX_FIRST_SETUP)
  let userQuery: ReturnType<typeof useUser> | null = null
  try {
    useQueryClient()
    userQuery = useUser()
  } catch {
    userQuery = null
  }

  const effective = () => {
    onboardingLocalRevision()
    return effectiveOnboardingProfile(
      user()?.uid ?? "",
      profile.profile(),
      profile.unavailable()
    )
  }

  const steps = () => effective().steps
  const persistedName = () => formatUserDisplayName(userQuery?.data)
  const showNameExchange = () =>
    steps()[SETUP_NAME_STEP] === "completed" && persistedName().length > 0
  const persistedEmail = () =>
    user()?.email?.trim() ||
    userQuery?.data?.email?.trim() ||
    readOnboardingEmail(user()?.uid ?? "")
  const showEmailExchange = () =>
    steps()[SETUP_EMAIL_STEP] === "completed" && persistedEmail().length > 0
  const shouldShow = () =>
    steps()[CONVERSATIONAL_ONBOARDING_MARKER] === "completed"
  const inboxAnswer = (): "connected" | "declined" | null => {
    const inbox = steps().inbox
    if (inbox === "completed") return "connected"
    if (inbox === "skipped") return "declined"
    return null
  }
  const showInboxAsk = () => {
    if (inboxAnswer() !== null) return true
    const current = effective()
    if (!setupChat() || current.finished) return false
    return !setupStale({
      startedAt: current.startedAt,
      termsAcceptedAt: tos.status?.accepted_at,
      now: Date.now(),
    })
  }

  return (
    <Show when={shouldShow()}>
      <div
        class="ditto-welcome is-persisted"
        data-testid="persisted-setup-transcript"
      >
        <div class="ditto-welcome__group">
          <span class="ditto-welcome__avatar" role="img" aria-label="Ditto" />
          <div class="ditto-welcome__bubbles">
            <p class="ditto-welcome__bubble">
              <T>
                Hey, I'm Ditto. I remember what matters to you and help in the
                apps you already use.
              </T>
            </p>
            <p class="ditto-welcome__bubble is-last">
              <T>First, a quick yes:</T>
            </p>
          </div>
        </div>

        <div class="ditto-welcome__reply" data-testid="persisted-consent-reply">
          <p class="ditto-welcome__bubble is-user is-last">
            <BrandIcon name="check" size={16} />
            <T>I agree</T>
          </p>
        </div>

        <Show when={showNameExchange()}>
          <div class="ditto-welcome__group">
            <span class="ditto-welcome__avatar" role="img" aria-label="Ditto" />
            <div class="ditto-welcome__bubbles">
              <p class="ditto-welcome__bubble is-last">
                <T>Before we jump in, what should I call you?</T>
              </p>
            </div>
          </div>
          <div class="ditto-welcome__reply" data-testid="persisted-name-reply">
            <p class="ditto-welcome__bubble is-user is-last">
              {persistedName()}
            </p>
          </div>
        </Show>

        <Show when={showEmailExchange()}>
          <div class="ditto-welcome__group">
            <span class="ditto-welcome__avatar" role="img" aria-label="Ditto" />
            <div class="ditto-welcome__bubbles">
              <p class="ditto-welcome__bubble is-last">
                <T>
                  Want to add an email for backup or notifications? Totally
                  optional.
                </T>
              </p>
            </div>
          </div>
          <div class="ditto-welcome__reply" data-testid="persisted-email-reply">
            <p class="ditto-welcome__bubble is-user is-last">
              {persistedEmail()}
            </p>
          </div>
          <div class="ditto-welcome__group" data-testid="persisted-email-sent">
            <span class="ditto-welcome__avatar" role="img" aria-label="Ditto" />
            <div class="ditto-welcome__bubbles">
              <p class="ditto-welcome__bubble is-last">
                <T>
                  I sent a verification link to <Var>{persistedEmail()}</Var>.
                  Open it whenever you're ready.
                </T>
              </p>
            </div>
          </div>
        </Show>

        <Show
          when={showInboxAsk()}
          fallback={
            <div class="ditto-welcome__group">
              <span
                class="ditto-welcome__avatar"
                role="img"
                aria-label="Ditto"
              />
              <div class="ditto-welcome__bubbles">
                <p class="ditto-welcome__bubble is-last">
                  <T>Thanks! Ask me anything to get started.</T>
                </p>
              </div>
            </div>
          }
        >
          <div class="ditto-welcome__group">
            <span class="ditto-welcome__avatar" role="img" aria-label="Ditto" />
            <div class="ditto-welcome__bubbles">
              <p class="ditto-welcome__bubble">
                <T>Thanks! Can I help with your email or calendar?</T>
              </p>
              <p class="ditto-welcome__bubble is-last">
                <T>
                  If you connect Gmail or Google Calendar, I'll go through your
                  recent mail or upcoming schedule and tell you what needs you.
                  I can also search, draft, or schedule when you ask, and I
                  check with you before I send, delete or change anything.
                </T>
              </p>
            </div>
          </div>

          <Show when={inboxAnswer() === "declined"}>
            <div
              class="ditto-welcome__reply"
              data-testid="persisted-inbox-declined"
            >
              <p class="ditto-welcome__bubble is-user is-last">
                <T>No, I'm good</T>
              </p>
            </div>
          </Show>

          <Show when={inboxAnswer() === "connected"}>
            <div
              class="ditto-welcome__group"
              data-testid="persisted-inbox-connected"
            >
              <span
                class="ditto-welcome__avatar"
                role="img"
                aria-label="Ditto"
              />
              <div class="ditto-welcome__bubbles">
                <p class="ditto-welcome__bubble is-last">
                  <BrandIcon name="check" size={16} />{" "}
                  <Show
                    when={connectedStarterCopy(steps()) === "calendar"}
                    fallback={
                      <Show
                        when={connectedStarterCopy(steps()) === "both"}
                        fallback={
                          <Show
                            when={connectedStarterCopy(steps()) === "gmail"}
                            fallback={
                              <T>
                                Your account is connected. Give me a moment to
                                look through it.
                              </T>
                            }
                          >
                            <T>
                              Gmail is connected. Scanning your recent inbox now
                              — the first pass usually takes 15–30 seconds.
                            </T>
                          </Show>
                        }
                      >
                        <T>
                          Gmail and Google Calendar are connected. Scanning your
                          inbox and schedule now — the first pass usually takes
                          15–30 seconds.
                        </T>
                      </Show>
                    }
                  >
                    <T>
                      Google Calendar is connected. Give me a moment to look
                      through it.
                    </T>
                  </Show>
                </p>
              </div>
            </div>
          </Show>
        </Show>
      </div>
    </Show>
  )
}
