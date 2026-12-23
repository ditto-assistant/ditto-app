/**
 * Flag registry adapters (ditto, growthbook, launchdarkly stub), the manifest
 * `flags` / `visibility` / `lowerThird` checks, and the CLI's flag-registry
 * command and qa snapshot.
 */
import { describe, expect, test } from "bun:test"
import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

import {
  dittoRegistry,
  FlagRegistryError,
  flagsErrors,
  growthBookEntry,
  growthBookRegistry,
  launchDarklyRegistry,
  manifestFlags,
} from "./flag-registry"
import { validateManifest } from "./manifest-patch"

const BIN = resolve(import.meta.dir, "../bin/video-engine")
const tmp = () => mkdtempSync(join(tmpdir(), "video-flags-"))

// The shape of ledgerly's apps/web/flags/features.json.
const LEDGERLY = {
  features: {
    "revenue-dashboard": {
      defaultValue: false,
      rules: [
        { id: "beta-testers", condition: { betaTester: true }, force: true },
      ],
    },
    "ai-reminders": { defaultValue: true },
    "bulk-invoicing": { defaultValue: true },
  },
}

describe("growthbook", () => {
  test("reads a committed features JSON", () => {
    const dir = tmp()
    const file = join(dir, "features.json")
    writeFileSync(file, JSON.stringify(LEDGERLY))
    const snap = growthBookRegistry(
      file,
      ["revenue-dashboard", "ai-reminders", "missing"],
      () => new Date(0)
    )
    expect(snap).toEqual({
      source: "growthbook",
      fetchedAt: "1970-01-01T00:00:00.000Z",
      flags: [
        {
          key: "revenue-dashboard",
          known: true,
          enabled: false,
          rolloutPct: null,
          ga: false,
        },
        {
          key: "ai-reminders",
          known: true,
          enabled: true,
          rolloutPct: 100,
          ga: true,
        },
        {
          key: "missing",
          known: false,
          enabled: false,
          rolloutPct: 0,
          ga: false,
        },
      ],
    })
    // No keys: every feature in the file. A bare map works too.
    writeFileSync(file, JSON.stringify(LEDGERLY.features))
    expect(growthBookRegistry(file, []).flags.map((f) => f.key)).toEqual(
      Object.keys(LEDGERLY.features)
    )
  })

  test("rules decide who gets a feature", () => {
    // A partial rollout of an off-by-default feature.
    expect(
      growthBookEntry("a", {
        defaultValue: false,
        rules: [{ force: true, coverage: 0.25 }],
      })
    ).toMatchObject({
      rolloutPct: 25,
      ga: false,
    })
    // Forced on for everyone.
    expect(
      growthBookEntry("a", { defaultValue: false, rules: [{ force: true }] })
    ).toMatchObject({ rolloutPct: 100, ga: true })
    // On by default, but a segment is forced off.
    expect(
      growthBookEntry("a", {
        defaultValue: true,
        rules: [{ condition: { country: "DE" }, force: false }],
      })
    ).toMatchObject({
      enabled: true,
      ga: false,
    })
    // An experiment with an off arm.
    expect(
      growthBookEntry("a", {
        defaultValue: true,
        rules: [{ variations: [false, true] }],
      }).ga
    ).toBe(false)
    expect(
      growthBookEntry("a", {
        defaultValue: true,
        rules: [{ variations: [true, true] }],
      }).ga
    ).toBe(true)
  })

  test("a missing or broken file is a registry error", () => {
    expect(() => growthBookRegistry(join(tmp(), "nope.json"), [])).toThrow(
      FlagRegistryError
    )
  })
})

describe("ditto", () => {
  test("asks the rollout endpoint with the token, 50 keys at a time", async () => {
    const calls: { url: string; auth: string | null }[] = []
    const fetchImpl = (async (input: URL | RequestInfo, init?: RequestInit) => {
      const url = new URL(String(input))
      calls.push({
        url: url.toString(),
        auth: new Headers(init?.headers).get("authorization"),
      })
      const keys = url.searchParams.get("keys")!.split(",")
      return Response.json({
        flags: keys.map((key) =>
          key === "beta"
            ? {
                key,
                known: true,
                enabled: false,
                rolloutPct: 10,
                planGated: false,
                ga: false,
              }
            : {
                key,
                known: true,
                enabled: true,
                rolloutPct: 100,
                planGated: false,
                ga: true,
              }
        ),
      })
    }) as typeof fetch
    const keys = ["beta", ...Array.from({ length: 55 }, (_, i) => `k${i}`)]
    const snap = await dittoRegistry(keys, {
      apiBase: "https://api.example.test",
      token: "tok",
      fetchImpl,
    })
    expect(calls).toHaveLength(2)
    expect(
      calls[0].url.startsWith(
        "https://api.example.test/api/v5/features/rollout?keys=beta%2Ck0"
      )
    ).toBe(true)
    expect(calls[0].auth).toBe("Bearer tok")
    expect(snap.flags).toHaveLength(56)
    expect(snap.flags[0]).toEqual({
      key: "beta",
      known: true,
      enabled: false,
      rolloutPct: 10,
      ga: false,
    })
  })

  test("an error answer is a registry error", async () => {
    const fetchImpl = (async () =>
      new Response("no", { status: 403 })) as unknown as typeof fetch
    await expect(
      dittoRegistry(["a"], {
        apiBase: "https://api.example.test",
        token: "t",
        fetchImpl,
      })
    ).rejects.toThrow("HTTP 403")
  })
})

