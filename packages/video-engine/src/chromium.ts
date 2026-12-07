/**
 * Whether Playwright's Chromium is installed. Playwright resolves the browser
 * location itself, so PLAYWRIGHT_BROWSERS_PATH (including `0`, the in-package
 * install) is respected.
 *
 * The engine only launches headless, which Playwright serves from
 * `chromium-headless-shell`, so an install with only the shell
 * (`playwright install --only-shell chromium`, as the Ditto Code runner image
 * does) counts too.
 */
import { existsSync, readdirSync } from "node:fs"
import { basename, dirname } from "node:path"

/**
 * The headless shell next to a Chromium executable path: the
 * `chromium_headless_shell-<revision>` directory beside `chromium-<revision>`.
 */
export function headlessShellDir(executable: string): string | null {
  let dir = dirname(executable)
  while (dir !== dirname(dir)) {
    const m = /^chromium-(\d+)$/.exec(basename(dir))
    if (m) {
      const root = dirname(dir)
      const shell = `chromium_headless_shell-${m[1]}`
      try {
        // Playwright writes INSTALLATION_COMPLETE last: a directory without
        // it is an interrupted download, which setup.sh must reinstall.
        return readdirSync(root).includes(shell) &&
          existsSync(`${root}/${shell}/INSTALLATION_COMPLETE`)
          ? `${root}/${shell}`
          : null
      } catch {
        return null
      }
    }
    dir = dirname(dir)
  }
  return null
}

export async function chromiumInstalled(): Promise<boolean> {
  try {
    const { chromium } = await import("playwright")
    const path = chromium.executablePath()
    return !!path && (existsSync(path) || headlessShellDir(path) !== null)
  } catch {
    return false
  }
}
