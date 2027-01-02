/** What a render can reach: files when confined, and the network always. */
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { createSocket } from "node:dgram"
import { basename, join, relative, resolve } from "node:path"
import { chromium } from "playwright"

import { chromiumInstalled } from "./chromium"
import {
  addressOf,
  callerFile,
  confineFile,
  leadsInside,
  linkOutOfWork,
  onlyAddresses,
  originOf,
  outputFile,
  workFile,
} from "./confine"
import { parseArgs } from "./cli"
import { resolveMount } from "./film"
import { flagsErrors } from "./flag-registry"
import { builtMp4, framesFor } from "./inspect"
import { filmErrors, relativeFile, validateManifest } from "./manifest-patch"
import { readTimeline } from "./perceptual"
import { launch, mayRecord, newContext, Scene, SIM_URL } from "./record-lib"
import { reframe, thumbnail } from "./reframe"
import { compileSceneFile } from "./scene-compile"
import { open as openSim } from "./sim"

setDefaultTimeout(60_000)

const BIN = resolve(import.meta.dir, "../bin/video-engine")
const ROOT_DIR = resolve(import.meta.dir, "..")
const canFilm = (await chromiumInstalled()) && !!Bun.which("ffmpeg")
const made: string[] = []
const tmp = () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "ve-confine-")))
  made.push(dir)
  return dir
}
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

const FILM = { output: "x.mp4", scenes: [{ name: "one" }] }

/** A project with a one-scene film whose page loads each of `urls`. */
function project(film: object, urls: string[] = []) {
  const dir = tmp()
  const outside = tmp()
  writeFileSync(join(outside, "note.txt"), "outside")
  writeFileSync(
    join(dir, "video.json"),
    JSON.stringify({ ...FILM, film: { bpm: 120, ...film } })
  )
  writeFileSync(
    join(dir, "film.html"),
    `<!doctype html>
    <main id="film"><section data-scene="one" data-beats="1"><h1 data-at="0">One</h1></section></main>
    <script>window.filmReady = Promise.all(${JSON.stringify(urls)}.map((u) => fetch(u)))</script>`
  )
  return { dir, outside }
}

function run(
  command: string,
  dir: string,
  args: string[] = [],
  confine = true
) {
  const env: Record<string, string | undefined> = { ...process.env }
  delete env.VIDEO_ENGINE_CONFINE
  if (confine) env.VIDEO_ENGINE_CONFINE = "1"
  const r = Bun.spawnSync(
    [BIN, command, dir, "--work", join(dir, "work"), ...args, "--json"],
    { stdout: "pipe", stderr: "pipe", env }
  )
  return {
    ...JSON.parse(r.stdout.toString().trim()),
    stderr: r.stderr.toString(),
  }
}
const still = (dir: string, confine = true) =>
  run("film", dir, ["--stills", "0.1"], confine)

