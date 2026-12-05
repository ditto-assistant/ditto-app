/**
 * Whether Playwright's Chromium is installed. Playwright resolves the browser
 * location itself, so PLAYWRIGHT_BROWSERS_PATH (including `0`, the in-package
 * install) is respected.
 */
import { existsSync } from "node:fs"

export async function chromiumInstalled(): Promise<boolean> {
  try {
    const { chromium } = await import("playwright")
    const path = chromium.executablePath()
    return !!path && existsSync(path)
  } catch {
    return false
  }
}
