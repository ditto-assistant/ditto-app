/**
 * Paid store-link attribution on Android (backend docs/mobile-store-attribution.md).
 *
 * Google Play no longer reports payers by campaign, so a brand-new account
 * that arrived from a published paid X store link may share that link's
 * campaign label once, after saying yes to a one-time question. The native
 * plugin checks the Play Install Referrer on the device (exact label
 * allowlist, click in the flight, install within 24 hours, fresh install) and
 * returns only the label; Play's timestamps and the raw referrer never reach
 * JavaScript or the network.
 *
 * Nothing runs when analytics is suppressed (opt-out, Global Privacy Control,
 * Do Not Track), on iOS or the web, outside the flight's reporting horizon,
 * before the mandatory Terms and AI consent, or for an account older than a
 * day.
 * Eligibility (horizon, analytics preference, signed-in account, account
 * age and clock skew) is re-checked after the read, after the answer and
 * before every send. The question is asked at most once per install: a
 * "done" flag (no uid, no campaign) is written before asking, and if it
 * cannot be written no question is shown. The answer is final. A transient
 * send failure, including a rejected request, is retried a bounded number
 * of times in the same launch and then dropped. It never blocks sign-in.
 */
import { registerPlugin } from "@capacitor/core"
import type { User } from "firebase/auth"
import { z } from "zod"
import { isAnalyticsSuppressed } from "@/lib/analytics"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { isNativeAndroidPlatform } from "@/lib/platform"

type ReferrerRead =
  | { status: "none" | "expired" | "unavailable" }
  | { status: "match"; utmCampaign: string }

interface DittoInstallReferrerPlugin {
  read(): Promise<ReferrerRead>
}

// Registered on first use so importing this module never touches Capacitor.
let plugin: DittoInstallReferrerPlugin | undefined
function installReferrerPlugin(): DittoInstallReferrerPlugin {
  plugin ??= registerPlugin<DittoInstallReferrerPlugin>("DittoInstallReferrer")
  return plugin
}

/** Set once a definitive answer is known; never holds referrer data. */
export const PLAY_REFERRER_DONE_KEY = "ditto_play_referrer_done"
const ACCOUNT_WINDOW_MS = 24 * 60 * 60 * 1000
/** Device clock skew tolerated for an account "created in the future". */
const CLOCK_SKEW_MS = 5 * 60 * 1000
/** Waits before each re-send after a transient failure, same launch only. */
export const PLAY_REFERRER_RETRY_DELAYS_MS = [2_000, 10_000] as const

/**
 * When a store-link report can still be accepted: from the flight's start to
 * 48 hours after its end (click in flight, install within 24 h, account within
 * a day). Matches the backend's StoreFlights and DittoInstallReferrerPolicy.
 * Outside it nothing is read, asked or sent.
 */
const STORE_LINK_HORIZON = {
  start: Date.parse("2026-12-16T16:04:00Z"),
  end: Date.parse("2026-12-21T16:04:00Z"),
}
export function inStoreLinkHorizon(now: number): boolean {
  return now >= STORE_LINK_HORIZON.start && now < STORE_LINK_HORIZON.end
}

const ResultSchema = z.object({
  recorded: z.boolean(),
  reason: z.string().optional(),
})

export interface PlayReferrerDeps {
  isAndroid: () => boolean
  suppressed: () => boolean
  read: () => Promise<ReferrerRead>
  /** The one-time affirmative consent question. */
  ask: () => Promise<boolean>
  /** The account signed in right now (it may change during async work). */
  currentUid: () => string | undefined
  post: (
    body: { utmCampaign: string; consent: true },
    user: User
  ) => Promise<{ ok: boolean; definitive: boolean }>
  /** Resolved only inside the guarded flow: blocked storage must not throw early. */
  storage: () => Pick<Storage, "getItem" | "setItem">
  now: () => number
  wait: (ms: number) => Promise<void>
}

export const defaultPlayReferrerDeps: Omit<
  PlayReferrerDeps,
  "ask" | "currentUid"
