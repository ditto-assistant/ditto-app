import { describe, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

import { UnsafeTargetError } from "./atomic-write"
import {
  EngineError,
  formatVoices,
  parseArgs,
  playwrightError,
  simFailure,
} from "./cli"
import { SimError } from "./sim"

const BIN = resolve(import.meta.dir, "../bin/video-engine")

function cli(...args: string[]) {
  const r = Bun.spawnSync([BIN, ...args], { stdout: "pipe", stderr: "pipe" })
  return {
    code: r.exitCode,
    stdout: r.stdout.toString(),
    stderr: r.stderr.toString(),
  }
}

describe("parseArgs", () => {
  test("defaults the manifest and work dir to the project dir", () => {
    const a = parseArgs(["build", "/p/demo", "--audio-only", "--json"])
    expect(a).toMatchObject({
      command: "build",
      project: "/p/demo",
      manifest: "/p/demo/video.json",
      work: "/p/demo",
      json: true,
      flags: ["--audio-only"],
    })
  })

  test("resolves a relative manifest against the project dir", () => {
    const a = parseArgs([
      "tts",
      "/p/demo",
      "--manifest",
      "video.v2.json",
      "--work",
      "/w",
      "--key-file",
      "/k",
      "--cache-only",
    ])
    expect(a.manifest).toBe("/p/demo/video.v2.json")
    expect(a.work).toBe("/w")
    expect(a.values).toEqual({ "--key-file": "/k" })
    expect(a.flags).toEqual(["--cache-only"])
  })

  test("rejects flags another command owns, and bad usage", () => {
    expect(() => parseArgs(["tts", "/p", "--audio-only"])).toThrow(
      "tts does not take --audio-only"
    )
    expect(() => parseArgs(["render", "/p"])).toThrow("unknown command")
    expect(() => parseArgs(["qa"])).toThrow("one <project-dir>")
    expect(() =>
      parseArgs(["tts", "/p", "--no-cache", "--cache-only"])
    ).toThrow("conflict")
  })

  test("never consumes another option as a value", () => {
    expect(() => parseArgs(["tts", "/p/demo", "--key-file", "--json"])).toThrow(
      "--key-file needs a value"
    )
    expect(() => parseArgs(["qa", "/p/demo", "--manifest"])).toThrow(
      "--manifest needs a value"
    )
  })

  test("parses standalone captions SRT command with optional --out", () => {
    const a = parseArgs([
      "captions",
      "/p/demo",
      "--work",
      "/w",
      "--out",
      "/w/out/demo.srt",
      "--json",
    ])
    expect(a).toMatchObject({
      command: "captions",
      project: "/p/demo",
      work: "/w",
      json: true,
      values: { "--out": "/w/out/demo.srt" },
    })
  })
})

describe("--json", () => {
  test("a malformed manifest is a usage error", () => {
    const dir = mkdtempSync(join(tmpdir(), "video-engine-"))
    writeFileSync(join(dir, "video.json"), "{not json")
    const r = cli("qa", dir, "--json")
    expect(r.code).toBe(2)
    const out = JSON.parse(r.stdout.trim())
    expect(out.ok).toBe(false)
    expect(out.error.code).toBe("usage")
    expect(out.error.message).toContain("is not valid JSON")
  })

  test("a failure is one JSON line on stdout with a code", () => {
    const dir = mkdtempSync(join(tmpdir(), "video-engine-"))
    const r = cli("qa", dir, "--json")
    expect(r.code).toBe(2)
    const lines = r.stdout.trim().split("\n")
    expect(lines).toHaveLength(1)
    const out = JSON.parse(lines[0])
    expect(out).toMatchObject({
      ok: false,
      command: "qa",
      error: { code: "usage", exitCode: 2 },
    })
    expect(out.error.message).toContain("no manifest")
  })

  test("a step's own output goes to stderr, the result to stdout", () => {
    const dir = mkdtempSync(join(tmpdir(), "video-engine-"))
    writeFileSync(join(dir, "video.json"), JSON.stringify({ output: "X.mp4" }))
    const r = cli("qa", dir, "--json")
    expect(r.code).toBe(2)
    const out = JSON.parse(r.stdout.trim())
    expect(out).toMatchObject({
      ok: false,
      error: { code: "step_failed", exitCode: 2 },
    })
    expect(r.stderr).toContain("qa: no cut at")
  })

  test("--version prints the package version", () => {
    expect(cli("--version").stdout.trim()).toMatch(/^\d+\.\d+\.\d+$/)
  })
})

describe("voices", () => {
  test("takes no project dir and checks its options", () => {
    expect(
      parseArgs(["voices", "--provider", "google", "--language", "en-US"])
    ).toMatchObject({
      command: "voices",
      values: { "--provider": "google", "--language": "en-US" },
    })
    expect(() => parseArgs(["voices", "/p"])).toThrow("takes no <project-dir>")
    expect(() => parseArgs(["voices", "--provider", "Bad Id"])).toThrow(
      "--provider must be a provider id"
    )
    expect(() => parseArgs(["voices", "--language", "en_US;"])).toThrow(
      "--language must be a BCP-47 code"
    )
    expect(() => parseArgs(["voices", "--no-cache"])).toThrow(
      "voices does not take --no-cache"
    )
  })

  test("--json lists every provider in one envelope without keys", () => {
    const r = Bun.spawnSync([BIN, "voices", "--json"], {
      stdout: "pipe",
      stderr: "pipe",
      env: {
        PATH: process.env.PATH ?? "",
        HOME: process.env.HOME ?? "",
      },
    })
    const lines = r.stdout.toString().trim().split("\n")
    expect(lines).toHaveLength(1)
    const env = JSON.parse(lines[0])
    expect(r.exitCode).toBe(0)
    expect(env).toMatchObject({ ok: true, command: "voices" })
    expect(env).not.toHaveProperty("project")
    const ids = env.result.providers.map((p: { id: string }) => p.id)
    expect(ids).toEqual(["elevenlabs", "ditto", "google", "kokoro"])
    const google = env.result.providers[2]
    expect(google).toMatchObject({ where: "byok", available: false })
    expect(google.error).toContain("GOOGLE_TTS_ACCESS_TOKEN")
    expect(env.result.providers[1].models).toContain("eleven_flash_v2_5")
  })

  test("a single unavailable provider fails with voices_unavailable", () => {
    const r = Bun.spawnSync([BIN, "voices", "--provider", "google", "--json"], {
      stdout: "pipe",
      stderr: "pipe",
      env: {
        PATH: process.env.PATH ?? "",
        HOME: process.env.HOME ?? "",
      },
    })
    expect(r.exitCode).toBe(2)
    expect(JSON.parse(r.stdout.toString())).toMatchObject({
      ok: false,
      error: { code: "voices_unavailable", exitCode: 2 },
    })
  })

  test("formats one block per provider", () => {
    expect(
      formatVoices({
        providers: [
          {
            id: "kokoro",
            name: "Kokoro",
            where: "local",
            available: true,
            voices: [{ id: "af_heart", name: "Heart" }],
          },
          {
            id: "google",
            name: "Google Cloud TTS",
            where: "byok",
            available: false,
            voices: [],
            error: "needs a token",
          },
        ],
      })
    ).toBe(
      "kokoro (Kokoro, local): 1 voice(s)\n  af_heart  Heart\n\ngoogle (Google Cloud TTS, byok): needs a token"
    )
  })
})

describe("playwrightError", () => {
  test("a missing playwright package is a dependency error", () => {
    const e = Object.assign(
      new Error("Cannot find package 'playwright' imported from sim.ts"),
      { code: "ERR_MODULE_NOT_FOUND" }
    )
    expect(() => playwrightError(e)).toThrow(
      "playwright package is not installed"
    )
    try {
      playwrightError(e)
    } catch (err) {
      expect((err as { code?: string }).code).toBe("video_dependency_missing")
    }
  })
  test("a missing browser is still a dependency error", () => {
    expect(() =>
      playwrightError(new Error("Executable doesn't exist at /x"))
    ).toThrow("Playwright Chromium is not installed")
  })
  test("other failures pass through", () => {
    expect(() => playwrightError(new Error("boom"))).toThrow("boom")
  })
  test("ERR_MODULE_NOT_FOUND maps only when it names playwright", () => {
    const missing = (message: string) =>
      Object.assign(new Error(message), { code: "ERR_MODULE_NOT_FOUND" })
    for (const message of [
      "Cannot find module '/x/node_modules/playwright-core/lib/index.mjs' imported from /x/sim.ts",
      "Cannot find module '/x/node_modules/playwright/index.mjs'",
    ]) {
      expect(() => playwrightError(missing(message))).toThrow(
        "playwright package is not installed"
      )
    }
    // Another missing module stays itself, not a playwright install hint.
    expect(() =>
      playwrightError(missing("Cannot find module './record-lib' from sim.ts"))
    ).toThrow("Cannot find module './record-lib'")
    expect(() =>
      playwrightError(
        missing("Cannot find module '/x/playwright-helpers/util.ts'")
      )
    ).toThrow("playwright-helpers")
  })
  test("a project path containing playwright is not the missing specifier", () => {
    const missing = (message: string, specifier?: string) =>
      Object.assign(new Error(message), {
        code: "ERR_MODULE_NOT_FOUND",
        ...(specifier ? { specifier } : {}),
      })
    for (const message of [
      "Cannot find module './record-lib' imported from /work/playwright/engine/sim.ts",
      "Cannot find module '/work/playwright/engine/record-lib.ts' imported from /work/playwright/engine/sim.ts",
      "Cannot find package 'zod' imported from /home/u/playwright-core/x.ts",
    ]) {
      expect(() => playwrightError(missing(message))).toThrow(message)
    }
    expect(() =>
      playwrightError(
        missing(
          "Cannot find module './x' from '/work/playwright/sim.ts'",
          "./x"
        )
      )
    ).toThrow("Cannot find module './x'")
    expect(() =>
      playwrightError(missing("Cannot find module 'playwright'", "playwright"))
    ).toThrow("playwright package is not installed")
    expect(() =>
      playwrightError(
        missing(
          "Cannot find package 'playwright-core' imported from /work/playwright/sim.ts"
        )
      )
    ).toThrow("playwright package is not installed")
  })
})

describe("simFailure", () => {
  const code = (e: unknown) => {
    try {
      simFailure(e, SimError)
    } catch (err) {
      return err
    }
  }
  test("an unsafe snapshot --out is a usage error", () => {
    const err = code(
      new UnsafeTargetError("/x/shot.jpg exists and is not a regular file")
    ) as EngineError
    expect(err).toBeInstanceOf(EngineError)
    expect(err.code).toBe("usage")
    expect(err.exitCode).toBe(2)
  })
  test("a SimError keeps its code", () => {
    const err = code(new SimError("sim_not_ready", "no sim", 3)) as EngineError
    expect([err.code, err.exitCode]).toEqual(["sim_not_ready", 3])
  })
})

describe("package dependencies", () => {
  test("declares playwright, the package the sim and record commands import", () => {
    const read = (p: string) => JSON.parse(readFileSync(p, "utf8"))
    const pkg = read(resolve(import.meta.dir, "../package.json"))
    const root = read(resolve(import.meta.dir, "../../../package.json"))
    const range =
      pkg.dependencies?.playwright ?? pkg.peerDependencies?.playwright
    expect(typeof range).toBe("string")
    // The workspace resolves one copy: keep the range in step with the app's.
    const rootRange =
      root.dependencies?.playwright ?? root.devDependencies?.playwright
    expect(range).toBe(rootRange)
  })
})
