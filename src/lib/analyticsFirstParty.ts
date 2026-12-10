/**
 * First-party analytics transport (DITTO-3472, dual-send phase).
 *
 * `@/lib/analytics` hands every event it gives Plausible to this queue as
 * well, already sanitized (`sanitizeFirstPartyEvent`). The queue batches them
 * to `POST {API base}/api/v5/analytics/events` as
 * `{ w, events: [{ name, url, referrer?, props? }] }`, where `w` is the
 * viewport width when those events happened:
 *
 * - flush when 10 events are queued, 5 s after the first unsent event, and
 *   when the page is hidden or unloaded;
 * - at most 20 events per request, at most 100 queued (oldest dropped);
 * - `navigator.sendBeacon` with a `text/plain` Blob (a CORS simple request,
 *   no preflight), falling back to a `keepalive` fetch with
 *   `credentials: "omit"`;
 * - no cookies, no auth header, no visitor or session id, no storage;
 * - a failed send is dropped: no retry, never a throw.
 *
 * Before the backend endpoint exists the requests 404/403 and are dropped.
 */
import type { FirstPartyAnalyticsEvent } from "./analyticsPrivacy"

export const FIRST_PARTY_ANALYTICS_PATH = "/api/v5/analytics/events"
export const FIRST_PARTY_FLUSH_AT = 10
export const FIRST_PARTY_FLUSH_DELAY_MS = 5_000
export const FIRST_PARTY_MAX_BATCH = 20
export const FIRST_PARTY_MAX_QUEUE = 100
/** The endpoint refuses bodies over 16 KiB; stay under it (UTF-8 bytes). */
const MAX_BODY_BYTES = 15 * 1024

export interface FirstPartyTransportOptions {
  /** The endpoint URL at send time, or null to drop the batch. */
  endpoint: () => string | null
  /** Checked at send time: true drops everything queued (opt-out, GPC, DNT). */
  suppressed: () => boolean
  /** Queue length that triggers a send; tests raise it to exercise the cap. */
  flushAt?: number
}

export interface FirstPartyTransport {
  enqueue: (event: FirstPartyAnalyticsEvent) => void
  /** Send everything queued now. */
  flush: () => void
  /** Drop everything queued without sending it. */
  clear: () => void
  uninstall: () => void
}

function viewportWidth(): number | undefined {
  const width = window.innerWidth
  return Number.isFinite(width) && width > 0 ? Math.round(width) : undefined
}

/** An event and the viewport width when it happened. */
interface QueuedEvent {
  event: FirstPartyAnalyticsEvent
  w: number | undefined
}

const encoder = new TextEncoder()

/**
 * JSON bodies for `queued`: consecutive events with the same width share a
 * body, each at most 20 events and under the byte cap.
 */
function bodies(queued: QueuedEvent[]): string[] {
  const out: string[] = []
  const add = (w: number | undefined, chunk: FirstPartyAnalyticsEvent[]) => {
    const body = JSON.stringify(
      w === undefined ? { events: chunk } : { w, events: chunk }
    )
    if (encoder.encode(body).length <= MAX_BODY_BYTES) out.push(body)
    else if (chunk.length > 1) {
      const half = Math.ceil(chunk.length / 2)
      add(w, chunk.slice(0, half))
      add(w, chunk.slice(half))
    }
    // A single event over the cap is dropped.
  }
  let start = 0
  while (start < queued.length) {
    const w = queued[start]!.w
    let end = start + 1
    while (
      end < queued.length &&
      end - start < FIRST_PARTY_MAX_BATCH &&
      queued[end]!.w === w
    ) {
      end++
    }
    add(
      w,
      queued.slice(start, end).map((q) => q.event)
    )
    start = end
  }
  return out
}

function send(url: string, body: string): void {
  try {
    const beacon = navigator.sendBeacon?.bind(navigator)
    if (
      beacon &&
      beacon(url, new Blob([body], { type: "text/plain;charset=UTF-8" }))
    ) {
      return
    }
  } catch {
    // Fall through to fetch.
  }
  try {
    void fetch(url, {
      method: "POST",
      body,
      headers: { "Content-Type": "text/plain;charset=UTF-8" },
      keepalive: true,
      credentials: "omit",
      mode: "cors",
    }).catch(() => {})
  } catch {
    // Dropped; analytics never retries or throws.
  }
}

export function createFirstPartyTransport(
  options: FirstPartyTransportOptions
): FirstPartyTransport {
  const flushAt = options.flushAt ?? FIRST_PARTY_FLUSH_AT
  const queue: QueuedEvent[] = []
  let timer: ReturnType<typeof setTimeout> | undefined

  const cancelTimer = () => {
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
  }

  const clear = () => {
    cancelTimer()
    queue.length = 0
  }

  const flush = () => {
    try {
      cancelTimer()
      if (queue.length === 0) return
      const events = queue.splice(0)
      if (options.suppressed()) return
      const url = options.endpoint()
      if (!url) return
      for (const body of bodies(events)) send(url, body)
    } catch {
      queue.length = 0
    }
  }

  const enqueue = (event: FirstPartyAnalyticsEvent) => {
    try {
      queue.push({ event, w: viewportWidth() })
      if (queue.length > FIRST_PARTY_MAX_QUEUE) {
        queue.splice(0, queue.length - FIRST_PARTY_MAX_QUEUE)
      }
      if (queue.length >= flushAt) flush()
      else if (timer === undefined) {
        timer = setTimeout(flush, FIRST_PARTY_FLUSH_DELAY_MS)
      }
    } catch {
      // Never throw from analytics.
    }
  }

  const onVisibilityChange = () => {
    if (document.visibilityState === "hidden") flush()
  }
  document.addEventListener("visibilitychange", onVisibilityChange)
  window.addEventListener("pagehide", flush)

  return {
    enqueue,
    flush,
    clear,
    uninstall: () => {
      clear()
      document.removeEventListener("visibilitychange", onVisibilityChange)
      window.removeEventListener("pagehide", flush)
    },
  }
}