> = {
  // Read lazily so modules that mock these imports can still load this one.
  isAndroid: () => isNativeAndroidPlatform(),
  suppressed: () => isAnalyticsSuppressed(),
  read: () => installReferrerPlugin().read(),
  post: async (body, user) => {
    let result: Awaited<ReturnType<typeof fetchDittoAPI<typeof ResultSchema>>>
    try {
      result = await fetchDittoAPI(
        "/api/v5/attribution/play-install-referrer",
        ResultSchema,
        { method: "POST", body, user, expectedUserID: user.uid }
      )
    } catch {
      // A thrown network or token error is transient, like a 5xx.
      return { ok: false, definitive: false }
    }
    if (!result.err) return { ok: true, definitive: true }
    const status = (result.err as { status?: number }).status ?? 0
    // Only a rejected report (400) is final. 401, 404 (an older backend),
    // 5xx and network failures may succeed on a later launch.
    return { ok: false, definitive: status === 400 }
  },
  storage: () => window.localStorage,
  now: () => Date.now(),
  wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}

let attempted = false

/** Test hook: forget this launch's attempt. */
export function resetPlayInstallReferrerForTest(): void {
  attempted = false
}

export type PlayReferrerOutcome =
  | "skipped"
  | "done"
  | "declined"
  | "sent"
  | "rejected"
  | "send_failed"
  | "none"
  | "retry_later"

/**
 * Ask a brand-new signed-in account from a paid X store link whether it may
 * share the ad's name, and report it if so. Safe to call on every sign-in;
 * it never throws.
 */
export async function reportPlayInstallReferrer(
  user: User,
  deps: PlayReferrerDeps
): Promise<PlayReferrerOutcome> {
  try {
    if (!deps.isAndroid() || attempted) return "skipped"
    if (!inStoreLinkHorizon(deps.now()) || deps.suppressed()) return "skipped"
    const storage = deps.storage()
    if (storage.getItem(PLAY_REFERRER_DONE_KEY) === "1") return "done"
    const created = Date.parse(user.metadata?.creationTime ?? "")
    if (!Number.isFinite(created) || deps.now() - created > ACCOUNT_WINDOW_MS) {
      // Existing accounts are never attributed: stop for this install.
      storage.setItem(PLAY_REFERRER_DONE_KEY, "1")
      return "done"
    }
    // A creation time beyond clock skew is untrustworthy: not this launch.
    if (created > deps.now() + CLOCK_SKEW_MS) return "skipped"
    attempted = true
    // Everything that made the account eligible, re-checked after each wait.
    const eligible = () => {
      const now = deps.now()
      return (
        inStoreLinkHorizon(now) &&
        !deps.suppressed() &&
        deps.currentUid() === user.uid &&
        created <= now + CLOCK_SKEW_MS &&
        now - created <= ACCOUNT_WINDOW_MS
      )
    }
    const read = await deps.read()
    if (read.status === "unavailable") return "retry_later"
    if (read.status !== "match") {
      storage.setItem(PLAY_REFERRER_DONE_KEY, "1")
      return "none"
    }
    if (!eligible()) return "skipped"
    // Asked at most once per install: the flag is written BEFORE asking. If
    // it cannot be written (storage full or blocked), the answer could not be
    // remembered, so the person is not asked at all (this throws to the
    // catch below: nothing shown, nothing sent). A dialog that fails or an
    // app killed mid-question is not asked again either.
    storage.setItem(PLAY_REFERRER_DONE_KEY, "1")
    const yes = await deps.ask()
    if (!yes) return "declined"
    const body = { utmCampaign: read.utmCampaign, consent: true as const }
    for (let attempt = 0; ; attempt++) {
      // The person may have opted out, switched accounts, or aged out.
      if (!eligible()) return "skipped"
      // A rejected promise is a transient failure: it gets the same bounded,
      // rechecked retries, never an early exit.
      const result = await deps
        .post(body, user)
        .catch(() => ({ ok: false, definitive: false }))
      if (result.ok) return "sent"
      // The backend refused the report (400): final, not retried, not sent.
      if (result.definitive) return "rejected"
      const delay = PLAY_REFERRER_RETRY_DELAYS_MS[attempt]
      if (delay === undefined) return "send_failed"
      await deps.wait(delay)
    }
  } catch {
    return "retry_later"
  }
}
