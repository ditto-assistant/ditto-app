/**
 * Renders a launch film: an HTML page of scenes (src/film/film.js) to
 * `<work>/build/video.mp4`, plus the timeline and events that
 * `build --audio-only` needs to add voice, music, effects and captions.
 *
 * usage: bun film.ts <video.json> <work-dir> [--stills 0.5,3.2]
 *
 * video.json's `film` block:
 *   html     the page, relative to the manifest (default film.html)
 *   bpm      the track's tempo; scene lengths are in beats
 *   mounts   {"/brand/": "../path"}: more folders the page may load from
 */
import { execFileSync } from "node:child_process"
import { createServer } from "node:http"
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { cpus } from "node:os"
import { dirname, extname, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"
import { chromium, type Page } from "playwright"

import {
  confined,
  confineFile,
  fence,
  leadsInside,
  onlyHosts,
  originOf,
  outputFile,
  workFile,
} from "./confine"
import { filmErrors, NAME, STILLS } from "./manifest-patch"

const FPS = 30
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".woff2": "font/woff2",
}

interface Stage {
  page: Page
  errors: string[]
}

export interface FilmScene {
  name: string
  start: number
  dur: number
  events: { t: number; type: string }[]
}

/**
 * The file a URL path names, or null when it leaves its mount. Confined, a
 * link may not lead out of `roots` either.
 */
export function resolveMount(
  path: string,
  mounts: Record<string, string>,
  roots?: string[]
): string | null {
  const prefix = Object.keys(mounts)
    .filter((p) => path.startsWith(p))
    .sort((a, b) => b.length - a.length)[0]
  if (!prefix) return null
  const root = resolve(mounts[prefix]!)
  const file = resolve(root, `./${path.slice(prefix.length)}`)
  if (!file.startsWith(root + sep)) return null
  return !roots || leadsInside(file, roots) ? file : null
}

/** Why the page's scenes and the manifest's do not line up. */
export function planProblems(
  plan: FilmScene[],
  scenes: { name: string; vo?: string; voOffset?: number }[],
  voice: Record<string, number>
): string[] {
  const a = plan.map((s) => s.name).join(", ")
  const b = scenes.map((s) => s.name).join(", ")
  if (a !== b) return [`film.html has scenes [${a}] but video.json has [${b}]`]
  return scenes.flatMap((s, i) => {
    if (!s.vo) return []
    const len = voice[s.vo]
    if (len === undefined)
      return [`${s.name}: voice line "${s.vo}" is not recorded; run tts`]
    // build.py pads a scene whose voice ends less than 0.6 s before the cut.
    const need = (s.voOffset ?? 0.5) + len + 0.6
    return need > plan[i]!.dur + 1e-3
      ? [
          `${s.name}: voice needs ${need.toFixed(2)} s, the scene is ${plan[i]!.dur.toFixed(2)} s; add beats or cut words`,
        ]
      : []
  })
}

