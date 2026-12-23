import { randomUUID } from "node:crypto"

export type LocalActivityKind =
  | "browser"
  | "computer_relay"
  | "computer_live_stream"
  | "local_harness"
  | "video_service"
  | "social_write"
  | "local_channels"
  | "renderer_guard"

export interface LocalActivityBlocker {
  readonly kind: LocalActivityKind
  readonly id: string
  readonly label: string
  readonly since: number
}

export interface LocalActivitySnapshot {
  readonly idle: boolean
  readonly draining: boolean
  readonly continuousQuietMs: number
  readonly activeWorkReasons: readonly LocalActivityBlocker[]
}

export interface ActivityLeaseHandle {
  readonly token: string
  release(): void
}

export type ActivityProbeFn = (now: number) => readonly LocalActivityBlocker[]

export const DEFAULT_AUTO_UPDATE_QUIET_MS = 10 * 60_000
export const DEFAULT_AUTO_UPDATE_SYSTEM_IDLE_SECONDS = 5 * 60
export const SCHEDULED_SOCIAL_WRITE_MARGIN_MS = 10 * 60_000

/**
 * Main-process activity and quiescence registry tracking active local work
 * across all desktop subsystems so idle-only auto-updates never interrupt a
 * running browser turn, remote relay call, live stream, local harness job,
 * video render, scheduled social post, or native chat session.
 */
export class LocalActivityRegistry {
  private readonly nowFn: () => number
  private readonly leases = new Map<string, LocalActivityBlocker>()
  private readonly probes = new Map<string, ActivityProbeFn>()
  private readonly listeners = new Set<(snap: LocalActivitySnapshot) => void>()
  private lastActiveAt: number
  private draining = false
  private drainInterrupted = false

  constructor(options: { now?: () => number } = {}) {
    this.nowFn =
      typeof options.now === "function" ? options.now : () => Date.now()
    // Start the quiet clock at construction time so a brand-new process never
    // appears continuously quiet for 10 minutes at boot.
    this.lastActiveAt = this.nowFn()
  }

  private emit(): void {
    if (this.listeners.size === 0) return
    const snap = this.snapshot()
    for (const listener of this.listeners) {
      try {
        listener(snap)
      } catch {
        // Never allow a listener error to break lease bookkeeping.
      }
    }
  }

  onChange(listener: (snap: LocalActivitySnapshot) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  acquireLease(
    kind: LocalActivityKind,
    id: string,
    label: string
  ): ActivityLeaseHandle {
    const now = this.nowFn()
    const token = `${kind}:${id}:${randomUUID()}`
    const cleanId = id.trim() || token
    const cleanLabel = label.trim() || `${kind} active`
    this.leases.set(token, {
      kind,
      id: cleanId,
      label: cleanLabel,
      since: now,
    })
    this.lastActiveAt = now
    if (this.draining) {
      this.draining = false
      this.drainInterrupted = true
    }
    this.emit()

    let released = false
    return {
      token,
      release: () => {
        if (released) return
        released = true
        if (this.leases.delete(token)) {
          this.lastActiveAt = this.nowFn()
          this.emit()
        }
      },
    }
  }

  registerProbe(probeId: string, probe: ActivityProbeFn): () => void {
    const key = probeId.trim()
    if (!key) {
      throw new Error(
        "LocalActivityRegistry.registerProbe requires a non-empty probeId."
      )
    }
    this.probes.set(key, probe)
    return () => {
      this.probes.delete(key)
    }
  }

  private collectBlockers(now: number): LocalActivityBlocker[] {
    const out: LocalActivityBlocker[] = Array.from(this.leases.values())
    for (const [probeId, probe] of this.probes.entries()) {
      try {
        const items = probe(now)
        if (!Array.isArray(items)) {
          out.push({
            kind: "renderer_guard",
            id: `probe-malformed:${probeId}`,
            label: "Unable to verify local subsystem idle state",
            since: now,
          })
          continue
        }
        for (const item of items) {
          if (item && typeof item.label === "string" && item.label.trim()) {
            out.push({
              kind: item.kind,
              id: String(item.id || item.kind),
              label: item.label.trim(),
              since: Number.isFinite(item.since) ? item.since : now,
            })
          } else {
            out.push({
              kind: "renderer_guard",
              id: `probe-malformed-item:${probeId}`,
              label: "Unable to verify local subsystem idle state",
              since: now,
            })
          }
        }
      } catch {
        // Fail closed: an unreadable probe counts as active work so auto-update
        // never restarts on uncertain subsystem state.
        out.push({
          kind: "renderer_guard",
          id: `probe-error:${probeId}`,
          label: "Unable to verify local subsystem idle state",
          since: now,
        })
      }
    }
    if (out.length > 0 && now > this.lastActiveAt) {
      this.lastActiveAt = now
    }
    return out
  }

  activeWorkReasons(now: number = this.nowFn()): LocalActivityBlocker[] {
    return this.collectBlockers(now)
  }

  isIdle(now: number = this.nowFn()): boolean {
    return this.collectBlockers(now).length === 0
  }

  continuousQuietMs(now: number = this.nowFn()): number {
    if (this.collectBlockers(now).length > 0) {
      return 0
    }
    return Math.max(0, now - this.lastActiveAt)
  }

  isDraining(): boolean {
    return this.draining
  }

  wasDrainInterrupted(): boolean {
    return this.drainInterrupted
  }

  /**
   * Synchronously verifies zero active work and sufficient continuous quiet time
   * before entering drain mode for an idle-only update restart.
   */
  tryBeginDrain(
    minQuietMs: number = DEFAULT_AUTO_UPDATE_QUIET_MS,
    now: number = this.nowFn()
  ): boolean {
    if (this.draining) return false
    const quietMs = this.continuousQuietMs(now)
    if (quietMs < minQuietMs) return false
    this.draining = true
    this.drainInterrupted = false
    this.emit()
    return true
  }

  endDrain(): void {
    if (!this.draining) return
    this.draining = false
    this.emit()
  }

  snapshot(now: number = this.nowFn()): LocalActivitySnapshot {
    const reasons = this.collectBlockers(now)
    const quietMs =
      reasons.length > 0 ? 0 : Math.max(0, now - this.lastActiveAt)
    return {
      idle: reasons.length === 0,
      draining: this.draining,
      continuousQuietMs: quietMs,
      activeWorkReasons: reasons,
    }
  }
}
