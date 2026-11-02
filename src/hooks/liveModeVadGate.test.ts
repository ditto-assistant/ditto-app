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
})