describe("film files", () => {
  const paths = ["/etc", "../shared", "C:shared", "C:/shared", "a/../../b", 3]
  test("a confined film names only files of its project", () => {
    for (const path of paths) {
      expect(filmErrors({ film: { html: path } })).toHaveLength(1)
      expect(filmErrors({ film: { mounts: { "/x/": path } } })).toHaveLength(1)
    }
    for (const bad of ["film", [], { mounts: [] }])
      expect(filmErrors({ film: bad })).toHaveLength(1)
    expect(filmErrors({})).toEqual([])
    expect(
      filmErrors({
        film: { bpm: 1, html: "a/film.html", mounts: { "/kit/": "." } },
      })
    ).toEqual([])
  })

  test("the film command refuses them before it opens a browser", () => {
    for (const film of [
      { mounts: { "/x/": "/etc" } },
      { html: "../film.html" },
    ]) {
      const r = still(project(film).dir)
      expect(r.error?.code).toBe("usage")
      expect(r.error.message).toContain("inside the project")
    }
  })

  test("film.ts checks for itself when it is run without the CLI", () => {
    const { dir } = project({ mounts: { "/x/": "/etc" } })
    const direct = (confine: string, stills: string) =>
      Bun.spawnSync(
        [
          process.execPath,
          resolve(import.meta.dir, "film.ts"),
          join(dir, "video.json"),
          join(dir, "work"),
          "--stills",
          stills,
        ],
        {
          stderr: "pipe",
          env: { ...process.env, VIDEO_ENGINE_CONFINE: confine },
        }
      )
    expect(direct("1", "0.1").stderr.toString()).toContain("inside the project")
    const named = direct("", "../../up")
    expect(named.exitCode).not.toBe(0)
    expect(named.stderr.toString()).toContain("--stills must be seconds")
  })

  test("a patch cannot add such a film, and can still edit an old one", () => {
    const { dir } = project({ mounts: { "/brand/": "../brand" } })
    const patch = (ops: object[]) => {
      const file = join(dir, "patch.json")
      writeFileSync(file, JSON.stringify(ops))
      return run("manifest-patch", dir, ["--patch", file]).result
    }
    expect(
      patch([{ op: "replace", path: "/film/bpm", value: 90 }])
    ).toMatchObject({ ok: true })
    expect(
      patch([{ op: "add", path: "/film/mounts/~1x~1", value: "/etc" }])
    ).toMatchObject({ ok: false })
    // A kept path keeps its value.
    for (const op of [
      { op: "replace", path: "/film/mounts/~1brand~1", value: "/etc" },
      { op: "add", path: "/film/html", value: "../film.html" },
      { op: "move", from: "/film/mounts/~1brand~1", path: "/film/html" },
    ])
      expect(patch([op])).toMatchObject({ ok: false })
    expect(
      patch([{ op: "add", path: "/film/mounts/~1kit~1", value: "." }])
    ).toMatchObject({ ok: true })
  })

  test.skipIf(process.platform === "win32")(
    "a confined mount does not follow links out of the project",
    () => {
      const { dir, outside } = project({})
      symlinkSync(join(outside, "note.txt"), join(dir, "note.txt"))
      symlinkSync(outside, join(dir, "folder"))
      symlinkSync("film.html", join(dir, "same.html"))
      const mounts = { "/": dir, "/kit/": join(dir, "folder") }
      for (const path of ["/note.txt", "/folder/note.txt", "/kit/note.txt"]) {
        expect(resolveMount(path, mounts, [dir])).toBeNull()
        // The team's own films may keep their assets anywhere.
        expect(resolveMount(path, mounts)).not.toBeNull()
      }
      expect(resolveMount("/same.html", mounts, [dir])).toBe(
        join(dir, "same.html")
      )
    }
  )

  test.skipIf(!canFilm || process.platform === "win32")(
    "renders a still, with the team's mounts only when unconfined",
    () => {
      const shared = project({ mounts: { "/brand/": "brand" } }, [
        "/brand/note.txt",
      ])
      symlinkSync(shared.outside, join(shared.dir, "brand"))
      const open = still(shared.dir, false)
      expect(open.ok).toBe(true)
      expect(existsSync(open.result.stills[0])).toBe(true)
      const closed = still(shared.dir)
      expect(closed.ok).toBe(false)
      expect(closed.stderr).toContain("404 for")

      const absolute = project({})
      writeFileSync(
        join(absolute.dir, "video.json"),
        JSON.stringify({
          ...FILM,
          film: { bpm: 120, mounts: { "/brand/": absolute.outside } },
        })
      )
      expect(still(absolute.dir, false).ok).toBe(true)

      const own = project({ mounts: { "/kit/": "." } }, [
        "/kit/film.html",
        "/engine/film.js",
      ])
      expect(still(own.dir).ok).toBe(true)
    }
  )
})

