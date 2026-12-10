import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("electron", () => ({
  app: { getPath: () => "/tmp", isReady: () => true },
  BrowserWindow: { getAllWindows: () => [] },
  dialog: { showMessageBox: vi.fn() },
  ipcMain: { handle: vi.fn() },
  systemPreferences: {
    canPromptTouchID: () => false,
    promptTouchID: vi.fn(),
  },
}))
import {
  type InstagramDriverLike,
  InstagramLocalAuthError,
  InstagramLocalSessionManager,
} from "./instagramLocalAuth"
import { InstagramLocalStateStore } from "./instagramLocalState"

const tempDirs: string[] = []
function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "ditto-ig-auth-test-"))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe("InstagramLocalSessionManager", () => {
  it("opens instagram.com login tab, waits for user sign-in, stores metadata only, and disconnects cleanly", async () => {
    const dir = makeTempDir()
    const store = new InstagramLocalStateStore(dir)
    let probeCount = 0
    const driver: InstagramDriverLike = {
      openLoginTab: vi.fn(async () => ({ targetId: "tab-1" })),
      openHomeTab: vi.fn(async () => ({ targetId: "tab-1" })),
      probeSession: vi.fn(async () => {
        probeCount += 1
        if (probeCount < 2) {
          return {
            signedIn: false,
            onLoginOrChallenge: true,
            username: "",
            displayName: "",
            currentUrl: "https://www.instagram.com/accounts/login/",
          }
        }
        return {
          signedIn: true,
          onLoginOrChallenge: false,
          username: "creator.handle",
          displayName: "Creator Handle",
          currentUrl: "https://www.instagram.com/",
        }
      }),
      clearOriginSession: vi.fn(async () => true),
    }

    const onDisconnect = vi.fn()
    const manager = new InstagramLocalSessionManager({
      store,
      driver,
      pollIntervalMs: 1,
      signInTimeoutMs: 5_000,
      onDisconnectOrStop: onDisconnect,
    })

    expect(manager.status().connected).toBe(false)
    expect(manager.status().storageBackend).toBe("local_chrome_profile")

    const connected = await manager.connect()
    expect(connected.connected).toBe(true)
    expect(connected.account?.username).toBe("creator.handle")
    expect(connected.policy.writeApprovalMode).toBe("always_ask")

    const abortSignal = manager.getAbortSignal()
    const disc = await manager.disconnect()
    expect(disc).toEqual({ disconnected: true, clearedBrowserSession: true })
    expect(abortSignal.aborted).toBe(true)
    expect(onDisconnect).toHaveBeenCalledTimes(1)
    expect(manager.status().connected).toBe(false)
  })

  it("requires out-of-renderer confirmation before weakening write approval mode", async () => {
    const dir = makeTempDir()
    const store = new InstagramLocalStateStore(dir)
    store.save({
      connectedAt: "2026-12-09T14:00:00.000Z",
      account: { username: "studio.ditto", name: "Ditto" },
      policy: { requireUserPresence: false, writeApprovalMode: "always_ask" },
    })

    const driver: InstagramDriverLike = {
      openLoginTab: vi.fn(async () => ({ targetId: "t1" })),
      openHomeTab: vi.fn(async () => ({ targetId: "t1" })),
      probeSession: vi.fn(async () => ({
        signedIn: true,
        onLoginOrChallenge: false,
        username: "studio.ditto",
        displayName: "Ditto",
        currentUrl: "https://www.instagram.com/",
      })),
      clearOriginSession: vi.fn(async () => true),
    }

    const confirmDowngrade = vi.fn(async () => {
      throw new InstagramLocalAuthError("user_presence_denied")
    })
    const manager = new InstagramLocalSessionManager({
      store,
      driver,
      confirmPolicyDowngrade: confirmDowngrade,
    })

    await expect(
      manager.updatePolicy({ writeApprovalMode: "allow_autonomous" })
    ).rejects.toMatchObject({ code: "user_presence_denied" })
    expect(confirmDowngrade).toHaveBeenCalledTimes(1)
    expect(manager.getSessionPolicy().writeApprovalMode).toBe("always_ask")
  })

  it("refuses to persist a placeholder account when signed-in probe has no usable username", async () => {
    const dir = makeTempDir()
    const store = new InstagramLocalStateStore(dir)
    const driver: InstagramDriverLike = {
      openLoginTab: vi.fn(async () => ({ targetId: "t1" })),
      openHomeTab: vi.fn(async () => ({ targetId: "t1" })),
      probeSession: vi.fn(async () => ({
        signedIn: true,
        onLoginOrChallenge: false,
        username: "   ",
        displayName: "Blank",
        currentUrl: "https://www.instagram.com/",
      })),
      clearOriginSession: vi.fn(async () => true),
    }

    const manager = new InstagramLocalSessionManager({
      store,
      driver,
      pollIntervalMs: 1,
      signInTimeoutMs: 500,
    })

    await expect(manager.connect()).rejects.toMatchObject({ code: "failed" })
    expect(manager.status().connected).toBe(false)
    expect(store.read()).toBeNull()
  })
})
