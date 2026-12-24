/** Launch films: beat timing, the file mounts and the manifest check. */
import { describe, expect, test } from "vitest"
import { type FilmScene, planProblems, resolveMount } from "./film"
import { schedule } from "./film/film.js"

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
