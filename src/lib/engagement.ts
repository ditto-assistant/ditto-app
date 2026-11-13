/**
 * Engagement events for default-model experiments (backend
 * docs/model-experiments.md): that a reply was copied, and how long it was
 * on screen while someone was reading. These are the only two signals the
 * server cannot see for itself — feedback, follow-up messages and return
 * visits it already records.
 *
 * Request volume is the constraint. Nothing is sent per event: copies are
 * queued, read time is summed per reply in memory, and one batch goes out at
 * most once a minute while there is something to send, plus a final one with
 * `keepalive` when the page is hidden. A reader who scrolls through fifty
 * replies in a minute costs one request. Nothing is sent when nothing
 * happened.
 */
import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { getActiveAuth } from "@/lib/firebase"
import { DittoHTTPError, ResponseValidationError } from "@/types/errors"
import { isClientPlaceholderPairId } from "@/lib/memory-utils"

export type EngagementEventType = "response_copied" | "response_read"

export interface EngagementEvent {
  id: string
  type: EngagementEventType
  pairId: string
  surface: string
  at: string
  ms?: number
}

/** How often a batch may go out while the page stays open. */
export const FLUSH_INTERVAL_MS = 60_000
/** The server allows a short burst, then one batch per 10s; stay under it. */
export const MIN_FLUSH_SPACING_MS = 10_000
/** Read time below this is a reply scrolled past, not read. */
export const MIN_READ_MS = 1_000
/** Without input for this long the reader is assumed to have walked away. */
export const IDLE_MS = 120_000
/** Server-side batch limit. */
export const MAX_BATCH = 100
/**
 * After the server says it keeps nothing for this user (they are in no
 * experiment) or cannot take events at all, stop collecting for this long.
 * Users outside an experiment then cost about one request per half hour.
 */
export const PAUSE_MS = 30 * 60_000
/** Events kept while offline; beyond this the oldest are dropped. */
export const MAX_QUEUE = 500
const TICK_MS = 1_000
/** One tick never adds more than this, so a suspended timer cannot inflate it. */
const MAX_TICK_MS = 2 * TICK_MS
const MAX_READ_MS = 3_600_000
/** A send that has not settled by now is treated as lost, not pending. */
const STALE_SEND_MS = 30_000

const EngagementResponseSchema = z.object({
  stored: z.number(),
  dropped: z.number(),
  // false: the user is in no running experiment and nothing is kept. Absent
  // on backends from before the field, which keep everything they accept.
  collect: z.boolean().optional(),
})

/**
 * Sends one batch. Resolves true when the batch is done with, false when it
 * should be retried, and "pause" when it is done with and nothing should be
 * collected for a while (PAUSE_MS): the server keeps nothing for this user,
 * or cannot take events at all.
 */
export type SendBatch = (
  events: EngagementEvent[],
  final: boolean,
  owner?: string
) => Promise<boolean | "pause">

const sendBatch: SendBatch = async (events, final, owner) => {
  const result = await fetchDittoAPI(
    "/api/v5/engagement/events",
    EngagementResponseSchema,
    // keepalive lets the final batch outlive the page; its body limit (64KB)
    // is far above a full batch.
    // expectedUserID: events belong to the account that produced them; if
    // another account is active by now the request is dropped, never sent
    // under the wrong token.
    {
      method: "POST",
      body: { events },
      keepalive: final,
      expectedUserID: owner,
    }
  )
  if (!result.err) return result.ok.collect === false ? "pause" : true
  // The expected account was not the active one when the request went out
  // (a sign-out or switch mid-flush): nothing was sent. Retry; flush only
  // requeues it into its own account's queue, so another account never
  // inherits it.
  if (result.err.name === "AbortError") return false
  // A backend without this endpoint answers its HTML fallback with a 200, or
  // a 404: either way it will refuse again, so stop sending for a while
  // instead of retrying every minute. So does any other 4xx but 429. Network
  // failures, 5xx and 429 are worth another try.
  if (result.err instanceof ResponseValidationError) return "pause"
  const status =
    result.err instanceof DittoHTTPError ? result.err.status : undefined
  // 401 is a token that needs refreshing, not a refusal: try again.
  return status !== undefined &&
    status >= 400 &&
    status < 500 &&
    status !== 401 &&
    status !== 429
    ? "pause"
    : false
}