test("launchdarkly is an interface stub", async () => {
  await expect(
    launchDarklyRegistry(["a"], { project: "p", environment: "production" })
  ).rejects.toThrow("needs a read-only API key")
})

describe("manifest flags", () => {
  test("normalizes the array shorthand and the object form", () => {
    expect(manifestFlags({})).toMatchObject({
      declared: false,
      used: [],
      registry: { source: "ditto" },
    })
    expect(manifestFlags({ flags: ["a", "a", "b"] })).toMatchObject({
      declared: true,
      used: ["a", "b"],
    })
    expect(
      manifestFlags({
        flags: {
          used: ["a"],
          registry: {
            source: "growthbook",
            file: "apps/web/flags/features.json",
          },
          overrides: [{ key: "a", reason: "Launch day" }, { key: "b" }],
        },
      })
    ).toEqual({
      declared: true,
      used: ["a"],
      registry: { source: "growthbook", file: "apps/web/flags/features.json" },
      overrides: [{ key: "a", reason: "Launch day" }],
    })
  })

  test("validation", () => {
    expect(flagsErrors(undefined)).toEqual([])
    expect(flagsErrors(["ok_key", ""])).toEqual(["/flags/1 must be a flag key"])
    expect(
      flagsErrors({ used: ["a"], registry: { source: "statsig" } })[0]
    ).toContain("/flags/registry/source")
    expect(
      flagsErrors({ registry: { source: "growthbook", file: "../x.json" } })
    ).toEqual([
      "/flags/registry/file must be a relative path inside the repository",
    ])
    expect(flagsErrors({ overrides: [{ key: "a", reason: "" }] })).toEqual([
      "/flags/overrides/0/reason must explain the override",
    ])
    const base = { output: "X.mp4", scenes: [{ name: "s1" }] }
    expect(
      validateManifest({ ...base, visibility: "public", flags: ["a"] })
    ).toEqual([])
    expect(validateManifest({ ...base, visibility: "everyone" })).toEqual([
      "/visibility must be one of private, library, public",
    ])
    expect(
      validateManifest({
        ...base,
        scenes: [{ name: "s1", lowerThird: { text: "Beta", flags: ["a"] } }],
      })
    ).toEqual([])
    expect(
      validateManifest({
        ...base,
        scenes: [{ name: "s1", lowerThird: { text: "", color: "red" } }],
      })
    ).toEqual([
      "/scenes/0/lowerThird/text must be 1 to 40 characters",
      "/scenes/0/lowerThird/color is not a lowerThird field",
    ])
  })
})

function cli(args: string[], env: Record<string, string> = {}) {
  const r = spawnSync(BIN, [...args, "--json"], {
    env: { ...process.env, DITTO_TOKEN: "", ...env },
  })
  return JSON.parse(r.stdout.toString().trim().split("\n").at(-1)!)
}

describe("CLI flag-registry", () => {
  test("growthbook from the manifest's repository file", () => {
    const repo = tmp()
    mkdirSync(join(repo, ".git"))
    mkdirSync(join(repo, "apps/web/flags"), { recursive: true })
    writeFileSync(
      join(repo, "apps/web/flags/features.json"),
      JSON.stringify(LEDGERLY)
    )
    const project = join(repo, ".ditto/videos/demo")
    mkdirSync(project, { recursive: true })
    writeFileSync(
      join(project, "video.json"),
      JSON.stringify({
        output: "Demo.mp4",
        scenes: [{ name: "s1" }],
        flags: {
          used: ["revenue-dashboard"],
          registry: {
            source: "growthbook",
            file: "apps/web/flags/features.json",
          },
        },
      })
    )
    const out = join(repo, "snap.json")
    const r = cli(["flag-registry", project, "--out", out])
    expect(r).toMatchObject({
      ok: true,
      result: { source: "growthbook", flags: 1 },
    })
    expect(JSON.parse(readFileSync(out, "utf8")).flags[0]).toMatchObject({
      key: "revenue-dashboard",
      ga: false,
    })
  })

  test("ditto without a token is a clear error", () => {
    const dir = tmp()
    writeFileSync(
      join(dir, "video.json"),
      JSON.stringify({ output: "D.mp4", scenes: [], flags: ["a"] })
    )
    const r = cli(["flag-registry", dir, "--out", join(dir, "s.json")])
    expect(r).toMatchObject({
      ok: false,
      error: { code: "flag_registry_unavailable" },
    })
    expect(r.error.message).toContain("DITTO_TOKEN")
  })
})
