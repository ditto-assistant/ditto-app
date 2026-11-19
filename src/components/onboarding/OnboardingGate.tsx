import { useLocation, useNavigate } from "@solidjs/router"
import { createEffect, createSignal, lazy, Loading, Show } from "solid-js"
import {
  FLAG_CHAT_ONBOARDING,
  FLAG_CONVERSATIONAL_ONBOARDING,
} from "@/api/features"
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
import { untrackedQueryData } from "@/lib/untrackedQueryData"
import { useDittoQuery } from "@/lib/useDittoQuery"
import ConversationalOnboardingController from "./ConversationalOnboardingController"
import { noteOnboardingGateSettled } from "./conversationalOnboardingState"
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
  const location = useLocation()
  const navigate = useNavigate()
  const { user } = useAuth()
  const tos = useTermsOfService()
  const profile = useOnboardingProfile()
  const flagsAnswer = useFeaturesAnswer()
  const chatOnboarding = useFeature(FLAG_CHAT_ONBOARDING)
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
  type WelcomeState = { uid: string; needsTerms: boolean; chat: boolean }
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
      if (!uid || !profile.settled()) return false
      return !effectiveProfile().finished
    },
    (next) => {
      setNeedsCount(next)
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
      return { uid, decision, finished: effective.finished }
    },
    (result) => {
      const decision = result?.decision
      if (!result || !decision || decision.kind === "wait") return
      const returning = result.uid !== lastResultUid
      lastResultUid = result.uid
      const action = nextGateAction(
        decidedUids,
        result.uid,
        conversationalModeFor(decision.kind)
      )
      if (action.kind === "restore") {
        noteOnboardingGateSettled(result.uid, true)
        setConversationalMode(action.mode)
        setConversationalUid(result.uid)
        // Chat setup replaces a welcome this mount opened earlier for this
        // account: one the gate fell back to on unreadable flags, before a
        // later fetch answered. Both on screen would ask for consent twice.
        dropWelcome(result.uid)
        return
      }
      if (action.kind === "ignore") {
        // Never repeat one-time effects (welcome, navigation). Only a return
        // from a switch to an account whose setup has finished clears its
        // stale stage hint: a refetch or a deep link for an account still in
        // setup must keep it.
        if (clearsStageHintOnRepeat({ returning, finished: result.finished }))
          noteOnboardingGateSettled(result.uid, false)
        return
      }
      decidedUids.add(result.uid)
      noteOnboardingGateSettled(result.uid, decision.kind === "conversational")
      const mode = conversationalModeFor(decision.kind)
      if (mode) {
        // Ditto's own chat is where setup happens: open it, so the welcome
        // is the first thing on screen rather than Home.
        setConversationalMode(mode)
        setConversationalUid(result.uid)
      } else if (decision.kind === "onboarding") {
        const state: WelcomeState = {
          uid: result.uid,
          needsTerms: decision.needsTerms,
          chat: chatOnboarding(),
        }
        setWelcomes((prev) => ({ ...prev, [state.uid]: state }))
      } else if (decision.kind === "cross-tool") {
        navigate("/onboarding", { replace: true })
      } else if (decision.kind === "terms") {
        navigate(
          `/onboarding?return=${encodeURIComponent(decision.returnTo)}`,
          {
            replace: true,
          }
        )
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
              chat={state.chat}
              onClosed={() => dropWelcome(state.uid)}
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
