/**
 * Ditto Desktop floating Pixel window: can the cursor travel from Pixel down
 * to the live controls pill and press a button?
 *
 * Loads the real overlay (desktop/runtime/src/live/aura.html, aura.css,
 * aura-shell.js and the Pixel view) in Chromium with stubbed `dittoLive` /
 * `dittoAura` bridges, hovers Pixel, walks the mouse down to the pill in small
 * steps and records every `setInteractive` call. In Electron the window
 * ignores clicks (forwarding only mouse moves) whenever the last call was
 * `false`, so the pill is only usable if it stays interactive the whole way.
 *
 *   bun scripts/tests/desktop-aura-hover-probe.ts
 *   bun scripts/tests/desktop-aura-hover-probe.ts --shell /tmp/old-aura-shell.js
 *
 * `--shell` swaps in another aura-shell.js (e.g. the pre-fix one) for a
 * negative control. Exits 1 when the pill cannot be reached.
 */
import { existsSync, readFileSync } from "node:fs"
import { extname, join, normalize, resolve } from "node:path"
import { chromium } from "playwright"

const liveDir = resolve(import.meta.dir, "../../desktop/runtime/src/live")
const shellIndex = process.argv.indexOf("--shell")
const shellOverride = shellIndex > 0 ? process.argv[shellIndex + 1] : undefined
// A negative control that silently probes the current shell would pass.
if (shellIndex > 0 && (!shellOverride || !existsSync(shellOverride))) {
  console.error(
    `--shell needs an existing file, got: ${shellOverride ?? "(none)"}`
  )
  process.exit(2)
}

const types: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".png": "image/png",
}

const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch(request) {
    const pathname = new URL(request.url).pathname
    const file =
      pathname === "/aura-shell.js" && shellOverride
        ? resolve(shellOverride)
        : normalize(join(liveDir, pathname))
    if (!shellOverride && !file.startsWith(liveDir)) {
      return new Response("forbidden", { status: 403 })
    }
    try {
      return new Response(readFileSync(file), {
        headers: { "content-type": types[extname(file)] ?? "text/plain" },
      })
    } catch {
      return new Response("not found", { status: 404 })
    }
  },
})

type Probe = { interactive: boolean[]; actions: string[] }

const browser = await chromium.launch()
let failed = false
try {
  // The real window is 264x276 (aura-controller.cjs AURA_WINDOW_*).
  const page = await browser.newPage({ viewport: { width: 264, height: 276 } })
  page.on("pageerror", (error) => console.error("[page]", error.message))
  await page.addInitScript(() => {
    const probe: Probe = { interactive: [], actions: [] }
    ;(window as unknown as { __probe: Probe }).__probe = probe
    const snapshot = {
      state: "listening",
      status: "Listening...",
      muted: false,
      computerUseAvailable: true,
      computerUseEnabled: false,
      cameraVisible: true,
      cameraAvailable: true,
      cameraOn: false,
    }
    Object.assign(window, {
      dittoLive: {
        diagnostic() {},
        session: async () => ({}),
        setState() {},
        setInteractive: (value: boolean) => probe.interactive.push(value),
        stop() {},
        onCommand: () => () => {},
        onMirrorState: (listener: (value: unknown) => void) => {
          listener(snapshot)
          return () => {}
        },
      },
      dittoAura: {
        drag() {},
        setMuted() {},
        action: (action: string) => probe.actions.push(action),
      },
    })
  })
  await page.goto(`http://127.0.0.1:${server.port}/aura.html`)
  await page.waitForSelector(".ditto-pixel-controls")

  const box = async (selector: string) => {
    const rect = await page.locator(selector).boundingBox()
    if (!rect) throw new Error(`${selector} has no box`)
    return rect
  }
  const stage = await box(".ditto-pixel-stage")
  const end = await box(".ditto-pixel-end")
  const from = { x: stage.x + stage.width / 2, y: stage.y + stage.height / 2 }
  const to = { x: end.x + end.width / 2, y: end.y + end.height / 2 }

  await page.mouse.move(from.x, from.y)
  const steps = 24
  const lost: number[] = []
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(
      from.x + ((to.x - from.x) * i) / steps,
      from.y + ((to.y - from.y) * i) / steps
    )
    const last = await page.evaluate(() =>
      (window as unknown as { __probe: Probe }).__probe.interactive.at(-1)
    )
    if (last !== true) lost.push(i)
  }

  const pill = await page.evaluate(() => {
    const el = document.querySelector(".ditto-pixel-controls")!
    const style = getComputedStyle(el)
    return { opacity: style.opacity, pointerEvents: style.pointerEvents }
  })
  const hit = await page.evaluate(
    ([x, y]) => document.elementFromPoint(x, y)?.closest("button")?.className,
    [to.x, to.y]
  )
  await page.mouse.down()
  await page.mouse.up()
  const probe = await page.evaluate(
    () => (window as unknown as { __probe: Probe }).__probe
  )

  console.log(
    JSON.stringify(
      {
        shell: shellOverride ?? "desktop/runtime/src/live/aura-shell.js",
        stage,
        end,
        stepsWithClicksIgnored: lost,
        pillAtEnd: pill,
        elementUnderCursor: hit ?? null,
        interactiveCalls: probe.interactive,
        actions: probe.actions,
      },
      null,
      2
    )
  )

  const checks: [string, boolean][] = [
    ["window stays interactive from Pixel to the pill", lost.length === 0],
    ["pill is visible under the cursor", pill.opacity === "1"],
    ["pill takes pointer events", pill.pointerEvents === "auto"],
    ["End button is under the cursor", /ditto-pixel-end/.test(hit ?? "")],
    ["End button press reaches the overlay", probe.actions.includes("stop")],
  ]
  for (const [name, ok] of checks) {
    console.log(`${ok ? "PASS" : "FAIL"} ${name}`)
    if (!ok) failed = true
  }
} finally {
  await browser.close()
  server.stop(true)
}
console.log(failed ? "RESULT: FAIL" : "RESULT: PASS")
process.exit(failed ? 1 : 0)
