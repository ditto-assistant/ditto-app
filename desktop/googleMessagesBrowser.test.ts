// @vitest-environment node
import type { ChildProcess } from "node:child_process"
import { EventEmitter } from "node:events"
import { existsSync, rmSync, writeFileSync } from "node:fs"
import type { AddressInfo } from "node:net"
import { delimiter, join } from "node:path"
import { describe, expect, it, vi } from "vitest"
import { WebSocketServer } from "ws"
import {
  buildIsolatedBrowserArgs,
  type CdpWebSocket,
  findInstalledChromiumBrowsers,
  parseDevToolsActivePort,
  signInWithIsolatedBrowser,
} from "./googleMessagesBrowser"

class FakeChildProcess extends EventEmitter {
  exitCode: number | null = null
  signalCode: NodeJS.Signals | null = null
  kill = vi.fn((signal?: NodeJS.Signals) => {
    this.signalCode = signal ?? "SIGTERM"
    this.emit("exit", null, this.signalCode)
    return true
  })

  markExited(code = 0) {
    if (this.exitCode !== null || this.signalCode !== null) return
    this.exitCode = code
    this.emit("exit", code, null)
  }
}

class FakeCdpWebSocket implements CdpWebSocket {
  private listeners = new Map<string, Set<(event: unknown) => void>>()
  readonly sent: Array<{ id: number; method: string; params?: unknown }> = []
  closed = false

  constructor(
    private readonly handler: (
      method: string,
      params: unknown
    ) => unknown | Promise<unknown>
  ) {
    queueMicrotask(() => {
      if (!this.closed) this.emit("open", {})
    })
  }

  addEventListener(type: string, listener: (event: unknown) => void) {
    let set = this.listeners.get(type)
    if (!set) {
      set = new Set()
      this.listeners.set(type, set)
    }
    set.add(listener)
  }

  removeEventListener(type: string, listener: (event: unknown) => void) {
    this.listeners.get(type)?.delete(listener)
  }

  send(data: string) {
    const req = JSON.parse(data) as {
      id: number
      method: string
      params?: unknown
    }
    this.sent.push(req)
    void Promise.resolve(this.handler(req.method, req.params))
      .then((result) => {
        if (!this.closed) {
          this.emit("message", {
            data: JSON.stringify({ id: req.id, result: result ?? {} }),
          })
        }
      })
      .catch((error: unknown) => {
        if (!this.closed) {
          this.emit("message", {
            data: JSON.stringify({
              id: req.id,
              error: {
                message: error instanceof Error ? error.message : String(error),
              },
            }),
          })
        }
      })
  }

  close() {
    if (this.closed) return
    this.closed = true
    this.emit("close", {})
  }

  private emit(type: string, event: unknown) {
    for (const listener of [...(this.listeners.get(type) ?? [])]) {
      listener(event)
    }
  }
}

describe("parseDevToolsActivePort", () => {
  it("accepts a valid loopback port and browser DevTools path", () => {
    expect(
      parseDevToolsActivePort(
        "56815\n/devtools/browser/93e6415f-207c-4796-af64-7b21adebd864\n"
      )
    ).toEqual({
      port: 56815,
      wsPath: "/devtools/browser/93e6415f-207c-4796-af64-7b21adebd864",
      url: "ws://127.0.0.1:56815/devtools/browser/93e6415f-207c-4796-af64-7b21adebd864",
    })
  })

  it.each([
    "",
    "56815\n",
    "0\n/devtools/browser/abc",
    "70000\n/devtools/browser/abc",
    "notaport\n/devtools/browser/abc",
    "56815\n/devtools/page/abc",
    "56815\n/devtools/browser/abc?evil=1",
    "56815\n@evil.example/devtools/browser/abc",
    "56815\n/devtools/browser/../../etc/passwd",
  ])("rejects malformed DevToolsActivePort input %j", (raw) => {
    expect(parseDevToolsActivePort(raw)).toBeNull()
  })
})

