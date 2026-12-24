import { observeAdConversion } from "@/lib/adConversion"
import { useLocation, useNavigate } from "@solidjs/router"
import {
  createEffect,
  createSignal,
  lazy,
  Loading,
  onCleanup,
  Show,
  untrack,
} from "solid-js"
import { FLAG_CONVERSATIONAL_ONBOARDING } from "@/api/features"
import type { OnboardingStepResolution } from "@/api/onboardingProfile"
import { ConversationCountResponseSchema } from "@/api/userContent"
import { useAuth } from "@/hooks/useAuth"
import { useFeature, useFeaturesAnswer } from "@/hooks/useFeatures"
import { useOnboardingProfile } from "@/hooks/useOnboardingProfile"
import {
  hasAcceptedCurrentTOS,
  useTermsOfService,
} from "@/hooks/useTermsOfService"
import { isCrossToolIntent } from "@/api/crossTool"
import { readCrossToolIntent } from "@/lib/crossToolIntent"
import {
  inConversationalOnboarding,
  setupStale,
} from "@/lib/conversationalOnboarding"
import {
  effectiveOnboardingProfile,
  onboardingLocalRevision,
} from "@/lib/onboardingLocalState"
import { onboardingStage } from "@/lib/onboardingStage"
import { untrackedQueryData } from "@/lib/untrackedQueryData"
import { useDittoQuery } from "@/lib/useDittoQuery"
import ConversationalOnboardingController from "./ConversationalOnboardingController"
import {
  claimOnboardingGate,
  noteOnboardingGateSettled,
  publishShellGateOutcome,
  setConversationalOnboarding,
  SHELL_ONBOARDING_GATE,
} from "./conversationalOnboardingState"
import {
  clearsStageHintOnRepeat,
  conversationalModeFor,
  decideOnboardingGate,
  nextGateAction,
} from "./onboardingGateDecision"

// Only a brand-new account ever opens it, so it stays out of the shell bundle.
const WelcomeGateModal = lazy(() =>
  import("./WelcomeModal").then((module) => ({
    default: module.WelcomeGateModal,
  }))
)

const skipTOSForLocalTesting = () =>
  import.meta.env.DEV &&
  typeof window !== "undefined" &&
  new URLSearchParams(window.location.search).get("skipTos") === "1"

/**
 * Meets a new account with the one welcome modal, and sends an established
 * account that owes a new Terms version to the terms-only `/onboarding` step.
 *
 * A new account used to be redirected into a seven-step setup route; now it
 * stays in the app and sees a single screen (what Ditto is, Connect apps or
 * Start chatting) that also carries the Terms and AI-processing consent when
 * they are still owed. Ditto's empty chat carries the rest of the nudge to
 * connect apps. The gate decides only in effects, so no query read here can
 * suspend the shell, and it decides once per mount: after a decision to stay,
 * nothing it observes later (a new conversation, a refetch) can interrupt
 * someone mid-session.
 */
