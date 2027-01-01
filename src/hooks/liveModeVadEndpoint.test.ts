import type { MicVAD as InstalledMicVAD } from "@ricky0123/vad-web"
import type { FrameProcessor as InstalledProcessor } from "@ricky0123/vad-web/dist/frame-processor"
import { createRequire } from "node:module"
import { describe, expect, it } from "vitest"
import { LiveModePauseHold } from "./liveModePauseHold"
import { LiveModeVadGate } from "./liveModeVadGate"

const require = createRequire(import.meta.url)
const { FrameProcessor } =
  require("@ricky0123/vad-web/dist/frame-processor.js") as {
    FrameProcessor: typeof InstalledProcessor
  }
const { MicVAD } = require("@ricky0123/vad-web/dist/real-time-vad.js") as {
  MicVAD: typeof InstalledMicVAD
}

function fixture(maxSpeechPauseMs = 1800) {
  const gate = new LiveModeVadGate(10)
  const events: string[] = []
  let probability = 0.9
  const options = {
    positiveSpeechThreshold: 0.6,
    negativeSpeechThreshold: 0.45,
    redemptionMs: 600,
    preSpeechPadMs: 300,
    minSpeechMs: 250,
    submitUserSpeechOnPause: true,
    maxSpeechPauseMs,
    onFrameProcessed: (_: unknown, frame: Float32Array) =>
      emit(gate.handleFrame(frame)),
    onSpeechStart: () => gate.markSpeechStarted(),
    onSpeechRealStart: () => emit(gate.startSpeech()),
    onSpeechEnd: () => emit(gate.endSpeech()),
    onVADMisfire: () => gate.discardBufferedFrames(),
  }
  function emit(batch: { type: string }[]) {
    events.push(...batch.map((event) => event.type))
  }
  const model = {
    process: async () => ({
      isSpeech: probability,
      notSpeech: 1 - probability,
    }),
    reset_state: () => {},
  }
  const processor = new FrameProcessor(
    model.process,
    model.reset_state,
    options,
    32
  )
  const vad = Reflect.construct(MicVAD, [
    options,
    processor,
    model,
    512,
  ]) as InstalledMicVAD
  processor.resume()
  async function frames(count: number, prob: number) {
    probability = prob
    for (let n = 0; n < count; n++)
      await vad.processFrame(
        new Float32Array(512).fill(prob >= 0.6 ? 0.1 : 0.001)
      )
  }
  return { events, gate, processor, vad, frames, emit }
}

describe("Live Mode speech endpoint with the installed detector", () => {
  it("closes a latched speech segment during a sustained ambiguous quiet pause, without mute", async () => {
    const f = fixture()
    await f.frames(12, 0.9)
    await f.frames(200, 0.5)
    expect(f.events.filter((e) => e === "activity_start")).toHaveLength(1)
    expect(f.events.filter((e) => e === "activity_end")).toHaveLength(1)
    expect(f.processor.speaking).toBe(false)
    expect(f.processor.audioBuffer.length).toBeLessThanOrEqual(10)
    await f.frames(12, 0.9)
    await f.frames(20, 0.1)
    expect(f.events.filter((e) => e === "activity_start")).toHaveLength(2)
    expect(f.events.filter((e) => e === "activity_end")).toHaveLength(2)
  })

  it("preserves continuous speech and short uncertain pauses", async () => {
    const f = fixture()
    for (let n = 0; n < 30; n++) {
      await f.frames(12, 0.9)
      await f.frames(30, 0.5)
    }
    expect(f.events.filter((e) => e === "activity_start")).toHaveLength(1)
    expect(f.events).not.toContain("activity_end")
    await f.frames(20, 0.1)
    expect(f.events.filter((e) => e === "activity_end")).toHaveLength(1)
  })

  it("resets detector segmentation on mute so immediate unmute can recognize a fresh turn", async () => {
    const f = fixture()
    await f.frames(12, 0.9)
    f.emit(f.gate.commitPendingSpeech())
    f.vad.resetSpeech()
    await f.frames(12, 0.9)
    await f.frames(20, 0.1)
    expect(f.events.filter((e) => e === "activity_start")).toHaveLength(2)
    expect(f.events.filter((e) => e === "activity_end")).toHaveLength(2)
  })

  it("leaves the dependency's existing behavior unchanged when the optional pause cap is disabled", async () => {
    const f = fixture(0)
    await f.frames(12, 0.9)
    await f.frames(200, 0.5)
    expect(f.events).not.toContain("activity_end")
    expect(f.processor.speaking).toBe(true)
  })

  it("enables and adjusts the cap through the public runtime setter", async () => {
    const f = fixture(0)
    await f.frames(12, 0.9)
    f.vad.setOptions({ maxSpeechPauseMs: 640 })
    await f.frames(19, 0.5)
    expect(f.events).not.toContain("activity_end")
    await f.frames(1, 0.5)
    expect(f.events.filter((e) => e === "activity_end")).toHaveLength(1)
    f.vad.setOptions({ maxSpeechPauseMs: 320 })
    await f.frames(12, 0.9)
    await f.frames(10, 0.5)
    expect(f.events.filter((e) => e === "activity_end")).toHaveLength(2)
  })

  it("disables the cap through the public runtime setter", async () => {
    const f = fixture()
    await f.frames(12, 0.9)
    f.vad.setOptions({ maxSpeechPauseMs: 0 })
    await f.frames(200, 0.5)
    expect(f.events).not.toContain("activity_end")
    expect(f.processor.speaking).toBe(true)
  })

  it("preserves the current cap when another runtime option changes", async () => {
    const f = fixture()
    f.vad.setOptions({ minSpeechMs: 100 })
    await f.frames(12, 0.9)
    await f.frames(60, 0.5)
    expect(f.events.filter((e) => e === "activity_end")).toHaveLength(1)
  })

  it("retires an in-flight inference when mute resets speech", async () => {
    const f = fixture()
    await f.frames(12, 0.9)
    let resolve!: (value: { isSpeech: number; notSpeech: number }) => void
    f.processor.modelProcessFunc = () =>
      new Promise((done) => {
        resolve = done
      })
    const pending = f.vad.processFrame(new Float32Array(512).fill(0.1))
    f.emit(f.gate.commitPendingSpeech())
    f.vad.resetSpeech()
    const snapshot = f.events.slice()
    resolve({ isSpeech: 0.9, notSpeech: 0.1 })
    await pending
    expect(f.events).toEqual(snapshot)
    expect(f.processor.speaking).toBe(false)
    expect(f.processor.audioBuffer).toHaveLength(0)
  })

  it("discards a short noise burst without starting a provider turn", async () => {
    const f = fixture()
    await f.frames(2, 0.9)
    await f.frames(60, 0.5)
    expect(f.events.filter((e) => e === "activity_start")).toHaveLength(0)
    expect(f.events.filter((e) => e === "activity_end")).toHaveLength(0)
    expect(f.processor.speaking).toBe(false)
  })
})