function newID(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID()
  }
  // RFC 4122 v4 from Math.random: only for very old WebViews.
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16)
  })
}

/** A pair id the server can attach an event to. */
export function trackablePairID(pairId: string | null | undefined): boolean {
  return !!pairId && !isClientPlaceholderPairId(pairId) && pairId.length <= 128
}

export interface EngagementTrackerOptions {
  send?: SendBatch
  now?: () => number
  /** The signed-in account's uid, or null; tests pass their own. */
  currentUser?: () => string | null
}

/**
 * The batcher. One instance serves the app (`engagement` below); tests make
 * their own with a fake `send` and clock.
 */
export class EngagementTracker {
  private queue: EngagementEvent[] = []
  private readMs = new Map<string, { ms: number; surface: string }>()
  private visible = new Map<Element, { pairId: string; surface: string }>()
  private observed = new Map<Element, number>()
  private observer: IntersectionObserver | null = null
  private ticker: ReturnType<typeof setInterval> | null = null
  private flushTimer: ReturnType<typeof setTimeout> | null = null
  private flushAt = 0
  private lastTick = 0
  private lastActivity = 0
  private lastFlush = Number.NEGATIVE_INFINITY
  /** Nothing is collected before this time (see PAUSE_MS). */
  private pausedUntil = 0
  /** The batch being sent, until its request settles. */
  private inFlight: EngagementEvent[] | null = null
  private inFlightSince = 0
  private listening = false
  private readonly send: SendBatch
  private readonly now: () => number
  private readonly currentUser: () => string | null
  /** The account everything held belongs to. */
  private owner: string | null = null
  private inFlightOwner: string | undefined

  constructor(options: EngagementTrackerOptions = {}) {
    this.send = options.send ?? sendBatch
    this.now = options.now ?? (() => Date.now())
    this.currentUser =
      options.currentUser ?? (() => getActiveAuth().currentUser?.uid ?? null)
  }

  /** Records that a reply was copied. */
  recordCopy(pairId: string | null | undefined, surface = "chat") {
    if (!trackablePairID(pairId) || !this.claim() || this.paused()) return
    this.listen()
    this.enqueue({
      id: newID(),
      type: "response_copied",
      pairId: pairId!,
      surface,
      at: new Date(this.now()).toISOString(),
    })
  }

  /**
   * Counts the time `el` is on screen as reading time for `pairId`. Returns a
   * function that stops; time already counted is kept.
   */
  observeReading(
    el: Element,
    pairId: string | null | undefined,
    surface = "chat"
  ): () => void {
    if (!trackablePairID(pairId)) return () => {}
    this.listen()
    if (typeof IntersectionObserver === "undefined") return () => {}
    const observer = this.intersectionObserver()
    const key = pairId!
    el.setAttribute("data-engagement-pair", key)
    el.setAttribute("data-engagement-surface", surface)
    this.observed.set(el, (this.observed.get(el) ?? 0) + 1)
    observer.observe(el)
    return () => {
      const left = (this.observed.get(el) ?? 1) - 1
      if (left > 0) {
        this.observed.set(el, left)
        return
      }
      this.observed.delete(el)
      this.settle()
      this.visible.delete(el)
      observer.unobserve(el)
      this.updateTicker()
    }
  }

  /** Marks the reader as present (an input event). */
  noteActivity() {
    this.lastActivity = this.now()
  }

