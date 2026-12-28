import { describe, expect, it } from "vitest"
import { atEase, glanceAt, moveFor, MOVES, moving, STANCES } from "./idle"

const SEEDS = Array.from({ length: 20 }, (_, i) => i / 10)

it("gives a list of Pixels a good mix of positions", () => {
  const seen = new Map<string, number>()
  for (let i = 0; i < 200; i++) {
    const pose = JSON.stringify(atEase(i / 10))
    seen.set(pose, (seen.get(pose) ?? 0) + 1)
  }
  expect(seen.size).toBe(STANCES.length * 2)
  expect(Math.max(...seen.values())).toBeLessThan(75)
})

it("gets round to every move before it repeats one", () => {
  for (const seed of SEEDS) {
    const all = MOVES.map((_, n) => moveFor(seed, n).id)
    expect(new Set(all).size).toBe(MOVES.length)
  }
  // Not everybody starts with the same one.
  expect(new Set(SEEDS.map((s) => moveFor(s, 0).id)).size).toBeGreaterThan(4)
})

it("glances at the neighbour, whichever way it stands", () => {
  for (const seed of SEEDS) {
    const rest = atEase(seed)
    const { frame: right } = moving(glanceAt(1, 0), seed, 1.2)
    const { frame: up } = moving(glanceAt(0, -1), seed, 1.2)
    expect(right.gx).toBeGreaterThan(4)
    expect(right.turn).toBeGreaterThan(rest.turn)
    expect(up.gy).toBeGreaterThan(4)
    expect(up.nod).toBeLessThan(rest.nod)
  }
})

const ALL = [...MOVES, glanceAt(0.6, -0.8)]

describe.each(ALL.map((move) => [move.id, move] as const))("%s", (_, move) => {
  it("starts and ends at the position it is done from", () => {
    for (const seed of SEEDS)
      for (const t of [0, move.seconds]) {
        const { frame, mood } = moving(move, seed, t)
        for (const [key, value] of Object.entries(atEase(seed)))
          if (typeof value === "number")
            expect(
              Math.abs(frame[key as "turn"] - value),
              `${key} at ${t}`
            ).toBeLessThan(key === "squash" ? 0.01 : 0.6)
        expect(mood).toBe("happy")
      }
  })

  it("never looks as if it is asking for something", () => {
    for (const seed of SEEDS.slice(0, 4))
      for (let t = 0; t <= move.seconds; t += 0.05) {
        const { frame } = moving(move, seed, t)
        expect(Math.max(frame.la, frame.ra), `paws at ${t}`).toBeLessThan(-15)
        expect(frame.jump).toBe(0)
        expect(Math.abs(frame.turn)).toBeLessThan(25)
      }
  })

  it("never jumps from one moment to the next", () => {
    const steps = Object.entries({
      lean: 4,
      nod: 6,
      turn: 24,
      jump: 3,
      squash: 0.08,
      la: 20,
      ra: 20,
      lb: 45,
      rb: 45,
      shift: 2,
    })
    for (const seed of SEEDS.slice(0, 4))
      for (let t = 1 / 30; t < move.seconds; t += 1 / 30) {
        const a = moving(move, seed, t - 1 / 30).frame
        const b = moving(move, seed, t).frame
        for (const [key, most] of steps)
          expect(
            Math.abs(b[key as "turn"] - a[key as "turn"]),
            `${key} at ${t}`
          ).toBeLessThan(most)
      }
  })

  it("changes its expression behind a blink", () => {
    let before = moving(move, 0, 0)
    for (let t = 0; t <= move.seconds; t += 0.005) {
      const now = moving(move, 0, t)
      if (now.mood !== before.mood) expect(now.shut).toBeGreaterThan(0.9)
      before = now
    }
  })
})
