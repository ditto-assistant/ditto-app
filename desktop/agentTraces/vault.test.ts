import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import type { SecretCipher } from "../localWallet"
import { AgentTraceVault } from "./vault"

const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "ditto-trace-vault-test-"))
  tempDirs.push(dir)
  return dir
}

function makeFakeCipher(available = true): SecretCipher {
  return {
    isEncryptionAvailable: () => available,
    getSelectedStorageBackend: () => "gnome_libsecret",
    encryptString: (plainText: string) =>
      Buffer.from(
        `sealed:${Buffer.from(plainText, "utf8").toString("base64")}`
      ),
    decryptString: (encrypted: Buffer) => {
      const raw = encrypted.toString("utf8")
      if (!raw.startsWith("sealed:")) throw new Error("bad fake ciphertext")
      return Buffer.from(raw.slice("sealed:".length), "base64").toString("utf8")
    },
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe("AgentTraceVault", () => {
  it("seals BRK and local index DEK via OS keychain cipher and never writes raw hex to disk", () => {
    const dir = makeTempDir()
    const vault = new AgentTraceVault(dir, makeFakeCipher(true))
    expect(vault.isAvailable()).toBe(true)
    expect(vault.hasVault()).toBe(false)

    const first = vault.ensureKeys()
    expect(first.backupRootKey.length).toBe(32)
    expect(first.localIndexDek.length).toBe(32)
    expect(first.deviceId.startsWith("dev_")).toBe(true)
    expect(vault.hasVault()).toBe(true)

    // Raw key hex must never appear in plaintext on disk.
    const onDisk = readFileSync(vault.filePath, "utf8")
    expect(onDisk).not.toContain(first.backupRootKey.toString("hex"))
    expect(onDisk).not.toContain(first.localIndexDek.toString("hex"))

    // Subsequent ensureKeys returns identical keys.
    const second = vault.ensureKeys()
    expect(second.backupRootKey.equals(first.backupRootKey)).toBe(true)
    expect(second.localIndexDek.equals(first.localIndexDek)).toBe(true)
    expect(second.deviceId).toBe(first.deviceId)

    // Importing a different BRK into a populated vault refuses by default so
    // existing encrypted snapshots are not silently orphaned.
    const recoveryHex = "ab".repeat(32)
    expect(() => vault.importBackupRootKeyHex(recoveryHex)).toThrow(
      /already holds a different backup root key/i
    )
    // Re-importing the same key is idempotent, and explicit overwrite succeeds.
    expect(
      vault
        .importBackupRootKeyHex(first.backupRootKey.toString("hex"))
        .backupRootKey.equals(first.backupRootKey)
    ).toBe(true)
    const imported = vault.importBackupRootKeyHex(recoveryHex, {
      overwrite: true,
    })
    expect(imported.backupRootKey.toString("hex")).toBe(recoveryHex)
    expect(imported.deviceId).toBe(first.deviceId)

    vault.destroyAll()
    expect(existsSync(vault.filePath)).toBe(false)
  })

  it("fails closed when OS keychain is unavailable or vault path is a symlink", () => {
    const dir = makeTempDir()
    const unavailableVault = new AgentTraceVault(dir, makeFakeCipher(false))
    expect(unavailableVault.isAvailable()).toBe(false)
    expect(() => unavailableVault.ensureKeys()).toThrow()

    const linkTarget = join(dir, "evil-target")
    writeFileSync(linkTarget, "{}")
    symlinkSync(linkTarget, join(dir, "agent-traces"))
    const symlinkVault = new AgentTraceVault(dir, makeFakeCipher(true))
    expect(() => symlinkVault.ensureKeys()).toThrow(/symlink/i)
  })
})