  /**
   * Sends what has accumulated. `final` is the page going away: it ignores
   * the spacing (there is no later chance) and uses keepalive.
   */
  async flush(final = false): Promise<void> {
    this.settle()
    // Signed out: hold what there is (it is dropped if someone else signs in).
    if (!this.claim()) return
    const now = this.now()
    // A regular flush waits for the one in flight. The final one cannot: the
    // page may be gone before it settles, so it re-sends that batch with
    // keepalive as well as everything else (ids make the repeat harmless).
    if (this.inFlight && now - this.inFlightSince > STALE_SEND_MS) {
      // A request that never settled (a hung connection) must not block every
      // later batch. Put its events back; ids make a late success harmless.
      if (this.inFlightOwner === this.owner) this.requeue(this.inFlight)
      this.inFlight = null
    }
    if (this.inFlight && !final) {
      this.scheduleFlush(MIN_FLUSH_SPACING_MS)
      return
    }
    if (!final && now - this.lastFlush < MIN_FLUSH_SPACING_MS) {
      this.scheduleFlush(MIN_FLUSH_SPACING_MS - (now - this.lastFlush))
      return
    }
    for (const [pairId, read] of this.readMs) {
      // Under the minimum it was a reply scrolled past; drop it so a long
      // session does not keep one entry per glance.
      if (read.ms >= MIN_READ_MS) {
        this.queue.push({
          id: newID(),
          type: "response_read",
          pairId,
          surface: read.surface,
          ms: Math.min(Math.round(read.ms), MAX_READ_MS),
          at: new Date(now).toISOString(),
        })
      }
    }
    this.readMs.clear()
    if (final && this.inFlight) {
      // Its own keepalive request: folded into the final batch it could
      // crowd out events that have no other way to leave.
      void this.send(this.inFlight, true, this.inFlightOwner).catch(() => false)
    }
    if (this.queue.length === 0) return
    const batch = this.queue.splice(0, MAX_BATCH)
    this.lastFlush = now
    const owner = this.owner ?? undefined
    this.inFlight = batch
    this.inFlightOwner = owner
    this.inFlightSince = now
    let ok = false
    try {
      const outcome = await this.send(batch, final, owner)
      // A late answer for an account that is no longer active must not pause
      // or clear the one that is.
      if (outcome === "pause" && this.owner === owner) this.pause()
      ok = outcome !== false
    } catch {
      ok = false
    }
    if (this.inFlight === batch) this.inFlight = null
    // Only into the queue of the account that produced it.
    if (!ok && this.owner === owner) this.requeue(batch)
    if (this.queue.length > 0 || this.readMs.size > 0) {
      this.scheduleFlush(FLUSH_INTERVAL_MS)
    }
  }

  /**
   * The signed-in uid, after making it the owner of everything held. When the
   * account changed (the in-app switcher need not reload the page), what was
   * held for the previous one is dropped: it must not leave under the new
   * account's token. Null when nobody is signed in: collect nothing.
   */
  private claim(): string | null {
    const uid = this.currentUser()
    if (!uid) return null
    if (uid !== this.owner) {
      if (this.owner !== null) {
        // A switch, not the first sign-in: nothing held belongs to the new
        // account. Replies still on screen from the previous one must not
        // become its read time; the observer re-adds whatever is visible.
        this.queue = []
        this.readMs.clear()
        this.visible.clear()
      }
      this.pausedUntil = 0
      this.owner = uid
    }
    return uid
  }

  /** Whether collection is paused (see PAUSE_MS). */
  paused(): boolean {
    return this.now() < this.pausedUntil
  }

  /** Stops collecting for PAUSE_MS and drops what is held: none of it would be kept. */
  private pause() {
    this.pausedUntil = this.now() + PAUSE_MS
    this.queue = []
    this.readMs.clear()
  }

  /** Pending events and read time, for tests. */
  pending(): { events: number; readMs: Map<string, number> } {
    this.settle()
    return {
      events: this.queue.length,
      readMs: new Map([...this.readMs].map(([k, v]) => [k, v.ms])),
    }
  }

  /**
   * Puts unsent events back in front; ids make a retry idempotent
   * server-side. One overflow policy everywhere: past the cap the newest
   * events are dropped, so what has waited longest still goes first.
   */
  private requeue(events: EngagementEvent[]) {
    const pending = new Set(this.queue.map((e) => e.id))
    const back = events.filter((e) => !pending.has(e.id))
    this.queue = [...back, ...this.queue].slice(0, MAX_QUEUE)
  }

  private enqueue(event: EngagementEvent) {
    if (this.queue.length >= MAX_QUEUE) return
    this.queue.push(event)
    this.scheduleFlush(FLUSH_INTERVAL_MS)
  }

