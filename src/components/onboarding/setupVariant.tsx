import { type Accessor, createEffect, createMemo, createSignal } from "solid-js"
import {
  type AssignmentAnswer,
  INBOX_FIRST_SETUP_ROLLOUT,
  reportRolloutExposure,
  requestRolloutAssignment,
  type RolloutVariant,
} from "@/api/featureRollouts"
import {
  FLAG_INBOX_FIRST_SETUP,
  FLAG_INBOX_FIRST_SETUP_HOLDOUT,
} from "@/api/features"
import { useAuth } from "@/hooks/useAuth"
import {
  featuresQueryKey,
  useFeature,
  useFeaturesAnswer,
} from "@/hooks/useFeatures"
import { queryClient } from "@/lib/queryClient"

/**
 * Which setup an account is shown after consent (DITTO-2989): the
 * inbox-first setup chat (treatment) or the existing "ask me anything"
 * (control).
 *
 * Without the holdout's gate flag it is `inbox_first_setup`, exactly as
 * before. With it, the server's gate draws the account's arm once, at the
 * moment the app is about to choose (consent recorded, setup open), and the
 * arm decides from then on: across remounts, reloads, devices and app
 * versions, because the server pins `inbox_first_setup` to it everywhere.
 * While that answer is out, neither setup is drawn ("pending"), so nobody
 * sees one variant and is then counted in the other. A server that cannot
 * answer (an older backend), or flags that cannot be read, leave the flag in
 * charge.
 */
export type SetupVariant = RolloutVariant | "pending"

type Entry = { pending: true } | { pending: false; answer: AssignmentAnswer }

// The gate's answer per account (`uid|rollout`), for this page's life. Keyed
// by account, so another account signing in never reads it.
const [answers, setAnswers] = createSignal<Record<string, Entry>>(
  {},
  { ownedWrite: true }
)

const entryKey = (uid: string) => `${uid}|${INBOX_FIRST_SETUP_ROLLOUT}`

// Accounts whose gate request has gone out this page (plain state: it is
// only ever read from an effect's callback).
const requested = new Set<string>()

// How long one ask may take, and how many asks before the flag decides.
const ASSIGNMENT_TIMEOUT_MS = 6_000
const ASSIGNMENT_ASKS = 2

/**
 * The gate's answer, or "unavailable" when no ask answers in time: neither
 * setup is drawn while this waits, so a stalled request must not hold the
 * person there. Asking again is safe (the server keeps one arm), and an
 * earlier ask that answers late still counts.
 */
async function askForAssignment(uid: string): Promise<AssignmentAnswer> {
  const asks: Promise<AssignmentAnswer>[] = []
  while (asks.length < ASSIGNMENT_ASKS) {
    asks.push(requestRolloutAssignment(INBOX_FIRST_SETUP_ROLLOUT, uid))
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), ASSIGNMENT_TIMEOUT_MS)
    })
    const first = await Promise.race([...asks, timeout]).finally(() =>
      clearTimeout(timer)
    )
    if (first !== "timeout") return first
  }
  return "unavailable"
}

/** Asks the gate once per account and page. */
function requestAssignment(uid: string): void {
  const key = entryKey(uid)
  if (requested.has(key)) return
  requested.add(key)
  setAnswers((all) => ({ ...all, [key]: { pending: true } }))
  void askForAssignment(uid)
    // A thrown failure is the same as no answer: the flag decides.
    .catch((): AssignmentAnswer => "unavailable")
    .then((answer) => {
      setAnswers((all) => ({ ...all, [key]: { pending: false, answer } }))
      // The server now pins inbox_first_setup to the arm: refetch this
      // account's flags so every other reader agrees with it.
      if (answer && answer !== "unavailable")
        void queryClient.invalidateQueries({ queryKey: featuresQueryKey(uid) })
    })
}

const entryFor = (uid: string | undefined): Entry | undefined =>
  uid ? answers()[entryKey(uid)] : undefined

