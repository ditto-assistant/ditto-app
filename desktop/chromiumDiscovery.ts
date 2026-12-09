import { existsSync } from "node:fs"
import { homedir } from "node:os"
import { delimiter, join } from "node:path"

export const CHROME_DOWNLOAD_URL = "https://www.google.com/chrome/"

export interface FindBrowsersDeps {
  readonly platform?: NodeJS.Platform
  readonly env?: NodeJS.ProcessEnv
  readonly homeDir?: string
  readonly fileExists?: (path: string) => boolean
}

export interface DiscoveredChromiumBrowser {
  readonly id: string
  readonly name: string
  readonly binaryPath: string
  readonly isPrimary: boolean
  readonly isFallback: boolean
}

export interface BrowserInstallPrompt {
  readonly required: boolean
  readonly title: string
  readonly message: string
  readonly downloadUrl: string
}

export interface ChromiumDiscoveryResult {
  readonly chromeInstalled: boolean
  readonly recommended: DiscoveredChromiumBrowser | null
  readonly fallbacks: readonly DiscoveredChromiumBrowser[]
  readonly all: readonly DiscoveredChromiumBrowser[]
  readonly installPrompt: BrowserInstallPrompt
}

function buildCandidates(
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
  home: string
): DiscoveredChromiumBrowser[] {
  const entries: DiscoveredChromiumBrowser[] = []
  if (typeof env.DITTO_CHROME_BIN === "string" && env.DITTO_CHROME_BIN.trim()) {
    entries.push({
      id: "custom",
      name: "Chromium (DITTO_CHROME_BIN)",
      binaryPath: env.DITTO_CHROME_BIN.trim(),
      isPrimary: true,
      isFallback: false,
    })
  }

  if (platform === "darwin") {
    const defs = [
      {
        id: "chrome",
        name: "Google Chrome",
        rel: "Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        isPrimary: true,
        isFallback: false,
      },
      {
        id: "edge",
        name: "Microsoft Edge",
        rel: "Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
        isPrimary: false,
        isFallback: true,
      },
      {
        id: "brave",
        name: "Brave Browser",
        rel: "Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
        isPrimary: false,
        isFallback: true,
      },
      {
        id: "vivaldi",
        name: "Vivaldi",
        rel: "Applications/Vivaldi.app/Contents/MacOS/Vivaldi",
        isPrimary: false,
        isFallback: true,
      },
      {
        id: "chrome-canary",
        name: "Google Chrome Canary",
        rel: "Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary",
        isPrimary: false,
        isFallback: true,
      },
      {
        id: "chromium",
        name: "Chromium",
        rel: "Applications/Chromium.app/Contents/MacOS/Chromium",
        isPrimary: false,
        isFallback: true,
      },
    ] as const
    for (const def of defs) {
      entries.push({
        id: def.id,
        name: def.name,
        binaryPath: `/${def.rel}`,
        isPrimary: def.isPrimary,
        isFallback: def.isFallback,
      })
      entries.push({
        id: def.id,
        name: def.name,
        binaryPath: join(home, def.rel),
        isPrimary: def.isPrimary,
        isFallback: def.isFallback,
      })
    }
  } else if (platform === "win32") {
    const roots = [
      env.LOCALAPPDATA,
      env.ProgramFiles,
      env.PROGRAMFILES,
      env["ProgramFiles(x86)"],
      env["PROGRAMFILES(X86)"],
    ].filter((value): value is string => Boolean(value))
    const defs = [
      {
        id: "chrome",
        name: "Google Chrome",
        rel: join("Google", "Chrome", "Application", "chrome.exe"),
        isPrimary: true,
        isFallback: false,
      },
      {
        id: "edge",
        name: "Microsoft Edge",
        rel: join("Microsoft", "Edge", "Application", "msedge.exe"),
        isPrimary: false,
        isFallback: true,
      },
      {
        id: "brave",
        name: "Brave Browser",
        rel: join("BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
        isPrimary: false,
        isFallback: true,
      },
      {
        id: "vivaldi",
        name: "Vivaldi",
        rel: join("Vivaldi", "Application", "vivaldi.exe"),
        isPrimary: false,
        isFallback: true,
      },
      {
        id: "chrome-canary",
        name: "Google Chrome Canary",
        rel: join("Google", "Chrome SxS", "Application", "chrome.exe"),
        isPrimary: false,
        isFallback: true,
      },
      {
        id: "chromium",
        name: "Chromium",
        rel: join("Chromium", "Application", "chrome.exe"),
        isPrimary: false,
        isFallback: true,
      },
    ] as const
    for (const def of defs) {
      for (const root of roots) {
        entries.push({
          id: def.id,
          name: def.name,
          binaryPath: join(root, def.rel),
          isPrimary: def.isPrimary,
          isFallback: def.isFallback,
        })
      }
    }
  } else {
    const searchDirs = [
      ...(env.PATH ? env.PATH.split(delimiter).filter(Boolean) : []),
      "/usr/bin",
      "/usr/local/bin",
      "/snap/bin",
    ]
    const defs = [
      {
        id: "chrome",
        name: "Google Chrome",
        bin: "google-chrome",
        isPrimary: true,
        isFallback: false,
      },
      {
        id: "chrome",
        name: "Google Chrome",
        bin: "google-chrome-stable",
        isPrimary: true,
        isFallback: false,
      },
      {
        id: "edge",
        name: "Microsoft Edge",
        bin: "microsoft-edge",
        isPrimary: false,
        isFallback: true,
      },
      {
        id: "edge",
        name: "Microsoft Edge",
        bin: "microsoft-edge-stable",
        isPrimary: false,
        isFallback: true,
      },
      {
        id: "brave",
        name: "Brave Browser",
        bin: "brave-browser",
        isPrimary: false,
        isFallback: true,
      },
      {
        id: "vivaldi",
        name: "Vivaldi",
        bin: "vivaldi",
        isPrimary: false,
        isFallback: true,
      },
      {
        id: "chromium",
        name: "Chromium",
        bin: "chromium",
        isPrimary: false,
        isFallback: true,
      },
      {
        id: "chromium",
        name: "Chromium",
        bin: "chromium-browser",
        isPrimary: false,
        isFallback: true,
      },
    ] as const
    for (const def of defs) {
      for (const dir of searchDirs) {
        entries.push({
          id: def.id,
          name: def.name,
          binaryPath: join(dir, def.bin),
          isPrimary: def.isPrimary,
          isFallback: def.isFallback,
        })
      }
    }
  }

  return entries
}

/**
 * Discovers installed Chromium-family browsers in priority order (Google Chrome
 * primary; Edge, Brave, and Vivaldi fallbacks) and constructs an install prompt
 * when Google Chrome is missing.
 */
export function discoverChromiumBrowsers(
  deps: FindBrowsersDeps = {}
): ChromiumDiscoveryResult {
  const platform = deps.platform ?? process.platform
  const env = deps.env ?? process.env
  const home = deps.homeDir ?? homedir()
  const fileExists = deps.fileExists ?? existsSync

  const seen = new Set<string>()
  const all: DiscoveredChromiumBrowser[] = []
  for (const entry of buildCandidates(platform, env, home)) {
    const dedupeKey =
      platform === "win32" ? entry.binaryPath.toLowerCase() : entry.binaryPath
    if (seen.has(dedupeKey)) continue
    seen.add(dedupeKey)
    if (fileExists(entry.binaryPath)) {
      all.push(entry)
    }
  }

  const primary = all.find((entry) => entry.isPrimary) ?? null
  const fallbacks = all.filter((entry) => !entry.isPrimary)
  const recommended = primary ?? fallbacks[0] ?? null
  const chromeInstalled = Boolean(primary)

  let installPrompt: BrowserInstallPrompt
  if (chromeInstalled) {
    installPrompt = {
      required: false,
      title: "",
      message: "",
      downloadUrl: CHROME_DOWNLOAD_URL,
    }
  } else if (fallbacks.length > 0) {
    const names = [...new Set(fallbacks.map((b) => b.name))].join(", ")
    installPrompt = {
      required: false,
      title: "Google Chrome recommended",
      message: `Google Chrome is not installed. Ditto can use ${names} as a fallback, or you can install Google Chrome for full DRM and Google sign-in parity.`,
      downloadUrl: CHROME_DOWNLOAD_URL,
    }
  } else {
    installPrompt = {
      required: true,
      title: "Install Google Chrome",
      message:
        "Google Chrome (or Brave, Microsoft Edge, or Vivaldi) is required to run Ditto's isolated local browser.",
      downloadUrl: CHROME_DOWNLOAD_URL,
    }
  }

  return {
    chromeInstalled,
    recommended,
    fallbacks,
    all,
    installPrompt,
  }
}

/**
 * Returns installed Chromium-family browser binary paths in priority order.
 * Shared by both `desktop/googleMessagesBrowser.ts` and the P4 local browser.
 */
export function findInstalledChromiumBrowsers(
  deps: FindBrowsersDeps = {}
): string[] {
  return discoverChromiumBrowsers(deps).all.map((entry) => entry.binaryPath)
}