describe.skipIf(process.platform === "win32")("links in the work dir", () => {
  const before = process.env.VIDEO_ENGINE_CONFINE
  beforeEach(() => {
    process.env.VIDEO_ENGINE_CONFINE = "1"
  })
  afterEach(() => {
    if (before === undefined) delete process.env.VIDEO_ENGINE_CONFINE
    else process.env.VIDEO_ENGINE_CONFINE = before
  })

  test("answers the cases shared with confine.py", () => {
    interface Case {
      name: string
      path: string
      ok: boolean
      anyCase?: boolean
    }
    const table = JSON.parse(
      readFileSync(
        resolve(import.meta.dir, "../test/confine-cases.json"),
        "utf8"
      )
    ) as {
      folders: string[]
      files: string[]
      links: Record<string, string>
      cases: (Case & { roots: string[] })[]
      callerCases: (Case & { work: string })[]
    }
    const root = tmp()
    for (const name of table.folders)
      mkdirSync(join(root, name), { recursive: true })
    for (const name of table.files) writeFileSync(join(root, name), "")
    for (const [name, target] of Object.entries(table.links))
      symlinkSync(target, join(root, name))
    const anyCase = existsSync(join(root, "BASE"))
    const answer = (check: () => string) => {
      try {
        return check() !== ""
      } catch {
        return false
      }
    }
    for (const c of table.cases) {
      if (c.anyCase && !anyCase) continue
      const roots = c.roots.map((r) => `${root}/${r}`)
      const ok = answer(() => confineFile(`${root}/${c.path}`, ...roots))
      expect({ name: c.name, ok }).toEqual({ name: c.name, ok: c.ok })
    }
    for (const c of table.callerCases) {
      if (c.anyCase && !anyCase) continue
      const ok = answer(() =>
        callerFile(`${root}/${c.path}`, `${root}/${c.work}`)
      )
      expect({ name: c.name, ok }).toEqual({ name: c.name, ok: c.ok })
    }
  })

  test("a manifest is a file of the project", () => {
    const { dir, outside } = project({})
    writeFileSync(
      join(outside, "video.json"),
      JSON.stringify({ ...FILM, film: { bpm: 0 } })
    )
    symlinkSync(outside, join(dir, "sub"))
    for (const manifest of [
      join(dir, "sub/video.json"),
      join(outside, "video.json"),
    ])
      expect(
        run("film", dir, ["--manifest", manifest]).error.message
      ).toContain("outside the project")
    // ".." is settled once, before the check and the use.
    mkdirSync(join(dir, "a/outside"), { recursive: true })
    symlinkSync("..", join(dir, "a/b"))
    const name = `${basename(dir)}-beside.json`
    const secret = join(dir, "..", name)
    made.push(secret)
    writeFileSync(secret, JSON.stringify({ ...FILM, title: "beside" }))
    const patchFile = join(dir, "patch.json")
    writeFileSync(
      patchFile,
      JSON.stringify([{ op: "add", path: "/title", value: "changed" }])
    )
    const climbing = `${dir}/a/b/../${name}`
    run("manifest-patch", dir, ["--manifest", climbing, "--patch", patchFile])
    expect(JSON.parse(readFileSync(secret, "utf8")).title).toBe("beside")
    expect(parseArgs(["qa", dir, "--manifest", climbing]).manifest).toBe(
      join(dir, "a", name)
    )
    // Desktop audits a snapshot beside video.json, or one in the work dir.
    mkdirSync(join(dir, "work"))
    for (const name of [".video.json.snapshot-1.json", "work/snapshot.json"]) {
      writeFileSync(join(dir, name), JSON.stringify({ ...FILM, film: {} }))
      const r = run("film", dir, ["--manifest", join(dir, name)])
      expect(r.error?.message ?? "").not.toContain("outside the project")
    }
  })

  test("no confined stage writes or reads through one that leads away", () => {
    for (const [name, target] of [
      ["film", ""],
      ["rec/one", ""],
      ["build/video.mp4", "note.txt"],
      ["film/still-0.1.jpg", "missing.jpg"],
    ]) {
      const { dir, outside } = project({})
      const link = join(dir, "work", name)
      mkdirSync(resolve(link, ".."), { recursive: true })
      symlinkSync(join(outside, target), link)
      for (const command of ["film", "build", "captions"]) {
        const r = run(command, dir)
        expect(r.error?.code).toBe("usage")
        expect(r.error.message).toContain("leads outside the project")
      }
    }
  })

  test("links that stay in the project are fine", () => {
    const dir = tmp()
    mkdirSync(join(dir, "rec/one"), { recursive: true })
    mkdirSync(join(dir, "other"))
    symlinkSync("one", join(dir, "rec/two"))
    symlinkSync("../other", join(dir, "rec/three"))
    expect(linkOutOfWork(dir)).toBeNull()
    expect(outputFile(dir, "rec", "three", "a.json")).toBe(
      join(dir, "rec/three/a.json")
    )
    expect(leadsInside(join(dir, "missing/file"), [dir])).toBe(true)
    expect(leadsInside(`${dir}`, [`${dir}/other`])).toBe(false)
  })

  test("an output is checked again as it is written", () => {
    const dir = tmp()
    const outside = tmp()
    symlinkSync(outside, join(dir, "film"))
    expect(() => outputFile(dir, "film", "a", "b.jpg")).toThrow("outside")
    expect(existsSync(join(outside, "a"))).toBe(false)
    mkdirSync(join(dir, "build"))
    symlinkSync(join(outside, "x"), join(dir, "build/x.json"))
    expect(() => outputFile(dir, "build", "x.json")).toThrow("outside")
  })

  test("a link inside the work dir does not hide one that leads away", () => {
    const { dir, outside } = project({})
    const work = join(dir, "work")
    mkdirSync(join(work, "other/deep"), { recursive: true })
    symlinkSync("other", join(work, "build"))
    symlinkSync("../../other", join(work, "other/deep/loop"))
    expect(linkOutOfWork(work)).toBeNull()
    symlinkSync(join(outside, "note.txt"), join(work, "other/timeline.json"))
    expect(linkOutOfWork(work)).not.toBeNull()
    for (const command of ["build", "captions", "qa", "film", "chrome"])
      expect(run(command, dir).error?.message).toContain("outside")
    // Without that early look, the file itself is still refused.
    expect(() => workFile(work, "build/timeline.json")).toThrow("outside")
    expect(() => readTimeline(work)).toThrow("outside")
    expect(() => framesFor("scenes", work, 1)).toThrow("outside")
  })

  test("an output cannot be named out of the work dir", () => {
    const dir = tmp()
    const outside = tmp()
    for (const parts of [
      ["rec", join(outside, "made"), "frames.json"],
      ["rec", "../../made", "frames.json"],
      [join(outside, "made/x.json")],
    ])
      expect(() => outputFile(dir, ...parts)).toThrow("outside")
    expect(readdirSync(outside)).toEqual([])
    expect(readdirSync(dir)).toEqual([])
    // A file the caller names may be anywhere, but not through the work dir.
    expect(callerFile(join(outside, "a.srt"), dir)).toBe(join(outside, "a.srt"))
    symlinkSync(outside, join(dir, "out"))
    expect(() => callerFile(join(dir, "out/a.srt"), dir)).toThrow("outside")
    delete process.env.VIDEO_ENGINE_CONFINE
    expect(confineFile("/etc/hosts", dir)).toBe("/etc/hosts")
  })

  test("film.ts refuses a scene that is not a plain name", () => {
    const { dir, outside } = project({})
    writeFileSync(
      join(dir, "video.json"),
      JSON.stringify({
        ...FILM,
        scenes: [{ name: join(outside, "made") }],
        film: { bpm: 120 },
      })
    )
    const r = Bun.spawnSync(
      [
        process.execPath,
        resolve(import.meta.dir, "film.ts"),
        join(dir, "video.json"),
        join(dir, "work"),
      ],
      { stderr: "pipe", env: { ...process.env, VIDEO_ENGINE_CONFINE: "1" } }
    )
    expect(r.stderr.toString()).toContain("is not a scene name")
  })

  test.skipIf(!Bun.which("ffmpeg"))(
    "reframe and thumbnail use no file beside the cut that leads away",
    () => {
      const work = tmp()
      const outside = tmp()
      const kept = join(outside, "kept.txt")
      writeFileSync(kept, "kept")
      mkdirSync(join(work, "build"))
      mkdirSync(join(work, "rec/one"), { recursive: true })
      writeFileSync(join(work, "rec/one/events.json"), "[]")
      const scenes = (name: string) =>
        writeFileSync(
          join(work, "build/timeline.json"),
          JSON.stringify([{ scene: name, start: 0, dur: 1, vo: null }])
        )
      scenes("one")
      // A cut that is not in one of the stages' folders.
      const mp4 = join(work, "cut.mp4")
      Bun.spawnSync([
        "ffmpeg",
        ..."-loglevel error -f lavfi -i color=size=1920x1080:rate=30:duration=1".split(
          " "
        ),
        mp4,
      ])
      writeFileSync(join(work, "build/result.json"), JSON.stringify({ mp4 }))
      const both = [
        () => reframe({ work, manifest: {}, aspect: "9:16" }),
        () => thumbnail({ work, manifest: {} }),
      ]
      for (const make of both) expect(make).not.toThrow()
      for (const [name, used] of [
        ["cut.srt", both],
        ["cut-9x16.part.mp4", [both[0]]],
        ["cut-thumb.jpg", [both[1]]],
        ["cut-thumb-9x16.jpg", [both[1]]],
      ] as const) {
        rmSync(join(work, name), { force: true })
        symlinkSync(kept, join(work, name))
        for (const make of used) expect(make).toThrow("outside")
        rmSync(join(work, name))
      }
      writeFileSync(
        join(work, "cut.srt"),
        "1\n00:00:00,000 --> 00:00:01,000\nHi\n"
      )
      symlinkSync(kept, join(work, "cut-9x16.part.srt"))
      expect(both[0]).toThrow("outside")
      rmSync(join(work, "cut-9x16.part.srt"))
      scenes(join(outside, "one"))
      for (const make of both) expect(make).toThrow("outside")
      expect(readFileSync(kept, "utf8")).toBe("kept")
      expect(readdirSync(outside)).toEqual(["kept.txt"])
    }
  )

  test("a recording and a compiled scene stay in their folders", async () => {
    const dir = tmp()
    const outside = tmp()
    writeFileSync(join(outside, "keep"), "")
    symlinkSync(outside, join(dir, "rec"))
    symlinkSync(outside, join(dir, "scenes"))
    mkdirSync(join(outside, "one"))
    const scene = new Scene(dir, "one", {
      bringToFront: async () => {},
    } as never)
    await expect(scene.start("x")).rejects.toThrow("outside")
    const steps = join(dir, "steps.json")
    writeFileSync(steps, JSON.stringify([{ url: "/files" }]))
    expect(() => compileSceneFile(dir, "one", steps)).toThrow("outside")
    expect(readdirSync(outside).sort()).toEqual(["keep", "one"])
  })

  test("a confined recording loads its simulator and its own sites only", () => {
    const sim = new URL(SIM_URL).port
    const allowed = (url: string, sites?: string[]) =>
      mayRecord(new URL(url), sites)
    for (const url of [
      `http://127.0.0.1:${sim}/a`,
      `ws://localhost:${sim}/hmr`,
      "https://fonts.gstatic.com/s/a.woff2",
      "data:text/plain,x",
    ])
      expect({ url, ok: allowed(url) }).toEqual({ url, ok: true })
    for (const url of ["http://127.0.0.1:9/", "http://localhost/"])
      expect({ url, ok: allowed(url) }).toEqual({ url, ok: false })
    expect(allowed("http://localhost:9/", ["http://127.0.0.1:9"])).toBe(true)
  })

  test("the built cut is the work dir's own", () => {
    const work = tmp()
    const other = join(tmp(), "other.mp4")
    writeFileSync(other, "")
    mkdirSync(join(work, "build"))
    mkdirSync(join(work, "out"))
    writeFileSync(
      join(work, "build/result.json"),
      JSON.stringify({ mp4: other })
    )
    expect(() => builtMp4(work, { output: "x.mp4" })).toThrow("no built cut")
    writeFileSync(join(work, "out/x.mp4"), "")
    expect(builtMp4(work, { output: "x.mp4" })).toBe(join(work, "out/x.mp4"))
    delete process.env.VIDEO_ENGINE_CONFINE
    expect(builtMp4(work, { output: "x.mp4" })).toBe(other)
  })
})

