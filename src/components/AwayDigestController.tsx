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
import { hasCachedTurn } from "@/lib/cachedChatTurn"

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
 * happened; this only reports. A message the cached chats don't have yet
 * invalidates them, so the same turn appears there.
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
  let retryTimer: number | undefined
  const open = async (uid: string, retry = false) => {
    if (document.visibilityState === "hidden") return
    const seq = ++inflight
    setAwayDigestPending(uid)
    const res = await postAwayDigest("open", {
      owner: uid,
      minAwaySeconds: awayDigestMinAwaySeconds(),
    })
    if (seq !== inflight) return
    if (!res) {
      // The answer may have been lost after the backend wrote a message; ask
      // once more. The period mark has moved, so a retry replays that message
      // (state "recent") rather than writing another. The open stays pending
      // until the retry answers, so nothing treats a lost answer as "Ditto
      // said nothing" and focuses the composer in between; focus waits are
      // bounded separately (AWAY_DIGEST_MAX_WAIT_MS).
      if (!retry) {
        window.clearTimeout(retryTimer)
        retryTimer = window.setTimeout(() => {
          if (seq === inflight) void open(uid, true)
        }, 2_000)
        return
      }
      settleAwayDigest(uid, undefined)
      return
    }
    if (res.state === "new" || res.state === "recent") {
      // A "recent" without a message keeps what is on screen; a "new" one
      // without a message clears it.
      settleAwayDigest(
        uid,
        res.message ?? (res.state === "recent" ? undefined : null)
      )
      // For a while after it speaks, every return to the app replays the same
      // message. Once the chat has that turn there is nothing to download.
      if (
        res.state === "new" ||
        (res.message && !hasCachedTurn(client, uid, res.message.pairId))
      ) {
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
      window.clearTimeout(retryTimer)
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
