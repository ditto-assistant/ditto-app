import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { SampleRing } from "./detector"
import { createWakeWordFrontend } from "./frontend"
import { WAKE_WORD_MODEL } from "./model"
import type { WakeWordModelMetadata } from "./runtime"

const metadata = JSON.parse(
  readFileSync(
    join(process.cwd(), "public/wake-word", `${WAKE_WORD_MODEL}.json`),
    "utf8"
  )
) as WakeWordModelMetadata
const config = metadata.frontend
const hop = Math.round(metadata.detector.hopSeconds * config.sampleRate)

/** Deterministic speech-ish audio: a wandering tone, noise and a gap. */
function stream(samples: number): Float32Array {
  const out = new Float32Array(samples)
  let seed = 7
  const noise = (): number => {
    seed = (seed * 1103515245 + 12345) % 2 ** 31
    return seed / 2 ** 31 - 0.5
  }
  for (let i = 0; i < samples; i++) {
    const t = i / config.sampleRate
    const loud = 0.05 + 0.4 * Math.abs(Math.sin(t * 1.7))
    const gap = i > 40_000 && i < 44_000 ? 0 : 1
    out[i] =
      gap *
      (loud * Math.sin(2 * Math.PI * (220 + 80 * Math.sin(t)) * t) +
        0.02 * noise())
  }
  return out
}

describe("streaming wake word features", () => {
  it("match an independent window at every hop, including skipped hops", () => {
    const streaming = createWakeWordFrontend(config)
    const reference = createWakeWordFrontend(config)
    const audio = stream(config.windowSamples + hop * 40)
    const ring = new SampleRing(config.windowSamples)
    const window = new Float32Array(config.windowSamples)
    let compared = 0
    let maxDiff = 0
    for (let i = 0, step = 0; i < audio.length; i += hop, step++) {
      ring.push(audio.subarray(i, i + hop))
      // Skip some hops the way the runtime does while inference is busy.
      if (!ring.filled || step % 7 === 3) continue
      ring.snapshot(window)
      const actual = streaming.features(window, undefined, ring.position)
      const expected = reference.features(window)
      for (let k = 0; k < expected.length; k++) {
        maxDiff = Math.max(maxDiff, Math.abs(actual[k] - expected[k]))
      }
      compared++
    }
    expect(compared).toBeGreaterThan(30)
    expect(maxDiff).toBeLessThan(1e-4)
  })

  it("keeps stream positions unique across a ring clear", () => {
    const ring = new SampleRing(4)
    ring.push(new Float32Array([1, 2, 3, 4, 5, 6]))
    expect(ring.position).toBe(2)
    ring.clear()
    ring.push(new Float32Array([7, 8, 9, 10]))
    expect(ring.filled).toBe(true)
    expect(ring.position).toBe(6)
    expect([...ring.snapshot(new Float32Array(4))]).toEqual([7, 8, 9, 10])
  })
})
