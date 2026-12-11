#!/usr/bin/env bun
/**
 * Live QA for Instagram-held scheduling (`instagram_native_schedule`,
 * DITTO-3681) against real instagram.com, in Ditto Desktop's local Chrome
 * profile (the DITTO-3260 `browser-profile`).
 *
 * Runs the production `InstagramCdpDriver` over a CDP port instead of
 * Ditto Desktop's `--remote-debugging-pipe`. Quit Ditto Desktop's browser
 * first: Chrome refuses to open one profile twice.
 *
 *   bun scripts/tests/instagram-native-schedule-live.ts launch
 *     Opens Chrome on the profile at instagram.com/accounts/login/. Sign in
 *     yourself; this script never types credentials.
 *   bun scripts/tests/instagram-native-schedule-live.ts status
 *     Prints the signed-in username (DOM probe only).
 *   bun scripts/tests/instagram-native-schedule-live.ts upload-only --image a.jpg
 *     Converts and uploads one photo. Uploads publish nothing.
 *   bun scripts/tests/instagram-native-schedule-live.ts schedule \
 *       --username you --image a.jpg [--image b.jpg] --at 2026-12-14T17:00:00Z \
 *       --caption "..." --confirm
 *     Creates a real post held by Instagram. Requires --confirm. Delete it
 *     from the Instagram app's scheduled content afterwards.
 *
 * Options: --profile <dir> (default ~/Library/Application Support/Ditto/
 * browser-profile), --port <n> (default 9333), --out <dir> for screenshots
 * (default /tmp/ditto-instagram-native-qa).
 */
import { spawn } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { InstagramCdpDriver } from "../../desktop/instagramCdpDriver"
import {
  buildNativeUploadExpression,
  sanitizeNativeUploadResult,
} from "../../desktop/instagramNativeSchedule"
import type { BrowserRuntime } from "../../desktop/localBrowser"

const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
const HOME_URL = "https://www.instagram.com/"
const LOGIN_URL = "https://www.instagram.com/accounts/login/"

interface Args {
  readonly command: string
  readonly profile: string
  readonly port: number
  readonly out: string
  readonly images: string[]
  readonly username?: string
  readonly at?: string
  readonly caption: string
  readonly confirm: boolean
}

function parseArgs(argv: string[]): Args {
  const images: string[] = []
  const flags = new Map<string, string>()
  let confirm = false
  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === "--confirm") confirm = true
    else if (arg === "--image") images.push(path.resolve(argv[++i] ?? ""))
    else if (arg.startsWith("--")) flags.set(arg.slice(2), argv[++i] ?? "")
  }
  return {
    command: argv[0] ?? "",
    profile:
      flags.get("profile") ??
      path.join(
        os.homedir(),
        "Library/Application Support/Ditto/browser-profile"
      ),
    port: Number(flags.get("port") ?? 9333),
    out: flags.get("out") ?? "/tmp/ditto-instagram-native-qa",
    images,
    username: flags.get("username"),
    at: flags.get("at"),
    caption: flags.get("caption") ?? "",
    confirm,
  }
}

function mimeFor(file: string): "image/jpeg" | "image/png" | "image/webp" {
  const ext = path.extname(file).toLowerCase()
  if (ext === ".png") return "image/png"
  if (ext === ".webp") return "image/webp"
  return "image/jpeg"
}

/** Minimal flattened-session CDP client over the browser websocket. */
async function connectCdp(port: number) {
  const version = (await (
    await fetch(`http://127.0.0.1:${port}/json/version`)
  ).json()) as { webSocketDebuggerUrl: string }
  const ws = new WebSocket(version.webSocketDebuggerUrl)
  await new Promise<void>((resolve, reject) => {
    ws.addEventListener("open", () => resolve(), { once: true })
    ws.addEventListener(
      "error",
      () => reject(new Error("CDP connect failed")),
      {
        once: true,
      }
    )
  })
  let nextId = 1
  const pending = new Map<
    number,
    { resolve: (v: unknown) => void; reject: (e: Error) => void }
  >()
  const failPending = () => {
    for (const waiter of pending.values()) {
      waiter.reject(new Error("CDP connection closed"))
    }
    pending.clear()
  }
  ws.addEventListener("close", failPending)
  ws.addEventListener("error", failPending)
  ws.addEventListener("message", (event) => {
    const msg = JSON.parse(String(event.data)) as {
      id?: number
      result?: unknown
      error?: { message?: string }
    }
    if (typeof msg.id !== "number") return
    const waiter = pending.get(msg.id)
    if (!waiter) return
    pending.delete(msg.id)
    if (msg.error) waiter.reject(new Error(msg.error.message ?? "CDP error"))
    else waiter.resolve(msg.result)
  })
  const send = (
    method: string,
    params: Record<string, unknown> = {},
    opts?: { sessionId?: string }
  ): Promise<unknown> => {
    const id = nextId++
    ws.send(
      JSON.stringify({
        id,
        method,
        params,
        ...(opts?.sessionId ? { sessionId: opts.sessionId } : {}),
      })
    )
    return new Promise((resolve, reject) =>
      pending.set(id, { resolve, reject })
    )
  }
  return { send, close: () => ws.close() }
}

