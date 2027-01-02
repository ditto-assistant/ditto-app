import { describe, expect, it } from "vitest"
import { LiveModeVadGate } from "./liveModeVadGate"

function frame(value: number): Float32Array {
  return new Float32Array([value, value])
}

function expectFrameValues(actual: Float32Array, expected: number[]): void {
  expect(actual.length).toBe(expected.length)
  expected.forEach((value, index) => {
    expect(actual[index]).toBeCloseTo(value)
  })
}

describe("LiveModeVadGate", () => {
  it("buffers inactive frames without emitting audio", () => {
    const gate = new LiveModeVadGate(2)

    expect(gate.handleFrame(frame(0.1))).toEqual([])
    expect(gate.handleFrame(frame(0.2))).toEqual([])
  })

  it("emits activity start before buffered pre-roll audio", () => {
    const gate = new LiveModeVadGate(2)
    gate.handleFrame(frame(0.1))
    gate.handleFrame(frame(0.2))
    gate.handleFrame(frame(0.3))

    const events = gate.startSpeech()

    expect(events.map((event) => event.type)).toEqual([
      "activity_start",
      "audio",
      "audio",
    ])
    expect(events[1]).toMatchObject({ type: "audio" })
    if (events[1].type === "audio") {
      expectFrameValues(events[1].frame, [0.2, 0.2])
    }
    if (events[2].type === "audio") {
      expectFrameValues(events[2].frame, [0.3, 0.3])
    }
  })

  it("streams active speech frames and ends with activity end", () => {
    const gate = new LiveModeVadGate(1)

    gate.startSpeech()
    const activeEvents = gate.handleFrame(frame(0.4))
    const endEvents = gate.endSpeech()

    expect(activeEvents.map((event) => event.type)).toEqual(["audio"])
    if (activeEvents[0].type === "audio") {
      expectFrameValues(activeEvents[0].frame, [0.4, 0.4])
    }
    expect(endEvents.map((event) => event.type)).toEqual(["activity_end"])
  })

  it("clears buffered noise on VAD misfire", () => {
    const gate = new LiveModeVadGate(2)

    gate.handleFrame(frame(0.1))
    gate.discardBufferedFrames()

    expect(gate.startSpeech().map((event) => event.type)).toEqual([
      "activity_start",
    ])
  })

  it("does not emit activity end when speech was not active", () => {
    const gate = new LiveModeVadGate(1)

    expect(gate.endSpeech()).toEqual([])
  })

  it("commits pending speech as a complete activity when muted before real start", () => {
    const gate = new LiveModeVadGate(2)
    gate.handleFrame(frame(0.1))
    gate.markSpeechStarted()
    gate.handleFrame(frame(0.2))

    const events = gate.commitPendingSpeech()

    expect(events.map((event) => event.type)).toEqual([
      "activity_start",
      "audio",
      "audio",
      "activity_end",
    ])
    if (events[1].type === "audio") {
      expectFrameValues(events[1].frame, [0.1, 0.1])
    }
    if (events[2].type === "audio") {
      expectFrameValues(events[2].frame, [0.2, 0.2])
    }
  })

  it("does not commit buffered idle frames when speech never started", () => {
    const gate = new LiveModeVadGate(2)
    gate.handleFrame(frame(0.1))

    expect(gate.commitPendingSpeech()).toEqual([])
  })

  it("commits active speech with a single activity end", () => {
    const gate = new LiveModeVadGate(1)
    gate.startSpeech()

    expect(gate.commitPendingSpeech()).toEqual([{ type: "activity_end" }])
    expect(gate.endSpeech()).toEqual([])
  })

  describe("barge-in confirmation while Ditto is audible", () => {
    const bargeIn = {
      confirmSpeechFrames: 3,
      confirmWindowFrames: 4,
      speechThreshold: 0.6,
      maxPendingFrames: 8,
    }
    const speaking = { playbackActive: true }

    it("holds the start until enough speech-positive frames arrive", () => {
      const gate = new LiveModeVadGate(1, bargeIn)
      gate.handleFrame(frame(0.1), speaking)

      expect(gate.startSpeech(true)).toEqual([])
      expect(
        gate.handleFrame(frame(0.2), { ...speaking, speechProbability: 0.9 })
      ).toEqual([])
      expect(
        gate.handleFrame(frame(0.3), { ...speaking, speechProbability: 0.9 })
      ).toEqual([])
      const events = gate.handleFrame(frame(0.4), {
        ...speaking,
        speechProbability: 0.9,
      })

      expect(events.map((event) => event.type)).toEqual([
        "activity_start",
        "audio",
        "audio",
        "audio",
        "audio",
      ])
      expect(gate.isSpeechActive()).toBe(true)
    })

    it("discards a short blip that ends before it confirms", () => {
      const gate = new LiveModeVadGate(1, bargeIn)
      gate.startSpeech(true)
      gate.handleFrame(frame(0.2), { ...speaking, speechProbability: 0.9 })
      gate.handleFrame(frame(0.3), { ...speaking, speechProbability: 0.1 })
      gate.handleFrame(frame(0.4), { ...speaking, speechProbability: 0.1 })

      expect(gate.endSpeech()).toEqual([])
      expect(gate.isSpeechActive()).toBe(false)
      expect(gate.isBargeInPending()).toBe(false)
    })

    it("does not confirm on isolated speech frames spread across the window", () => {
      const gate = new LiveModeVadGate(1, bargeIn)
      gate.startSpeech(true)
      for (let i = 0; i < 12; i++) {
        expect(
          gate.handleFrame(frame(0.1), {
            ...speaking,
            speechProbability: i % 2 === 0 ? 0.9 : 0.1,
          })
        ).toEqual([])
      }
      expect(gate.isBargeInPending()).toBe(true)
    })

    it("starts at once when Ditto goes quiet during confirmation", () => {
      const gate = new LiveModeVadGate(1, bargeIn)
      gate.startSpeech(true)
      gate.handleFrame(frame(0.2), { ...speaking, speechProbability: 0.9 })

      const events = gate.handleFrame(frame(0.3), {
        playbackActive: false,
        speechProbability: 0.1,
      })

      expect(events.map((event) => event.type)).toEqual([
        "activity_start",
        "audio",
        "audio",
      ])
    })

    it("bounds frames held while confirming", () => {
      const gate = new LiveModeVadGate(1, bargeIn)
      gate.startSpeech(true)
      for (let i = 0; i < 20; i++)
        gate.handleFrame(frame(0.1), { ...speaking, speechProbability: 0.1 })

      const events = gate.handleFrame(frame(0.1), {
        playbackActive: false,
      })
      expect(events.filter((event) => event.type === "audio")).toHaveLength(8)
    })

    it("never commits an unconfirmed interruption on mute", () => {
      const gate = new LiveModeVadGate(1, bargeIn)
      gate.startSpeech(true)
      gate.handleFrame(frame(0.2), { ...speaking, speechProbability: 0.9 })

      expect(gate.commitPendingSpeech()).toEqual([])
      expect(gate.isBargeInPending()).toBe(false)
    })

    it("starts immediately when confirmation is not requested", () => {
      const gate = new LiveModeVadGate(1, bargeIn)
      expect(gate.startSpeech(false).map((event) => event.type)).toEqual([
        "activity_start",
      ])
    })

    it("does not commit ambient audio after discarding a barge-in interrupted by markSpeechStarted", () => {
      // Regression for TLA+ counterexample:
      // Init -> startWithBargeIn -> markStarted -> commitPending -> frameQuietPlayback -> commitPending
      const gate = new LiveModeVadGate(2, bargeIn)
      expect(gate.startSpeech(true)).toEqual([])
      gate.markSpeechStarted()
      expect(gate.commitPendingSpeech()).toEqual([])
      expect(
        gate.handleFrame(frame(0.1), { ...speaking, speechProbability: 0.1 })
      ).toEqual([])
      expect(gate.commitPendingSpeech()).toEqual([])
    })
  })
})