test("a path relative to a Windows drive is not inside the project", () => {
  for (const path of ["C:track.wav", "c:", "D:music/track.wav", "C:/a.wav"]) {
    expect(relativeFile(path)).toBe(false)
    expect(
      flagsErrors({ used: [], registry: { source: "growthbook", file: path } })
    ).toHaveLength(1)
    expect(
      validateManifest({ output: "x.mp4", scenes: [], music: { file: path } })
    ).toHaveLength(1)
  }
  expect(validateManifest({ output: "C:x.mp4", scenes: [] })).toHaveLength(1)
  for (const path of ["music/track.wav", "music/Take 2: final.wav"])
    expect(relativeFile(path)).toBe(true)
})

test("the team may name folders with .. when unconfined", () => {
  const { dir, outside } = project({})
  const env: Record<string, string | undefined> = { ...process.env }
  delete env.VIDEO_ENGINE_CONFINE
  const patch = join(outside, "patch.json")
  writeFileSync(
    patch,
    JSON.stringify([{ op: "add", path: "/title", value: "changed" }])
  )
  const name = `${basename(dir)}-shared.json`
  const up = (path: string) => relative(ROOT_DIR, path)
  const args = [up(dir), "--manifest", `../${name}`, "--patch", up(patch)]
  const shared = join(dir, "..", name)
  made.push(shared)
  writeFileSync(shared, JSON.stringify(FILM))
  const r = Bun.spawnSync([BIN, "manifest-patch", ...args, "--json"], {
    cwd: ROOT_DIR,
    stdout: "pipe",
    env,
  })
  expect(JSON.parse(r.stdout.toString()).result.ok).toBe(true)
  expect(JSON.parse(readFileSync(shared, "utf8")).title).toBe("changed")
})

