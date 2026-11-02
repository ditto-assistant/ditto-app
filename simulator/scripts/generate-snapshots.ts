/**
 * Generate landing snapshots from the real simulator app.
 *
 * This intentionally renders the actual Solid app in Vite simulator mode and
 * captures browser pixels into static HTML files. The static HTML stays easy
 * for landing-astro to iframe, while the visual source of truth is real app
 * code: HomeScreen, ChatFeed, SendMessage, ArtifactsWorkspace, LiveMode, and
 * the shared app layout/sidebar components.
 */

import { mkdir } from "node:fs/promises"
import { dirname, resolve } from "node:path"
import { chromium, type Page } from "playwright"

interface SnapshotSpec {
  name: string
  title: string
  snapshot: string
  viewport: {
    width: number
    height: number
  }
  settleMs?: number
}

const SIMULATOR_DIR = resolve(dirname(new URL(import.meta.url).pathname), "..")
const APP_DIR = resolve(SIMULATOR_DIR, "..")
const SNAPSHOTS_DIR = resolve(SIMULATOR_DIR, "snapshots")
const PORT = Number(process.env.SNAPSHOT_SIMULATOR_PORT ?? "4371")
const BASE_URL = `http://127.0.0.1:${PORT}`

const snapshots: SnapshotSpec[] = [
  {
    name: "chat",
    title: "Chat Conversation",
    snapshot: "chat",
    viewport: { width: 1440, height: 900 },
  },
  {
    name: "agents",
    title: "Agent Workspace",
    snapshot: "agents",
    viewport: { width: 1440, height: 900 },
  },
  {
    name: "tablet-agents",
    title: "Tablet Agent Workspace",
    snapshot: "tablet-agents",
    viewport: { width: 900, height: 627 },
  },
  {
    name: "files",
    title: "Files",
    snapshot: "files",
    viewport: { width: 1440, height: 900 },
  },
  {
    name: "live-mode",
    title: "Live Mode",
    snapshot: "live-mode",
    viewport: { width: 1440, height: 900 },
  },
  {
    name: "mobile-chat",
    title: "Mobile Chat",
    snapshot: "mobile-chat",
    viewport: { width: 390, height: 760 },
  },
  {
    name: "mobile-files",
    title: "Mobile Files",
    snapshot: "mobile-files",
    viewport: { width: 390, height: 760 },
  },
]

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}

function wrapScreenshotDocument(params: {
  title: string
  theme: "light" | "dark"
  png: Buffer
}): string {
  const background = params.theme === "dark" ? "#121212" : "#f7f4ed"
  const base64 = params.png.toString("base64")

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Ditto Snapshot — ${escapeHtml(params.title)}</title>
    <style>
      html,
      body {
        width: 100%;
        height: 100%;
        margin: 0;
        overflow: hidden;
        background: ${background};
      }

      img {
        display: block;
        width: 100vw;
        height: 100vh;
        object-fit: cover;
      }
    </style>
  </head>
  <body>
    <img alt="${escapeHtml(params.title)}" src="data:image/png;base64,${base64}" />
  </body>
</html>
`
}

async function waitForServer() {
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    try {
      const response = await fetch(BASE_URL)
      if (response.ok) return
    } catch {
      // keep waiting
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 250))
  }

  throw new Error(`Timed out waiting for simulator at ${BASE_URL}`)
}

async function preparePage(
  page: Page,
  spec: SnapshotSpec,
  theme: "light" | "dark"
) {
  await page.setViewportSize(spec.viewport)
  await page.goto(
    `${BASE_URL}/?snapshot=${encodeURIComponent(spec.snapshot)}&snapshotTheme=${theme}`,
    { waitUntil: "domcontentloaded" }
  )
  await page.waitForFunction(
    () => document.documentElement.dataset.snapshotReady === "true",
    undefined,
    { timeout: 10_000 }
  )
  await page.waitForTimeout(spec.settleMs ?? 900)
}

await mkdir(SNAPSHOTS_DIR, { recursive: true })

const server = Bun.spawn(
  ["bun", "run", "simulator", "--host", "127.0.0.1", "--port", String(PORT)],
  {
    cwd: APP_DIR,
    env: {
      ...process.env,
      VITE_SIMULATOR: "true",
    },
    stdout: "pipe",
    stderr: "pipe",
  }
)

try {
  await waitForServer()

  const browser = await chromium.launch()
  try {
    for (const spec of snapshots) {
      for (const theme of ["light", "dark"] as const) {
        const page = await browser.newPage()
        page.on("console", (message) => {
          if (["error", "warning"].includes(message.type())) {
            console.log(`[browser:${message.type()}] ${message.text()}`)
          }
        })
        page.on("pageerror", (error) => {
          console.log(`[browser:pageerror] ${error.message}`)
        })

        let png: Buffer
        try {
          await preparePage(page, spec, theme)
          png = await page.screenshot({
            animations: "disabled",
            fullPage: false,
            type: "png",
          })
        } finally {
          await page.close()
        }

        const outputPath = resolve(SNAPSHOTS_DIR, `${spec.name}-${theme}.html`)
        await Bun.write(
          outputPath,
          wrapScreenshotDocument({
            title: spec.title,
            theme,
            png,
          })
        )
        console.log(`Wrote ${outputPath}`)
      }
    }
  } finally {
    await browser.close()
  }
} finally {
  server.kill()
  await server.exited
}
