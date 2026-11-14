import { describe, expect, it } from "vitest"
import {
  arpeggioSteps,
  barAt,
  buildProgression,
  buildScore,
  chordName,
  encodeWav,
  inferWeekTone,
  seatSubjects,
  stepAt,
  waveformPoints,
  type WeekDayInput,
} from "./weekMusic"

const day = (
  date: string,
  memoryCount: number,
  subjects: string[],
  tone: WeekDayInput["tone"] = "calm",
  caption: string | null = null
): WeekDayInput => ({
  date,
  memoryCount,
  subjects: subjects.map((id, i) => ({
    id,
    label: id.toUpperCase(),
    count: Math.max(1, memoryCount - i * 2),
  })),
  tone,
  caption,
})

const week: WeekDayInput[] = [
  day("2026-11-07", 12, ["launch", "pricing"], "joyful"),
  day("2026-11-08", 0, [], null),
  day("2026-11-09", 20, ["launch", "pricing"], "tense"),
  day("2026-11-10", 6, ["pricing", "launch"], "tense"),
  day("2026-11-11", 3, ["garden"], "calm"),
  day("2026-11-12", 9, ["launch"], "joyful"),
  day("2026-11-13", 4, ["launch", "garden"], "calm"),
]

describe("arpeggioSteps", () => {
  it("speeds up with density and rests on empty days", () => {
    expect(arpeggioSteps(0, 20)).toBe(0)
    expect(arpeggioSteps(1, 20)).toBe(2)
    expect(arpeggioSteps(5, 20)).toBe(3)
    expect(arpeggioSteps(9, 20)).toBe(4)
    expect(arpeggioSteps(13, 20)).toBe(6)
    expect(arpeggioSteps(20, 20)).toBe(8)
  })
})

describe("seatSubjects", () => {
  it("puts the most present subject on the tonic", () => {
    expect(seatSubjects(week).get("launch")).toBe(0)
  })

  it("seats subjects that share days closer than ones that never meet", () => {
    const days = [
      day("a", 10, ["home", "work"]),
      day("b", 10, ["home", "work"]),
      day("c", 10, ["work", "home"]),
      day("d", 4, ["travel"]),
    ]
    const seats = seatSubjects(days)
    expect(seats.get("home")).toBe(0)
    const work = Math.abs(seats.get("work")!)
    const travel = Math.abs(seats.get("travel")!)
    expect(work).toBe(1)
    expect(travel).toBeGreaterThan(work + 1)
  })

  it("never seats two dominant subjects on one chord", () => {
    const days = ["a", "b", "c", "d", "e", "f", "g"].map((id, i) =>
      day(`2026-11-0${i + 1}`, 10 - i, [id])
    )
    const seats = [...seatSubjects(days).values()]
    expect(new Set(seats).size).toBe(seats.length)
  })
})

describe("inferWeekTone", () => {
  it("calls a week with two chaotic days chaotic", () => {
    const days = [
      day("a", 3, ["x"], "chaotic"),
      day("b", 3, ["x"], "calm"),
      day("c", 3, ["x"], "chaotic"),
      day("d", 3, ["x"], "calm"),
      day("e", 3, ["x"], "calm"),
    ]
    expect(inferWeekTone(days)).toBe("chaotic")
  })
  it("ignores rest days", () => {
    expect(
      inferWeekTone([day("a", 0, [], "tense"), day("b", 2, ["x"], "joyful")])
    ).toBe("joyful")
  })
})

