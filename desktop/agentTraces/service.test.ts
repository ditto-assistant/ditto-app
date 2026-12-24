import { existsSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { SecretCipher } from "../localWallet"

const ipcHandlers = new Map<string, (...args: unknown[]) => Promise<unknown>>()

vi.mock("electron", () => ({
  app: { getPath: () => "/tmp" },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: () => Buffer.alloc(0),
    decryptString: () => "",
  },
  ipcMain: {
    handle: (
      channel: string,
      handler: (...args: unknown[]) => Promise<unknown>
    ) => {
      ipcHandlers.set(channel, handler)
    },
  },
}))

import {
  registerAgentTraceBackup,
  validateTrustedDittoApiBase,
} from "./service"
import { AGENT_TRACE_LOCAL_DIR, AGENT_TRACE_VAULT_FILE } from "./vault"

const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "ditto-trace-service-test-"))
  tempDirs.push(dir)
  return dir
}

function makeFakeCipher(): SecretCipher {
  return {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => "gnome_libsecret",
    encryptString: (plainText: string) =>
      Buffer.from(
        `sealed:${Buffer.from(plainText, "utf8").toString("base64")}`
      ),
    decryptString: (encrypted: Buffer) => {
      const raw = encrypted.toString("utf8")
      return Buffer.from(raw.slice("sealed:".length), "base64").toString("utf8")
    },
  }
}

afterEach(() => {
  ipcHandlers.clear()
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe("agentTraceBackup main-process service security boundaries", () => {
  it("accepts only https://heyditto.ai and https://*.heyditto.ai origins", () => {
    expect(validateTrustedDittoApiBase("https://api.heyditto.ai")).toBe(
      "https://api.heyditto.ai"
    )
    expect(
      validateTrustedDittoApiBase("https://pr-123-api.heyditto.ai/extra")
    ).toBe("https://pr-123-api.heyditto.ai")
    expect(validateTrustedDittoApiBase("https://heyditto.ai")).toBe(
      "https://heyditto.ai"
    )
    expect(validateTrustedDittoApiBase("https://evil.example")).toBeNull()
    expect(
      validateTrustedDittoApiBase("https://api.heyditto.ai.evil.com")
    ).toBeNull()
    expect(validateTrustedDittoApiBase("http://api.heyditto.ai")).toBeNull()
    expect(
      validateTrustedDittoApiBase("https://user:pw@api.heyditto.ai")
    ).toBeNull()
  })

  it("distinguishes shutting_down from untrusted_sender and wipes vault + index on clearForSignOut", async () => {
    const userDataDir = makeTempDir()
    const homeDir = makeTempDir()
    let quitting = false
    let trusted = true

    const handle = registerAgentTraceBackup({
      trustedSender: () => trusted,
      isQuitting: () => quitting,
      logError: () => {},
      userDataDir,
      homeDir,
      cipher: makeFakeCipher(),
    })

    const fakeEvent = {}
    const indexHandler = ipcHandlers.get(
      "desktop:agent-trace-backup:discover-and-index"
    )!
    const backupHandler = ipcHandlers.get(
      "desktop:agent-trace-backup:backup-now"
    )!
    const wipeHandler = ipcHandlers.get(
      "desktop:agent-trace-backup:wipe-local"
    )!

    // Trusted sender during normal run creates vault + encrypted index.
    const indexRes = await indexHandler(fakeEvent, { flagEnabled: true })
    expect((indexRes as { ok: boolean }).ok).toBe(true)
    const vaultPath = join(
      userDataDir,
      AGENT_TRACE_LOCAL_DIR,
      AGENT_TRACE_VAULT_FILE
    )
    expect(existsSync(vaultPath)).toBe(true)

    // Attacker origin rejected before network call.
    const badBackup = await backupHandler(fakeEvent, {
      flagEnabled: true,
      userId: "u1",
      apiBase: "https://attacker.example",
      authToken: "secret-jwt",
    })
    expect(badBackup).toEqual({ ok: false, code: "invalid_input" })

    // Trusted sender during shutdown receives shutting_down (not untrusted_sender).
    quitting = true
    expect(await indexHandler(fakeEvent, { flagEnabled: true })).toEqual({
      ok: false,
      code: "shutting_down",
    })
    expect(await wipeHandler(fakeEvent)).toEqual({
      ok: false,
      code: "shutting_down",
    })

    // Untrusted sender receives untrusted_sender.
    trusted = false
    quitting = false
    expect(await indexHandler(fakeEvent, { flagEnabled: true })).toEqual({
      ok: false,
      code: "untrusted_sender",
    })
    expect(await wipeHandler(fakeEvent)).toEqual({
      ok: false,
      code: "untrusted_sender",
    })

    // Sign-out destroys vault and index files on disk so next account cannot read them.
    await handle.clearForSignOut()
    expect(existsSync(vaultPath)).toBe(false)
  })
})
