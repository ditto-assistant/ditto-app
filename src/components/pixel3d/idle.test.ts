import { describe, expect, it } from "vitest"
import { travel } from "./frames"
import { atEase, posedAs, STANCES } from "./idle"

const SPELL = 21
/** Every thirtieth of a second for two changes of position. */
const film = (seed: number) =>
  Array.from({ length: SPELL * 2.5 * 30 }, (_, i) =>
    JSON.stringify(atEase(i / 30, seed, SPELL).frame)
  )

describe("Pixel at ease", () => {
  it("never stands still for long", () => {
    for (let seed = 0; seed < 20; seed++) {
      const shots = film(seed / 10)
      let still = 0
      for (let i = 1; i < shots.length; i++) {
        still = shots[i] === shots[i - 1] ? still + 1 : 0
        // It also breathes all the while, which is added when it is drawn.
        expect(still / 30).toBeLessThan(2.5)
      }
    }
  })

  it("never jumps from one moment to the next", () => {
    for (let seed = 0; seed < 20; seed++) {
      const shots = film(seed / 10).map((s) => JSON.parse(s))
      for (let i = 1; i < shots.length; i++)
        for (const [key, most] of Object.entries({
          lean: 4,
          nod: 4,
          turn: 6,
          jump: 3,
          sit: 0.15,
          squash: 0.08,
          la: 20,
          ra: 20,
          lb: 45,
          rb: 45,
          shift: 2,
        }))
          expect(Math.abs(shots[i][key] - shots[i - 1][key])).toBeLessThan(most)
    }
  })

  it("mostly moves too little to need every picture", () => {
    // Half a CSS pixel on a Pixel 36 of them wide, as in the sidebar.
    const noticeable = (0.5 * 133) / 36
    let drawn = 0
    let all = 0
    for (let seed = 0; seed < 20; seed++) {
      const shots = film(seed / 10).map((s) => JSON.parse(s))
      let last = shots[0]
      for (const shot of shots) {
        all++
        if (travel(last, shot) < noticeable) continue
        drawn++
        last = shot
      }
    }
    expect(drawn / all).toBeGreaterThan(0.1)
    expect(drawn / all).toBeLessThan(0.45)
  })

  it("gives a list of Pixels a good mix", () => {
    const seen = new Map<string, number>()
    for (let i = 0; i < 200; i++) {
      const pose = JSON.stringify(posedAs(i / 10).frame)
      seen.set(pose, (seen.get(pose) ?? 0) + 1)
    }
    expect(seen.size).toBe(STANCES.length * 2)
    expect(Math.max(...seen.values())).toBeLessThan(75)
  })
})
