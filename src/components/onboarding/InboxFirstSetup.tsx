import { createEffect, Show } from "solid-js"
import { FLAG_INBOX_FIRST_SETUP } from "@/api/features"
import { AGENTS_SUGGESTED, INBOX_DECLINED } from "@/api/onboardingNotifications"
import {
  ChatAppConnectionsCard,
  type ChatAppDiscoveryApp,
} from "@/components/chat-message/ChatAppConnectionsCard"
import { BrandIcon } from "@/components/shell/Brand"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/useAuth"
import { useConversationHistory } from "@/hooks/useConversationHistory"
import { usePatchOnboardingProfile } from "@/hooks/useOnboardingProfile"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { msg, T, useT } from "@/i18n"
import { SETUP_APPS_STEP } from "@/lib/conversationalOnboarding"
import { useSetupSteps } from "./conversationalOnboardingState"
import {
  answerSetupStep,
  type SetupFollowUp,
  setupFollowUpDelivered,
} from "./setupFollowUp"

const GMAIL: ChatAppDiscoveryApp = {
  slug: "gmail",
  name: "Gmail",
  source: "composio",
  connectionStatus: "available",
  connectUrl: "/connections/apps?connect=gmail&connectSource=composio",
}

/** The follow-up each answer to the inbox question asks Ditto for. */
const FOLLOW_UP = {
  // Ditto's reply to the new connection (with the apps its inbox gets mail
  // from, DITTO-2780) is already on its way; the roster comes after it.
  connected: {
    steps: { [SETUP_APPS_STEP]: "completed", inbox: "completed" },
    then: AGENTS_SUGGESTED,
    where: "Setup chat › Inbox",
    question: "inbox",
    ifUnavailable: { agents: "skipped" },
  },
  // Ditto offers the chat apps instead, as a card in Main; that card's own
  // answer brings the roster.
  declined: {
    steps: { inbox: "skipped" },
    then: INBOX_DECLINED,
    where: "Setup chat › Inbox",
    question: "inbox",
    ifUnavailable: { messaging: "skipped" },
  },
} as const satisfies Record<string, SetupFollowUp>

/**
 * Inbox-first setup (DITTO-2777, behind `inbox_first_setup`): right after the
 * Terms, Ditto asks whether it can help with the person's inbox and says
 * plainly what it does with Gmail, with Gmail to connect in the chat (its
 * sign-in pop-out comes back here; nothing opens Settings) and a "No, I'm
 * good".
 *
 * Either answer is saved as the `inbox` step and then handed to Ditto, and the
 * chat moves into Main, where Ditto carries on:
 * - Connected: Ditto's own reply to the connection reads the inbox and
 *   suggests the apps it gets mail from; the suggested agents come next.
 * - No, I'm good: Ditto offers the chat apps it can help in instead
 *   (`onboarding.inbox_declined`), and the agents come after that.
 *
 * What it says about Gmail is what the connection does: on connecting, Ditto
 * reads recent mail to find what needs the person (the app-connected reply);
 * it can search, draft and send; sending, drafting, deleting and every other
 * change wait for the person's approval in the chat (chat tools run gated).
 * Nothing here says read-only, because the access is not.
 */
