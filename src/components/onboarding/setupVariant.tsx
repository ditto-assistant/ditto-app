import {
  type Accessor,
  createEffect,
  createSignal,
  onCleanup,
  onSettled,
} from "solid-js"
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
  useFeaturesCurrent,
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
 * answer (an older backend) leaves the flag in charge.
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

/** Asks the gate once per account and page. */
function requestAssignment(uid: string): void {
  const key = entryKey(uid)
  if (requested.has(key)) return
  requested.add(key)
  setAnswers((all) => ({ ...all, [key]: { pending: true } }))
  void requestRolloutAssignment(INBOX_FIRST_SETUP_ROLLOUT, uid)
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

/** The variant uid's arm is served, once the gate answered with one. */
function assignedVariant(uid: string | undefined): RolloutVariant | undefined {
  const entry = uid ? answers()[entryKey(uid)] : undefined
  if (!entry || entry.pending) return undefined
  const { answer } = entry
  return answer && answer !== "unavailable" ? answer.variant : undefined
}

/**
 * Whether the gate is still answering for the signed-in account: until it
 * has, no rule may act on which setup the account is in.
 */
export function useSetupAssignmentPending(): Accessor<boolean> {
  const { user } = useAuth()
  return () => {
    const uid = user()?.uid
    return !!uid && answers()[entryKey(uid)]?.pending === true
  }
}

/**
 * The account's arm, when the gate has answered with one: what everything
 * that changes with `inbox_first_setup` should read in its place until the
 * refetched flags agree.
 */
export function useInboxFirstSetup(): Accessor<boolean> {
  const { user } = useAuth()
  const flag = useFeature(FLAG_INBOX_FIRST_SETUP)
  return () => {
    const assigned = assignedVariant(user()?.uid)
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
  const current = useFeaturesCurrent()

  createEffect(
    () => {
      const uid = user()?.uid
      return active() && holdout() && current() && uid ? uid : null
    },
    (uid) => {
      if (uid) requestAssignment(uid)
    }
  )

  const variant = (): SetupVariant => {
    const uid = user()?.uid
    const assigned = assignedVariant(uid)
    if (assigned) return assigned
    const entry = uid ? answers()[entryKey(uid)] : undefined
    if (active() && holdout() && (!entry || entry.pending)) return "pending"
    return inboxFirst() ? "treatment" : "control"
  }
  return {
    variant,
    settled: () => current() && variant() !== "pending",
  }
}

// Exposures already reported (or in flight) this page, per `uid|rollout`.
const reported = new Set<string>()

// A failed report is retried while its branch stays on screen, this long
// apart, at most this many times; a later mount starts over.
const RETRY_DELAY_MS = 15_000
const MAX_ATTEMPTS = 4

/**
 * Reports, once per account, that this variant was drawn: when it mounts
 * with the page visible, or the first time the page becomes visible while it
 * is still mounted. Renders nothing. Place it inside the branch it reports,
 * and only once the variant is settled.
 */
export function ExposureMark(props: {
  rollout: string
  variant: RolloutVariant
  surface: string
}) {
  const { user } = useAuth()
  let onVisible: (() => void) | undefined
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  let mounted = true
  onCleanup(() => {
    mounted = false
    if (retryTimer) clearTimeout(retryTimer)
    if (onVisible) document.removeEventListener("visibilitychange", onVisible)
  })
  onSettled(() => {
    const uid = user()?.uid
    if (!uid) return
    const key = `${uid}|${props.rollout}`
    let attempts = 0
    const report = () => {
      if (reported.has(key)) return
      reported.add(key)
      attempts += 1
      void reportRolloutExposure(props.rollout, uid, {
        variant: props.variant,
        surface: props.surface,
      })
        .catch(() => "retry" as const)
        .then((outcome) => {
          if (outcome !== "retry") return
          // Free the key so this mount, or a later one, can try again.
          reported.delete(key)
          if (mounted && attempts < MAX_ATTEMPTS)
            retryTimer = setTimeout(() => {
              if (mounted && user()?.uid === uid) report()
            }, RETRY_DELAY_MS)
        })
    }
    if (typeof document === "undefined") return
    if (document.visibilityState === "visible") {
      report()
      return
    }
    const listener = () => {
      if (document.visibilityState !== "visible") return
      document.removeEventListener("visibilitychange", listener)
      onVisible = undefined
      // Still the same account: an account switch unmounts this first.
      if (user()?.uid === uid) report()
    }
    onVisible = listener
    document.addEventListener("visibilitychange", listener)
  })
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
}
