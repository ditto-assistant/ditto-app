import { useQueryClient } from "@tanstack/solid-query"
import { createEffect, onCleanup } from "solid-js"
import { postAwayDigest } from "@/api/awayDigest"
import { FLAG_AWAY_DIGEST } from "@/api/features"
import { useAuth } from "@/hooks/useAuth"
import { useFeature, useFeaturesCurrent } from "@/hooks/useFeatures"
import {
  AWAY_DIGEST_HEARTBEAT_MS,
  awayDigestMinAwaySeconds,
  resetAwayDigest,
  setAwayDigestPending,
  settleAwayDigest,
} from "@/lib/awayDigest"

/**
 * Tells the backend when the person is looking at the app, so Ditto can speak
 * first when they come back (DITTO-2887, `away_digest`). Renders nothing.
 *
 * - `open` once the flag is known to be on for this account, and again each
 *   time the page becomes visible (a PWA or native app returning from the
 *   background fires `visibilitychange` too).
 * - `seen` every few minutes while visible, and with `keepalive` when the page
 *   is hidden, so the away period starts when they actually left.
 *
 * The backend decides whether an open is a return and whether anything
 * happened; this only reports. A new message invalidates the Main chat feed so
 * the same turn appears there.
 */
export default function AwayDigestController() {
  const auth = useAuth()
  const client = useQueryClient()
  const enabled = useFeature(FLAG_AWAY_DIGEST)
  const featuresCurrent = useFeaturesCurrent()

  const active = () => {
    const uid = auth.user()?.uid
    return uid && featuresCurrent() && enabled() ? uid : ""
  }

  let inflight = 0
  const open = async (uid: string) => {
    if (document.visibilityState === "hidden") return
    const seq = ++inflight
    setAwayDigestPending(uid)
    const res = await postAwayDigest("open", {
      owner: uid,
      minAwaySeconds: awayDigestMinAwaySeconds(),
    })
    if (seq !== inflight) return
    if (!res) {
      settleAwayDigest(uid, undefined)
      return
    }
    if (res.state === "new" || res.state === "recent") {
      settleAwayDigest(uid, res.message ?? null)
      if (res.state === "new") {
        void client.invalidateQueries({ queryKey: ["conversations", uid] })
      }
      return
    }
    // present / quiet / off: nothing new to say; keep a message already on
    // screen this visit rather than pulling it out from under the reader.
    settleAwayDigest(uid, undefined)
  }
  const seen = (uid: string, keepalive = false) => {
    void postAwayDigest("seen", { owner: uid, keepalive })
  }

  createEffect(active, (uid) => {
    if (!uid) {
      resetAwayDigest()
      return
    }
    void open(uid)
    const onVisibility = () => {
      if (document.visibilityState === "visible") void open(uid)
      else seen(uid, true)
    }
    const onPageHide = () => seen(uid, true)
    document.addEventListener("visibilitychange", onVisibility)
    window.addEventListener("pagehide", onPageHide)
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") seen(uid)
    }, AWAY_DIGEST_HEARTBEAT_MS)
    return () => {
      inflight++
      document.removeEventListener("visibilitychange", onVisibility)
      window.removeEventListener("pagehide", onPageHide)
      window.clearInterval(timer)
    }
  })
  onCleanup(() => {
    inflight++
  })
  return null
}
