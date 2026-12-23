import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { describe, expect, it, vi } from "vitest"
import { createFlagStore } from "./flags"
import { type NextConfigLike, withSimRuntime } from "./next"
import { parseSeams, simulatorAliases } from "./seams"
import { exactViteAlias, simRuntime } from "./vite"

const SEAMS = [
  { find: "@/api/client", replacement: "sim/client.ts" },
  { find: "^@/auth$", replacement: "sim/auth.ts", regex: true },
]

describe("seams", () => {
  it("parses seams.json arrays and { seams, noop } objects", () => {
    const parsed = parseSeams(SEAMS)
    expect(parsed.seams[0]).toEqual(SEAMS[0])
    expect(parsed.seams[1].find).toEqual(/^@\/auth$/)
    expect(
      parseSeams({ noop: [{ find: "sim/entry", replacement: "noop.ts" }] })
    ).toEqual({
      seams: [],
      noop: [{ find: "sim/entry", replacement: "noop.ts" }],
    })
    expect(() => parseSeams([{ find: 1 }])).toThrow(/seam #0/)
  })

  it("applies seams only in simulator mode and noop only outside it", () => {
    const config = {
      seams: [{ find: "a", replacement: "a-sim" }],
      noop: [{ find: "entry", replacement: "entry-noop" }],
    }
    expect(simulatorAliases(true, config)).toEqual(config.seams)
    expect(simulatorAliases(false, config, (p) => `/root/${p}`)).toEqual([
      { find: "entry", replacement: "/root/entry-noop" },
    ])
  })
})

describe("vite plugin", () => {
  const root = mkdtempSync(join(tmpdir(), "sim-runtime-"))
  writeFileSync(join(root, "seams.json"), JSON.stringify(SEAMS))
  const noop = [{ find: "sim/entry", replacement: "sim/noop.ts" }]

  it("prepends resolved seam aliases in simulator mode", () => {
    const plugin = simRuntime({
      seams: "seams.json",
      noop,
      root,
      enabled: true,
    })
    const out = plugin.config({}, { mode: "simulator", command: "build" })
    expect(out.resolve.alias).toEqual([
      { find: /^@\/api\/client$/, replacement: resolve(root, "sim/client.ts") },
      { find: /^@\/auth$/, replacement: resolve(root, "sim/auth.ts") },
    ])
    expect(out.define["import.meta.env.VITE_DITTO_SIM"]).toBe('"true"')
  })

  it("applies only the noop aliases in production", () => {
    const plugin = simRuntime({ seams: "seams.json", noop, root })
    const out = plugin.config(
      { root },
      { mode: "production", command: "build" }
    )
    expect(out.resolve.alias).toEqual([
      { find: /^sim\/entry$/, replacement: resolve(root, "sim/noop.ts") },
    ])
  })
})

describe("next helper", () => {
  const root = "/repo"
  const seams = [
    { find: "@/api/client", replacement: "sim/client.ts" },
    { find: /^@\/auth$/, replacement: "/repo/sim/auth.ts" },
  ]

  it("adds Turbopack and webpack aliases in simulator mode", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    class Replace {
      constructor(
        readonly pattern: RegExp,
        readonly replacement: string
      ) {}
    }
    const userWebpack = vi.fn<NonNullable<NextConfigLike["webpack"]>>(
      (config) => config
    )
    const base: NextConfigLike = { reactStrictMode: true, webpack: userWebpack }
    const config = withSimRuntime(base, { seams, root, enabled: true })
    expect(config.reactStrictMode).toBe(true)
    expect(config.env?.NEXT_PUBLIC_DITTO_SIM).toBe("true")
    expect(config.turbopack?.resolveAlias).toEqual({
      "@/api/client": "./sim/client.ts",
    })
    const out = config.webpack!(
      { resolve: { alias: { existing: "/x" } } },
      { webpack: { NormalModuleReplacementPlugin: Replace } }
    )
    expect(userWebpack).toHaveBeenCalledOnce()
    expect(out.resolve?.alias).toEqual({
      "@/api/client$": "/repo/sim/client.ts",
      existing: "/x",
    })
    expect(out.plugins).toEqual([new Replace(/^@\/auth$/, "/repo/sim/auth.ts")])
  })

  it("applies only noop seams outside simulator mode", () => {
    const config = withSimRuntime({} as NextConfigLike, {
      seams,
      noop: [{ find: "@/sim/entry", replacement: "sim/noop.ts" }],
      root,
      enabled: false,
    })
    expect(config.env?.NEXT_PUBLIC_DITTO_SIM).toBe("")
    expect(config.turbopack?.resolveAlias).toEqual({
      "@/sim/entry": "./sim/noop.ts",
    })
  })
})

