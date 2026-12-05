import { describe, expect, test } from "bun:test"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

import { parseArgs, playwrightError } from "./cli"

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
})
