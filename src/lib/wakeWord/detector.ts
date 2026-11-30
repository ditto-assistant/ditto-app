/**
 * Streaming decision policy for the wake word, mirroring
 * `pipeline/streaming.py`: a window scores every `hopSeconds`; the detector
 * fires after `minConsecutive` scores at or above the threshold, then ignores
 * scores for `cooldownSeconds`. The pipeline picks the threshold for this
 * exact policy, so keep the two in sync.
 */

export interface WakeWordDetectorConfig {
  threshold: number
  hopSeconds: number
  minConsecutive: number
  cooldownSeconds: number
}

export interface WakeWordDecider {
  /** Feed one window score; returns true when the wake word fires. */
  push(probability: number): boolean
  reset(): void
}

export function createWakeWordDecider(
  config: WakeWordDetectorConfig
): WakeWordDecider {
  const cooldownHops = Math.round(config.cooldownSeconds / config.hopSeconds)
  let run = 0
  let hop = 0
  let blockedUntil = -1
  return {
    push(probability) {
      const index = hop++
      run = probability >= config.threshold ? run + 1 : 0
      if (index >= blockedUntil && run >= config.minConsecutive) {
        blockedUntil = index + cooldownHops
        run = 0
        return true
      }
      return false
    },
    reset() {
      run = 0
      hop = 0
      blockedUntil = -1
    },
  }
}

/** Sensitivity presets shift the pipeline's operating threshold. */
export type WakeWordSensitivity = "low" | "default" | "high"

export function thresholdFor(
  base: number,
  sensitivity: WakeWordSensitivity
): number {
  if (sensitivity === "high") return Math.max(0.5, base - 0.1)
  if (sensitivity === "low") return Math.min(0.995, base + (1 - base) / 2)
  return base
}

/** Fixed-size sliding window over a 16 kHz sample stream. */
export class SampleRing {
  private readonly buffer: Float32Array
  private written = 0
  private total = 0

  constructor(readonly size: number) {
    this.buffer = new Float32Array(size)
  }

  get filled(): boolean {
    return this.written >= this.size
  }

  push(samples: Float32Array): void {
    if (samples.length >= this.size) {
      this.buffer.set(samples.subarray(samples.length - this.size))
    } else {
      this.buffer.copyWithin(0, samples.length)
      this.buffer.set(samples, this.size - samples.length)
    }
    this.written += samples.length
    this.total += samples.length
  }

  /**
   * Absolute stream index of the window's oldest sample. Keeps counting
   * across `clear()`, so a stream position always names the same audio.
   */
  get position(): number {
    return this.total - this.size
  }

  /** The current window, oldest sample first, copied into `into` if given. */
  snapshot(into?: Float32Array): Float32Array {
    if (!into) return this.buffer.slice()
    into.set(this.buffer)
    return into
  }

  clear(): void {
    this.buffer.fill(0)
    this.written = 0
  }
}
