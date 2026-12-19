import {
  type Accessor,
  createEffect,
  onCleanup,
  onSettled,
  untrack,
} from "solid-js"
import { FLAG_INBOX_FIRST_SETUP } from "@/api/features"
import {
  ENCRYPTION_OFFER,
  postOnboardingNotification,
} from "@/api/onboardingNotifications"
import {
  type OnboardingStepResolution,
  patchOnboardingProfile,
} from "@/api/onboardingProfile"
import { useAIDataConsent } from "@/hooks/useAIDataConsent"
import { useOptionalConversationHistory } from "@/hooks/useConversationHistory"
import { useFeature } from "@/hooks/useFeatures"
import { usePatchOnboardingProfile } from "@/hooks/useOnboardingProfile"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { forgetLanding, readLanding } from "@/lib/landingNote"
import { onboardingStage } from "@/lib/onboardingStage"
import { clearOnboardingReturn } from "@/lib/onboardingReturn"
import { onPromptSent } from "@/lib/promptSent"
import { finishProviderKeysReveal } from "@/lib/providerKeys"
import { answerHeldSettingsRequests } from "@/lib/settingsHold"
import { closeSetupAside, openSetupAside } from "@/lib/setupAside"
import { toast } from "@/lib/toast"
import { msg, useT } from "@/i18n"
import {
  claimSetupSteps,
  clearSetupSteps,
  publishSetupSteps,
  setConversationalOnboarding,
  useProviderKeysInSetup,
} from "./conversationalOnboardingState"
import {
  inboxConnectedAnswer,
  useConnectedInboxApps,
} from "./inboxConnectedAnswer"
import {
  inboxFirstSetupAnswered,
  needsEncryptionOffer,
} from "./inboxFirstSteps"
import { reportSetupWrite } from "./reportSetupWrite"
import { answerSetupStep, claimSetupFollowUp } from "./setupFollowUp"

/** Waits between tries to send the landing context. */
const LANDING_RETRY_MS = [2_000, 10_000, 30_000] as const

/**
 * Runs conversational onboarding for the account OnboardingGate met in
 * Ditto's chat (DITTO-2676). Renders nothing.
 *
 * - Opens Ditto's own chat, where the welcome and the consent card live.
 * - Publishes the stage (src/lib/onboardingStage.ts): `consent` until both
 *   the Terms and the AI-processing consent are on record, then one stage
 *   per group of setup steps resolved, until setup is completed or dismissed
 *   (here or on another device). Both writes come from the card, so
 *   waiting for the second keeps the composer locked, and the shell's own
 *   AI-consent dialog away, while it is still saving.
 * - Inbox-first setup (`inbox_first_setup`, DITTO-2777) finishes once its
 *   answers are in: the inbox, the chat apps after a no, and the suggested
 *   agents when they are offered (inboxFirstSetupAnswered). Messages sent
 *   before that leave it open, so the onboarding guide keeps going.
 *   Otherwise the first message the person sends finishes onboarding.
 *
 * `reconsent` (an account owing a newer Terms version) is the consent card
 * alone, in a new chat so it is the first thing on screen whatever the
 * account's history; it ends once both consents are on record.
 */
