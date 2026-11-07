import { describe, expect, it } from "vitest"
import {
  DEFAULT_DESKTOP_DEV_URL,
  getManagedViteArgs,
  isDesktopDevURLAvailableStatus,
  parseDesktopDevArgs,
  resolveDesktopDevConfig,
} from "../scripts/desktop-dev-config"

describe("desktop dev launcher config", () => {
  it("defaults to the local Vite URL and manages Vite", () => {
    expect(resolveDesktopDevConfig({})).toEqual({
      desktopURL: DEFAULT_DESKTOP_DEV_URL,
      electronViteArgs: [],
      shouldManageVite: true,
    })
  })

  it("does not manage Vite when an explicit wrapped URL is provided", () => {
    expect(
      resolveDesktopDevConfig({
        DITTO_DESKTOP_URL: "https://assistant.heyditto.ai",
      })
    ).toEqual({
      desktopURL: "https://assistant.heyditto.ai",
      electronViteArgs: [],
      shouldManageVite: false,
    })
  })

  it("allows callers to disable managed Vite startup for localhost", () => {
    expect(
      resolveDesktopDevConfig({
        DITTO_DESKTOP_START_VITE: "false",
      })
    ).toEqual({
      desktopURL: DEFAULT_DESKTOP_DEV_URL,
      electronViteArgs: [],
      shouldManageVite: false,
    })
  })

  it("passes through explicit electron-vite dev arguments", () => {
    expect(
      resolveDesktopDevConfig({
        DITTO_DESKTOP_DEV_ARGS: "--remoteDebuggingPort=0 --noSandbox",
      })
    ).toEqual({
      desktopURL: DEFAULT_DESKTOP_DEV_URL,
      electronViteArgs: ["--remoteDebuggingPort=0", "--noSandbox"],
      shouldManageVite: true,
    })
  })

  it("ignores extra whitespace in explicit electron-vite dev arguments", () => {
    expect(
      parseDesktopDevArgs("  --remoteDebuggingPort=0   --debug  ")
    ).toEqual(["--remoteDebuggingPort=0", "--debug"])
  })

  it("starts managed Vite on the desktop dev URL port", () => {
    expect(getManagedViteArgs(DEFAULT_DESKTOP_DEV_URL)).toEqual([
      "--host",
      "127.0.0.1",
      "--port",
      "3000",
    ])
    expect(getManagedViteArgs("http://localhost:4311")).toEqual([
      "--host",
      "127.0.0.1",
      "--port",
      "4311",
    ])
  })

  it("treats non-5xx HEAD responses as available dev URLs", () => {
    expect(isDesktopDevURLAvailableStatus({ ok: true, status: 200 })).toBe(true)
    expect(isDesktopDevURLAvailableStatus({ ok: false, status: 404 })).toBe(
      true
    )
    expect(isDesktopDevURLAvailableStatus({ ok: false, status: 503 })).toBe(
      false
    )
  })
})
