/**
 * Regression tests for the DITTO-3585 review follow-ups: atomic writes,
 * manifest errors, journal validation, simulator readiness and navigation,
 * browser cleanup, scene selection and the record dependency check. None of
 * them needs a real browser.
 */
import { afterEach, describe, expect, test } from "bun:test"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

import { atomicFs, UnsafeTargetError, writeFileAtomic } from "./atomic-write"
import { framesFor, inspect, InspectError, inspectTools } from "./inspect"
import { patchManifestFile, validateManifest } from "./manifest-patch"
import {
  addressFor,
  readSimJournal,
  runSimOp,
  Scene,
  simGoto,
  simPage,
  simReady,
  withScenario,
} from "./record-lib"
import { compileSceneFile } from "./scene-compile"
import { open, simLauncher } from "./sim"

const BIN = resolve(import.meta.dir, "../bin/video-engine")
const tmp = () => mkdtempSync(join(tmpdir(), "video-engine-fix-"))
const realFs = { ...atomicFs }

afterEach(() => {
  Object.assign(atomicFs, realFs)
  delete process.env.SIM_CONTROL_JOURNAL
})

describe("writeFileAtomic", () => {
  test("removes its temp file when the rename fails", () => {
    const dir = tmp()
    atomicFs.renameSync = () => {
      throw new Error("rename failed")
    }
    expect(() => writeFileAtomic(join(dir, "video.json"), "{}")).toThrow(
      "rename failed"
    )
    expect(readdirSync(dir)).toEqual([])
  })

  test("removes its temp file when the write fails part-way", () => {
    const dir = tmp()
    atomicFs.writeFileSync = ((file: string) => {
      writeFileSync(file, "partial")
      throw new Error("disk full")
    }) as typeof atomicFs.writeFileSync
    expect(() => writeFileAtomic(join(dir, "a.ts"), "x")).toThrow("disk full")
    expect(readdirSync(dir)).toEqual([])
  })

  test("writes binary data and keeps the old file when a write dies", () => {
    const dir = tmp()
    const out = join(dir, "shot.jpg")
    const first = Buffer.from([0xff, 0xd8, 0x00, 0x01, 0xff, 0xd9])
    writeFileAtomic(out, first)
    expect(readFileSync(out).equals(first)).toBe(true)
    atomicFs.writeFileSync = ((file: string) => {
      writeFileSync(file, Buffer.from([0xff, 0xd8]))
      throw new Error("killed")
    }) as typeof atomicFs.writeFileSync
    expect(() => writeFileAtomic(out, Buffer.alloc(4096, 7))).toThrow("killed")
    expect(readFileSync(out).equals(first)).toBe(true)
    expect(readdirSync(dir)).toEqual(["shot.jpg"])
  })

  test("a cleanup failure does not mask the rename error", () => {
    const dir = tmp()
    atomicFs.renameSync = () => {
      throw new Error("rename failed")
    }
    atomicFs.rmSync = () => {
      throw new Error("rm failed")
    }
    expect(() => writeFileAtomic(join(dir, "video.json"), "{}")).toThrow(
      "rename failed"
    )
  })

  test("a cleanup failure does not mask the write error", () => {
    const dir = tmp()
    atomicFs.writeFileSync = (() => {
      throw new Error("disk full")
    }) as typeof atomicFs.writeFileSync
    atomicFs.rmSync = () => {
      throw new Error("rm failed")
    }
    expect(() => writeFileAtomic(join(dir, "a.ts"), "x")).toThrow("disk full")
  })

  test("sim snapshot writes its screenshot atomically", () => {
    const src = readFileSync(resolve(import.meta.dir, "sim.ts"), "utf8")
    expect(src).toContain("writeFileAtomic(opts.out,")
    expect(src).not.toMatch(/\bwriteFileSync\(opts\.out/)
  })

  test("refuses to replace a symlink", () => {
    const dir = tmp()
    const outside = join(tmp(), "victim")
    writeFileSync(outside, "keep")
    symlinkSync(outside, join(dir, "video.json"))
    expect(() => writeFileAtomic(join(dir, "video.json"), "{}")).toThrow(
      UnsafeTargetError
    )
    expect(readFileSync(outside, "utf8")).toBe("keep")
  })
})

describe("patchManifestFile", () => {
  const patch = (dir: string) => {
    const f = join(dir, "patch.json")
    writeFileSync(
      f,
      JSON.stringify([{ op: "replace", path: "/output", value: "Demo.mp4" }])
    )
    return f
  }

  test("a malformed manifest is a PatchResult error, not a throw", () => {
    const dir = tmp()
    const manifest = join(dir, "video.json")
    writeFileSync(manifest, "{not json")
    expect(patchManifestFile(manifest, patch(dir))).toEqual({
      ok: false,
      errors: ["the manifest is not valid JSON"],
    })
    expect(readFileSync(manifest, "utf8")).toBe("{not json")
  })

  test("a failed write leaves no temp file and the manifest unchanged", () => {
    const dir = tmp()
    const manifest = join(dir, "video.json")
    const valid = JSON.stringify({
      output: "Old.mp4",
      vo: { s1: "Line." },
      scenes: [{ name: "s1", vo: "s1" }],
    })
    writeFileSync(manifest, valid)
    const p = patch(dir)
    atomicFs.renameSync = () => {
      throw new Error("rename failed")
    }
    expect(() => patchManifestFile(manifest, p)).toThrow("rename failed")
    expect(readdirSync(dir).sort()).toEqual(["patch.json", "video.json"])
    expect(readFileSync(manifest, "utf8")).toBe(valid)
  })
})

test("scene-compile leaves no temp file when a write fails", () => {
  const dir = tmp()
  const steps = join(dir, "steps.json")
  writeFileSync(steps, JSON.stringify([{ hold: 100 }]))
  atomicFs.renameSync = () => {
    throw new Error("rename failed")
  }
  expect(() => compileSceneFile(dir, "intro", steps)).toThrow("rename failed")
  expect(readdirSync(join(dir, "scenes"))).toEqual([])
})

describe("readSimJournal", () => {
  test("rejects an op that is not a simulator op", () => {
    const f = join(tmp(), "sim.journal")
    writeFileSync(f, `${JSON.stringify({ op: "constructor", args: {} })}\n`)
    expect(() => readSimJournal(f)).toThrow("line 1 has an unsupported op")
  })

  test("rejects a line that is not JSON", () => {
    const f = join(tmp(), "sim.journal")
    writeFileSync(f, `${JSON.stringify({ op: "clock", args: {} })}\n{oops\n`)
    expect(() => readSimJournal(f)).toThrow("line 2 is not JSON")
  })

  test("skips a torn final line that has no newline yet", () => {
    const f = join(tmp(), "sim.journal")
    const done = JSON.stringify({ op: "clock", args: { t: 1 } })
    writeFileSync(f, `${done}\n{"op":"scen`)
    expect(readSimJournal(f)).toEqual([{ op: "clock", args: { t: 1 } }])
    // A complete record that merely lacks its newline is still read.
    writeFileSync(f, `${done}\n${done}`)
    expect(readSimJournal(f)).toHaveLength(2)
  })

  test("a malformed interior line, or a terminated bad tail, stays fatal", () => {
    const f = join(tmp(), "sim.journal")
    const done = JSON.stringify({ op: "clock", args: {} })
    writeFileSync(f, `{oops\n${done}`)
    expect(() => readSimJournal(f)).toThrow("line 1 is not JSON")
    writeFileSync(f, `${done}\n{oops\n`)
    expect(() => readSimJournal(f)).toThrow("line 2 is not JSON")
    writeFileSync(f, `${done}\n{"op":"eval","args":{}}`)
    expect(() => readSimJournal(f)).toThrow("line 2 has an unsupported op")
  })

  test("keeps the supported ops", () => {
    const f = join(tmp(), "sim.journal")
    writeFileSync(f, `${JSON.stringify({ op: "scenario", args: { id: 1 } })}\n`)
    expect(readSimJournal(f)).toEqual([{ op: "scenario", args: { id: 1 } }])
  })
})

/** A Page stand-in: records calls, answers runSimOp with ok. */
function fakePage(opts: { apiAppears?: boolean } = {}) {
  const calls: unknown[][] = []
  const page = {
    goto: async (url: string) => calls.push(["goto", url]),
    waitForFunction: async () => {
      if (opts.apiAppears === false) throw new Error("Timeout 10000ms exceeded")
    },
    evaluate: async (_fn: unknown, arg: unknown) => {
      if (Array.isArray(arg)) {
        calls.push(["op", arg[0], arg[1]])
        return { ok: true, api: "__dittoSim" }
      }
      calls.push(["ready", arg])
      return undefined
    },
  }
  return { page: page as never, calls }
}

describe("runSimOp", () => {
  test("spreads args.params into a __dittoSim op", async () => {
    const seen: unknown[][] = []
    const g = globalThis as { window?: unknown }
    g.window = {
      __dittoSim: {
        override: (...a: unknown[]) => {
          seen.push(a)
        },
      },
    }
    try {
      const page = {
        evaluate: (fn: (arg: unknown) => unknown, arg: unknown) => fn(arg),
      }
      const r = await runSimOp(page as never, "override", {
        params: ["/api/v5/companies", { status: 200, body: { companies: [] } }],
      })
      expect(r).toMatchObject({ ok: true, api: "__dittoSim" })
      expect(seen).toEqual([
        ["/api/v5/companies", { status: 200, body: { companies: [] } }],
      ])
    } finally {
      delete g.window
    }
  })
})

describe("simulator readiness and navigation", () => {
  test("simReady fails when no control API appears", async () => {
    const { page } = fakePage({ apiAppears: false })
    await expect(simReady(page, 1000)).rejects.toThrow(
      "simulator control API did not appear"
    )
  })

  test("simReady gives ready() only the time left of its budget", async () => {
    const { page, calls } = fakePage()
    await simReady(page, 5000)
    const [, ms] = calls.find((c) => c[0] === "ready") as [string, number]
    expect(ms).toBeLessThanOrEqual(5000)
    expect(ms).toBeGreaterThan(4000)
  })

  test("simGoto replays the journal after the full navigation", async () => {
    const f = join(tmp(), "sim.journal")
    writeFileSync(
      f,
      `${JSON.stringify({ op: "scenario", args: { id: "busy" } })}\n`
    )
    process.env.SIM_CONTROL_JOURNAL = f
    const { page, calls } = fakePage()
    await simGoto(page, "/settings")
    expect(calls.map((c) => c[0])).toEqual(["goto", "ready", "op"])
    expect(calls[2]).toEqual(["op", "scenario", { id: "busy" }])
  })
})

describe("the start scenario reaches every page", () => {
  test("withScenario adds ?scenario= and keeps flags such as ?demo", () => {
    expect(withScenario("http://127.0.0.1:3011/", "busy")).toBe(
      "http://127.0.0.1:3011/?scenario=busy"
    )
    expect(withScenario("http://127.0.0.1:3011/?demo", "busy")).toBe(
      "http://127.0.0.1:3011/?demo&scenario=busy"
    )
    // A route that names its own scenario keeps it; no scenario, no change.
    expect(withScenario("http://127.0.0.1:3011/?scenario=a", "busy")).toBe(
      "http://127.0.0.1:3011/?scenario=a"
    )
    expect(withScenario("http://127.0.0.1:3011/x", undefined)).toBe(
      "http://127.0.0.1:3011/x"
    )
    expect(simPage("/invoices/42", "http://127.0.0.1:4000", "overdue")).toBe(
      "http://127.0.0.1:4000/invoices/42?scenario=overdue"
    )
  })

  test("record passes --scenario to record.ts as SIM_SCENARIO", () => {
    const dir = tmp()
    writeFileSync(
      join(dir, "video.json"),
      JSON.stringify({ output: "a.mp4", scenes: [] })
    )
    const bad = Bun.spawnSync(
      [BIN, "record", dir, "--scenario", "../x", "--json"],
      { stdout: "pipe", stderr: "pipe" }
    )
    expect(bad.exitCode).toBe(2)
    expect(bad.stdout.toString()).toContain("--scenario must be")
    const cli = readFileSync(resolve(import.meta.dir, "cli.ts"), "utf8")
    expect(cli).toContain('SIM_SCENARIO: a.values["--scenario"]')
    const lib = readFileSync(resolve(import.meta.dir, "record-lib.ts"), "utf8")
    expect(lib).toContain("await page.goto(simPage(route))")
  })
})

describe("the recorded address bar follows navigation", () => {
  function navPage(start: string) {
    const listeners = new Map<string, (f: unknown) => void>()
    const main = { url: () => current }
    let current = start
    const page = {
      url: () => current,
      mainFrame: () => main,
      on: (ev: string, fn: (f: unknown) => void) => listeners.set(ev, fn),
      off: (ev: string) => listeners.delete(ev),
    }
    const navigate = (url: string, frame: unknown = main) => {
      current = url
      listeners.get("framenavigated")?.(frame)
    }
    return { page, navigate, listeners }
  }

  test("a click that changes route emits a url event with the new address", () => {
    const { page, navigate } = navPage("http://127.0.0.1:4000/invoices")
    const s = new Scene(tmp(), "a", page as never)
    s.followAddressBar()
    navigate("http://127.0.0.1:4000/invoices?sort=due")
    navigate("http://127.0.0.1:4000/invoices/42")
    navigate("about:blank", {})
    expect(s.events.map((e) => [e.type, e.data])).toEqual([
      ["url", addressFor("/invoices/42", "http://127.0.0.1:4000")],
    ])
    expect(s.events[0].data).toBe("127.0.0.1:4000/invoices/42")
  })

  test("an explicit goto emits only its own address", async () => {
    const { page, navigate } = navPage("http://127.0.0.1:4000/")
    const fake = Object.assign(page, {
      goto: async (url: string) => navigate(url),
      waitForFunction: async () => {},
      evaluate: async () => ({ ok: true }),
    })
    const s = new Scene(tmp(), "b", fake as never)
    s.followAddressBar()
    await s.goto("/settings", "app.example.test/settings")
    expect(s.events.map((e) => e.data)).toEqual(["app.example.test/settings"])
  })
})

test("sim open closes Chromium when session setup fails", async () => {
  let closed = 0
  const launch = simLauncher.launch
  simLauncher.launch = async () =>
    ({
      newContext: async () => {
        throw new Error("context failed")
      },
      close: async () => {
        closed++
      },
    }) as never
  try {
    await expect(open("http://127.0.0.1:1")).rejects.toThrow("context failed")
    expect(closed).toBe(1)
  } finally {
    simLauncher.launch = launch
  }
})

describe("inspect frame extraction", () => {
  test("rejects an extraction that exits 0 without writing a PNG", () => {
    const work = tmp()
    const mp4 = join(work, "cut.mp4")
    writeFileSync(mp4, "not really an mp4")
    mkdirSync(join(work, "build"), { recursive: true })
    writeFileSync(join(work, "build/result.json"), JSON.stringify({ mp4 }))
    const real = { ...inspectTools }
    const runs: string[][] = []
    inspectTools.ffprobeDuration = () => 10
    inspectTools.ffmpeg = (args: string[]) => {
      runs.push(args)
      // Writes the first frame only; the second "succeeds" with no output.
      if (runs.length === 1) writeFileSync(args[args.length - 1], "png")
    }
    try {
      let error: unknown
      try {
        inspect({
          work,
          manifest: {},
          at: "1,2",
          out: join(work, "s.jpg"),
          maxBytes: 1 << 20,
        })
      } catch (e) {
        error = e
      }
      expect(error).toBeInstanceOf(InspectError)
      expect((error as InspectError).code).toBe("result_missing")
      expect((error as Error).message).toContain("t=2s")
      // It stopped before tiling a sheet with a missing cell.
      expect(runs.length).toBe(2)
    } finally {
      Object.assign(inspectTools, real)
    }
  })
})

describe("inspect --at scenes", () => {
  test("rejects a timeline longer than the frame limit", () => {
    const work = tmp()
    const rows = Array.from({ length: 25 }, (_, i) => ({
      scene: `s${i}`,
      start: i,
      dur: 1,
    }))
    mkdirSync(join(work, "build"), { recursive: true })
    writeFileSync(join(work, "build/timeline.json"), JSON.stringify(rows))
    expect(() => framesFor("scenes", work, 30)).toThrow("at most 24 scenes")
  })
})

describe("record", () => {
  const project = () => {
    const dir = tmp()
    writeFileSync(join(dir, "record.ts"), "// hand-written\n")
    writeFileSync(
      join(dir, "video.json"),
      JSON.stringify({
        output: "Demo.mp4",
        vo: { a: "A." },
        scenes: [{ name: "intro" }, { name: "outro" }],
      })
    )
    return dir
  }
  const run = (dir: string, ...extra: string[]) => {
    const r = Bun.spawnSync([BIN, "record", dir, ...extra, "--json"], {
      stdout: "pipe",
      stderr: "pipe",
      env: {
        ...process.env,
        PLAYWRIGHT_BROWSERS_PATH: join(dir, "no-browsers"),
      },
    })
    return { code: r.exitCode, out: JSON.parse(r.stdout.toString().trim()) }
  }

  test("rejects an unknown scene name before recording", () => {
    const r = run(project(), "--scenes", "intro, nope")
    expect(r.code).toBe(2)
    expect(r.out.error.code).toBe("usage")
    expect(r.out.error.message).toContain("no scene named nope")
  })

  test("trims scene names, then reports missing Chromium as a dependency", () => {
    const dir = project()
    const r = run(dir, "--scenes", "intro, outro")
    expect(r.out.error.code).toBe("video_dependency_missing")
    expect(r.out.error.message).toContain("playwright install chromium")
    expect(existsSync(join(dir, "rec"))).toBe(false)
  })
})

describe("manifest media paths stay in the project", () => {
  const base = {
    output: "Demo.mp4",
    vo: { s1: "Line." },
    scenes: [{ name: "s1", vo: "s1" }],
  }

  test("validateManifest refuses music, stems, sfx kit and logo paths outside", () => {
    const errors = validateManifest({
      ...base,
      intro: "../intro.mp4",
      music: { stems: { drums: "/etc/drums.wav", keys: { file: "../k.wav" } } },
      sfx: { kit: "../../kit" },
    })
    expect(errors).toEqual([
      "/intro must be a relative path inside the project",
      "/music/stems/drums must be a relative path inside the project",
      "/music/stems/keys must be a relative path inside the project",
      "/sfx/kit must be a relative path inside the project",
    ])
    expect(
      validateManifest({ ...base, music: { file: "../m.wav" } })
    ).toContain("/music/file must be a relative path inside the project")
    expect(
      validateManifest({
        ...base,
        intro: "assets/intro.mp4",
        music: { file: "music/track.wav" },
        sfx: { kit: "sfx/" },
      })
    ).toEqual([])
  })

  const confined = (dir: string, manifest: object) => {
    writeFileSync(join(dir, "video.json"), JSON.stringify(manifest))
    const r = Bun.spawnSync(
      [BIN, "build", dir, "--work", join(dir, "work"), "--json"],
      {
        stdout: "pipe",
        stderr: "pipe",
        env: { ...process.env, VIDEO_ENGINE_CONFINE: "1" },
      }
    )
    return { code: r.exitCode, out: JSON.parse(r.stdout.toString().trim()) }
  }

  const patch = (dir: string, ops: object[]) => {
    writeFileSync(join(dir, "patch.json"), JSON.stringify(ops))
    const r = Bun.spawnSync(
      [
        BIN,
        "manifest-patch",
        dir,
        "--patch",
        join(dir, "patch.json"),
        "--json",
      ],
      {
        stdout: "pipe",
        stderr: "pipe",
        env: { ...process.env, VIDEO_ENGINE_CONFINE: "1" },
      }
    )
    return JSON.parse(r.stdout.toString().trim())
  }

  test("manifest-patch under VIDEO_ENGINE_CONFINE refuses a symlinked escape", () => {
    const dir = tmp()
    const outside = tmp()
    writeFileSync(join(outside, "track.wav"), "")
    symlinkSync(outside, join(dir, "music"))
    const before = JSON.stringify(base)
    writeFileSync(join(dir, "video.json"), before)
    const out = patch(dir, [
      { op: "add", path: "/music", value: { file: "music/track.wav" } },
    ])
    expect(out.result.ok).toBe(false)
    expect(out.result.errors).toContain(
      "/music/file resolves outside the project"
    )
    expect(readFileSync(join(dir, "video.json"), "utf8")).toBe(before)
  })

  test("manifest-patch under VIDEO_ENGINE_CONFINE refuses absolute and escaping paths", () => {
    const dir = tmp()
    const before = JSON.stringify(base)
    writeFileSync(join(dir, "video.json"), before)
    for (const [path, value] of [
      ["/output", "../../escape.mp4"],
      ["/intro", "/etc/intro.mp4"],
      ["/sfx", { kit: "../kit" }],
    ] as const) {
      const out = patch(dir, [{ op: "add", path, value }])
      expect(out.result.ok).toBe(false)
    }
    expect(readFileSync(join(dir, "video.json"), "utf8")).toBe(before)
    // A path inside the project still patches.
    mkdirSync(join(dir, "music"))
    writeFileSync(join(dir, "music", "track.wav"), "")
    const ok = patch(dir, [
      { op: "add", path: "/music", value: { file: "music/track.wav" } },
    ])
    expect(ok.result).toEqual({ ok: true, errors: [] })
  })

  test("VIDEO_ENGINE_CONFINE refuses a scene route that leaves the app", () => {
    const r = confined(tmp(), {
      ...base,
      scenes: [{ name: "s1", route: "//evil.example/" }],
    })
    expect(r.code).toBe(2)
    expect(r.out.error.message).toContain(
      "/scenes/0/route must be an app path starting with /"
    )
  })

  test("VIDEO_ENGINE_CONFINE refuses a simRoute that leaves the app", () => {
    const r = confined(tmp(), { ...base, simRoute: "//evil.example/" })
    expect(r.code).toBe(2)
    expect(r.out.error.message).toContain(
      "/simRoute must be an app path starting with /"
    )
  })

  test("VIDEO_ENGINE_CONFINE refuses an output with folders", () => {
    const r = confined(tmp(), { ...base, output: "../../escape.mp4" })
    expect(r.code).toBe(2)
    expect(r.out.error.message).toContain("/output must be a file name")
  })

  test("VIDEO_ENGINE_CONFINE refuses a simRoute that leaves the app", () => {
    const r = confined(tmp(), { ...base, simRoute: "//evil.example/" })
    expect(r.code).toBe(2)
    expect(r.out.error.message).toContain(
      "/simRoute must be an app path starting with /"
    )
  })

  test("VIDEO_ENGINE_CONFINE refuses a symlinked asset that leaves the project", () => {
    const dir = tmp()
    const outside = tmp()
    writeFileSync(join(outside, "track.wav"), "")
    symlinkSync(outside, join(dir, "music"))
    const r = confined(dir, { ...base, music: { file: "music/track.wav" } })
    expect(r.code).toBe(2)
    expect(r.out.error.message).toContain(
      "/music/file resolves outside the project"
    )
  })
})

describe("make.sh", () => {
  const MAKE = resolve(import.meta.dir, "../make.sh")
  const workDirFor = (project: string) => {
    const stub = join(tmp(), "ve")
    writeFileSync(stub, '#!/bin/sh\n[ "$1" = tts ] && echo "$4"\nexit 0\n', {
      mode: 0o755,
    })
    const r = Bun.spawnSync(["bash", MAKE, project], {
      env: { ...process.env, VIDEO_ENGINE_BIN: stub },
    })
    expect(r.exitCode).toBe(0)
    return r.stdout.toString().trim()
  }

  test("projects with the same basename get distinct default work dirs", () => {
    const a = join(tmp(), "checkout-demo")
    const b = join(tmp(), "checkout-demo")
    mkdirSync(a, { recursive: true })
    mkdirSync(b, { recursive: true })
    const wa = workDirFor(a)
    const wb = workDirFor(b)
    try {
      expect(wa).not.toBe(wb)
      expect(wa).toContain("/.tmp/demo-video/checkout-demo-")
      // The same project keeps its work dir across runs.
      expect(workDirFor(a)).toBe(wa)
    } finally {
      rmSync(wa, { recursive: true, force: true })
      rmSync(wb, { recursive: true, force: true })
    }
  })
})

// ---- hardening batch 2 (DITTO-3594) -----------------------------------------

describe("readSimJournal tail diagnostics", () => {
  test("a malformed tail is skipped but reported on stderr", () => {
    const f = join(tmp(), "sim.journal")
    writeFileSync(f, `{"oops`)
    const logged: string[] = []
    const error = console.error
    console.error = (...args: unknown[]) => logged.push(args.join(" "))
    try {
      expect(readSimJournal(f)).toEqual([])
    } finally {
      console.error = error
    }
    expect(logged.length).toBe(1)
    expect(logged[0]).toContain("skipping incomplete last line 1")
    expect(logged[0]).toContain(f)
  })
})

describe("patchManifestFile media paths", () => {
  const manifestWith = (dir: string, music: string) => {
    const manifest = join(dir, "video.json")
    writeFileSync(
      manifest,
      JSON.stringify({ output: "Demo.mp4", scenes: [], music: { file: music } })
    )
    const p = join(dir, "patch.json")
    writeFileSync(
      p,
      JSON.stringify([{ op: "replace", path: "/output", value: "New.mp4" }])
    )
    return { manifest, p }
  }

  test("unconfined, an unrelated patch keeps an absolute music path valid", () => {
    const dir = tmp()
    const { manifest, p } = manifestWith(dir, "/abs/music/bed.wav")
    const before = process.env.VIDEO_ENGINE_CONFINE
    delete process.env.VIDEO_ENGINE_CONFINE
    try {
      expect(patchManifestFile(manifest, p)).toEqual({ ok: true, errors: [] })
    } finally {
      if (before !== undefined) process.env.VIDEO_ENGINE_CONFINE = before
    }
    expect(JSON.parse(readFileSync(manifest, "utf8")).output).toBe("New.mp4")
  })

  test("confined, the absolute path is still refused", () => {
    const dir = tmp()
    const { manifest, p } = manifestWith(dir, "/abs/music/bed.wav")
    const before = process.env.VIDEO_ENGINE_CONFINE
    process.env.VIDEO_ENGINE_CONFINE = "1"
    try {
      const result = patchManifestFile(manifest, p)
      expect(result.ok).toBe(false)
      expect(result.errors.join(" ")).toContain("relative path inside")
    } finally {
      if (before === undefined) delete process.env.VIDEO_ENGINE_CONFINE
      else process.env.VIDEO_ENGINE_CONFINE = before
    }
  })

  test("validateManifest is confined by default", () => {
    const m = {
      output: "Demo.mp4",
      scenes: [],
      music: { file: "/abs/bed.wav" },
    }
    expect(validateManifest(m).join(" ")).toContain("relative path inside")
    expect(validateManifest(m, { confined: false })).toEqual([])
  })
})

describe("runSimOp", () => {
  // Runs the in-page function for real against a stand-in window.
  const evalPage = {
    evaluate: async (fn: (a: unknown) => unknown, arg: unknown) => fn(arg),
  }
  const withWindow = async (
    win: Record<string, unknown>,
    run: () => Promise<unknown>
  ) => {
    const g = globalThis as { window?: unknown }
    const prev = g.window
    g.window = win
    try {
      return await run()
    } finally {
      g.window = prev
    }
  }

  test("spreads args.params into a multi-parameter __dittoSim op", async () => {
    const seen: unknown[][] = []
    const sim = {
      override: (...a: unknown[]) => void seen.push(["override", ...a]),
      emit: (...a: unknown[]) => void seen.push(["emit", ...a]),
      setFlags: (...a: unknown[]) => void seen.push(["setFlags", ...a]),
      state: () => ({ ok: 1 }),
    }
    await withWindow({ __dittoSim: sim }, async () => {
      const r = await runSimOp(evalPage as never, "override", {
        params: ["/github/status", { status: 200, body: { a: 1 } }],
      })
      expect(r).toEqual({ ok: true, api: "__dittoSim", state: { ok: 1 } })
      await runSimOp(evalPage as never, "emit", {
        params: ["chat.frame", { n: 2 }],
      })
      await runSimOp(evalPage as never, "setFlags", { gen_ui: false })
      await runSimOp(evalPage as never, "setFlags", { params: ["kept"] })
    })
    expect(seen).toEqual([
      ["override", "/github/status", { status: 200, body: { a: 1 } }],
      ["emit", "chat.frame", { n: 2 }],
      ["setFlags", { gen_ui: false }],
      ["setFlags", { params: ["kept"] }],
    ])
  })

  test("spreads args.params for the legacy __dittoSimulator alias too", async () => {
    const seen: unknown[][] = []
    const legacy = {
      setEndpointOverride: (...a: unknown[]) => void seen.push(a),
    }
    await withWindow({ __dittoSimulator: legacy }, () =>
      runSimOp(evalPage as never, "override", {
        params: ["/x", { status: 404 }],
      })
    )
    expect(seen).toEqual([["/x", { status: 404 }]])
  })
})