  /** Keeps one timer, at the earliest deadline anyone asked for. */
  private scheduleFlush(delay: number) {
    const at = this.now() + delay
    if (this.flushTimer !== null) {
      if (at >= this.flushAt) return
      clearTimeout(this.flushTimer)
    }
    this.flushAt = at
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null
      void this.flush()
    }, delay)
  }

  private intersectionObserver(): IntersectionObserver {
    if (this.observer) return this.observer
    this.observer = new IntersectionObserver(
      (entries) => {
        this.settle()
        for (const entry of entries) {
          const pairId = entry.target.getAttribute("data-engagement-pair")
          if (!pairId) continue
          const surface =
            entry.target.getAttribute("data-engagement-surface") ?? "chat"
          if (isBeingRead(entry)) {
            this.visible.set(entry.target, { pairId, surface })
          } else {
            this.visible.delete(entry.target)
          }
        }
        this.updateTicker()
      },
      { threshold: [0, 0.1, 0.25, 0.5, 0.75, 1] }
    )
    return this.observer
  }

  /**
   * Adds the time since the last tick to every reply being read. `visible`
   * is whether the page was visible for that time: on the hide transition the
   * page already reads hidden, but the interval before it was not.
   */
  private settle(visible = pageVisible()) {
    const now = this.now()
    const elapsed = Math.min(now - this.lastTick, MAX_TICK_MS)
    this.lastTick = now
    if (elapsed <= 0 || this.visible.size === 0) return
    if (!visible || now - this.lastActivity > IDLE_MS || this.paused()) return
    if (!this.claim()) return
    const counted = new Set<string>()
    for (const { pairId, surface } of this.visible.values()) {
      // One reply rendered twice (a split view) is read once.
      if (counted.has(pairId)) continue
      counted.add(pairId)
      const read = this.readMs.get(pairId) ?? { ms: 0, surface }
      read.ms += elapsed
      this.readMs.set(pairId, read)
    }
    this.scheduleFlush(FLUSH_INTERVAL_MS)
  }

  private updateTicker() {
    const shouldRun = this.visible.size > 0 && pageVisible()
    if (shouldRun && this.ticker === null) {
      this.lastTick = this.now()
      this.ticker = setInterval(() => this.settle(), TICK_MS)
    } else if (!shouldRun && this.ticker !== null) {
      clearInterval(this.ticker)
      this.ticker = null
    }
  }

  private listen() {
    if (this.listening || typeof document === "undefined") return
    this.listening = true
    this.lastActivity = this.now()
    const active = () => this.noteActivity()
    for (const type of ["pointerdown", "keydown", "wheel", "touchstart"]) {
      window.addEventListener(type, active, { passive: true, capture: true })
    }
    // Scroll does not bubble; capture catches every scroll container.
    document.addEventListener("scroll", active, {
      passive: true,
      capture: true,
    })
    // Whether the hide was already settled, so pagehide does not credit the
    // time since then as reading.
    let hidden = false
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") {
        hidden = true
        this.settle(true)
        this.updateTicker()
        void this.flush(true)
        return
      }
      // Back from hidden: the time away is not reading. Restart the clock
      // before anything settles.
      hidden = false
      this.lastTick = this.now()
      this.noteActivity()
      this.updateTicker()
    })
    window.addEventListener("pagehide", () => {
      // Closing a tab can skip the hidden transition; then the interval before
      // it was still on screen. After a hide it was not.
      this.settle(!hidden)
      void this.flush(true)
    })
  }
}

function pageVisible(): boolean {
  return (
    typeof document === "undefined" || document.visibilityState === "visible"
  )
}

/**
 * A reply counts as on screen when most of it is in view, or — for one
 * taller than the screen — when it fills a good part of the viewport.
 */
function isBeingRead(entry: IntersectionObserverEntry): boolean {
  if (!entry.isIntersecting) return false
  if (entry.intersectionRatio >= 0.5) return true
  const viewport = entry.rootBounds?.height ?? window.innerHeight
  return viewport > 0 && entry.intersectionRect.height >= viewport * 0.4
}

export const engagement = new EngagementTracker()
