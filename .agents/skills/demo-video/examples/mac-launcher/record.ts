/**
 * Captures the real Ditto Desktop launcher bar for the "mac-launcher" film.
 * It runs the shipped panel (desktop/launcher/preload.ts with its own
 * stylesheet) against a stand-in for Electron's IPC, fed made-up apps and
 * agents, and takes a picture after each key.
 *
 * usage: bun record.ts <work-dir>
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { chromium } from "playwright"

const workArg = process.argv[2]
if (!workArg) throw new Error("usage: record.ts <work-dir>")
const out = resolve(workArg, "panel")
mkdirSync(out, { recursive: true })
const APP = resolve(import.meta.dir, "../../../../..")

async function bundle(entry: string, plugins: Bun.BunPlugin[] = []) {
  const built = await Bun.build({
    entrypoints: [entry],
    target: "browser",
    format: "iife",
    plugins,
    define: { "import.meta.env.DEV": "false" },
  })
  if (!built.success) throw new Error(built.logs.join("\n"))
  return built.outputs[0]!.text()
}

/** The bar's IPC: events are pushed from the page, and every call succeeds. */
const electron: Bun.BunPlugin = {
  name: "electron",
  setup(build) {
    build.onResolve({ filter: /^electron$/ }, () => ({
      path: "electron",
      namespace: "stub",
    }))
    build.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
      loader: "js",
      contents: `export const ipcRenderer = {
        on: (_channel, listen) => { window.tell = (message) => listen({}, message) },
        invoke: async (_channel, operation, ...args) => {
          if (operation === "shortcut") window.onShortcut(args[0])
          return true
        },
      }`,
    }))
  },
}

const icon = (bg: string, art: string) =>
  `data:image/svg+xml;base64,${btoa(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect x="3" y="3" width="58" height="58" rx="14" fill="${bg}"/>${art}</svg>`)}`
const ICONS = {
  calendar: icon(
    "#f4f7f8",
    '<path d="M3 21V17A14 14 0 0 1 17 3H47A14 14 0 0 1 61 17V21Z" fill="#eb7b62"/><path d="M16 32h8M28 32h8M40 32h8M16 44h8M28 44h8" stroke="#06223d" stroke-width="6" stroke-linecap="round"/>'
  ),
  notes: icon(
    "#eeba43",
    '<path d="M18 22h28M18 33h28M18 44h17" stroke="#06223d" stroke-width="5" stroke-linecap="round"/>'
  ),
  sheets: icon(
    "#41d484",
    '<path d="M16 18h32v28H16ZM16 28h32M28 18v28" fill="none" stroke="#06223d" stroke-width="4"/>'
  ),
  music: icon(
    "#ec78ae",
    '<path d="M26 44V20l20-4v24" fill="none" stroke="#fff" stroke-width="5"/><circle cx="21" cy="44" r="6" fill="#fff"/><circle cx="41" cy="40" r="6" fill="#fff"/>'
  ),
}

const browser = await chromium.launch({
  timeout: 15_000,
  args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"],
})
try {
  const studio = await browser.newPage()
  await studio.addScriptTag({
    content: await bundle(resolve(import.meta.dir, "faces.ts")),
  })
  const drawn = (await studio.evaluate("window.faces")) as {
    faces: Record<string, string>
    shapes: string[]
  }
  console.log("head shapes:", drawn.shapes.join(", "))

  const page = await browser.newPage({
    viewport: { width: 720, height: 460 },
    deviceScaleFactor: 2.5,
    colorScheme: "dark",
    reducedMotion: "reduce",
  })
  page.on("pageerror", (e) => {
    throw e
  })
  await page.setContent("<!doctype html><html><head></head><body></body></html>")
  await page.addStyleTag({
    content: readFileSync(
      resolve(APP, "desktop/panel/launcher/launcher.css"),
      "utf8"
    ),
  })
  await page.addScriptTag({
    content: await bundle(resolve(APP, "desktop/launcher/preload.ts"), [
      electron,
    ]),
  })
  // The panel waits for a page load that is already over here.
  await page.evaluate(() =>
    window.dispatchEvent(new Event("DOMContentLoaded"))
  )
  await page.waitForFunction("window.tell && document.querySelector('textarea')", null, {
    timeout: 5_000,
  })

  const agent = (
    id: string,
    name: string,
    detail: string,
    more: Record<string, unknown> = {}
  ) => ({
    id,
    name,
    detail,
    main: id === "ditto",
    needsYou: 0,
    unread: 0,
    lastActivityAt: 1000,
    face: drawn.faces[id],
    ...more,
  })
  const tell = async (shortcut: string | null, ditto = {}) => {
    await page.evaluate(
      ([state, icons]) => {
        const w = window as any
        w.onShortcut = (accelerator: string) =>
          w.tell({
            ...(state as object),
            settings: { ...(state as any).settings, shortcut: accelerator },
            shortcutActive: true,
          })
        w.tell(state)
        w.tell({ type: "icons", icons })
        w.tell({ type: "shown" })
      },
      [
        {
          type: "state",
          apps: [
            { id: "notes", name: "Notes" },
            { id: "calendar", name: "Calendar" },
            { id: "sheets", name: "Sheets" },
            { id: "music", name: "Music" },
          ],
          profiles: [],
          snapshot: {
            agents: [
              agent("ditto", "Ditto", "Your party list is ready.", {
                lastActivityAt: 4000,
                ...ditto,
              }),
              agent("inbox", "Inbox", "Two replies are waiting.", {
                lastActivityAt: 3000,
              }),
              agent("travel", "Travel", "Trains are booked for Monday.", {
                lastActivityAt: 2000,
              }),
              agent("research", "Research", "Five caterers, compared."),
            ],
          },
          usage: { items: {}, learned: {} },
          settings: { shortcut, commands: false, terminal: "Terminal" },
          shortcutActive: shortcut !== null,
          spotlight: "none",
          commands: [],
          runs: {},
        },
        ICONS,
      ] as const
    )
  }
  const shots: string[] = []
  const shot = async (name: string) => {
    await page.waitForTimeout(30)
    await page.screenshot({
      path: resolve(out, `${name}.png`),
      omitBackground: true,
      caret: "initial",
    })
    shots.push(name)
  }
  const type = async (name: string, text: string) => {
    let n = 0
    for (const letter of text) {
      await page.keyboard.type(letter)
      await shot(`${name}-${++n}`)
    }
  }
  const see = async (text: string) => {
    const all = await page.locator("#list").innerText()
    if (!all.includes(text)) throw new Error(`"${text}" is not in: ${all}`)
  }

  await tell("Alt+Space")
  await shot("home")
  await type("app", "cal")
  await see("Calendar")
  await page.keyboard.press("Escape")
  await type("sum", "18% of 240")
  await see("43.2")
  await page.keyboard.press("Escape")
  await type("job", "Draft a reply to the venue about Friday")
  await see("Send to")
  await page.keyboard.press("Escape")
  await tell("Alt+Space", {
    detail: "Your reply to the venue is ready to read.",
    unread: 1,
  })
  await shot("done")
  await tell(null)
  await see("Set a launcher shortcut")
  await shot("setup")
  await page.keyboard.press("Enter")
  await shot("options")
  await page.keyboard.press("ArrowDown")
  await shot("option")
  await page.keyboard.press("Enter")
  await page.waitForTimeout(50)
  await see("On")
  await shot("on")
  writeFileSync(resolve(out, "shots.json"), JSON.stringify(shots))
  console.log(`${shots.length} pictures -> ${out}`)
} finally {
  await browser.close()
}
