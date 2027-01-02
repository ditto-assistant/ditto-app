/** What a render can reach: files when confined, and the network always. */
import {
  afterAll,
  afterEach,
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
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { chromium } from "playwright"

import { chromiumInstalled } from "./chromium"
import { leadsInside, linkOutOfWork, originOf, outputFile } from "./confine"
import { resolveMount } from "./film"
import { flagsErrors } from "./flag-registry"
import { builtMp4 } from "./inspect"
import { filmErrors, relativeFile, validateManifest } from "./manifest-patch"
import { mayRecord, newContext } from "./record-lib"
import { open as openSim } from "./sim"

setDefaultTimeout(60_000)

const BIN = resolve(import.meta.dir, "../bin/video-engine")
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
    expect(linkOutOfWork(dir, [dir])).toBeNull()
    expect(outputFile(dir, "rec", "three", "a.json")).toBe(
      join(dir, "rec/three/a.json")
    )
    expect(leadsInside(join(dir, "missing"), [dir])).toBe(false)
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
    expect(() => outputFile(dir, "build", "x.json")).toThrow("link")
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

      const sim = await openSim(`http://127.0.0.1:${own.port}`)
      try {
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
})
