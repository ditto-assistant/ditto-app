/** Launch films: beat timing, the file mounts and the manifest check. */
import { describe, expect, test } from "vitest"
import {
  type FilmScene,
  parseByteRange,
  planProblems,
  resolveMount,
} from "./film"
import { plateTime, schedule, seekVideoElement } from "./film/film.js"

describe("schedule", () => {
  test("puts every cut on a beat", () => {
    const rows = schedule(
      [
        { name: "a", beats: 7 },
        { name: "b", beats: 4 },
      ],
      120
    )
    expect(rows).toEqual([
      { name: "a", start: 0, dur: 3.5 },
      { name: "b", start: 3.5, dur: 2 },
    ])
  })
})

describe("resolveMount", () => {
  const mounts = { "/": "/project", "/work/": "/tmp/work" }
  test("uses the longest matching mount", () => {
    expect(resolveMount("/film.html", mounts)).toBe("/project/film.html")
    expect(resolveMount("/work/lifts/a.png", mounts)).toBe(
      "/tmp/work/lifts/a.png"
    )
  })
  test("refuses to leave a mount", () => {
    expect(resolveMount("/work/../../etc/passwd", mounts)).toBeNull()
    expect(resolveMount("/../project-two/x", mounts)).toBeNull()
  })
})

describe("planProblems", () => {
  const plan: FilmScene[] = [{ name: "ask", start: 0, dur: 3, events: [] }]
  test("accepts a voice line that fits", () => {
    expect(
      planProblems(plan, [{ name: "ask", vo: "ask" }], { ask: 1.9 })
    ).toEqual([])
  })
  test("reports mismatched scenes, missing takes and long lines", () => {
    expect(planProblems(plan, [{ name: "end" }], {})[0]).toContain("[ask]")
    expect(planProblems(plan, [{ name: "ask", vo: "ask" }], {})[0]).toContain(
      "run tts"
    )
    expect(
      planProblems(plan, [{ name: "ask", vo: "ask" }], { ask: 2.5 })[0]
    ).toContain("3.60 s")
  })
})

describe("plateTime", () => {
  test("maps scene time deterministically with at, offset, rate and EOF clamp", () => {
    expect(plateTime(0, { duration: 4 })).toBe(0)
    expect(plateTime(1.5, { duration: 4 })).toBe(1.5)
    // Before data-at, holds the trim-in offset frame.
    expect(plateTime(0.2, { at: 0.5, offset: 0.3, duration: 4 })).toBe(0.3)
    expect(plateTime(1.5, { at: 0.5, offset: 0.3, duration: 4 })).toBeCloseTo(
      1.3,
      6
    )
    // Playback rate scales elapsed scene time.
    expect(plateTime(1.0, { rate: 1.5, duration: 4 })).toBe(1.5)
    // Clamps slightly before exact duration so decoders hold the last frame.
    expect(plateTime(5.0, { duration: 4 })).toBeCloseTo(3.999, 6)
  })

  test("wraps modulo duration when loop is enabled", () => {
    expect(plateTime(4.5, { loop: true, duration: 4 })).toBeCloseTo(0.5, 6)
    expect(plateTime(9.25, { loop: true, duration: 4 })).toBeCloseTo(1.25, 6)
  })
})

describe("seekVideoElement", () => {
  function fakeVideo({ asyncSeek = true, initial = 0 } = {}) {
    const listeners = new Map<string, Set<() => void>>()
    let _time = initial
    const history: number[] = []
    const video = {
      readyState: 2,
      seeking: false,
      paused: false,
      pause() {
        this.paused = true
      },
      getAttribute() {
        return "/work/hero3d/card.mp4"
      },
      addEventListener(ev: string, fn: () => void) {
        if (!listeners.has(ev)) listeners.set(ev, new Set())
        listeners.get(ev)!.add(fn)
      },
      removeEventListener(ev: string, fn: () => void) {
        listeners.get(ev)?.delete(fn)
      },
      get currentTime() {
        return _time
      },
      set currentTime(val: number) {
        history.push(val)
        _time = val
        if (asyncSeek) {
          this.seeking = true
          queueMicrotask(() => {
            this.seeking = false
            for (const fn of [...(listeners.get("seeked") ?? [])]) fn()
          })
        } else {
          this.seeking = false
        }
      },
    }
    return { video, history }
  }

  test("steps frames deterministically without drift and skips redundant seeks", async () => {
    const { video, history } = fakeVideo()
    expect(await seekVideoElement(video, 0)).toBe(false)
    expect(history).toEqual([])
    expect(await seekVideoElement(video, 1 / 30)).toBe(true)
    expect(await seekVideoElement(video, 2 / 30)).toBe(true)
    expect(await seekVideoElement(video, 2 / 30)).toBe(false)
    expect(video.paused).toBe(true)
    expect(history).toEqual([1 / 30, 2 / 30])
  })

  test("resolves immediately when decoder clamps target without entering seeking state", async () => {
    const { video, history } = fakeVideo({ asyncSeek: false })
    expect(await seekVideoElement(video, 3.999)).toBe(true)
    expect(history).toEqual([3.999])
  })
})

describe("parseByteRange", () => {
  test("parses open, bounded and suffix byte ranges", () => {
    expect(parseByteRange(undefined, 1000)).toBeNull()
    expect(parseByteRange("bytes=0-99", 1000)).toEqual({ start: 0, end: 99 })
    expect(parseByteRange("bytes=100-", 1000)).toEqual({
      start: 100,
      end: 999,
    })
    expect(parseByteRange("bytes=-200", 1000)).toEqual({
      start: 800,
      end: 999,
    })
    expect(parseByteRange("bytes=0-5000", 1000)).toEqual({
      start: 0,
      end: 999,
    })
  })

  test("rejects malformed or out-of-bounds ranges", () => {
    expect(parseByteRange("bytes=1000-1005", 1000)).toBe("invalid")
    expect(parseByteRange("bytes=500-400", 1000)).toBe("invalid")
    expect(parseByteRange("items=0-10", 1000)).toBe("invalid")
    expect(parseByteRange("bytes=-", 1000)).toBe("invalid")
  })
})