describe("flag store", () => {
  it("persists across stores sharing a key and resets", () => {
    const a = createFlagStore({ storageKey: "shared" })
    a.set({ beta: false })
    const b = createFlagStore({ storageKey: "shared" })
    expect(b.isOn("beta")).toBe(false)
    expect(b.isOn("other")).toBe(true)
    b.reset()
    expect(createFlagStore({ storageKey: "shared" }).overrides()).toEqual({})
  })
})

describe("review fixes", () => {
  it("strips the stateful g/y flags from seams.json RegExps", () => {
    const { seams } = parseSeams([
      { find: "^@/auth$", replacement: "x.ts", regex: true, flags: "gi" },
    ])
    const find = seams[0].find as RegExp
    expect(find.flags).toBe("i")
    // A global RegExp would alternate true/false through lastIndex.
    for (let i = 0; i < 4; i++) expect(find.test("@/auth")).toBe(true)
  })

  it("makes Vite string seams match only the exact specifier", () => {
    const { find } = exactViteAlias({
      find: "@/api/client.v2",
      replacement: "/sim/client.ts",
    }) as { find: RegExp }
    expect(find.test("@/api/client.v2")).toBe(true)
    expect(find.test("@/api/client.v2/forms")).toBe(false)
    expect(find.test("@/api/clientXv2")).toBe(false)
    const regex = { find: /^a$/, replacement: "/b" }
    expect(exactViteAlias(regex)).toBe(regex)
  })

  it("keeps Turbopack seam keys bare (already exact; `$` would be literal)", () => {
    const config = withSimRuntime({} as NextConfigLike, {
      seams: [{ find: "@/lib/firebase", replacement: "sim/firebase.ts" }],
      root: "/repo",
      enabled: true,
    })
    expect(config.turbopack?.resolveAlias).toEqual({
      "@/lib/firebase": "./sim/firebase.ts",
    })
  })

  it("drops persisted flag overrides that are not in the registry", () => {
    createFlagStore({ storageKey: "reg" }).set({ beta: false, removed: false })
    const store = createFlagStore({ storageKey: "reg", registry: ["beta"] })
    expect(store.overrides()).toEqual({ beta: false })
    expect(store.isOn("removed")).toBe(true)
    // Without a registry every stored boolean is still kept.
    expect(createFlagStore({ storageKey: "reg" }).overrides()).toEqual({
      beta: false,
      removed: false,
    })
  })

  it("keeps a seam when a user webpack alias collides with its exact key", () => {
    const config = withSimRuntime({} as NextConfigLike, {
      seams: [{ find: "@/lib/firebase", replacement: "sim/firebase.ts" }],
      root: "/repo",
      enabled: true,
    })
    const out = config.webpack!(
      {
        resolve: {
          alias: { "@/lib/firebase$": "/repo/src/lib/firebase.ts", "@": "/x" },
        },
      },
      {}
    )
    expect(out.resolve?.alias).toEqual({
      "@/lib/firebase$": "/repo/sim/firebase.ts",
      "@": "/x",
    })
    // Seams stay first, ahead of any user prefix alias.
    expect(Object.keys(out.resolve?.alias ?? {})[0]).toBe("@/lib/firebase$")
  })
})
