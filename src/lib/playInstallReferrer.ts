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
 * Consent and the signed-in account are re-checked after every async step.
 * It never blocks sign-in and makes at most one attempt per launch until a
 * definitive answer.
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
    const result = await fetchDittoAPI(
      "/api/v5/attribution/play-install-referrer",
      ResultSchema,
      { method: "POST", body, user, expectedUserID: user.uid }
    )
    if (!result.err) return { ok: true, definitive: true }
    const status = (result.err as { status?: number }).status ?? 0
    // Only a rejected report (400) is final. 401, 404 (an older backend),
    // 5xx and network failures may succeed on a later launch.
    return { ok: false, definitive: status === 400 }
  },
  storage: () => window.localStorage,
  now: () => Date.now(),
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
    attempted = true
    const still = () => !deps.suppressed() && deps.currentUid() === user.uid
    const read = await deps.read()
    if (read.status === "unavailable") return "retry_later"
    if (read.status !== "match") {
      storage.setItem(PLAY_REFERRER_DONE_KEY, "1")
      return "none"
    }
    if (!still()) return "skipped"
    if (!(await deps.ask())) {
      storage.setItem(PLAY_REFERRER_DONE_KEY, "1")
      return "declined"
    }
    // The person may have opted out or switched accounts while deciding.
    if (!still()) return "skipped"
    const result = await deps.post(
      { utmCampaign: read.utmCampaign, consent: true },
      user
    )
    if (!result.ok && !result.definitive) return "retry_later"
    storage.setItem(PLAY_REFERRER_DONE_KEY, "1")
    return "sent"
  } catch {
    return "retry_later"
  }
}