export default function OnboardingGate() {
  // Claim gate ownership synchronously before sibling shell components read
  // useShellOnboardingGate(), so an unconfirmed account holds on frame 0.
  const gateOwner = claimOnboardingGate()
  onCleanup(() => setConversationalOnboarding(null, { teardown: true }))

  const location = useLocation()
  const navigate = useNavigate()
  const { user } = useAuth()
  createEffect(
    () => user()?.uid ?? "",
    (uid) => observeAdConversion(uid)
  )
  const tos = useTermsOfService()
  const profile = useOnboardingProfile()
  const flagsAnswer = useFeaturesAnswer()
  const conversational = useFeature(FLAG_CONVERSATIONAL_ONBOARDING)
  // The account this mount met in Ditto's chat (conversational onboarding).
  const [conversationalUid, setConversationalUid] = createSignal<string | null>(
    null
  )
  const [conversationalMode, setConversationalMode] = createSignal<
    "onboarding" | "reconsent"
  >("onboarding")
  // The welcome each account was given this mount, by uid. Account-scoped:
  // an in-app switch must neither show one account's welcome (and consent)
  // over another's chat setup, nor throw away the first account's pending
  // welcome, which comes back with it.
  type WelcomeState = { uid: string; needsTerms: boolean }
  const [welcomes, setWelcomes] = createSignal<
    Readonly<Record<string, WelcomeState>>
  >({})
  const dropWelcome = (uid: string) =>
    setWelcomes((prev) => {
      if (!(uid in prev)) return prev
      const next = { ...prev }
      delete next[uid]
      return next
    })
  const currentWelcome = () => {
    const uid = user()?.uid
    return uid ? welcomes()[uid] : undefined
  }

  // The account's setup record as this browser should act on it, and whether
  // it has accepted the current Terms. Read in tracked scopes only.
  const effectiveProfile = () =>
    effectiveOnboardingProfile(
      user()?.uid ?? "",
      profile.profile(),
      profile.unavailable()
    )
  const termsAccepted = () =>
    skipTOSForLocalTesting() ||
    hasAcceptedCurrentTOS(tos.status, tos.tos, user()?.uid)

  // A plain signal written from an effect, not a getter or memo over the
  // profile query: the count query's options must not depend on another
  // query's fetch state. Reading it there made a restored profile cache refetch
  // forever on reload (see src/lib/queryOptionsCrossRead.test.tsx).
  const [needsCount, setNeedsCount] = createSignal(false)
  createEffect(
    () => {
      const uid = user()?.uid ?? ""
      if (!uid) return false
      if (profile.settled()) return !effectiveProfile().finished
      // A fresh account that has never accepted Terms needs its conversation
      // count anyway; fetch it in parallel with the onboarding profile instead
      // of waiting in a waterfall behind profile.settled().
      return tos.status?.ever_accepted === false && !effectiveProfile().finished
    },
    (next) => {
      setNeedsCount(next)
    }
  )

  // Warm the conversational consent chunk while the gate finishes deciding so
  // the consent card paints immediately once the shell hold lifts.
  let welcomePreloaded = false
  createEffect(
    () =>
      !import.meta.env.VITEST &&
      !termsAccepted() &&
      tos.status !== null &&
      tos.tos !== null,
    (owed) => {
      if (!owed || welcomePreloaded) return
      welcomePreloaded = true
      void import("./ConversationalWelcome").catch(() => undefined)
    }
  )
  // Self-scoped (personal Main) count; a Space switch cannot change it.
  const count = useDittoQuery({
    queryKey: "onboarding-conversation-count",
    url: (uid) => `/api/v2/users/${uid}/conversation-count`,
    schema: ConversationCountResponseSchema,
    enabled: needsCount,
    staleTime: 0,
    retry: 1,
  })

  // Accounts the gate has decided for during this mount. The gate stays
  // mounted across in-app account switches: switching back to an account
  // never repeats its one-time effects (welcome, navigation, settlement),
  // but reopens Ditto's chat setup if its fresh decision still asks for it.
  const decidedUids = new Set<string>()
  // The account of the last settled result, to tell a return from a switch
  // apart from a refetch for the account already on screen.
  let lastResultUid: string | undefined
  createEffect(
    () => {
      const uid = user()?.uid ?? ""
      if (!uid) return
      // Which first run to show depends on the flags, so wait for a real,
      // current answer (useFeaturesAnswer): never decide on a map restored
      // from last session's cache, nor on the empty map a failed request
      // leaves while it is re-read. That map reads as every flag off, and
      // the legacy welcome it chose for a fresh account recorded setup as
      // complete, so one failed request skipped chat setup for good
      // (DITTO-3012). Only when every re-read has failed too (`unreadable`)
      // does the gate go ahead on what it has, like /onboarding: a fresh
      // account must still be asked for the Terms, which the welcome
      // carries, rather than be left with no consent step at all.
      if (flagsAnswer() === "waiting") return
      const skipTOS = skipTOSForLocalTesting()
      const tosKnown = skipTOS || (!!tos.status && !!tos.tos)
      const effective = effectiveProfile()
      const countValue = count.isSuccess
        ? (untrackedQueryData(count)?.count ?? 0)
        : count.isError
          ? // Unknown history: never force setup on an account we cannot see.
            1
          : null
      const recorded = profile.profile()
      const tosAccepted = termsAccepted()
      const decision = decideOnboardingGate({
        crossTool:
          isCrossToolIntent(recorded.lastTouch.intent) ||
          isCrossToolIntent(recorded.acquisition.intent) ||
          !!readCrossToolIntent(uid),
        tosKnown,
        tosAccepted,
        profileSettled: profile.settled(),
        finished: effective.finished,
        conversationCount: countValue,
        path: location.pathname,
        search: location.search,
        conversational: conversational(),
        inConversationalOnboarding: inConversationalOnboarding({
          everAcceptedTerms: tos.status?.ever_accepted,
          profile: effective,
          finished: effective.finished,
          // A setup left open for a day no longer holds the account in the
          // chat or hides its chrome (DITTO-2985).
          stale: setupStale({
            startedAt: effective.startedAt,
            termsAcceptedAt: tos.status?.accepted_at,
            now: Date.now(),
          }),
        }),
        neverAcceptedTerms: !tosAccepted && tos.status?.ever_accepted === false,
        reacceptance: !tosAccepted && tos.status?.ever_accepted === true,
      })
      return {
        uid,
        decision,
        finished: effective.finished,
        termsAccepted: tosAccepted,
        steps: effective.steps ?? {},
      }
    },
    (result) => {
      const decision = result?.decision
      if (!result || !decision || decision.kind === "wait") return
      const initialConversationalState = (
        uid: string,
        mode: "onboarding" | "reconsent",
        accepted: boolean,
        finished: boolean,
        steps: Readonly<Record<string, OnboardingStepResolution>>
      ) => {
        if (mode === "reconsent") {
          return accepted ? null : { uid, reconsent: true as const }
        }
        const stage = onboardingStage({
          inOnboarding: true,
          consented: accepted,
          steps,
          finished,
        })
        return stage === "complete" ? null : { uid, stage }
      }
      const returning = result.uid !== lastResultUid
      lastResultUid = result.uid
      const action = nextGateAction(
        decidedUids,
        result.uid,
        conversationalModeFor(decision.kind)
      )
      if (action.kind === "restore") {
        // Publish the onboarding stage BEFORE mounting the controller, and let
        // the controller release the shell hold once it has routed to Ditto's
        // new chat so the first paint of <Shell> is already on the consent
        // card (never sidebar, chips, other surfaces, or usage paywall).
        const alreadyMounted = untrack(conversationalUid) === result.uid
        setConversationalOnboarding(
          initialConversationalState(
            result.uid,
            action.mode,
            result.termsAccepted,
            result.finished,
            result.steps
          )
        )
        noteOnboardingGateSettled(result.uid, true)
        setConversationalMode(action.mode)
        setConversationalUid(result.uid)
        // Chat setup replaces a welcome this mount opened earlier for this
        // account: one the gate fell back to on unreadable flags, before a
        // later fetch answered. Both on screen would ask for consent twice.
        dropWelcome(result.uid)
        if (alreadyMounted) {
          publishShellGateOutcome(gateOwner, result.uid, "open")
        }
        return
      }
      if (action.kind === "ignore") {
        // Never repeat one-time effects (welcome, navigation). Only a return
        // from a switch to an account whose setup has finished clears its
        // stale stage hint: a refetch or a deep link for an account still in
        // setup must keep it.
        if (clearsStageHintOnRepeat({ returning, finished: result.finished }))
          noteOnboardingGateSettled(result.uid, false)
        publishShellGateOutcome(
          gateOwner,
          result.uid,
          untrack(welcomes)[result.uid]?.needsTerms ? "modal" : "open"
        )
        return
      }
      decidedUids.add(result.uid)
      const mode = conversationalModeFor(decision.kind)
      if (mode) {
        // Ditto's own chat is where setup happens: publish its stage BEFORE
        // mounting the controller, and let its onReady release the shell hold
        // after openNewChat() so the consent card is the first thing on screen
        // with no flash of the full shell or composer paywall.
        setConversationalOnboarding(
          initialConversationalState(
            result.uid,
            mode,
            result.termsAccepted,
            result.finished,
            result.steps
          )
        )
        noteOnboardingGateSettled(result.uid, true)
        setConversationalMode(mode)
        setConversationalUid(result.uid)
      } else if (decision.kind === "onboarding") {
        noteOnboardingGateSettled(result.uid, false)
        const state: WelcomeState = {
          uid: result.uid,
          needsTerms: decision.needsTerms,
        }
        setWelcomes((prev) => ({ ...prev, [state.uid]: state }))
        publishShellGateOutcome(
          gateOwner,
          result.uid,
          decision.needsTerms ? "modal" : "open"
        )
      } else if (decision.kind === "cross-tool") {
        noteOnboardingGateSettled(result.uid, false)
        publishShellGateOutcome(gateOwner, result.uid, "redirecting")
        navigate("/onboarding", { replace: true })
      } else if (decision.kind === "terms") {
        noteOnboardingGateSettled(result.uid, false)
        publishShellGateOutcome(gateOwner, result.uid, "redirecting")
        navigate(
          `/onboarding?return=${encodeURIComponent(decision.returnTo)}`,
          {
            replace: true,
          }
        )
      } else {
        noteOnboardingGateSettled(result.uid, false)
        publishShellGateOutcome(gateOwner, result.uid, "open")
      }
    }
  )

  // The setup record's optimistic writes keep the server's clock, so the
  // local mirror's revision is what announces a skip or a finish at once.
  const setupFinished = () => {
    onboardingLocalRevision()
    return effectiveProfile().finished
  }

  return (
    <>
      {/* Keyed: another account's welcome is a fresh modal, never this one's
          half-ticked consent carried over. */}
      <Show when={currentWelcome()} keyed>
        {(state) => (
          <Loading fallback={null}>
            <WelcomeGateModal
              needsTerms={state.needsTerms}
              onClosed={() => {
                dropWelcome(state.uid)
                publishShellGateOutcome(gateOwner, state.uid, "open")
              }}
            />
          </Loading>
        )}
      </Show>
      <Show
        when={
          conversationalUid() && conversationalUid() === user()?.uid
            ? conversationalUid()
            : null
        }
      >
        {(uid) => (
          <ConversationalOnboardingController
            uid={uid()}
            mode={conversationalMode()}
            termsAccepted={termsAccepted}
            setupFinished={setupFinished}
            onReady={(readyUid) =>
              publishShellGateOutcome(gateOwner, readyUid, "open")
            }
            steps={() => {
              // A step recorded only in this browser (a failed write) still
              // moves the stage.
              onboardingLocalRevision()
              return effectiveProfile().steps
            }}
          />
        )}
      </Show>
    </>
  )
}

Object.assign(OnboardingGate, { [SHELL_ONBOARDING_GATE]: true })