describe("findInstalledChromiumBrowsers", () => {
  it("prefers Google Chrome over Edge and Brave on macOS", () => {
    const installed = new Set([
      "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    ])
    expect(
      findInstalledChromiumBrowsers({
        platform: "darwin",
        homeDir: "/Users/tester",
        fileExists: (p) => installed.has(p),
      })
    ).toEqual([
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
      "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
    ])
  })

  it("discovers per-user ~/Applications installs for Vivaldi, Canary, and Chromium on macOS", () => {
    const installed = new Set([
      join("/Users/tester/Applications/Chromium.app/Contents/MacOS/Chromium"),
      join("/Users/tester/Applications/Vivaldi.app/Contents/MacOS/Vivaldi"),
      join(
        "/Users/tester/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary"
      ),
    ])
    expect(
      findInstalledChromiumBrowsers({
        platform: "darwin",
        homeDir: "/Users/tester",
        fileExists: (p) => installed.has(p),
      })
    ).toEqual([
      join("/Users/tester/Applications/Vivaldi.app/Contents/MacOS/Vivaldi"),
      join(
        "/Users/tester/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary"
      ),
      join("/Users/tester/Applications/Chromium.app/Contents/MacOS/Chromium"),
    ])
  })

  it("finds Edge and Chrome from Windows program roots", () => {
    const edgePath = join(
      "C:\\Program Files (x86)",
      "Microsoft",
      "Edge",
      "Application",
      "msedge.exe"
    )
    const chromePath = join(
      "C:\\Users\\t\\AppData\\Local",
      "Google",
      "Chrome",
      "Application",
      "chrome.exe"
    )
    const installed = new Set([edgePath, chromePath])
    expect(
      findInstalledChromiumBrowsers({
        platform: "win32",
        env: {
          LOCALAPPDATA: "C:\\Users\\t\\AppData\\Local",
          "PROGRAMFILES(X86)": "C:\\Program Files (x86)",
        },
        fileExists: (p) => installed.has(p),
      })
    ).toEqual([chromePath, edgePath])
  })

  it("finds installed Chromium browsers on Linux PATH", () => {
    const installed = new Set([
      join("/usr/bin/google-chrome"),
      join("/usr/bin/chromium"),
    ])
    expect(
      findInstalledChromiumBrowsers({
        platform: "linux",
        env: { PATH: ["/usr/local/bin", "/usr/bin"].join(delimiter) },
        fileExists: (p) => installed.has(p),
      })
    ).toEqual([join("/usr/bin/google-chrome"), join("/usr/bin/chromium")])
  })
})

describe("buildIsolatedBrowserArgs", () => {
  it("uses an isolated profile, loopback ephemeral CDP, and app mode without --enable-automation", () => {
    const args = buildIsolatedBrowserArgs(
      "/tmp/ditto-profile",
      "https://accounts.google.com/AccountChooser?continue=https://messages.google.com/web/config"
    )
    expect(args).toContain("--user-data-dir=/tmp/ditto-profile")
    expect(args).toContain("--remote-debugging-port=0")
    expect(args).toContain("--remote-debugging-address=127.0.0.1")
    expect(args).toContain("--test-type")
    expect(args).toContain("--disable-blink-features=AutomationControlled")
    expect(args).toContain(
      "--app=https://accounts.google.com/AccountChooser?continue=https://messages.google.com/web/config"
    )
    expect(args).not.toContain("--enable-automation")
    expect(args.some((arg) => arg.startsWith("--remote-allow-origins"))).toBe(
      false
    )
  })
})

describe("signInWithIsolatedBrowser", () => {
  it.each([false, true])(
    "private=%s: captures allowlisted Google Messages cookies, closes the browser, and wipes the temp profile",
    async (privateWindow) => {
      let profileDir = ""
      let child!: FakeChildProcess
      let ws!: FakeCdpWebSocket
      let pollCount = 0
      let targetCount = 0

      const outcome = await signInWithIsolatedBrowser({
        privateWindow,
        binaryPath: "/fake/chrome",
        signInUrl:
          "https://accounts.google.com/AccountChooser?continue=https://messages.google.com/web/config",
        timeoutMs: 10_000,
        pollIntervalMs: 10,
        startupTimeoutMs: 2_000,
        spawnProcess: (_bin, args) => {
          expect(args.includes("--no-startup-window")).toBe(privateWindow)
          const dirArg = args.find((arg) => arg.startsWith("--user-data-dir="))
          profileDir = dirArg!.slice("--user-data-dir=".length)
          child = new FakeChildProcess()
          writeFileSync(
            join(profileDir, "DevToolsActivePort"),
            "43210\n/devtools/browser/test-id\n"
          )
          return child as unknown as ChildProcess
        },
        createWebSocket: (url) => {
          expect(url).toBe("ws://127.0.0.1:43210/devtools/browser/test-id")
          ws = new FakeCdpWebSocket((method) => {
            if (method === "Target.createBrowserContext")
              return { browserContextId: "login" }
            if (method === "Storage.getCookies") {
              pollCount += 1
              if (pollCount === 1) return { cookies: [] }
              return {
                cookies: [
                  { name: "SID", value: "sid", domain: ".google.com" },
                  { name: "HSID", value: "hsid", domain: ".google.com" },
                  { name: "SSID", value: "ssid", domain: ".google.com" },
                  { name: "APISID", value: "apisid", domain: ".google.com" },
                  { name: "SAPISID", value: "sapisid", domain: ".google.com" },
                  {
                    name: "OSID",
                    value: "osid",
                    domain: "messages.google.com",
                  },
                  {
                    name: "__Secure-OtherApp",
                    value: "drop-me",
                    domain: ".google.com",
                  },
                  { name: "SID", value: "evil", domain: "evil.example" },
                ],
              }
            }
            if (method === "Target.getTargets") {
              return {
                // The last window disappears as the second cookie read becomes ready.
                targetInfos:
                  ++targetCount === 1
                    ? [{ type: "page", browserContextId: "login" }]
                    : [],
              }
            }
            if (method === "Browser.close") {
              child.markExited(0)
              return {}
            }
            return {}
          })
          return ws
        },
      })

      expect(outcome).toEqual({
        status: "completed",
        result: {
          ok: true,
          cookies: {
            SID: "sid",
            HSID: "hsid",
            SSID: "ssid",
            APISID: "apisid",
            SAPISID: "sapisid",
            OSID: "osid",
          },
        },
      })
      if (privateWindow) {
        expect(
          ws.sent.find((m) => m.method === "Target.createTarget")?.params
        ).toMatchObject({
          browserContextId: "login",
          newWindow: true,
          url: expect.stringContaining("https://accounts.google.com/"),
        })
        expect(
          ws.sent
            .filter((m) => m.method === "Storage.getCookies")
            .map((m) => m.params)
        ).toEqual([
          { browserContextId: "login" },
          { browserContextId: "login" },
        ])
      }
      expect(ws.sent.some((m) => m.method === "Browser.close")).toBe(true)
      expect(existsSync(profileDir)).toBe(false)
    }
  )

  it.each([false, true])(
    "private=%s: detects macOS window close when all page targets disappear and shuts down the browser",
    async (privateWindow) => {
      let profileDir = ""
      let child!: FakeChildProcess
      let targetPolls = 0

      const outcome = await signInWithIsolatedBrowser({
        privateWindow,
        binaryPath: "/fake/chrome",
        signInUrl:
          "https://accounts.google.com/AccountChooser?continue=https://messages.google.com/web/config",
        timeoutMs: 10_000,
        pollIntervalMs: 10,
        startupTimeoutMs: 2_000,
        spawnProcess: (_bin, args) => {
          profileDir = args
            .find((arg) => arg.startsWith("--user-data-dir="))!
            .slice("--user-data-dir=".length)
          child = new FakeChildProcess()
          writeFileSync(
            join(profileDir, "DevToolsActivePort"),
            "43211\n/devtools/browser/mac-close\n"
          )
          return child as unknown as ChildProcess
        },
        createWebSocket: () =>
          new FakeCdpWebSocket((method) => {
            if (method === "Target.createBrowserContext")
              return { browserContextId: "login" }
            if (method === "Storage.getCookies") {
              if (privateWindow && targetPolls > 0)
                throw new Error("Context disposed")
              return { cookies: [] }
            }
            if (method === "Target.getTargets") {
              targetPolls += 1
              return {
                targetInfos:
                  targetPolls === 1
                    ? [{ type: "page", browserContextId: "login" }]
                    : privateWindow
                      ? [{ type: "page", browserContextId: "other" }]
                      : [],
              }
            }
            if (method === "Browser.close") {
              child.markExited(0)
              return {}
            }
            return {}
          }),
      })

      expect(outcome).toEqual({
        status: "completed",
        result: { ok: false, code: "closed" },
      })
      expect(existsSync(profileDir)).toBe(false)
    }
  )

  it("returns launch-failed and wipes the profile when the browser exits before exposing DevToolsActivePort", async () => {
    let profileDir = ""
    const outcome = await signInWithIsolatedBrowser({
      binaryPath: "/fake/broken-chrome",
      signInUrl:
        "https://accounts.google.com/AccountChooser?continue=https://messages.google.com/web/config",
      timeoutMs: 10_000,
      pollIntervalMs: 10,
      startupTimeoutMs: 500,
      spawnProcess: (_bin, args) => {
        profileDir = args
          .find((arg) => arg.startsWith("--user-data-dir="))!
          .slice("--user-data-dir=".length)
        const child = new FakeChildProcess()
        queueMicrotask(() => child.markExited(1))
        return child as unknown as ChildProcess
      },
    })

    expect(outcome).toEqual({ status: "launch-failed" })
    expect(existsSync(profileDir)).toBe(false)
  })

  it("cancels cleanly during sign-in without falling back", async () => {
    let profileDir = ""
    let child!: FakeChildProcess
    let cancelFn: ((code: "closed" | "superseded") => void) | undefined

    const promise = signInWithIsolatedBrowser({
      binaryPath: "/fake/chrome",
      signInUrl:
        "https://accounts.google.com/AccountChooser?continue=https://messages.google.com/web/config",
      timeoutMs: 10_000,
      pollIntervalMs: 50,
      startupTimeoutMs: 2_000,
      onRegisterCancel: (cancel) => {
        cancelFn = cancel
      },
      spawnProcess: (_bin, args) => {
        profileDir = args
          .find((arg) => arg.startsWith("--user-data-dir="))!
          .slice("--user-data-dir=".length)
        child = new FakeChildProcess()
        writeFileSync(
          join(profileDir, "DevToolsActivePort"),
          "43212\n/devtools/browser/cancel-test\n"
        )
        return child as unknown as ChildProcess
      },
      createWebSocket: () =>
        new FakeCdpWebSocket((method) => {
          if (method === "Storage.getCookies") {
            queueMicrotask(() => cancelFn?.("superseded"))
            return { cookies: [] }
          }
          if (method === "Target.getTargets") {
            return { targetInfos: [{ type: "page" }] }
          }
          if (method === "Browser.close") {
            child.markExited(0)
            return {}
          }
          return {}
        }),
    })

    await expect(promise).resolves.toEqual({
      status: "completed",
      result: { ok: false, code: "superseded" },
    })
    expect(existsSync(profileDir)).toBe(false)
  })

  it("classifies a non-zero browser crash after CDP disconnect as failed rather than closed", async () => {
    let profileDir = ""
    let child!: FakeChildProcess
    let ws!: FakeCdpWebSocket

    const outcome = await signInWithIsolatedBrowser({
      binaryPath: "/fake/chrome",
      signInUrl:
        "https://accounts.google.com/AccountChooser?continue=https://messages.google.com/web/config",
      timeoutMs: 10_000,
      pollIntervalMs: 10,
      startupTimeoutMs: 2_000,
      spawnProcess: (_bin, args) => {
        profileDir = args
          .find((arg) => arg.startsWith("--user-data-dir="))!
          .slice("--user-data-dir=".length)
        child = new FakeChildProcess()
        writeFileSync(
          join(profileDir, "DevToolsActivePort"),
          "43213\n/devtools/browser/crash-test\n"
        )
        return child as unknown as ChildProcess
      },
      createWebSocket: () => {
        let targetCalls = 0
        ws = new FakeCdpWebSocket((method) => {
          if (method === "Storage.getCookies") return { cookies: [] }
          if (method === "Target.getTargets") {
            targetCalls += 1
            if (targetCalls === 2) {
              queueMicrotask(() => {
                ws.close()
                setTimeout(() => child.markExited(139), 20)
              })
            }
            return { targetInfos: [{ type: "page" }] }
          }
          return {}
        })
        return ws
      },
    })

    expect(outcome).toEqual({
      status: "completed",
      result: { ok: false, code: "failed" },
    })
    expect(existsSync(profileDir)).toBe(false)
  })

  it("treats a browser that never opens a page target as a retryable launch-failed outcome", async () => {
    let profileDir = ""
    let child!: FakeChildProcess

    const outcome = await signInWithIsolatedBrowser({
      binaryPath: "/fake/chrome",
      signInUrl:
        "https://accounts.google.com/AccountChooser?continue=https://messages.google.com/web/config",
      timeoutMs: 10_000,
      pollIntervalMs: 10,
      startupTimeoutMs: 2_000,
      zeroPagePollThreshold: 3,
      spawnProcess: (_bin, args) => {
        profileDir = args
          .find((arg) => arg.startsWith("--user-data-dir="))!
          .slice("--user-data-dir=".length)
        child = new FakeChildProcess()
        writeFileSync(
          join(profileDir, "DevToolsActivePort"),
          "43214\n/devtools/browser/no-page\n"
        )
        return child as unknown as ChildProcess
      },
      createWebSocket: () =>
        new FakeCdpWebSocket((method) => {
          if (method === "Storage.getCookies") return { cookies: [] }
          if (method === "Target.getTargets") return { targetInfos: [] }
          if (method === "Browser.close") {
            child.markExited(0)
            return {}
          }
          return {}
        }),
    })

    expect(outcome).toEqual({ status: "launch-failed" })
    expect(existsSync(profileDir)).toBe(false)
  })

  it("treats a pre-page browser exit after DevTools connected as retryable launch-failed", async () => {
    let profileDir = ""
    let child!: FakeChildProcess

    const outcome = await signInWithIsolatedBrowser({
      binaryPath: "/fake/chrome",
      signInUrl:
        "https://accounts.google.com/AccountChooser?continue=https://messages.google.com/web/config",
      timeoutMs: 10_000,
      pollIntervalMs: 10,
      startupTimeoutMs: 2_000,
      spawnProcess: (_bin, args) => {
        profileDir = args
          .find((arg) => arg.startsWith("--user-data-dir="))!
          .slice("--user-data-dir=".length)
        child = new FakeChildProcess()
        writeFileSync(
          join(profileDir, "DevToolsActivePort"),
          "43215\n/devtools/browser/pre-page-exit\n"
        )
        return child as unknown as ChildProcess
      },
      createWebSocket: () =>
        new FakeCdpWebSocket((method) => {
          if (method === "Storage.getCookies") return { cookies: [] }
          if (method === "Target.getTargets") {
            queueMicrotask(() => child.markExited(1))
            return { targetInfos: [] }
          }
          return {}
        }),
    })

    expect(outcome).toEqual({ status: "launch-failed" })
    expect(existsSync(profileDir)).toBe(false)
  })

  it("connects with the default main-process WebSocket without sending an Origin header", async () => {
    let seenOrigin: string | undefined = "sentinel"
    let profileDir = ""
    let child!: FakeChildProcess

    const wss = new WebSocketServer({
      host: "127.0.0.1",
      port: 0,
      path: "/devtools/browser/origin-check",
    })
    await new Promise<void>((resolve) => wss.once("listening", () => resolve()))
    const { port } = wss.address() as AddressInfo

    wss.on("connection", (socket, request) => {
      seenOrigin = request.headers.origin
      socket.on("message", (raw) => {
        const req = JSON.parse(String(raw)) as { id: number; method: string }
        if (req.method === "Storage.getCookies") {
          socket.send(
            JSON.stringify({
              id: req.id,
              result: {
                cookies: [
                  { name: "SID", value: "sid", domain: ".google.com" },
                  { name: "HSID", value: "hsid", domain: ".google.com" },
                  { name: "SSID", value: "ssid", domain: ".google.com" },
                  { name: "APISID", value: "apisid", domain: ".google.com" },
                  { name: "SAPISID", value: "sapisid", domain: ".google.com" },
                  {
                    name: "OSID",
                    value: "osid",
                    domain: "messages.google.com",
                  },
                ],
              },
            })
          )
          return
        }
        if (req.method === "Browser.close") {
          socket.send(JSON.stringify({ id: req.id, result: {} }))
          child.markExited(0)
          return
        }
        socket.send(JSON.stringify({ id: req.id, result: {} }))
      })
    })

    try {
      const outcome = await signInWithIsolatedBrowser({
        binaryPath: "/fake/chrome",
        signInUrl:
          "https://accounts.google.com/AccountChooser?continue=https://messages.google.com/web/config",
        timeoutMs: 10_000,
        pollIntervalMs: 10,
        startupTimeoutMs: 2_000,
        spawnProcess: (_bin, args) => {
          profileDir = args
            .find((arg) => arg.startsWith("--user-data-dir="))!
            .slice("--user-data-dir=".length)
          child = new FakeChildProcess()
          writeFileSync(
            join(profileDir, "DevToolsActivePort"),
            `${port}\n/devtools/browser/origin-check\n`
          )
          return child as unknown as ChildProcess
        },
      })

      expect(seenOrigin).toBeUndefined()
      expect(outcome).toEqual({
        status: "completed",
        result: {
          ok: true,
          cookies: {
            SID: "sid",
            HSID: "hsid",
            SSID: "ssid",
            APISID: "apisid",
            SAPISID: "sapisid",
            OSID: "osid",
          },
        },
      })
      expect(existsSync(profileDir)).toBe(false)
    } finally {
      await new Promise<void>((resolve) => wss.close(() => resolve()))
    }
  })

  it("logs the leftover profile path when temp profile deletion fails", async () => {
    let profileDir = ""
    const logError = vi.fn()
    const cleanupError = new Error("EBUSY")

    try {
      const outcome = await signInWithIsolatedBrowser({
        binaryPath: "/fake/broken-chrome",
        signInUrl:
          "https://accounts.google.com/AccountChooser?continue=https://messages.google.com/web/config",
        timeoutMs: 10_000,
        pollIntervalMs: 10,
        startupTimeoutMs: 500,
        logError,
        removeDir: () => Promise.reject(cleanupError),
        spawnProcess: (_bin, args) => {
          profileDir = args
            .find((arg) => arg.startsWith("--user-data-dir="))!
            .slice("--user-data-dir=".length)
          const child = new FakeChildProcess()
          queueMicrotask(() => child.markExited(1))
          return child as unknown as ChildProcess
        },
      })

      expect(outcome).toEqual({ status: "launch-failed" })
      expect(logError).toHaveBeenCalledWith(
        `Failed to delete Google Messages sign-in temp profile ${profileDir}`,
        cleanupError
      )
    } finally {
      if (profileDir) rmSync(profileDir, { recursive: true, force: true })
    }
  })

  it("does not reject when the cleanup error logger itself throws", async () => {
    let profileDir = ""

    try {
      const outcome = await signInWithIsolatedBrowser({
        binaryPath: "/fake/broken-chrome",
        signInUrl:
          "https://accounts.google.com/AccountChooser?continue=https://messages.google.com/web/config",
        timeoutMs: 10_000,
        pollIntervalMs: 10,
        startupTimeoutMs: 500,
        logError: () => {
          throw new Error("logger failed")
        },
        removeDir: () => Promise.reject(new Error("EBUSY")),
        spawnProcess: (_bin, args) => {
          profileDir = args
            .find((arg) => arg.startsWith("--user-data-dir="))!
            .slice("--user-data-dir=".length)
          const child = new FakeChildProcess()
          queueMicrotask(() => child.markExited(1))
          return child as unknown as ChildProcess
        },
      })

      expect(outcome).toEqual({ status: "launch-failed" })
    } finally {
      if (profileDir) rmSync(profileDir, { recursive: true, force: true })
    }
  })
})
