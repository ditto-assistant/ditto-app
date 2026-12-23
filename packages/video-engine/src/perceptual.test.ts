/**
 * The perceptual diff the drift job posts: dHash math, the per-scene
 * comparison with injected hashes, and real frames from ffmpeg test clips
 * (skipped only when ffmpeg is missing).
 */
import { describe, expect, test } from "bun:test"
import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import {
  dhash,
  diffMarkdown,
  hamming,
  perceptualDiff,
  readTimeline,
  verdict,
} from "./perceptual"

const hasFfmpeg = !!Bun.which("ffmpeg") && !!Bun.which("ffprobe")

describe("dhash", () => {
  test("a left-to-right gradient sets every bit; a flat frame none", () => {
    const ramp = new Uint8Array(72).map((_, i) => (i % 9) * 20)
    expect(dhash(ramp)).toBe((1n << 64n) - 1n)
    expect(dhash(new Uint8Array(72).fill(7))).toBe(0n)
    expect(hamming(dhash(ramp), 0n)).toBe(64)
  })

  test("verdict thresholds", () => {
    expect(verdict(0)).toBe("same")
    expect(verdict(5)).toBe("same")
    expect(verdict(9)).toBe("minor")
    expect(verdict(30)).toBe("changed")
  })

  test("rejects a frame of the wrong size", () => {
    expect(() => dhash(new Uint8Array(10))).toThrow("72 pixels")
  })
})

describe("perceptualDiff", () => {
  test("refuses a timeline row that starts past the new cut", () => {
    expect(() =>
      perceptualDiff({
        oldMp4: "old",
        newMp4: "new",
        timeline: [
          { scene: "open", start: 0, dur: 5 },
          { scene: "stale", start: 12, dur: 3 },
        ],
        hash: () => 0n,
        durations: { old: 10, new: 10 },
      })
    ).toThrow(/stale starts at 12 s/)
  })

  test("maps samples proportionally into the old cut and flags changed scenes", () => {
    const calls: [string, number][] = []
    const hash = (mp4: string, t: number) => {
      calls.push([mp4, t])
      // The new cut's second scene differs everywhere.
      return mp4 === "new" && t >= 5 ? (1n << 64n) - 1n : 0n
    }
    const d = perceptualDiff({
      oldMp4: "old",
      newMp4: "new",
      timeline: [
        { scene: "open", start: 0, dur: 5 },
        { scene: "send", start: 5, dur: 5 },
      ],
      title: "send-draft-invoice",
      hash,
      durations: { old: 5, new: 10 },
    })
    expect(d.scenes.map((s) => [s.scene, s.distance, s.verdict])).toEqual([
      ["open", 0, "same"],
      ["send", 64, "changed"],
    ])
    expect(d.changed).toEqual(["send"])
    // 25% of the new cut's first scene (1.25 s of 10 s) is 0.625 s of the old 5 s cut.
    expect(calls).toContainEqual(["old", 0.625])
    expect(d.markdown).toContain("| send | 5–10 s | 64 / 64 | changed |")
    expect(d.markdown).toContain("1 of 2 scene(s) changed")
  })

  test("refuses an empty or malformed timeline", () => {
    for (const rows of [
      [],
      [{ scene: "a", dur: 2 }],
      [{ scene: "a", start: 0, dur: 0 }],
      {},
    ]) {
      const dir = mkdtempSync(join(tmpdir(), "perceptual-tl-"))
      mkdirSync(join(dir, "build"))
      writeFileSync(join(dir, "build/timeline.json"), JSON.stringify(rows))
      expect(() => readTimeline(dir)).toThrow("build/timeline.json")
    }
  })

  test("markdown cells cannot break the table", () => {
    const md = diffMarkdown(
      {
        oldDurationSec: 1,
        newDurationSec: 1,
        changed: [],
        scenes: [
          {
            scene: "a|b`c",
            start: 0,
            dur: 1,
            distance: 0,
            maxDistance: 0,
            verdict: "same",
          },
        ],
      },
      "t|x"
    )
    expect(md).not.toContain("a|b")
    expect(md).toContain("no scene changed visibly")
  })

  test.skipIf(!hasFfmpeg)(
    "real frames: the same clip is the same, another picture changed",
    () => {
      const dir = mkdtempSync(join(tmpdir(), "perceptual-"))
      const clip = (name: string, src: string) => {
        const f = join(dir, name)
        const r = spawnSync("ffmpeg", [
          "-v",
          "error",
          "-y",
          "-f",
          "lavfi",
          "-i",
          `${src}=s=320x180:r=10:d=4`,
          "-c:v",
          "libx264",
          "-pix_fmt",
          "yuv420p",
          f,
        ])
        expect(r.status).toBe(0)
        return f
      }
      const a = clip("a.mp4", "testsrc2")
      const b = clip("b.mp4", "testsrc2")
      const c = clip("c.mp4", "smptebars")
      mkdirSync(join(dir, "build"))
      writeFileSync(
        join(dir, "build/timeline.json"),
        JSON.stringify([{ scene: "only", start: 0, dur: 4 }])
      )
      const timeline = readTimeline(dir)
      expect(
        perceptualDiff({ oldMp4: a, newMp4: b, timeline }).changed
      ).toEqual([])
      const changed = perceptualDiff({ oldMp4: a, newMp4: c, timeline })
      expect(changed.changed).toEqual(["only"])
      expect(changed.scenes[0].distance).toBeGreaterThan(14)
    }
  )
})