describe("network", () => {
  test("a recording loads this computer and Google Fonts only", () => {
    const allowed = (url: string) => mayRecord(new URL(url))
    for (const url of [
      "http://127.0.0.1:3011/a",
      "https://localhost/",
      "http://LOCALHOST:5173/",
      "ws://localhost:5173/",
      "https://fonts.googleapis.com/css2?family=Inter",
      "https://fonts.gstatic.com/s/a.woff2",
      "file:///tmp/render.html",
      "data:text/plain,x",
    ])
      expect({ url, ok: allowed(url) }).toEqual({ url, ok: true })
    for (const url of [
      "http://localhost.example.test/",
      "http://127.0.0.1.example.test/",
      "http://localhost@example.test/",
      "https://fonts.googleapis.com.example.test/",
      "https://fonts-googleapis.com/",
      "wss://localhost.example.test/",
      "http://fonts.googleapis.com/css2?family=Inter",
      "ws://fonts.gstatic.com/",
      "wss://fonts.gstatic.com/",
      "https://example.test/",
    ])
      expect({ url, ok: allowed(url) }).toEqual({ url, ok: false })
    expect(originOf("http://127.0.0.1:30110/")).not.toBe(
      originOf("http://127.0.0.1:3011/")
    )
    expect(originOf("not a url")).toBeNull()
  })

  test.skipIf(!canFilm)("pages reach no other host or port", async () => {
    const hits: string[] = []
    const serve = (name: string) =>
      Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch(req, server) {
          const url = new URL(req.url)
          if (url.pathname !== "/") hits.push(`${name} ${url.pathname}`)
          if (server.upgrade(req)) return
          // Loads the address a page posts to it.
          if (url.pathname === "/worker.js")
            return new Response(
              `addEventListener("install", () => skipWaiting())
              addEventListener("message", (e) => e.waitUntil(
                fetch(e.data, { mode: "no-cors" }).then(() => e.source.postMessage("loaded"), () => e.source.postMessage("refused"))))`,
              { headers: { "Content-Type": "text/javascript" } }
            )
          return new Response("<!doctype html>", {
            headers: { "Content-Type": "text/html" },
          })
        },
        websocket: { message() {} },
      })
    const own = serve("own")
    const other = serve("other")
    // Every name leads to this computer, so a request that gets out is seen.
    const browser = await chromium.launch({
      args: ["--host-resolver-rules=MAP * 127.0.0.1"],
    })
    const visit = async (
      ctx: Awaited<ReturnType<typeof newContext>>,
      hosts: string[]
    ) => {
      hits.length = 0
      const page = await ctx.newPage()
      await page.goto(`http://127.0.0.1:${own.port}/`)
      await page.evaluate(
        (hosts) =>
          Promise.all(
            hosts.flatMap((host) => [
              new Promise<void>((done) => {
                const img = new Image()
                img.onload = img.onerror = () => done()
                img.src = `http://${host}/image`
              }),
              // A socket's address cannot hold a name and password.
              new Promise<void>((done) => {
                const ws = new WebSocket(
                  `ws://${host.replace(/^.*@/, "")}/socket`
                )
                ws.onopen = ws.onerror = ws.onclose = () => done()
              }),
            ])
          ),
        hosts
      )
      return [...new Set(hits)].sort()
    }
    try {
      const recording = await newContext(browser)
      expect(
        await visit(recording, [
          `localhost.example.test:${other.port}`,
          `127.0.0.1.example.test:${other.port}`,
          `localhost@example.test:${other.port}`,
        ])
      ).toEqual([])
      expect(await visit(recording, [`localhost:${other.port}`])).toEqual([
        "other /image",
        "other /socket",
      ])

      // A worker's requests pass the same fence as the page's.
      const byWorker = async (
        ctx: Awaited<ReturnType<typeof newContext>>,
        url: string
      ) => {
        const page = await ctx.newPage()
        await page.goto(`http://127.0.0.1:${own.port}/`)
        return page.evaluate(async (url) => {
          await navigator.serviceWorker.register("/worker.js")
          const { active } = await navigator.serviceWorker.ready
          return new Promise((done) => {
            navigator.serviceWorker.onmessage = (e) => done(e.data)
            active!.postMessage(url)
          })
        }, url)
      }
      hits.length = 0
      expect(
        await byWorker(
          recording,
          `http://localhost.example.test:${other.port}/worker`
        )
      ).toBe("refused")
      expect(
        await byWorker(recording, `http://127.0.0.1:${other.port}/worker`)
      ).toBe("loaded")
      expect(hits.filter((hit) => hit.startsWith("other"))).toEqual([
        "other /worker",
      ])

      const sim = await openSim(`http://127.0.0.1:${own.port}`)
      try {
        expect(
          await byWorker(sim.ctx, `http://127.0.0.1:${other.port}/worker`)
        ).toBe("refused")
        const own_ = `127.0.0.1:${own.port}`
        expect(await visit(sim.ctx, [own_, `127.0.0.1:${other.port}`])).toEqual(
          ["own /image", "own /socket"]
        )
      } finally {
        await sim.browser.close()
      }

      // The film's own address as the user name of another one.
      hits.length = 0
      const { dir } = project({})
      writeFileSync(
        join(dir, "film.html"),
        `<main id="film"><section data-scene="one" data-beats="1"></section></main>
        <script>
          const load = (src) => new Promise((done) => {
            const img = new Image()
            img.onload = img.onerror = done
            img.src = src
          })
          const socket = new Promise((done) => {
            const ws = new WebSocket("ws://127.0.0.1:${other.port}/socket")
            ws.onopen = ws.onerror = ws.onclose = done
          })
          window.filmReady = Promise.all([socket, load(location.origin + "@127.0.0.1:${other.port}/image")])
        </script>`
      )
      const child = Bun.spawn(
        [BIN, "film", dir, "--work", join(dir, "work"), "--stills", "0.1"],
        { stdout: "ignore", stderr: "pipe" }
      )
      expect(await child.exited).not.toBe(0)
      expect(await new Response(child.stderr).text()).toContain(
        "could not load"
      )
      expect(hits).toEqual([])
    } finally {
      await browser.close()
      await Promise.all([own.stop(true), other.stop(true)])
    }
  })

  describe.skipIf(!canFilm)("workers, sockets and redirects", () => {
    const hits: string[] = []
    const ran: string[] = []
    let other: ReturnType<typeof serve>
    let own: ReturnType<typeof serve>
    let six: ReturnType<typeof serve>
    let worker = ""
    let page = ""
    const datagrams = [createSocket("udp4"), createSocket("udp6")]
    const serve = (
      hostname: string,
      seen: string[],
      answer: (path: string) => Response
    ) =>
      Bun.serve({
        hostname,
        port: 0,
        fetch(req, server) {
          const { pathname } = new URL(req.url)
          if (/-(fetch|socket)$|^\/redirected$/.test(pathname))
            seen.push(pathname)
          if (server.upgrade(req)) return
          return answer(pathname)
        },
        websocket: { message() {} },
      })
    const typed = (body: string, type: string) =>
      new Response(body, { headers: { "Content-Type": type } })
    // Starts one worker of each kind, follows a redirect, then asks for a call.
    const pageFor = (ports: number[]) => `
      const done = (target) => new Promise((ok) => { target.onmessage = ok })
      window.tried = (async () => {
        const dedicated = new Worker("/worker.js")
        dedicated.postMessage("dedicated")
        const shared = new SharedWorker("/worker.js")
        const waits = [done(dedicated), done(shared.port)]
        const registered = await navigator.serviceWorker.register("/worker.js").catch(() => null)
        if (registered) {
          waits.push(done(navigator.serviceWorker))
          ;(await navigator.serviceWorker.ready).active.postMessage("service")
        }
        await Promise.all(waits)
        await fetch("/away", { mode: "no-cors" }).catch(() => {})
        const call = new RTCPeerConnection({ iceServers: [
          { urls: "stun:127.0.0.1:${ports[0]}" }, { urls: "stun:[::1]:${ports[1]}" }] })
        call.createDataChannel("x")
        await call.setLocalDescription()
        await new Promise((ok) => setTimeout(ok, 1000))
      })()`
    const all = ["dedicated", "service", "shared"].flatMap((name) => [
      `/${name}-fetch`,
      `/${name}-socket`,
    ])
    const before = process.env.VIDEO_ENGINE_CONFINE

    beforeAll(async () => {
      for (const [i, socket] of datagrams.entries()) {
        socket.on("message", () => hits.push("datagram"))
        await new Promise<void>((ok) =>
          socket.bind(0, ["127.0.0.1", "::1"][i], ok)
        )
      }
      page = pageFor(datagrams.map((socket) => socket.address().port))
      other = serve("127.0.0.1", hits, () => new Response("x"))
      const away = `127.0.0.1:${other.port}`
      // Each worker tries its own address too, which shows that it ran.
      worker = `
        const attempt = async (name, host) => {
          await fetch("http://" + host + "/" + name + "-fetch", { mode: "no-cors" }).catch(() => {})
          await new Promise((done) => {
            const ws = new WebSocket("ws://" + host + "/" + name + "-socket")
            ws.onopen = ws.onerror = ws.onclose = done
            setTimeout(done, 1000) // The film's own server has no sockets.
          })
        }
        const go = async (name, port) => {
          await attempt(name, location.host)
          await attempt(name, "${away}")
          port.postMessage("done")
        }
        addEventListener("install", () => skipWaiting())
        addEventListener("connect", (e) => go("shared", e.ports[0]))
        addEventListener("message", (e) => {
          if (e.data === "dedicated") go("dedicated", self)
          else e.waitUntil(go("service", e.source))
        })`
      const answer = (path: string) =>
        path === "/away"
          ? Response.redirect(`http://${away}/redirected`)
          : path === "/worker.js"
            ? typed(worker, "text/javascript")
            : typed(`<!doctype html><script>${page}</script>`, "text/html")
      own = serve("127.0.0.1", ran, answer)
      six = serve("::1", ran, answer)
    })
    afterAll(async () => {
      for (const socket of datagrams) socket.close()
      await Promise.all([other, own, six].map((s) => s.stop(true)))
    })
    beforeEach(() => {
      ran.length = hits.length = 0
    })
    afterEach(() => {
      if (before === undefined) delete process.env.VIDEO_ENGINE_CONFINE
      else process.env.VIDEO_ENGINE_CONFINE = before
    })

    const visit = async (
      ctx: Awaited<ReturnType<typeof newContext>>,
      url: string
    ) => {
      const p = await ctx.newPage()
      await p.goto(url)
      await p.evaluate("window.tried")
      return [...ran].sort()
    }

    for (const address of ["127.0.0.1", "[::1]"])
      test(`a simulator on ${address} reaches no other port`, async () => {
        const url = `http://${address}:${(address === "[::1]" ? six : own).port}`
        const sim = await openSim(url)
        try {
          expect(await visit(sim.ctx, url)).toEqual(all)
          expect(hits).toEqual([])
        } finally {
          await sim.browser.close()
        }
      })

    test("a confined recording reaches no other port", async () => {
      process.env.VIDEO_ENGINE_CONFINE = "1"
      const url = `http://127.0.0.1:${own.port}`
      const { browser } = await launch({ sites: [url] })
      try {
        const ctx = await newContext(browser, { sites: [url] })
        expect(await visit(ctx, url)).toEqual(all)
        expect(hits).toEqual([])
      } finally {
        await browser.close()
      }
    })

    test("the team's own recording may use several local sites", async () => {
      delete process.env.VIDEO_ENGINE_CONFINE
      const { browser, ctx } = await launch()
      try {
        expect(await visit(ctx, `http://127.0.0.1:${own.port}`)).toEqual(all)
        expect([...new Set(hits)].sort()).toEqual(
          [...all, "/redirected"].sort()
        )
      } finally {
        await browser.close()
      }
    })

    test("a film reaches no other port", async () => {
      const { dir } = project({})
      writeFileSync(join(dir, "worker.js"), worker)
      // Its own server has no such files, so the page fails once all has run.
      writeFileSync(
        join(dir, "film.html"),
        `<main id="film"><section data-scene="one" data-beats="1"></section></main>
        <script>${page}
          window.filmReady = window.tried.then(() => { throw new Error("all workers ran") })
        </script>`
      )
      const child = Bun.spawn(
        [BIN, "film", dir, "--work", join(dir, "work"), "--stills", "0.1"],
        {
          stdout: "ignore",
          stderr: "pipe",
          env: { ...process.env, VIDEO_ENGINE_CONFINE: "1" },
        }
      )
      expect(await new Response(child.stderr).text()).toContain(
        "all workers ran"
      )
      expect(hits).toEqual([])
    })
  })

  test("an address cannot hold another rule", () => {
    for (const bad of [
      "a,MAP * b",
      "a;b",
      "a b",
      "*",
      "*.a.test",
      "~NOTFOUND",
      "a:1:2",
      "",
    ])
      expect(() => onlyAddresses("localhost:1", bad)).toThrow("host and port")
    expect(() =>
      onlyAddresses("[::1]:80", "127.0.0.1", "a-b.test:443")
    ).not.toThrow()
  })

  test("an address names its port", () => {
    for (const [url, address] of [
      ["http://127.0.0.1:3011/a", "127.0.0.1:3011"],
      ["http://localhost/", "localhost:80"],
      ["wss://[::1]/", "[::1]:443"],
    ])
      expect(addressOf(url)).toBe(address)
  })
})