function runtimeFor(cdp: Awaited<ReturnType<typeof connectCdp>>) {
  const unsupported = async (): Promise<never> => {
    throw new Error("not used by the Instagram driver in this script")
  }
  return {
    status: () => ({ running: true }),
    discoverBrowsers: () => ({ recommended: { binaryPath: CHROME } }),
    launch: unsupported,
    ensureRunning: async () => ({ running: true }),
    relaunch: unsupported,
    getWindowBounds: unsupported,
    setWindowBounds: unsupported,
    setWindowState: unsupported,
    stopAutomation: unsupported,
    close: unsupported,
    wipeProfile: unsupported,
    getProfileDir: () => "",
    sendCdp: cdp.send,
  } as unknown as BrowserRuntime
}

async function withInstagramSession<T>(
  cdp: Awaited<ReturnType<typeof connectCdp>>,
  fn: (sessionId: string) => Promise<T>
): Promise<T> {
  const targets = (await cdp.send("Target.getTargets")) as {
    targetInfos: { targetId: string; type: string; url: string }[]
  }
  let target = targets.targetInfos.find(
    (t) => t.type === "page" && t.url.startsWith(HOME_URL)
  )?.targetId
  if (!target) {
    target = (
      (await cdp.send("Target.createTarget", { url: HOME_URL })) as {
        targetId: string
      }
    ).targetId
    await new Promise((r) => setTimeout(r, 4000))
  }
  const { sessionId } = (await cdp.send("Target.attachToTarget", {
    targetId: target,
    flatten: true,
  })) as { sessionId: string }
  try {
    return await fn(sessionId)
  } finally {
    await cdp.send("Target.detachFromTarget", { sessionId }).catch(() => {})
  }
}

async function screenshot(
  cdp: Awaited<ReturnType<typeof connectCdp>>,
  out: string,
  name: string,
  url?: string
): Promise<string> {
  fs.mkdirSync(out, { recursive: true })
  return withInstagramSession(cdp, async (sessionId) => {
    if (url) {
      await cdp.send("Page.navigate", { url }, { sessionId })
      await new Promise((r) => setTimeout(r, 5000))
    }
    const shot = (await cdp.send(
      "Page.captureScreenshot",
      { format: "png" },
      { sessionId }
    )) as { data: string }
    const file = path.join(out, `${name}.png`)
    fs.writeFileSync(file, Buffer.from(shot.data, "base64"))
    return file
  })
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2))
  if (args.command === "launch") {
    fs.mkdirSync(args.profile, { recursive: true })
    const child = spawn(
      CHROME,
      [
        `--user-data-dir=${args.profile}`,
        `--remote-debugging-port=${args.port}`,
        "--no-first-run",
        "--no-default-browser-check",
        LOGIN_URL,
      ],
      { detached: true, stdio: "ignore" }
    )
    await new Promise<void>((resolve) => {
      child.once("error", (err) => {
        console.error(`Could not launch Chrome at ${CHROME}: ${err.message}`)
        process.exitCode = 1
        resolve()
      })
      child.once("spawn", () => {
        child.unref()
        console.log(
          `Opened Chrome on ${args.profile} (CDP ${args.port}). Sign in to Instagram in that window.`
        )
        resolve()
      })
    })
    return
  }

  const cdp = await connectCdp(args.port)
  try {
    const driver = new InstagramCdpDriver({ getRuntime: () => runtimeFor(cdp) })
    if (args.command === "status") {
      const { targetId } = await driver.openHomeTab()
      await new Promise((r) => setTimeout(r, 3000))
      const probe = await driver.probeSession(targetId)
      console.log(
        JSON.stringify(
          { signedIn: probe.signedIn, username: probe.username },
          null,
          2
        )
      )
      return
    }

    if (args.command === "upload-only") {
      const image = args.images[0]
      if (!image) throw new Error("--image is required")
      const result = await withInstagramSession(cdp, async (sessionId) => {
        const evaluated = (await cdp.send(
          "Runtime.evaluate",
          {
            expression: buildNativeUploadExpression({
              base64: fs.readFileSync(image).toString("base64"),
              mimeType: mimeFor(image),
              isSidecar: false,
            }),
            awaitPromise: true,
            returnByValue: true,
          },
          { sessionId }
        )) as { result?: { value?: unknown } }
        return sanitizeNativeUploadResult(evaluated.result?.value)
      })
      console.log(JSON.stringify(result, null, 2))
      return
    }

    if (args.command === "schedule") {
      if (!args.confirm) {
        throw new Error(
          "schedule creates a real Instagram post; pass --confirm to run it"
        )
      }
      if (!args.username || !args.at || args.images.length === 0) {
        throw new Error(
          "--username, --at and at least one --image are required"
        )
      }
      const scheduledForMs = Date.parse(args.at)
      if (!Number.isFinite(scheduledForMs)) throw new Error("invalid --at")
      const result = await driver.scheduleNative({
        media: args.images.map((p) => ({ path: p, mimeType: mimeFor(p) })),
        caption: args.caption,
        scheduledForMs,
        expectedUsername: args.username,
        onBeforeConfigure: () => console.log("configure dispatched"),
      })
      console.log(JSON.stringify(result, null, 2))
      console.log(
        "screenshot:",
        await screenshot(cdp, args.out, `schedule-${result.outcome}`)
      )
      return
    }

    throw new Error(`unknown command: ${args.command || "(none)"}`)
  } finally {
    cdp.close()
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
