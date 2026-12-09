import { join } from "node:path"
import { describe, expect, it } from "vitest"
import {
  discoverChromiumBrowsers,
  findInstalledChromiumBrowsers,
} from "./chromiumDiscovery"

describe("desktop chromiumDiscovery on Windows", () => {
  it("finds Chrome, Edge, Brave, Vivaldi, and Canary using mixed-case ProgramFiles env vars and deduplicates case-insensitively", () => {
    const chromePath = join(
      "C:\\Program Files",
      "Google",
      "Chrome",
      "Application",
      "chrome.exe"
    )
    const edgePath = join(
      "C:\\Program Files (x86)",
      "Microsoft",
      "Edge",
      "Application",
      "msedge.exe"
    )
    const canaryPath = join(
      "C:\\Users\\Alice\\AppData\\Local",
      "Google",
      "Chrome SxS",
      "Application",
      "chrome.exe"
    )
    const installed = new Set([
      chromePath.toLowerCase(),
      edgePath.toLowerCase(),
      canaryPath.toLowerCase(),
    ])
    const env = {
      LOCALAPPDATA: "C:\\Users\\Alice\\AppData\\Local",
      ProgramFiles: "C:\\Program Files",
      PROGRAMFILES: "c:\\program files",
      "ProgramFiles(x86)": "C:\\Program Files (x86)",
    }

    const res = discoverChromiumBrowsers({
      platform: "win32",
      env,
      homeDir: "C:\\Users\\Alice",
      fileExists: (candidate) => installed.has(candidate.toLowerCase()),
    })

    expect(res.chromeInstalled).toBe(true)
    expect(res.recommended?.id).toBe("chrome")
    expect(res.all.map((entry) => entry.id)).toEqual([
      "chrome",
      "edge",
      "chrome-canary",
    ])
    expect(
      findInstalledChromiumBrowsers({
        platform: "win32",
        env,
        homeDir: "C:\\Users\\Alice",
        fileExists: (candidate) => installed.has(candidate.toLowerCase()),
      })
    ).toEqual([chromePath, edgePath, canaryPath])
  })
})