/** The variant uid's arm is served, once the gate answered with one. */
function assignedVariant(uid: string | undefined): RolloutVariant | undefined {
  const entry = entryFor(uid)
  if (!entry || entry.pending) return undefined
  const { answer } = entry
  return answer && answer !== "unavailable" ? answer.variant : undefined
}

/**
 * Whether which setup the signed-in account is in is still unknown: the
 * flags are not current yet, or the holdout's gate has not answered. Until
 * it is known, no rule may act on it. Flags that cannot be read at all stop
 * the wait: the last known flag is what setup is drawn from then.
 */
export function useSetupAssignmentPending(): Accessor<boolean> {
  const { user } = useAuth()
  const holdout = useFeature(FLAG_INBOX_FIRST_SETUP_HOLDOUT)
  const flags = useFeaturesAnswer()
  return () => {
    // Stale flags may not show the gate yet: nothing is decided until they
    // are current.
    if (flags() === "waiting") return true
    const entry = entryFor(user()?.uid)
    if (entry) return entry.pending
    return flags() === "current" && holdout()
  }
}

/**
 * The account's arm, when the gate has answered with one: what everything
 * that changes with `inbox_first_setup` should read in its place until the
 * refetched flags agree. Off while the gate is being asked.
 */
export function useInboxFirstSetup(): Accessor<boolean> {
  const { user } = useAuth()
  const flag = useFeature(FLAG_INBOX_FIRST_SETUP)
  return () => {
    const uid = user()?.uid
    if (entryFor(uid)?.pending) return false
    const assigned = assignedVariant(uid)
    return assigned ? assigned === "treatment" : flag()
  }
}

/**
 * The setup to draw for the signed-in account. `active` is the gate: the
 * welcome has reached setup after consent. `settled` is true once the answer
 * is final for this mount (current flags, and the gate's answer when it
 * applies): only then is an exposure reported.
 */
export function useSetupVariant(active: Accessor<boolean>): {
  variant: Accessor<SetupVariant>
  settled: Accessor<boolean>
} {
  const { user } = useAuth()
  const inboxFirst = useInboxFirstSetup()
  const holdout = useFeature(FLAG_INBOX_FIRST_SETUP_HOLDOUT)
  const flags = useFeaturesAnswer()

  createEffect(
    () => {
      const uid = user()?.uid
      return active() && holdout() && flags() === "current" && uid ? uid : null
    },
    (uid) => {
      if (uid) requestAssignment(uid)
    }
  )

  type Drawn = { uid?: string; active: boolean; variant: SetupVariant }
  const drawn = createMemo<Drawn>((previous) => {
    const uid = user()?.uid
    const next = (variant: SetupVariant): Drawn => ({
      uid,
      active: active(),
      variant,
    })
    const assigned = assignedVariant(uid)
    if (assigned) return next(assigned)
    const flagged = () => next(inboxFirst() ? "treatment" : "control")
    if (!active()) return flagged()
    const entry = entryFor(uid)
    const waiting =
      flags() === "waiting" ||
      (entry ? entry.pending : flags() === "current" && holdout())
    if (!waiting) return flagged()
    // Flags are read again in the background: a setup already on screen
    // stays there meanwhile. Otherwise draw nothing until the answer is known.
    return previous?.active &&
      previous.uid === uid &&
      previous.variant !== "pending"
      ? previous
      : next("pending")
  })
  const variant = () => drawn().variant
  return {
    variant,
    // Reported only when the variant is the account's real answer. A gated
    // account whose gate could not answer is drawn the flag's variant but
    // not reported: an exposure would make it ineligible for its arm on the
    // next visit, when the gate can answer.
    settled: () => {
      if (flags() !== "current" || variant() === "pending") return false
      const entry = entryFor(user()?.uid)
      if (!holdout()) return true
      return !!entry && !entry.pending && entry.answer !== "unavailable"
    },
  }
}