export default function ConversationalOnboardingController(props: {
  uid: string
  mode: "onboarding" | "reconsent"
  termsAccepted: Accessor<boolean>
  setupFinished: Accessor<boolean>
  steps: Accessor<Readonly<Record<string, OnboardingStepResolution>>>
  onReady?: (uid: string) => void
}) {
  const t = useT()
  const surfaces = useSurfaceCoordinator()
  const patch = usePatchOnboardingProfile()
  const conversation = useOptionalConversationHistory()
  const aiConsent = useAIDataConsent()
  // The setup chat (and its keys card) ships behind its flag.
  const inboxFirst = useFeature(FLAG_INBOX_FIRST_SETUP)

  // Fixed for this mount: the gate decides once.
  const reconsent = untrack(() => props.mode) === "reconsent"

  // While consent is owed, a new Main chat: its empty state is where the
  // card is, whatever the account's Main holds. An existing Main can land on
  // Home's dashboard instead (desktop), which has no card.
  onSettled(() => {
    if (reconsent || !untrack(props.termsAccepted)) surfaces.openNewChat()
    else surfaces.openMainAgent()
  })

  // Settings stays shut during setup (DITTO-2778), and setup never sends
  // anyone there: apps connect in the chat's cards. A request for the
  // provider keys (the model picker's "Add a provider key") opens them as a
  // card in the setup chat. Anything else that still asks for Settings (a
  // shortcut, say) is told when it opens, once; the way out of setup stays
  // Skip setup in the chat, which is not a way into Settings.
  const heldNotice = "onboarding:settings-held"
  const keysInSetup = useProviderKeysInSetup()
  const stopAnswering = answerHeldSettingsRequests((tab) => {
    // Only the setup chat after consent, on screen, draws the keys card;
    // otherwise (its flag off, before consent, a re-acceptance, another
    // view) the request gets the notice like any other. The model picker
    // reads the same condition, so it offers the keys only when this would
    // show them.
    if (tab === "models" && untrack(inboxFirst) && untrack(keysInSetup)) {
      // The keys are on screen in the chat: no reveal is left for a later
      // visit to Settings.
      openSetupAside("provider-keys", finishProviderKeysReveal())
      return
    }
    toast(t(msg("Settings opens once setup is done.")), { id: heldNotice })
  })
  onCleanup(() => {
    stopAnswering()
    toast.dismiss(heldNotice)
    // Sign-out or an account switch: a trip this account started must not
    // bring the next account's sign-in back to the setup chat.
    clearOnboardingReturn()
    closeSetupAside()
  })

  // The setup chat's own steps read the same record the stage does.
  const stepsOwner = claimSetupSteps()
  createEffect(
    () => props.steps(),
    (steps) => publishSetupSteps(stepsOwner, { uid: props.uid, steps })
  )
  onCleanup(() => clearSetupSteps(stepsOwner))

  createEffect(
    () => {
      // Unknown AI status reads as given once the Terms are, so a returning
      // account never flashes the card while that status loads.
      const consented =
        props.termsAccepted() &&
        (aiConsent.isLoading() || aiConsent.hasAccepted())
      if (reconsent)
        return consented ? null : { uid: props.uid, reconsent: true as const }
      const stage = onboardingStage({
        inOnboarding: true,
        consented,
        steps: props.steps(),
        finished: props.setupFinished(),
      })
      return stage === "complete" ? null : { uid: props.uid, stage }
    },
    (next) => {
      setConversationalOnboarding(next)
      if (next === null) {
        toast.dismiss(heldNotice)
        // A sign-in trip abandoned during setup must not bring a later one,
        // after setup, back to the setup chat instead of Settings.
        clearOnboardingReturn()
        closeSetupAside()
      }
    }
  )
  // Unmounting (sign-out, account switch) is not setup ending.
  onCleanup(() => setConversationalOnboarding(null, { teardown: true }))

  // Registered after both the chat-surface navigation and stage publication
  // effects above so HomeScreen releases its shell hold only once the shell's
  // very first paint will land directly on the onboarding consent view.
  onSettled(() => {
    props.onReady?.(untrack(() => props.uid))
  })

  // The landing context this account signed up from, noted by /onboarding
  // (DITTO-3132): sent once both consents are on record. Not through the
  // profile mutation, whose response would replace the cached record and
  // could undo a step written at the same moment. A failed send is retried
  // a few times while setup is open, and keeps the note for the next visit.
  let landingSent = false
  let landingRetry: ReturnType<typeof setTimeout> | undefined
  let landingMounted = true
  onCleanup(() => {
    landingMounted = false
    clearTimeout(landingRetry)
  })
  const sendLanding = (
    uid: string,
    landing: Record<string, string>,
    delays: readonly number[]
  ) => {
    void patchOnboardingProfile({ acquisition: landing }, uid)
      .then(() => forgetLanding(uid))
      .catch(() => {
        const [delay, ...rest] = delays
        if (delay === undefined || !landingMounted) return
        landingRetry = setTimeout(() => sendLanding(uid, landing, rest), delay)
      })
  }
  createEffect(
    () =>
      !reconsent &&
      props.termsAccepted() &&
      !aiConsent.isLoading() &&
      aiConsent.hasAccepted(),
    (agreed) => {
      if (!agreed || landingSent) return
      const uid = untrack(() => props.uid)
      const landing = readLanding(uid)
      if (!landing) return
      landingSent = true
      sendLanding(uid, landing, LANDING_RETRY_MS)
    }
  )

  // Same rule as the phase. The notice only fires once the server has the
  // turn, which it accepts only from an account with both consents.
  // Inbox-first setup is not finished by a message: it is not over until its
  // own answers are in (below).
  createEffect(
    () =>
      !reconsent &&
      !inboxFirst() &&
      !props.setupFinished() &&
      props.termsAccepted() &&
      (aiConsent.isLoading() || aiConsent.hasAccepted()),
    (agreed) => {
      if (!agreed) return
      const stop = onPromptSent(() => {
        stop()
        // Optimistic: the local mirror records it first, so setup ends in
        // this browser even when the write fails and is retried nowhere.
        void patch.mutate({ completed: true }).catch(() => undefined)
      })
      return stop
    }
  )

  // A Gmail or Google Calendar connection answers the inbox question even
  // when the setup chat's card is gone by the time it lands. The backend
  // queues Ditto's "Connected Gmail" turn in Main as the connection completes,
  // and that first message swaps Main's empty state (the setup chat) for its
  // messages, often before the card's catalog refetch shows the app as
  // connected. The card then never records `inbox`, so the encryption offer
  // never comes and the onboarding guide keeps offering Gmail. This controller
  // outlives that swap, so it records the same answer from the same catalog;
  // an account left stranded that way is answered on its next visit.
  const awaitingInbox = () => {
    if (reconsent || !inboxFirst() || props.setupFinished()) return false
    if (!props.termsAccepted()) return false
    if (!aiConsent.isLoading() && !aiConsent.hasAccepted()) return false
    const inbox = props.steps().inbox
    return inbox !== "completed" && inbox !== "skipped"
  }
  const connectedInbox = useConnectedInboxApps(awaitingInbox)
  const answeredInbox = new Set<string>()
  createEffect(
    () => (awaitingInbox() ? connectedInbox().join(",") : ""),
    (connected) => {
      if (!connected) return
      const uid = untrack(() => props.uid)
      if (answeredInbox.has(uid)) return
      answeredInbox.add(uid)
      // A failure reports itself with a retry (answerSetupStep).
      void answerSetupStep(
        {
          t,
          uid: () => untrack(() => props.uid),
          save: (body) => patch.mutate(body),
          delivered: (delivery) =>
            conversation?.invalidateConversation(delivery.threadId || "main"),
        },
        inboxConnectedAnswer(connected.split(","))
      )
    }
  )

  // Accounts resuming mid-setup in Main (for example, legacy accounts that
  // answered inbox/messaging before encryption existed and were not offered
  // agents) no longer have InboxFirstSetup mounted. Deliver the idempotent
  // encryption offer once so they can either set up/skip encryption or settle
  // immediately if the notification is unavailable on the server.
  const askedEncryption = new Set<string>()
  createEffect(
    () =>
      !reconsent &&
      inboxFirst() &&
      !props.setupFinished() &&
      props.termsAccepted() &&
      (aiConsent.isLoading() || aiConsent.hasAccepted()) &&
      needsEncryptionOffer(props.steps())
        ? props.uid
        : "",
    (uid) => {
      if (!uid || askedEncryption.has(uid)) return
      const release = claimSetupFollowUp(uid, ENCRYPTION_OFFER)
      if (!release) return
      askedEncryption.add(uid)
      void postOnboardingNotification(ENCRYPTION_OFFER)
        .then((delivery) => {
          release(true)
          if (untrack(() => props.uid) !== uid) return
          conversation?.invalidateConversation(delivery.threadId || "main")
        })
        .catch(() => {
          release(false)
          // Encryption is optional and can always be turned on later in
          // Settings. If the offer cannot be delivered (unavailable or
          // transient error), settle the step as skipped so setup never
          // stalls waiting on a card the user never received.
          if (untrack(() => props.uid) !== uid) return
          const body = { steps: { encryption: "skipped" as const } }
          reportSetupWrite(
            patch.mutate(body),
            body,
            t,
            {
              operation: t(msg("Couldn't save your answer")),
              where: "Setup chat › Memory encryption",
            },
            { uid, current: () => untrack(() => props.uid) }
          )
        })
    }
  )

  // Inbox-first setup (DITTO-2777, DITTO-2779) ends once its last answer is
  // in: email/calendar (plus chat apps after a no), then optional memory
  // encryption (or legacy suggested agents for accounts already mid-setup).
  // Effects rerun on every change, so a plain flag keeps it to one write per
  // mount.
  let finishing = false
  createEffect(
    () =>
      !reconsent &&
      inboxFirst() &&
      !props.setupFinished() &&
      props.termsAccepted() &&
      (aiConsent.isLoading() || aiConsent.hasAccepted()) &&
      inboxFirstSetupAnswered(props.steps()),
    (answered) => {
      if (!answered || finishing) return
      finishing = true
      // Optimistic, like the first-message rule above.
      void patch.mutate({ completed: true }).catch(() => undefined)
    }
  )

  return null
}