describe("Live Mode pause hold with the installed detector", () => {
  const SPEECH = 0.9
  const QUIET = 0.1
  const framesFor = (ms: number) => Math.round(ms / 32)

  function pausingSpeaker() {
    const f = fixture()
    const hold = new LiveModePauseHold({
      frameMs: 32,
      speechThreshold: 0.6,
      quietThreshold: 0.45,
    })
    const count = (type: string) => f.events.filter((e) => e === type).length
    async function hear(ms: number, probability: number) {
      for (let n = 0; n < framesFor(ms); n++) {
        const endsBefore = count("activity_end")
        await f.frames(1, probability)
        hold.handleFrame(probability, f.gate.isSpeechActive())
        f.vad.setOptions({ redemptionMs: hold.holdMs })
        if (count("activity_end") > endsBefore) hold.endTurn()
      }
    }
    return { hold, hear, ends: () => count("activity_end") }
  }

  it("still ends a turn after 600 ms for someone who doesn't pause", async () => {
    const s = pausingSpeaker()
    for (let turn = 1; turn <= 3; turn++) {
      await s.hear(1000, SPEECH)
      await s.hear(540, QUIET)
      expect(s.ends()).toBe(turn - 1)
      await s.hear(64, QUIET)
      expect(s.ends()).toBe(turn)
      await s.hear(3000, QUIET)
    }
    expect(s.hold.holdMs).toBe(600)
  })

  it("waits through the next pause after cutting a speaker off once", async () => {
    const s = pausingSpeaker()
    await s.hear(1000, SPEECH)
    await s.hear(900, QUIET)
    expect(s.ends()).toBe(1)
    await s.hear(1000, SPEECH)
    await s.hear(900, QUIET)
    await s.hear(1000, SPEECH)
    await s.hear(900, QUIET)
    await s.hear(1000, SPEECH)
    expect(s.ends()).toBe(1)
    await s.hear(1500, QUIET)
    expect(s.ends()).toBe(2)
  })

  it("never waits longer than 1.5 s", async () => {
    const s = pausingSpeaker()
    await s.hear(1000, SPEECH)
    await s.hear(1470, QUIET)
    await s.hear(1000, SPEECH)
    expect(s.hold.holdMs).toBe(1500)
  })

  it("does not learn from a new turn, a cough or an unaccepted voice", async () => {
    const s = pausingSpeaker()
    await s.hear(1000, SPEECH)
    await s.hear(2500, QUIET)
    await s.hear(1000, SPEECH)
    await s.hear(900, QUIET)
    await s.hear(96, SPEECH)
    await s.hear(900, QUIET)
    await s.hear(1000, SPEECH)
    expect(s.hold.holdMs).toBe(600)

    await s.hear(900, QUIET)
    for (let n = 0; n < 30; n++) s.hold.handleFrame(SPEECH, false)
    expect(s.hold.holdMs).toBe(600)
  })

  it("does not learn from a gap while muted", async () => {
    const s = pausingSpeaker()
    await s.hear(1000, SPEECH)
    await s.hear(700, QUIET)
    s.hold.forgetCurrentPause()
    await s.hear(1000, SPEECH)
    expect(s.hold.holdMs).toBe(600)
  })

  it("returns to 600 ms once the speaker stops pausing", async () => {
    const s = pausingSpeaker()
    await s.hear(1000, SPEECH)
    await s.hear(900, QUIET)
    await s.hear(1000, SPEECH)
    expect(s.hold.holdMs).toBeGreaterThan(1000)
    for (let turn = 0; turn < 5; turn++) {
      await s.hear(2500, QUIET)
      await s.hear(1000, SPEECH)
    }
    expect(s.hold.holdMs).toBe(600)
  })
})