// Per `uid|rollout`, for this page: the report is done or in flight
// (reported); failed attempts so far; the retry timer; and the mounted marks
// that can send it (each sends only while the page is visible).
const reported = new Set<string>()
const attempts = new Map<string, number>()
const retryTimers = new Map<string, ReturnType<typeof setTimeout>>()
const senders = new Map<string, Set<() => void>>()

// A failed report is retried this long apart, at most this many attempts in
// all, by whichever mark for it is still on screen; a later mount retries too.
const RETRY_DELAY_MS = 15_000
const MAX_ATTEMPTS = 4
// A report still out after this long counts as failed. Sending it again is
// safe: the server keeps the first one.
const REPORT_TIMEOUT_MS = 15_000

function sendReport(
  key: string,
  uid: string,
  exposure: { rollout: string; variant: RolloutVariant; surface: string }
): void {
  const attempted = attempts.get(key) ?? 0
  if (reported.has(key) || retryTimers.has(key) || attempted >= MAX_ATTEMPTS)
    return
  reported.add(key)
  attempts.set(key, attempted + 1)
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<"retry">((resolve) => {
    timer = setTimeout(() => resolve("retry"), REPORT_TIMEOUT_MS)
  })
  void Promise.race([
    reportRolloutExposure(exposure.rollout, uid, {
      variant: exposure.variant,
      surface: exposure.surface,
    }),
    timeout,
  ])
    .finally(() => clearTimeout(timer))
    .catch(() => "retry" as const)
    .then((outcome) => {
      if (outcome !== "retry") return
      reported.delete(key)
      if (attempted + 1 >= MAX_ATTEMPTS) return
      retryTimers.set(
        key,
        setTimeout(() => {
          retryTimers.delete(key)
          // Any mark for it still on screen; none: a later mount sends it.
          for (const send of senders.get(key) ?? []) send()
        }, RETRY_DELAY_MS)
      )
    })
}

/**
 * Reports the setup element when it enters the viewport of a visible page.
 * An element mounted in a hidden pane or outside the viewport is not an
 * exposure. A failed report uses the same visibility checks on retry.
 */
export function ExposureMark(props: {
  element: Accessor<HTMLElement | undefined>
  rollout: string
  variant: RolloutVariant
  surface: string
}) {
  const { user } = useAuth()
  createEffect(
    () => ({
      uid: user()?.uid,
      element: props.element(),
      exposure: {
        rollout: props.rollout,
        variant: props.variant,
        surface: props.surface,
      },
    }),
    ({ uid, element, exposure }) => {
      if (!uid || !element || typeof IntersectionObserver === "undefined")
        return
      const key = `${uid}|${exposure.rollout}`
      let intersecting = false
      const send = () => {
        if (
          user()?.uid !== uid ||
          !intersecting ||
          !element.isConnected ||
          document.visibilityState !== "visible"
        )
          return
        const style = getComputedStyle(element)
        if (style.visibility === "hidden" || style.visibility === "collapse")
          return
        sendReport(key, uid, exposure)
      }
      const observer = new IntersectionObserver(([entry]) => {
        intersecting =
          !!entry && entry.isIntersecting && entry.intersectionRatio > 0
        send()
      })
      const mine = senders.get(key) ?? new Set<() => void>()
      mine.add(send)
      senders.set(key, mine)
      document.addEventListener("visibilitychange", send)
      observer.observe(element)
      return () => {
        observer.disconnect()
        document.removeEventListener("visibilitychange", send)
        mine.delete(send)
        if (mine.size === 0) senders.delete(key)
      }
    }
  )
  return null
}

/** Tests only: whether uid's exposure for rollout is reported or in flight. */
export function exposureHeldForTests(uid: string, rollout: string): boolean {
  return reported.has(`${uid}|${rollout}`)
}

/** Tests only: forget every answer and report. */
export function resetSetupVariantForTests(): void {
  setAnswers({})
  requested.clear()
  reported.clear()
  attempts.clear()
  for (const timer of retryTimers.values()) clearTimeout(timer)
  retryTimers.clear()
  senders.clear()
}