export default function InboxFirstSetup(props: {
  exposureRef?: (el: HTMLDivElement) => void
}) {
  const t = useT()
  const { user } = useAuth()
  const steps = useSetupSteps()
  const patch = usePatchOnboardingProfile()
  const conversation = useConversationHistory()
  const surfaces = useSurfaceCoordinator()
  const answer = (): "connected" | "declined" | null => {
    const inbox = steps().inbox
    if (inbox === "completed") return "connected"
    if (inbox === "skipped") return "declined"
    return null
  }

  const ctx = {
    t,
    uid: () => user()?.uid,
    save: (body: Parameters<typeof patch.mutate>[0]) => patch.mutate(body),
    // A card is written straight into Main with no live event; a turn
    // streams, and refetching it as well costs nothing.
    delivered: (delivery: { threadId?: string }) =>
      conversation.invalidateConversation(delivery.threadId || "main"),
    // Ditto answers in Main's own chat. The new-chat draft this setup chat
    // opened in never shows Main's feed, so move there (after a retry too);
    // until the answer arrives, Main's empty state is this same setup chat.
    done: () => surfaces.openMainAgent(),
  }
  const followUp = (req: SetupFollowUp, options: { saved?: boolean } = {}) =>
    void answerSetupStep(
      ctx,
      options.saved ? { ...req, steps: undefined } : req
    )

  // The answer can already be saved when the setup chat mounts (a reload, the
  // move into Main), or arrive saved after it does (the setup record loads
  // later, or the person answered on another device). Ask for its follow-up
  // once if this session has not seen it delivered: the server returns the
  // first delivery, so a second ask can never make Ditto say it twice. An
  // answer given here is already being followed up, and that request holds
  // the question's lock, so this ask does nothing. One ask per account and
  // follow-up per mount: the effect runs on every change, not only new values.
  const asked = new Set<string>()
  createEffect(
    () => ({ uid: user()?.uid, answered: answer() }),
    ({ uid, answered }) => {
      if (!uid || !answered) return
      const req = FOLLOW_UP[answered]
      const key = `${uid}|${req.then}`
      if (asked.has(key) || setupFollowUpDelivered(uid, req.then)) return
      asked.add(key)
      followUp(req, { saved: true })
    }
  )

  return (
    <>
      <div
        class="ditto-welcome__group"
        data-testid="setup-inbox"
        ref={(el) => props.exposureRef?.(el)}
      >
        <span class="ditto-welcome__avatar" role="img" aria-label="Ditto" />
        <div
          class={["ditto-welcome__bubbles", { "is-wide": answer() === null }]}
        >
          <p class="ditto-welcome__bubble">
            <T>Thanks! Can I help with your inbox?</T>
          </p>
          <p
            class={["ditto-welcome__bubble", { "is-last": answer() !== null }]}
            data-testid="setup-inbox-what"
          >
            <T>
              If you connect Gmail, I'll go through your recent mail and tell
              you what needs you. I can also search it and draft or send emails
              when you ask, and I check with you before I send, delete or change
              anything.
            </T>
          </p>
          <Show when={answer() === null}>
            <div class="ditto-welcome__attachment">
              <ChatAppConnectionsCard
                apps={[GMAIL]}
                flag={FLAG_INBOX_FIRST_SETUP}
                title={t(msg("Your inbox"))}
                footer={(connected) => {
                  // The connection is the answer: once Gmail is verified
                  // connected, setup moves on by itself.
                  createEffect(
                    () => connected().some((app) => app.slug === "gmail"),
                    (isConnected) => {
                      if (isConnected) followUp(FOLLOW_UP.connected)
                    }
                  )
                  return (
                    <div
                      class="ditto-welcome__actions mt-4"
                      data-testid="setup-inbox-actions"
                    >
                      <Button
                        type="button"
                        variant="secondary"
                        data-testid="setup-inbox-decline"
                        onClick={() => followUp(FOLLOW_UP.declined)}
                      >
                        <T>No, I'm good</T>
                      </Button>
                    </div>
                  )
                }}
              />
            </div>
          </Show>
        </div>
      </div>

      <Show when={answer() === "declined"}>
        <div class="ditto-welcome__reply" data-testid="setup-inbox-answer">
          <p class="ditto-welcome__bubble is-user is-last">
            <T>No, I'm good</T>
          </p>
        </div>
      </Show>
      <Show when={answer() === "connected"}>
        <div class="ditto-welcome__group" data-testid="setup-inbox-connected">
          <span class="ditto-welcome__avatar" role="img" aria-label="Ditto" />
          <div class="ditto-welcome__bubbles">
            <p class="ditto-welcome__bubble is-last">
              <BrandIcon name="check" size={16} />{" "}
              <T>Gmail is connected. Give me a moment to look through it.</T>
            </p>
          </div>
        </div>
      </Show>
    </>
  )
}
