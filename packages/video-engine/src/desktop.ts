/**
 * Ditto Desktop (the Electron shell in desktop/) on the simulator, for videos
 * that should show the real desktop app rather than a browser tab.
 *
 * The shell loads any loopback renderer URL when smoke hooks are on (see
 * resolveDesktopAppURL in desktop/security.ts), the same switch
 * `bun run test:desktop-simulator-smoke` uses. This launches the built shell
 * (`bunx electron-vite build --config electron.vite.config.ts` first) with
 * DITTO_DESKTOP_URL set to a simulator page, attaches Playwright over CDP and
 * returns the app's page. `Scene` records it like any other page: the frames
 * are the renderer, so build.py or an edit script draws the window around
 * them.
 *
 * Playwright's CDP attach to Electron hangs under Bun; run recorders that use
 * this with Node through tsx (`bunx tsx record.ts`).
 */
import { spawn } from "node:child_process"
import { existsSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { type Browser, chromium, type Page } from "playwright"
import { CURSOR_INIT, sleep } from "./record-lib"

export interface DesktopApp {
  browser: Browser
  page: Page
  /** Quits the shell and removes its throwaway profile. */
  close(): Promise<void>
}

export interface LaunchDesktopOptions {
  /** ditto-app checkout (default: the one this package lives in). */
  repo?: string
  /** CDP port (default 9351). */
  port?: number
  /** Extra Chromium switches for the shell. */
  args?: string[]
}

const repoRoot = () => resolve(import.meta.dirname, "../../..")

export function electronBinary(repo = repoRoot()): string {
  const mac = join(
    repo,
    "node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"
  )
  if (existsSync(mac)) return mac
  const other = join(repo, "node_modules/electron/dist/electron")
  if (existsSync(other)) return other
  throw new Error(
    "Electron is not installed: run `bun run desktop:install-electron`"
  )
}

/** Opens Ditto Desktop on `simURL`, a loopback simulator page. */
export async function launchDesktop(
  simURL: string,
  options: LaunchDesktopOptions = {}
): Promise<DesktopApp> {
  const url = new URL(simURL)
  if (!["127.0.0.1", "localhost"].includes(url.hostname))
    throw new Error(
      `Desktop loads only loopback simulator URLs, not ${url.host}`
    )
  const repo = options.repo ?? repoRoot()
  const main = join(repo, "dist-electron/main/main.js")
  if (!existsSync(main))
    throw new Error(
      "Build the shell first: bunx electron-vite build --config electron.vite.config.ts"
    )
  const port = options.port ?? 9351
  const profile = mkdtempSync(join(tmpdir(), "ditto-desktop-sim-"))
  const shell = spawn(
    electronBinary(repo),
    [
      main,
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profile}`,
      "--autoplay-policy=no-user-gesture-required",
      ...(options.args ?? []),
    ],
    {
      env: {
        ...process.env,
        DITTO_DESKTOP_ENABLE_SMOKE_HOOKS: "true",
        DITTO_DESKTOP_URL: url.toString(),
      },
      stdio: "ignore",
    }
  )
  const close = async () => {
    if (shell.exitCode === null && shell.signalCode === null) {
      const exited = new Promise((done) => shell.once("exit", done))
      shell.kill()
      await Promise.race([exited, sleep(5_000)])
    }
    // Chromium can still be flushing the profile as it exits.
    rmSync(profile, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 200,
    })
  }
  try {
    let browser: Browser | undefined
    for (let i = 0; i < 60 && !browser; i++) {
      browser = await chromium
        .connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 5_000 })
        .catch(() => undefined)
      if (!browser) await sleep(500)
    }
    if (!browser)
      throw new Error(`Ditto Desktop did not open its debugging port ${port}`)
    let page: Page | undefined
    for (let i = 0; i < 60 && !page; i++) {
      page = browser
        .contexts()
        .flatMap((c) => c.pages())
        .find((p) => p.url().startsWith(url.origin))
      if (!page) await sleep(500)
    }
    if (!page) throw new Error(`Ditto Desktop never opened ${url.origin}`)
    // Node loaders (tsx, esbuild keepNames) wrap functions passed to
    // page.evaluate in __name(); give every frame a no-op one.
    await page.addInitScript({ content: "globalThis.__name ??= (f) => f" })
    await page.addInitScript({ content: `(${CURSOR_INIT.toString()})()` })
    await page.reload()
    await page.waitForLoadState("domcontentloaded")
    return { browser, page, close }
  } catch (error) {
    await close()
    throw error
  }
}
