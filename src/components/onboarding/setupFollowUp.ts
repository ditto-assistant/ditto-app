import {
  notificationUnavailable,
  type OnboardingNotificationDelivery,
  type OnboardingNotificationKind,
  postOnboardingNotification,
} from "@/api/onboardingNotifications"
import type {
  OnboardingProfilePatch,
  OnboardingStepResolution,
} from "@/api/onboardingProfile"
import { msg, type TranslateFn } from "@/i18n"
import { notifyError } from "@/lib/errors"

/** What a setup answer needs from the component that asks it. */
export type SetupFollowUpContext = {
  t: TranslateFn
  /** The signed-in account, read again after every await. */
  uid: () => string | undefined
  /** Saves the answer (usePatchOnboardingProfile: the mirror keeps it). */
  save: (body: OnboardingProfilePatch) => Promise<unknown>
  /** After a delivery, e.g. refetch a chat that has no live event for it. */
  delivered?: (delivery: OnboardingNotificationDelivery) => void
  /**
   * Once the follow-up is delivered or known to be off, whether the first
   * attempt got there or a retry did.
   */
  done?: () => void
}

export type SetupFollowUp = {
  /** Steps the answer records; none when they are already saved. */
  steps?: Record<string, OnboardingStepResolution>
  /** What Ditto says next. */
  then: OnboardingNotificationKind
  /**
   * The question this answers ("inbox"): two answers to it never run at
   * once, whatever follow-up each asks for. Defaults to the follow-up.
   */
  question?: string
  /**
   * The step the follow-up would have asked about, recorded as skipped when
   * the follow-up is off for the account (a 404): nobody can answer a card
   * or a roster that never comes, and setup must not wait for one.
   */
  ifUnavailable?: Record<string, OnboardingStepResolution>
  /** For the error drawer and its report. */
  where: string
}

// One answer in flight per account and question, and the follow-ups this
// session has seen delivered, so the setup chat remounting (it moves into
// Main as Ditto answers) asks for nothing twice.
const inFlight = new Set<string>()
const delivered = new Set<string>()

/** Whether this session already had this follow-up delivered. */
export function setupFollowUpDelivered(
  uid: string,
  kind: OnboardingNotificationKind
): boolean {
  return delivered.has(`${uid}|${kind}`)
}

/** Whether this follow-up is currently in flight or already delivered this session. */
export function setupFollowUpActive(
  uid: string,
  kind: OnboardingNotificationKind
): boolean {
  const key = `${uid}|${kind}`
  return inFlight.has(key) || delivered.has(key)
}

/**
 * Atomically claim the shared follow-up lock for `(uid, kind)` if it is not
 * already in flight or delivered this session. Returns a release function
 * (`markDelivered = true` records session delivery) or `null` when claimed.
 */
export function claimSetupFollowUp(
  uid: string,
  kind: OnboardingNotificationKind
): ((markDelivered?: boolean) => void) | null {
  const key = `${uid}|${kind}`
  if (inFlight.has(key) || delivered.has(key)) return null
  inFlight.add(key)
  let released = false
  return (markDelivered = false) => {
    if (released) return
    released = true
    inFlight.delete(key)
    if (markDelivered) delivered.add(key)
  }
}

/** Tests only. */
export function resetSetupFollowUps(): void {
  inFlight.clear()
  delivered.clear()
}

/**
 * Inbox-first setup's answers (DITTO-2777): save a setup step, then have
 * Ditto follow up in Main through a system notification (DITTO-2784).
 *
 * The server delivers a notification only when the account's saved steps call
 * for it, so the step is saved first and the notification asked for after.
 * Either failing says so with a retry that picks up where it stopped, and a
 * retry pressed after an account switch does nothing. A notification that is
 * off for the account (a 404: `suggest_agents`, say) is not an error: setup
 * goes on without it, and the step it would have asked about is recorded as
 * skipped (`ifUnavailable`).
 *
 * Resolves true once the follow-up is delivered or known to be off.
 */
export async function answerSetupStep(
  ctx: SetupFollowUpContext,
  req: SetupFollowUp
): Promise<boolean> {
  const uid = ctx.uid()
  if (!uid) return false
  const key = `${uid}|${req.then}`
  const lock = `${uid}|${req.question ?? req.then}`
  if (inFlight.has(lock) || inFlight.has(key)) return false
  inFlight.add(lock)
  inFlight.add(key)
  const report = (error: unknown, operation: string, retry: SetupFollowUp) =>
    notifyError(error, ctx.t, {
      operation,
      where: req.where,
      id: `setup-follow-up:${req.then}`,
      onRetry: () => {
        if (ctx.uid() === uid) void answerSetupStep(ctx, retry)
      },
    })
  try {
    if (req.steps) {
      try {
        await ctx.save({ steps: req.steps })
      } catch (error) {
        report(error, ctx.t(msg("Couldn't save your answer")), req)
        return false
      }
    }
    if (ctx.uid() !== uid) return false
    let delivery: OnboardingNotificationDelivery | undefined
    try {
      delivery = await postOnboardingNotification(req.then)
    } catch (error) {
      if (!notificationUnavailable(error)) {
        // The answer is saved: the retry only asks for the follow-up.
        report(error, ctx.t(msg("Ditto couldn't follow up")), {
          ...req,
          steps: undefined,
        })
        return false
      }
      // Off for this account: its step is answered for the person. The
      // mirror keeps it even if this write fails, so it is not retried.
      if (req.ifUnavailable)
        await ctx.save({ steps: req.ifUnavailable }).catch(() => undefined)
    }
    if (ctx.uid() !== uid) return false
    delivered.add(key)
    if (delivery) ctx.delivered?.(delivery)
    ctx.done?.()
    return true
  } finally {
    inFlight.delete(lock)
    inFlight.delete(key)
  }
}