async function main() {
  const [manifestArg, workArg, flag, stillsArg] = process.argv.slice(2)
  if (!manifestArg || !workArg || (flag && (flag !== "--stills" || !stillsArg)))
    throw new Error(
      "usage: bun film.ts <video.json> <work-dir> [--stills 0.5,3.2]"
    )
  if (stillsArg && !STILLS.test(stillsArg))
    throw new Error("--stills must be seconds, like 0.5,3.2")
  const manifestPath = resolve(manifestArg)
  const work = resolve(workArg)
  const project = dirname(manifestPath)
  const m = JSON.parse(
    readFileSync(confineFile(manifestPath, project, work), "utf8")
  )
  const unsafe = confined() ? filmErrors(m) : []
  // Scene names become folders of the work dir.
  for (const { name } of confined() ? (m.scenes ?? []) : [])
    if (!NAME.test(name)) unsafe.push(`${name} is not a scene name`)
  if (unsafe.length) throw new Error(`video.json: ${unsafe.join("; ")}`)
  const cfg = m.film ?? {}
  if (!(cfg.bpm > 0))
    throw new Error("video.json needs film.bpm, the track's tempo")
  const engine = resolve(dirname(fileURLToPath(import.meta.url)), "film")
  const mounts: Record<string, string> = {
    "/": project,
    "/work/": work,
    "/engine/": engine,
  }
  const roots = confined() ? [project, work, engine] : undefined
  for (const [k, v] of Object.entries(cfg.mounts ?? {}))
    mounts[k] = resolve(project, String(v))

  const server = createServer((req, res) => {
    try {
      const file = resolveMount(
        decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname),
        mounts,
        roots
      )
      if (!file) throw new Error("outside the mounts")
      const body = readFileSync(file)
      res
        .writeHead(200, {
          "Content-Type": TYPES[extname(file)] ?? "application/octet-stream",
        })
        .end(body)
    } catch {
      res.writeHead(404).end()
    }
  })
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done))
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  const browser = await chromium.launch({ args: onlyHosts("127.0.0.1") })
  try {
    const open = async (): Promise<Stage> => {
      const ctx = await browser.newContext({
        viewport: { width: 1920, height: 1080 },
        // A worker's own requests would not pass the fence.
        serviceWorkers: "block",
      })
      await fence(
        ctx,
        (url) => url.protocol === "data:" || originOf(url.href) === origin
      )
      const page = await ctx.newPage()
      const errors: string[] = []
      page.on("pageerror", (e) => errors.push(e.message))
      page.on("requestfailed", (r) => errors.push(`could not load ${r.url()}`))
      page.on("response", (r) => {
        if (r.status() >= 400 && !r.url().endsWith("/favicon.ico"))
          errors.push(`${r.status()} for ${r.url()}`)
      })
      await page.goto(`${origin}/${cfg.html ?? "film.html"}`)
      await page.addScriptTag({
        type: "module",
        content: `import { mount } from "/engine/film.js"
          mount(document.getElementById("film"), { bpm: ${Number(cfg.bpm)} })
            .then((f) => { window.launchFilm = f }, (e) => { window.filmError = String(e?.message ?? e) })`,
      })
      await page.waitForFunction(
        "window.launchFilm || window.filmError",
        null,
        { timeout: 60_000 }
      )
      const failed = await page.evaluate("window.filmError")
      if (failed || errors.length)
        throw new Error([failed, ...errors].filter(Boolean).join("\n"))
      return { page, errors }
    }

    const first = await open()
    const { plan, duration, issues } = (await first.page.evaluate(
      "({ plan: launchFilm.plan, duration: launchFilm.duration, issues: launchFilm.check() })"
    )) as { plan: FilmScene[]; duration: number; issues: string[] }
    for (const i of issues) console.warn(`warning: ${i}`)
    for (const s of plan)
      console.log(
        `${s.name.padEnd(14)} start ${s.start.toFixed(2).padStart(6)}  dur ${s.dur.toFixed(2)}`
      )
    const shoot = async ({ page, errors }: Stage, t: number, path: string) => {
      await page.evaluate((x) => (window as any).launchFilm.seek(x), t)
      await page.screenshot({ path, type: "jpeg", quality: 95 })
      if (errors.length)
        throw new Error([`at ${t.toFixed(2)}s:`, ...errors].join("\n"))
    }

    if (stillsArg) {
      for (const t of stillsArg.split(",")) {
        const file = outputFile(work, "film", `still-${t}.jpg`)
        await shoot(first, Number(t), file)
        console.log(file)
      }
      return
    }

    let voice: Record<string, number> = {}
    if ((m.scenes ?? []).some((s: { vo?: string }) => s.vo)) {
      try {
        voice = JSON.parse(
          readFileSync(workFile(work, "audio/vo/durations.json"), "utf8")
        )
      } catch {
        throw new Error("the voice lines are not recorded; run tts first")
      }
    } else {
      writeFileSync(outputFile(work, "audio/vo", "durations.json"), "{}\n")
    }
    const problems = planProblems(plan, m.scenes ?? [], voice)
    if (problems.length) throw new Error(problems.join("\n"))

    const frames = outputFile(work, "film", "frames")
    rmSync(frames, { recursive: true, force: true })
    mkdirSync(frames)
    const total = Math.round(duration * FPS)
    const stages = [first]
    while (stages.length < Math.min(4, cpus().length)) stages.push(await open())
    let next = 0
    await Promise.all(
      stages.map(async (stage) => {
        while (next < total) {
          const i = next++
          await shoot(
            stage,
            i / FPS,
            resolve(frames, `${String(i).padStart(5, "0")}.jpg`)
          )
        }
      })
    )

    const picture = outputFile(work, "build", "video.mp4")
    execFileSync(
      "ffmpeg",
      [
        "-y",
        "-loglevel",
        "error",
        "-framerate",
        String(FPS),
        "-i",
        resolve(frames, "%05d.jpg"),
        "-vf",
        "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p",
        "-c:v",
        "libx264",
        "-preset",
        "slow",
        "-crf",
        "16",
        "-colorspace",
        "bt709",
        "-color_primaries",
        "bt709",
        "-color_trc",
        "bt709",
        picture,
      ],
      { stdio: "inherit" }
    )
    rmSync(frames, { recursive: true, force: true })
    const spec = new Map(
      (m.scenes ?? []).map((s: { name: string }) => [s.name, s])
    )
    for (const s of plan) {
      writeFileSync(
        outputFile(work, "rec", s.name, "frames.json"),
        JSON.stringify({ t0: 0, end: s.dur, frames: [] })
      )
      writeFileSync(
        outputFile(work, "rec", s.name, "events.json"),
        JSON.stringify(s.events)
      )
    }
    writeFileSync(
      outputFile(work, "build", "timeline.json"),
      JSON.stringify(
        plan.map((s) => {
          const row = spec.get(s.name) as { vo?: string; voOffset?: number }
          return {
            scene: s.name,
            start: s.start,
            dur: s.dur,
            vo: row.vo ?? null,
            vo_off: row.voOffset ?? 0.5,
          }
        }),
        null,
        1
      )
    )
    console.log(
      `picture ${duration.toFixed(2)} s, ${total} frames -> ${picture}`
    )
  } finally {
    await browser.close()
    server.close()
  }
}

if (import.meta.main) await main()