describe("buildProgression", () => {
  it("maps seven days to seven bars of about twenty seconds", () => {
    const p = buildProgression(week)
    expect(p.bars).toHaveLength(7)
    expect(p.totalSeconds).toBeGreaterThan(19)
    expect(p.totalSeconds).toBeLessThan(21)
  })

  it("rests on quiet days", () => {
    const p = buildProgression(week)
    expect(p.bars[1].rest).toBe(true)
    expect(p.bars[1].name).toBe("")
    expect(buildScore(p).some((note) => note.bar === 1)).toBe(false)
  })

  it("chooses quality from tone", () => {
    const p = buildProgression(week, { weekTone: "tense" })
    expect(p.bars[0].quality).toBe("add9")
    expect(p.bars[2].quality).toBe("m7")
    expect(p.bars[4].quality).toBe("maj7")
  })

  it("resolves a calm week to the tonic", () => {
    const p = buildProgression(week, { weekTone: "calm" })
    const last = p.bars[6]
    expect(last.cadence).toBe("home")
    expect(last.rootPc).toBe(p.key.pc)
    expect(last.name).toBe(chordName(p.key.pc, "maj7"))
  })

  it("leaves a chaotic week hanging on a sus chord", () => {
    const chaotic = week.map((d) => ({ ...d, tone: "chaotic" as const }))
    const p = buildProgression(chaotic)
    expect(p.weekTone).toBe("chaotic")
    expect(p.bars[6].quality).toBe("sus4")
    expect(p.bars[6].cadence).toBe("unresolved")
    expect(p.bars[6].name.endsWith("sus4")).toBe(true)
  })

  it("resolves on the last sounding bar when the week ends quietly", () => {
    const days = [...week.slice(0, 6), day("2026-11-13", 0, [], null)]
    const p = buildProgression(days, { weekTone: "calm" })
    expect(p.bars[6].rest).toBe(true)
    expect(p.bars[5].cadence).toBe("home")
  })

  it("is deterministic", () => {
    expect(buildProgression(week)).toEqual(buildProgression(week))
  })

  it("keeps the arpeggio in vibraphone range", () => {
    const p = buildProgression(week)
    for (const note of buildScore(p).filter((n) => n.voice === "vibe")) {
      expect(note.midi).toBeGreaterThanOrEqual(53)
      expect(note.midi).toBeLessThanOrEqual(89)
    }
  })

  it("plays denser days faster", () => {
    const p = buildProgression(week)
    expect(p.bars[2].steps).toBe(8)
    expect(p.bars[4].steps).toBe(2)
  })
})

describe("playhead helpers", () => {
  it("finds the bar and step at a position", () => {
    const p = buildProgression(week)
    expect(barAt(p, 0)).toBe(0)
    expect(barAt(p, p.barSeconds * 2.5)).toBe(2)
    expect(barAt(p, 999)).toBe(6)
    expect(stepAt(p, p.barSeconds * 2 + p.barSeconds / 2)).toBe(4)
    expect(stepAt(p, p.barSeconds * 1.5)).toBe(-1)
  })
  it("draws rests as a flat line in the waveform", () => {
    const p = buildProgression(week)
    const points = waveformPoints(p, 4)
    expect(points).toHaveLength(28)
    expect(points.slice(4, 8).every((v) => v < 0.1)).toBe(true)
  })
})

describe("encodeWav", () => {
  it("writes a valid 16-bit stereo header and clamps samples", () => {
    const left = new Float32Array([0, 1, -1, 2])
    const right = new Float32Array([0, 0.5, -0.5, -2])
    const buffer = encodeWav([left, right], 44100)
    const view = new DataView(buffer)
    const text = (o: number, n: number) =>
      String.fromCharCode(
        ...Array.from({ length: n }, (_, i) => view.getUint8(o + i))
      )
    expect(text(0, 4)).toBe("RIFF")
    expect(text(8, 4)).toBe("WAVE")
    expect(view.getUint16(22, true)).toBe(2)
    expect(view.getUint32(24, true)).toBe(44100)
    expect(view.getUint32(40, true)).toBe(16)
    expect(buffer.byteLength).toBe(44 + 16)
    expect(view.getInt16(44 + 4 * 3, true)).toBe(32767)
    expect(view.getInt16(44 + 4 * 3 + 2, true)).toBe(-32768)
  })
})
