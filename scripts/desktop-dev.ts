#!/usr/bin/env bun

import {
  getManagedViteArgs,
  isDesktopDevURLAvailableStatus,
  resolveDesktopDevConfig,
} from "./desktop-dev-config"

const { desktopURL, electronViteArgs, shouldManageVite } =
  resolveDesktopDevConfig(process.env)

const childProcesses: Array<ReturnType<typeof Bun.spawn>> = []

function spawnProcess(command: string[], env: Record<string, string> = {}) {
  const child = Bun.spawn(command, {
    env: { ...process.env, ...env },
    stderr: "inherit",
    stdout: "inherit",
  })
  childProcesses.push(child)
  return child
}

async function isURLAvailable(url: string): Promise<boolean> {
  try {
    const response = await fetch(url, { method: "HEAD" })
    return isDesktopDevURLAvailableStatus({
      ok: response.ok,
      status: response.status,
    })
  } catch {
    return false
  }
}

async function waitForURL(url: string, timeoutMs = 30_000): Promise<void> {
  const startedAt = Date.now()
  while (Date.now() - startedAt < timeoutMs) {
    if (await isURLAvailable(url)) return
    await Bun.sleep(500)
  }

  throw new Error(`Timed out waiting for ${url}`)
}

function shutdown() {
  for (const child of childProcesses) {
    child.kill()
  }
}

process.on("SIGINT", () => {
  shutdown()
  process.exit(130)
})

process.on("SIGTERM", () => {
  shutdown()
  process.exit(143)
})

if (shouldManageVite && !(await isURLAvailable(desktopURL))) {
  spawnProcess(["bun", "run", "start", "--", ...getManagedViteArgs(desktopURL)])
}

await waitForURL(desktopURL)

const electronVite = spawnProcess(
  [
    "bunx",
    "electron-vite",
    "dev",
    "--config",
    "electron.vite.config.ts",
    ...electronViteArgs,
  ],
  {
    DITTO_DESKTOP_URL: desktopURL,
  }
)

const exitCode = await electronVite.exited
shutdown()
process.exit(exitCode)
