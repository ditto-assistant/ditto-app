/**
 * The Desktop-facing commands: scene-compile, manifest-patch, sim-snapshot,
 * sim-control and inspect, through the real CLI where it matters. The
 * browser and ffmpeg tests run against a tiny local simulator and a generated
 * test clip, and skip only when Playwright Chromium or ffmpeg is absent.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { spawnSync } from "node:child_process"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { homedir, tmpdir } from "node:os"
import { join, resolve } from "node:path"

import { chromiumInstalled } from "./chromium"
import { confinementErrors } from "./cli"
import { parseAt } from "./inspect"
import {
  applyPatch,
  PatchError,
  SIM_ROUTE,
  validateManifest,
} from "./manifest-patch"
import {
  compileSteps,
  GENERATED,
  MAX_UPLOAD_BYTES,
  RECORD_TS,
  sceneModule,
  StepError,
} from "./scene-compile"
import { simOrigin, simRoute } from "./sim"

const BIN = resolve(import.meta.dir, "../bin/video-engine")
const EXAMPLES = resolve(
  import.meta.dir,
  "../../../.agents/skills/demo-video/examples"
)

function cli(...args: string[]) {
  return cliEnv({}, ...args)
}

function cliEnv(env: Record<string, string>, ...args: string[]) {
  const r = Bun.spawnSync([BIN, ...args, "--json"], {
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, ...env },
  })
  const lines = r.stdout.toString().trim().split("\n")
  expect(lines).toHaveLength(1)
  return {
    code: r.exitCode,
    out: JSON.parse(lines[0]),
    stderr: r.stderr.toString(),
  }
}

const tmp = (p = "video-engine-") => mkdtempSync(join(tmpdir(), p))
const json = (dir: string, name: string, v: unknown) => {
  const f = join(dir, name)
  writeFileSync(f, JSON.stringify(v))
  return f
}

const MANIFEST = {
  output: "Demo.mp4",
  vo: { s1: "First line.", s2: "Second line." },
  chrome: { app: { url: "app.example.test" } },
  scenes: [
    { name: "s1", vo: "s1", chrome: "app" },
    { name: "s2", vo: "s2", chrome: "app" },
  ],
}

// Playwright resolves the browser itself, so PLAYWRIGHT_BROWSERS_PATH counts.
const chromiumReady = await chromiumInstalled()
function hasChromium() {
  return chromiumReady
}
const hasFfmpeg = !!Bun.which("ffmpeg") && !!Bun.which("ffprobe")

describe("manifest-patch", () => {
  test("rejects prototype-machinery pointer segments", () => {
    for (const seg of ["__proto__", "constructor", "prototype"]) {
      for (const op of [
        { op: "add", path: `/${seg}`, value: { output: "ok.mp4", scenes: [] } },
        { op: "add", path: `/a/${seg}/x`, value: 1 },
        { op: "replace", path: `/${seg}`, value: 1 },
        { op: "test", path: `/${seg}`, value: 1 },
        { op: "copy", from: `/${seg}`, path: "/b" },
        { op: "move", from: "/a", path: `/${seg}` },
      ]) {
        expect(() => applyPatch({ a: {} }, [op])).toThrow(PatchError)
      }
    }
    // The escaped form decodes to the same name and is refused too.
    expect(() =>
      applyPatch({}, [{ op: "add", path: "/__proto__", value: {} }])
    ).toThrow("is not allowed")
    const out = applyPatch({}, [{ op: "add", path: "/x", value: 1 }]) as object
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype)
  })
  test("applies every RFC 6902 op to a copy", () => {
    const doc = { a: 1, list: [1, 2], o: { "x/y": true } }
    const out = applyPatch(doc, [
      { op: "add", path: "/list/-", value: 3 },
      { op: "add", path: "/list/0", value: 0 },
      { op: "replace", path: "/a", value: 2 },
      { op: "copy", from: "/a", path: "/b" },
      { op: "move", from: "/b", path: "/c" },
      { op: "remove", path: "/o/x~1y" },
      { op: "test", path: "/list", value: [0, 1, 2, 3] },
    ])
    expect(out).toEqual({ a: 2, c: 2, list: [0, 1, 2, 3], o: {} })
    expect(doc).toEqual({ a: 1, list: [1, 2], o: { "x/y": true } })
  })

  test("names the failing operation", () => {
    expect(() =>
      applyPatch({ a: 1 }, [{ op: "test", path: "/a", value: 2 }])
    ).toThrow("operation 0: /a: test failed")
    expect(() => applyPatch({}, [{ op: "remove", path: "/nope" }])).toThrow(
      PatchError
    )
    expect(() =>
      applyPatch({ l: [] }, [{ op: "add", path: "/l/5", value: 1 }])
    ).toThrow("out of range")
    expect(() => applyPatch({}, [{ op: "eval", path: "" }])).toThrow(
      "op must be one of"
    )
    expect(() =>
      applyPatch({ a: { b: 1 } }, [{ op: "move", from: "/a", path: "/a/b/c" }])
    ).toThrow("into itself")
    expect(() => applyPatch({}, [])).toThrow("non-empty")
  })

  test("every example manifest validates", () => {
    for (const dir of readdirSync(EXAMPLES)) {
      const m = JSON.parse(
        readFileSync(join(EXAMPLES, dir, "video.json"), "utf8")
      )
      expect({ dir, errors: validateManifest(m) }).toEqual({ dir, errors: [] })
    }
  })

  test("window frames take plain names, text and known icons", () => {
    const check = (chrome: unknown, sceneChrome?: unknown) =>
      validateManifest({
        output: "x.mp4",
        ...(chrome === undefined ? {} : { chrome }),
        scenes: [
          {
            name: "s1",
            ...(sceneChrome === undefined ? {} : { chrome: sceneChrome }),
          },
        ],
      })
    const tab = (icon: unknown) => ({ web: { tabs: [{ icon, title: "T" }] } })
    const profile = (color: unknown) => ({
      web: { profile: { name: "M", color } },
    })
    for (const ok of [
      undefined,
      {},
      { web: {} },
      tab("ditto"),
      tab("discord"),
      tab(undefined),
      tab("data:image/svg+xml;utf8,<svg/>"),
      profile("#E8710a"),
      { web: { app: "ops" } },
    ])
      expect(check(ok)).toEqual([])
    for (const bad of [
      [],
      { "../up": {} },
      { "a/../../b": {} },
      { "a\\b": {} },
      { web: "app" },
      tab("https://example.com/icon.png"),
      tab("file:///etc/hosts"),
      tab('x"><i>'),
      tab("data:text/html,x"),
      tab(7),
      profile("red"),
      profile('#fff"'),
      { web: { tabs: Array(17).fill({ title: "T" }) } },
      { web: { tabs: {} } },
      { web: { url: "x".repeat(2001) } },
      { web: { app: {} } },
      Object.fromEntries(Array.from({ length: 33 }, (_, i) => [`v${i}`, {}])),
    ])
      expect({ bad, n: check(bad).length }).toEqual({ bad, n: 1 })
    // build.py opens chrome-<variant>.png even when /chrome is missing.
    for (const bad of ["../up", "a/b", [{ match: "", variant: "a/../../b" }]])
      for (const chrome of [undefined, { web: {} }])
        expect(check(chrome, bad)).toEqual([
          "/scenes/0/chrome must name variants with letters, digits, - and _",
        ])
    expect(check(undefined, "default")).toEqual([])
  })

  test.skipIf(process.platform === "win32")(
    "a confined build reads no sound outside the project",
    () => {
      const before = process.env.VIDEO_ENGINE_CONFINE
      process.env.VIDEO_ENGINE_CONFINE = "1"
      const root = mkdtempSync(join(tmpdir(), "ve-kit-"))
      try {
        const project = join(root, "project")
        const at = { manifest: join(project, "video.json"), work: project }
        const manifest = { output: "x.mp4", scenes: [], sfx: { kit: "sfx" } }
        mkdirSync(join(project, "sfx"), { recursive: true })
        writeFileSync(join(root, "private.wav"), "")
        writeFileSync(join(project, "sfx/click_1.wav"), "")
        symlinkSync("click_1.wav", join(project, "sfx/click_2.wav"))
        expect(confinementErrors(at, manifest)).toEqual([])
        symlinkSync(join(root, "private.wav"), join(project, "sfx/click_3.wav"))
        expect(confinementErrors(at, manifest)).toEqual([
          "/sfx/kit resolves outside the project",
        ])
      } finally {
        rmSync(root, { recursive: true, force: true })
        if (before === undefined) delete process.env.VIDEO_ENGINE_CONFINE
        else process.env.VIDEO_ENGINE_CONFINE = before
      }
    }
  )

  test("a confined build refuses the same window frames", () => {
    const before = process.env.VIDEO_ENGINE_CONFINE
    process.env.VIDEO_ENGINE_CONFINE = "1"
    try {
      const at = { manifest: "/nowhere/video.json", work: "/nowhere/work" }
      const manifest = {
        output: "x.mp4",
        scenes: [{ name: "s1", chrome: "a/b" }],
      }
      expect(confinementErrors(at, manifest)).toHaveLength(1)
      expect(
        confinementErrors(at, { ...manifest, chrome: { "a/b": {} } })
      ).toHaveLength(2)
      expect(
        confinementErrors(at, {
          output: "x.mp4",
          chrome: { a: {} },
          scenes: [{ name: "s1", chrome: "a" }],
        })
      ).toEqual([])
      // Scene and line names are file names in every stage.
      expect(
        confinementErrors(at, { output: "x.mp4", scenes: [{ name: "a/b" }] })
      ).toHaveLength(1)
      // Two scenes of one name would record over each other.
      expect(
        confinementErrors(at, {
          output: "x.mp4",
          scenes: [{ name: "a" }, { name: "a" }],
        })
      ).toHaveLength(1)
      expect(
        confinementErrors(at, {
          output: "x.mp4",
          vo: { "a/b": "Hello", "a\n/b": "Hello", ok: "Hello" },
          scenes: [],
        })
      ).toHaveLength(2)
      expect(
        confinementErrors(at, {
          output: "x.mp4",
          vo: { ok: "Hello" },
          outroVo: "../up",
          scenes: [
            { name: "s1", vo: "../up" },
            { name: "s2", vo: "ok" },
          ],
        })
      ).toHaveLength(2)
    } finally {
      if (before === undefined) delete process.env.VIDEO_ENGINE_CONFINE
      else process.env.VIDEO_ENGINE_CONFINE = before
    }
  })

  test("a scene route must be an app path", () => {
    const base = { output: "x.mp4", vo: {}, scenes: [] as unknown[] }
    expect(
      validateManifest({
        ...base,
        scenes: [{ name: "s1", route: "/files/insights?x=1" }],
      })
    ).toEqual([])
    for (const route of ["files", "//evil.example", "/a b", "/a\\b", 3])
      expect(
        validateManifest({ ...base, scenes: [{ name: "s1", route }] })
      ).toEqual(["/scenes/0/route must be an app path starting with /"])
  })

  // Runs the generated record.ts against a fake record-lib that logs calls.
  const runRecord = (manifest: unknown) => {
    const dir = tmp()
    mkdirSync(join(dir, "scenes"))
    writeFileSync(join(dir, "record.ts"), RECORD_TS)
    writeFileSync(
      join(dir, "scenes", "s1.ts"),
      "export default async () => {}\n"
    )
    json(dir, "video.json", manifest)
    const log = join(dir, "calls.jsonl")
    const lib = join(dir, "fake-lib.mjs")
    writeFileSync(
      lib,
      `import { appendFileSync } from "node:fs"
const call = (...a) => appendFileSync(${JSON.stringify(log)}, JSON.stringify(a) + "\\n")
export const addressFor = (route) => "app.example.com" + route.split("?")[0]
export const launch = async () => { call("launch"); return { browser: { close: async () => {} }, ctx: {}, errors: [] } }
export const newPage = async () => ({})
export const openSim = async (_p, route) => call("openSim", route)
export const simGoto = async (_p, route) => call("simGoto", route)
export class Scene {
  async start(address) { call("start", address) }
  async stop() {}
}
`
    )
    const r = spawnSync("bun", [join(dir, "record.ts"), dir], {
      env: { ...process.env, VIDEO_ENGINE_RECORD_LIB: lib },
      encoding: "utf8",
    })
    const calls = existsSync(log)
      ? readFileSync(log, "utf8")
          .trim()
          .split("\n")
          .map((l) => JSON.parse(l))
      : []
    return { code: r.status, stderr: r.stderr, calls }
  }

  test("the generated record.ts opens a scene's route off camera and shows it", () => {
    const r = runRecord({
      output: "x.mp4",
      simRoute: "/?demo",
      scenes: [{ name: "s1", route: "/files/insights?x=1" }],
    })
    expect(r.code).toBe(0)
    // simRoute first, then the scene's route, both before recording starts;
    // the address bar's first url event is the scene's route.
    expect(r.calls).toEqual([
      ["launch"],
      ["openSim", "/?demo"],
      ["simGoto", "/files/insights?x=1"],
      ["start", "app.example.com/files/insights"],
    ])
  })

  test("the generated record.ts refuses a scene route that is not an app path", () => {
    for (const route of [
      "files",
      "//evil.example/",
      "https://evil.example/",
      3,
    ]) {
      const r = runRecord({
        output: "x.mp4",
        scenes: [{ name: "s1", route }],
      })
      expect(r.code).not.toBe(0)
      expect(r.stderr).toContain("route must be an app path")
      // Nothing launched, so nothing navigated or recorded.
      expect(r.calls).toEqual([])
    }
  })

  test("validation catches what the build would trip on", () => {
    const errors = validateManifest({
      output: "../x.mp4",
      intro: "/etc/intro.mp4",
      vo: { s1: "" },
      outroVo: "missing",
      simRoute: "//evil.example/",
      chrome: { app: {} },
      scenes: [
        { name: "s1", vo: "s9", chrome: "web" },
        { name: "s1" },
        { name: "bad name" },
      ],
    })
    expect(errors).toEqual([
      "/output must be a file name ending in .mp4",
      "/intro must be a relative path inside the project",
      "/vo/s1 must be non-empty text",
      "/outroVo must name a /vo line",
      "/simRoute must be an app path starting with /, such as /?demo",
      "/scenes/0/vo must name a /vo line",
      "/scenes/0/chrome web is not in /chrome",
      "/scenes/1/name s1 is a duplicate",
      "/scenes/2/name must be letters, digits, - and _",
    ])
  })

  test("CLI: a valid patch is written, an invalid one changes nothing", () => {
    const dir = tmp()
    const manifest = json(dir, "video.json", MANIFEST)
    const good = cli(
      "manifest-patch",
      dir,
      "--patch",
      json(dir, "p1.json", [{ op: "replace", path: "/vo/s1", value: "New." }])
    )
    expect(good.code).toBe(0)
    expect(good.out).toMatchObject({
      ok: true,
      command: "manifest-patch",
      result: { ok: true, errors: [] },
    })
    expect(JSON.parse(readFileSync(manifest, "utf8")).vo.s1).toBe("New.")

    const before = readFileSync(manifest, "utf8")
    const bad = cli(
      "manifest-patch",
      dir,
      "--patch",
      json(dir, "p2.json", [{ op: "remove", path: "/vo/s2" }])
    )
    expect(bad.code).toBe(0)
    expect(bad.out.result).toEqual({
      ok: false,
      errors: ["/scenes/1/vo must name a /vo line"],
    })
    expect(readFileSync(manifest, "utf8")).toBe(before)

    const unreadable = cli(
      "manifest-patch",
      dir,
      "--patch",
      join(dir, "missing.json")
    )
    expect(unreadable.out.result).toEqual({
      ok: false,
      errors: ["the patch file is not valid JSON"],
    })
    expect(cli("manifest-patch", dir).out.error).toMatchObject({
      code: "usage",
      exitCode: 2,
    })

    // A new project: the patch builds the manifest from {}.
    const fresh = tmp()
    const created = cli(
      "manifest-patch",
      fresh,
      "--patch",
      json(fresh, "p.json", [{ op: "add", path: "", value: MANIFEST }])
    )
    expect(created.out.result).toEqual({ ok: true, errors: [] })
    expect(JSON.parse(readFileSync(join(fresh, "video.json"), "utf8"))).toEqual(
      MANIFEST
    )
    const partial = cli(
      "manifest-patch",
      fresh,
      "--patch",
      json(fresh, "q.json", [{ op: "remove", path: "/output" }])
    )
    expect(partial.out.result.ok).toBe(false)
  })
})

describe("scene-compile", () => {
  test("compiles each action to the Scene API", () => {
    expect(
      compileSteps([
        { click: { role: "button", name: "Settings", exact: true }, ms: 750 },
        { type: "hello", into: { placeholder: "Message" }, min: 30, max: 60 },
        { hold: 800 },
        { scroll: { text: "Result" }, block: "start" },
        { ev: "success" },
        { url: "/settings?tab=a", show: "app.example.test/settings" },
        { click: { testId: "send" }, ms: 500, pause: 200 },
        { click: { css: "#x" } },
        { url: "/b" },
        { click: { label: "Name", nth: 2 } },
      ])
    ).toEqual([
      'await s.click(page.getByRole("button", {"name":"Settings","exact":true}).first(), 750)',
      'await s.click(page.getByPlaceholder("Message").first())',
      'await s.type("hello", 30, 60)',
      "await s.hold(800)",
      'await lib.scrollTo(page.getByText("Result").first(), "start")',
      's.ev("success")',
      'await s.goto("/settings?tab=a", "app.example.test/settings")',
      'await s.click(page.getByTestId("send").first(), 500, 200)',
      'await s.click(page.locator("#x").first())',
      'await s.goto("/b")',
      'await s.click(page.getByLabel("Name").nth(2))',
    ])
  })

  test("select picks a native option by label; type can clear the field first", () => {
    expect(
      compileSteps([
        { select: { label: "Client" }, option: "Tidewater Ceramics" },
        {
          select: { role: "combobox", name: "Terms" },
          option: "Net 14",
          ms: 500,
        },
        { type: "12", into: { label: "Quantity 2" }, clear: true },
      ])
    ).toEqual([
      'await s.select(page.getByLabel("Client").first(), "Tidewater Ceramics")',
      'await s.select(page.getByRole("combobox", {"name":"Terms"}).first(), "Net 14", 500)',
      'await s.click(page.getByLabel("Quantity 2").first())',
      'await page.getByLabel("Quantity 2").first().fill("")',
      'await s.type("12", 40, 95)',
    ])
  })

  test("upload answers the file chooser with a generated file, never a path", () => {
    expect(
      compileSteps([
        {
          upload: { role: "button", name: "choose a file" },
          file: {
            name: "chatgpt-export.zip",
            mimeType: "application/zip",
            sizeBytes: 1024,
          },
        },
        {
          upload: { testId: "drop" },
          file: { name: "notes.md" },
          ms: 500,
          pause: 90,
        },
      ])
    ).toEqual([
      'await s.upload(page.getByRole("button", {"name":"choose a file"}).first(), {"name":"chatgpt-export.zip","mimeType":"application/zip","sizeBytes":1024})',
      'await s.upload(page.getByTestId("drop").first(), {"name":"notes.md"}, 500, 90)',
    ])
    const bad: [unknown, string][] = [
      [[{ upload: { testId: "x" } }], "must be {name"],
      [
        [{ upload: { testId: "x" }, file: { name: "../../etc/passwd" } }],
        "plain file name",
      ],
      [
        [{ upload: { testId: "x" }, file: { name: "/etc/passwd" } }],
        "plain file name",
      ],
      [
        [{ upload: { testId: "x" }, file: { name: ".env" } }],
        "plain file name",
      ],
      [
        [{ upload: { testId: "x" }, file: { name: "a.zip", path: "/x" } }],
        "path is not allowed",
      ],
      [
        [{ upload: { testId: "x" }, file: { name: "a.zip", sizeBytes: -1 } }],
        "whole number",
      ],
      [
        [
          {
            upload: { testId: "x" },
            file: { name: "a.zip", sizeBytes: 2 ** 40 },
          },
        ],
        "whole number",
      ],
      [
        [{ upload: { testId: "x" }, file: { name: "a.zip", mimeType: "zip" } }],
        "media type",
      ],
      [
        [
          {
            upload: { testId: "x" },
            file: { name: "a.zip", sizeBytes: MAX_UPLOAD_BYTES + 1 },
          },
        ],
        "whole number",
      ],
    ]
    for (const [steps, msg] of bad)
      expect(() => compileSteps(steps)).toThrow(msg)
    // Media types are case-insensitive and compile lowercased.
    expect(
      compileSteps([
        {
          upload: { testId: "x" },
          file: { name: "a.png", mimeType: "image/PNG" },
        },
      ])
    ).toEqual([
      'await s.upload(page.getByTestId("x").first(), {"name":"a.png","mimeType":"image/png"})',
    ])
    expect(MAX_UPLOAD_BYTES).toBe(50 * 1024 * 1024)
  })

  test("strings are literals, never code", () => {
    const [line] = compileSteps([{ type: '"); process.exit(1); ("' }])
    expect(line).toBe('await s.type("\\"); process.exit(1); (\\"", 40, 95)')
  })

  test("rejects malformed steps", () => {
    const bad: [unknown, string][] = [
      [[], "1 to 500"],
      [[{ click: { role: "button" }, hold: 1 }], "exactly one of"],
      [[{ click: { role: "button", css: "a" } }], "exactly one of role"],
      [[{ click: { role: "Button()" } }], "ARIA role"],
      [[{ click: { text: "a", name: "b" } }], "name is not allowed"],
      [[{ hold: -1 }], "milliseconds"],
      [[{ hold: 1, extra: 1 }], "extra is not allowed with hold"],
      [[{ url: "https://evil.example" }], "app path"],
      [[{ url: "//evil.example" }], "app path"],
      [[{ ev: "Bad Cue" }], "cue name"],
      [[{ scroll: { text: "a" }, block: "middle" }], "start, center or end"],
      [[{ type: "a", min: 90, max: 10 }], "at least min"],
      [[{ type: "a", clear: true }], "clear needs into"],
      [[{ type: "a", into: { label: "x" }, clear: "yes" }], "true or false"],
      [[{ select: { label: "x" } }], "option must be text"],
      [
        [{ select: { label: "x" }, option: "a", pause: 1 }],
        "pause is not allowed",
      ],
    ]
    for (const [steps, msg] of bad)
      expect(() => compileSteps(steps)).toThrow(msg)
    expect(() => compileSteps([{ hold: "1" }])).toThrow(StepError)
  })

  test("the generated record.ts opens the manifest's simRoute", () => {
    expect(RECORD_TS).toContain('lib.openSim(page, simRoute ?? "/")')
    // A hand-edited video.json skips manifest-patch, so the generated
    // record.ts checks simRoute itself before navigating.
    expect(RECORD_TS).toContain("!APP_PATH.test(simRoute)")
    const check = RECORD_TS.match(/const APP_PATH = \/(\^.*\$)\//)
    expect(check).not.toBeNull()
    // The same rule manifest-patch applies to simRoute and scene routes.
    expect(check![1]).toBe(SIM_ROUTE.source)
    const re = new RegExp(check![1])
    expect(re.test("/?demo")).toBe(true)
    for (const bad of ["//evil.example/", "https://evil.example/", "/\\evil"])
      expect(re.test(bad)).toBe(false)
  })

  test("scene parameters reflect the steps, not literal text", () => {
    expect(sceneModule("s1", [{ type: "page.x lib.scrollTo" }])).toContain(
      "scene({ s }:"
    )
    expect(sceneModule("s2", [{ click: { text: "Go" } }])).toContain(
      "scene({ s, page }:"
    )
    expect(sceneModule("s3", [{ scroll: { text: "Go" } }])).toContain(
      "scene({ page, lib }:"
    )
  })

  test("the generated module runs against the Scene API", async () => {
    const dir = tmp()
    const file = join(dir, "s1.ts")
    writeFileSync(
      file,
      sceneModule("s1", [
        { click: { role: "button", name: "Go" } },
        { type: "hi" },
        { ev: "send" },
        { url: "/x" },
      ])
    )
    const calls: unknown[] = []
    const loc = (sel: string) => ({
      first: () => `loc:${sel}`,
      nth: (n: number) => `loc:${sel}#${n}`,
    })
    const page = {
      getByRole: (r: string, o: { name: string }) => loc(`${r}:${o.name}`),
    }
    const s = {
      click: async (...a: unknown[]) => calls.push(["click", ...a]),
      type: async (...a: unknown[]) => calls.push(["type", ...a]),
      hold: async (ms: number) => calls.push(["hold", ms]),
      ev: (...a: unknown[]) => calls.push(["ev", ...a]),
      goto: async (...a: unknown[]) => calls.push(["goto", ...a]),
    }
    const lib = {}
    const mod = await import(file)
    await mod.default({ s, page, lib })
    expect(calls).toEqual([
      ["click", "loc:button:Go"],
      ["type", "hi", 40, 95],
      ["ev", "send"],
      ["goto", "/x"],
    ])
    expect(mod.steps).toHaveLength(4)
  })

  test("CLI writes scenes/<name>.ts and a generated record.ts, keeps a hand-written one", () => {
    const dir = tmp()
    const steps = json(dir, "steps.json", [{ hold: 100 }])
    const r = cli("scene-compile", dir, "--scene", "s1", "--steps", steps)
    expect(r.code).toBe(0)
    expect(r.out.result).toEqual({
      file: join(dir, "scenes/s1.ts"),
      record: "generated",
    })
    expect(
      readFileSync(join(dir, "record.ts"), "utf8").startsWith(GENERATED)
    ).toBe(true)
    expect(readFileSync(join(dir, "scenes/s1.ts"), "utf8")).not.toContain(
      homedir()
    )

    writeFileSync(join(dir, "record.ts"), "// mine\n")
    expect(
      cli("scene-compile", dir, "--scene", "s2", "--steps", steps).out.result
        .record
    ).toBe("kept")
    expect(readFileSync(join(dir, "record.ts"), "utf8")).toBe("// mine\n")

    const bad = cli(
      "scene-compile",
      dir,
      "--scene",
      "s3",
      "--steps",
      json(dir, "bad.json", [{ hold: "x" }])
    )
    expect(bad.code).toBe(2)
    expect(bad.out.error).toMatchObject({ code: "invalid_steps", exitCode: 2 })
    expect(existsSync(join(dir, "scenes/s3.ts"))).toBe(false)
    expect(
      cli("scene-compile", dir, "--scene", "../x", "--steps", steps).out.error
        .code
    ).toBe("invalid_steps")
    expect(
      cli("scene-compile", dir, "--steps", steps).out.error.message
    ).toContain("needs --scene")
  })
})

describe("sim argument checks", () => {
  test("the simulator must be on this machine, routes stay on it", () => {
    expect(simOrigin("http://127.0.0.1:3011/?demo")).toBe(
      "http://127.0.0.1:3011"
    )
    expect(simOrigin("http://localhost:5173")).toBe("http://localhost:5173")
    expect(() => simOrigin("https://app.example.com")).toThrow(
      "127.0.0.1 or localhost"
    )
    expect(() => simOrigin("file:///etc/passwd")).toThrow()
    expect(simRoute("http://127.0.0.1:1", "/a?b=1")).toBe(
      "http://127.0.0.1:1/a?b=1"
    )
    expect(() => simRoute("http://127.0.0.1:1", "//evil.example/")).toThrow(
      "app path"
    )
    expect(() =>
      simRoute("http://127.0.0.1:1", "http://evil.example/")
    ).toThrow("app path")
  })

  test("CLI: the sim commands take no project dir and validate the op", () => {
    expect(
      cli(
        "sim-control",
        "/p",
        "--sim-url",
        "http://127.0.0.1:1",
        "--op",
        "scenario"
      ).out.error.message
    ).toContain("takes no <project-dir>")
    expect(
      cli("sim-control", "--sim-url", "http://127.0.0.1:1", "--op", "eval").out
        .error
    ).toMatchObject({
      code: "usage",
      exitCode: 2,
    })
    expect(
      cli(
        "sim-snapshot",
        "--sim-url",
        "https://example.com",
        "--out",
        "/tmp/x.jpg"
      ).out.error.code
    ).toBe("usage")
    expect(
      cli(
        "sim-snapshot",
        "--sim-url",
        "http://127.0.0.1:1",
        "--out",
        "/tmp/x.jpg",
        "--max-bytes",
        "5"
      ).out.error.message
    ).toContain("--max-bytes")
  })
})

// A stand-in simulator (fixtures/fake-sim.ts) in its own process, since the
// CLI runs synchronously here: control API state lives in the page, a slow
// request stays in flight, and a third-party fetch must be blocked.
describe.skipIf(!hasChromium())(
  "sim-snapshot, sim-control and record against a running simulator",
  () => {
    let server: Bun.Subprocess<"ignore", "pipe", "inherit">
    let url: string
    beforeAll(async () => {
      server = Bun.spawn(
        [process.execPath, resolve(import.meta.dir, "fixtures/fake-sim.ts")],
        { stdout: "pipe" }
      )
      const reader = server.stdout.getReader()
      let text = ""
      while (!text.includes("\n")) {
        const { done, value } = await reader.read()
        if (done)
          throw new Error(`fake-sim exited before printing its URL:\n${text}`)
        text += new TextDecoder().decode(value)
      }
      reader.releaseLock()
      url = text.trim()
    })
    afterAll(() => server.kill())
    const port = () => new URL(url).port

    test("sim-control runs the op and journals stateful ones", () => {
      const dir = tmp()
      const journal = join(dir, "sim.journal")
      const r = cli(
        "sim-control",
        "--sim-url",
        url,
        "--op",
        "scenario",
        "--args",
        json(dir, "a.json", { name: "busy" }),
        "--journal",
        journal
      )
      expect(r.code).toBe(0)
      expect(r.out).toMatchObject({
        ok: true,
        command: "sim-control",
        result: { ok: true, state: { scenario: "busy" } },
      })
      expect(r.out.project).toBeUndefined()

      // A fresh page: the journal carries the scenario into the next call.
      const f = cli(
        "sim-control",
        "--sim-url",
        url,
        "--op",
        "setFlags",
        "--args",
        json(dir, "b.json", { beta: true }),
        "--journal",
        journal
      )
      expect(f.out.result.state).toEqual({
        scenario: "busy",
        flags: { beta: true },
      })

      const e = cli(
        "sim-control",
        "--sim-url",
        url,
        "--op",
        "emit",
        "--args",
        json(dir, "c.json", { type: "ping" }),
        "--journal",
        journal
      )
      expect(e.out.result.ok).toBe(true)
      expect(
        readFileSync(journal, "utf8")
          .trim()
          .split("\n")
          .map((l) => JSON.parse(l).op)
      ).toEqual(["scenario", "setFlags"])

      const u = cli(
        "sim-control",
        "--sim-url",
        url,
        "--op",
        "latency",
        "--args",
        json(dir, "d.json", { ms: 5 })
      )
      expect(u.code).toBe(2)
      expect(u.out.error.code).toBe("sim_op_unsupported")
    })

    test("sim-snapshot returns the tree, a JPEG under max-bytes and in-flight requests", () => {
      const dir = tmp()
      const journal = join(dir, "sim.journal")
      writeFileSync(
        journal,
        `${JSON.stringify({ op: "scenario", args: { name: "replayed" } })}\n`
      )
      const out = join(dir, "shot.jpg")
      const r = cli(
        "sim-snapshot",
        "--sim-url",
        url,
        "--route",
        "/settings",
        "--out",
        out,
        "--max-bytes",
        "40000",
        "--journal",
        journal
      )
      expect(r.code).toBe(0)
      const res = r.out.result
      expect(res.screenshot).toBe(out)
      expect(statSync(out).size).toBeLessThanOrEqual(40_000)
      expect(readFileSync(out).subarray(0, 2)).toEqual(
        Buffer.from([0xff, 0xd8])
      )
      expect(res.a11yTree).toContain('heading "Sim /settings"')
      expect(res.a11yTree).toContain('button "Go"')
      expect(res.inflight.map((x: { path: string }) => x.path)).toContain(
        "/slow"
      )
      expect(JSON.stringify(res.inflight)).not.toContain("third-party")
      // The journal was replayed on the routed page.
      expect(res.a11yTree).toContain('\\"scenario\\":\\"replayed\\"')
    })

    test("record runs the generated record.ts with the journal replayed", () => {
      const dir = tmp()
      writeFileSync(join(dir, "video.json"), JSON.stringify(MANIFEST))
      const steps = json(dir, "steps.json", [
        { hold: 300 },
        { click: { role: "button", name: "Go" }, ms: 200 },
        { ev: "success" },
      ])
      expect(
        cli("scene-compile", dir, "--scene", "s1", "--steps", steps).code
      ).toBe(0)
      expect(
        cli(
          "scene-compile",
          dir,
          "--scene",
          "s2",
          "--steps",
          json(dir, "s2.json", [{ url: "/next" }, { hold: 200 }])
        ).code
      ).toBe(0)
      const journal = join(dir, "j")
      writeFileSync(
        journal,
        `${JSON.stringify({ op: "scenario", args: { name: "recorded" } })}\n${JSON.stringify({ op: "setFlags", args: { beta: true } })}\n`
      )
      const r = cli("record", dir, "--sim-url", url, "--sim-journal", journal)
      expect({
        code: r.code,
        err: r.out.error,
        stderr: r.code ? r.stderr : "",
      }).toMatchObject({ code: 0 })
      expect(r.out.result.scenes.map((s: { name: string }) => s.name)).toEqual([
        "s1",
        "s2",
      ])
      const ev1 = JSON.parse(
        readFileSync(join(dir, "rec/s1/events.json"), "utf8")
      )
      expect(ev1.map((e: { type: string }) => e.type)).toEqual([
        "flags",
        "url",
        "cursor",
        "click",
        "success",
      ])
      // Each scene starts with the simulator's flag state (qa's flagAudit).
      expect(ev1[0]).toEqual({
        t: 0,
        type: "flags",
        data: {
          api: "__dittoSim",
          flags: { beta: true },
          effective: null,
          defaultOn: true,
        },
      })
      expect(ev1[1].data).toBe("app.example.test")

      // The cursor event carries where it went and what it pointed at, for reframe.
      expect(ev1[2].data).toMatchObject({
        x: expect.any(Number),
        y: expect.any(Number),
        ms: expect.any(Number),
        box: {
          x: expect.any(Number),
          y: expect.any(Number),
          w: expect.any(Number),
          h: expect.any(Number),
        },
      })
      const ev2 = JSON.parse(
        readFileSync(join(dir, "rec/s2/events.json"), "utf8")
      )
      expect(
        ev2
          .filter((e: { type: string }) => e.type !== "flags")
          .map((e: { type: string; data?: string }) => [e.type, e.data])
      ).toEqual([
        ["url", "app.example.test"],
        ["url", `127.0.0.1:${port()}/next`],
      ])

      const only = cli("record", dir, "--sim-url", url, "--scenes", "s2")
      expect(
        only.out.result.scenes.map((s: { name: string }) => s.name)
      ).toEqual(["s2"])
    })

    test("record names a target that no longer acts (locator_failed)", () => {
      const dir = tmp()
      writeFileSync(
        join(dir, "video.json"),
        JSON.stringify({ ...MANIFEST, scenes: [MANIFEST.scenes[0]] })
      )
      const steps = json(dir, "steps.json", [
        { hold: 100 },
        { click: { role: "button", name: "Gone", exact: true }, ms: 100 },
      ])
      expect(
        cli("scene-compile", dir, "--scene", "s1", "--steps", steps).code
      ).toBe(0)
      const fast = { VIDEO_ENGINE_ACTION_TIMEOUT_MS: "1500" }
      {
        const r = cliEnv(fast, "record", dir, "--sim-url", url)
        expect(r.code).not.toBe(0)
        expect(r.out.error.code).toBe("locator_failed")
        expect(r.out.error.details.locatorFailures).toEqual([
          {
            scene: "s1",
            action: "moveTo",
            locator: expect.stringContaining("Gone"),
            message: expect.stringContaining("1500ms"),
          },
        ])
        // A clean run afterwards reports none, from no stale file.
        writeFileSync(
          steps,
          JSON.stringify([{ click: { role: "button", name: "Go" }, ms: 100 }])
        )
        expect(
          cli("scene-compile", dir, "--scene", "s1", "--steps", steps).code
        ).toBe(0)
        const again = cliEnv(fast, "record", dir, "--sim-url", url)
        expect(again.code).toBe(0)
        expect(again.out.result.locatorFailures).toEqual([])
      }
    })
  }
)

describe("inspect", () => {
  test("parses --at", () => {
    expect(parseAt("scenes")).toBe("scenes")
    expect(parseAt("1.5, 3")).toEqual([1.5, 3])
    expect(() => parseAt("-1")).toThrow()
    expect(() => parseAt("1,abc")).toThrow()
    expect(() => parseAt(Array(25).fill("1").join(","))).toThrow("up to 24")
  })

  test.skipIf(!hasFfmpeg)("builds a contact sheet from the cut", () => {
    const dir = tmp()
    writeFileSync(join(dir, "video.json"), JSON.stringify(MANIFEST))
    mkdirSync(join(dir, "out"))
    mkdirSync(join(dir, "build"))
    const mp4 = join(dir, "out/Demo.mp4")
    const made = spawnSync("ffmpeg", [
      "-y",
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "testsrc=size=1920x1080:rate=30:duration=4",
      "-pix_fmt",
      "yuv420p",
      mp4,
    ])
    expect(made.status).toBe(0)

    const out = join(dir, "sheet.jpg")
    const r = cli("inspect", dir, "--at", "0.5,1.5,9", "--out", out)
    expect(r.code).toBe(0)
    expect(r.out.result).toEqual({
      contactSheet: out,
      frames: [
        { t: 0.5, cell: 0 },
        { t: 1.5, cell: 1 },
        { t: 3.95, cell: 2 },
      ],
    })
    expect(statSync(out).size).toBeLessThanOrEqual(1024 * 1024)

    expect(
      cli("inspect", dir, "--at", "scenes", "--out", out).out.error.code
    ).toBe("result_missing")
    writeFileSync(
      join(dir, "build/timeline.json"),
      JSON.stringify([
        { scene: "s1", start: 0, dur: 2 },
        { scene: "s2", start: 2, dur: 2 },
      ])
    )
    const small = cli(
      "inspect",
      dir,
      "--at",
      "scenes",
      "--out",
      out,
      "--max-bytes",
      "20000"
    )
    expect(small.out.result.frames).toEqual([
      { t: 1, scene: "s1", cell: 0 },
      { t: 3, scene: "s2", cell: 1 },
    ])
    expect(statSync(out).size).toBeLessThanOrEqual(20_000)
  })

  test("without a cut it says to build first", () => {
    const dir = tmp()
    writeFileSync(join(dir, "video.json"), JSON.stringify(MANIFEST))
    const r = cli("inspect", dir, "--at", "1", "--out", join(dir, "x.jpg"))
    expect(r.out.error).toMatchObject({
      code: hasFfmpeg ? "result_missing" : "video_dependency_missing",
    })
  })
})
