import { mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import type { SecretCipher } from "./localWallet"
import { type XLocalTokenRecord, XLocalVault } from "./xLocalVault"

function makeFakeCipher(opts?: {
  available?: boolean
  backend?: string
}): SecretCipher {
  const available = opts?.available ?? true
  const backend = opts?.backend ?? "gnome_libsecret"
  return {
    isEncryptionAvailable: () => available,
    getSelectedStorageBackend: () => backend,
    encryptString: (plainText: string) =>
      Buffer.from(`sealed:${Buffer.from(plainText, "utf8").toString("hex")}`),
    decryptString: (encrypted: Buffer) => {
      const text = encrypted.toString("utf8")
      if (!text.startsWith("sealed:")) throw new Error("corrupt")
      return Buffer.from(text.slice("sealed:".length), "hex").toString("utf8")
    },
  }
}

const SAMPLE_RECORD: XLocalTokenRecord = {
  accessToken: "x_access_secret_token_991122",
  refreshToken: "x_refresh_secret_token_883344",
  tokenType: "bearer",
  scopes: ["tweet.read", "tweet.write", "users.read", "offline.access"],
  expiresAtMs: 1_900_000_000_000,
  connectedAt: "2026-12-05T22:00:00.000Z",
  account: {
    id: "123456789",
    username: "ditto_tester",
    name: "Ditto Tester",
  },
}

describe("XLocalVault", () => {
  const tempDirs: string[] = []
  const makeDir = () => {
    const dir = mkdtempSync(join(tmpdir(), "ditto-x-vault-"))
    tempDirs.push(dir)
    return dir
  }

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it("seals tokens via safeStorage and never writes plaintext tokens to disk", () => {
    const dir = makeDir()
    const vault = new XLocalVault(dir, makeFakeCipher(), "darwin")

    expect(vault.available()).toBe(true)
    expect(vault.storageBackend()).toBe("macos_keychain")

    vault.save(SAMPLE_RECORD)

    const onDisk = readFileSync(vault.file, "utf8")
    expect(onDisk).not.toContain(SAMPLE_RECORD.accessToken)
    expect(onDisk).not.toContain(SAMPLE_RECORD.refreshToken!)

    const loaded = vault.read()
    expect(loaded).toEqual(SAMPLE_RECORD)

    vault.clear()
    expect(vault.read()).toBeNull()
  })

  it("fails closed when OS keychain encryption is unavailable or uses basic_text on Linux", () => {
    const dir = makeDir()
    const unavailableVault = new XLocalVault(
      dir,
      makeFakeCipher({ available: false }),
      "darwin"
    )
    expect(unavailableVault.available()).toBe(false)
    expect(unavailableVault.storageBackend()).toBe("unavailable")
    expect(() => unavailableVault.save(SAMPLE_RECORD)).toThrow(
      /keychain encryption is unavailable/i
    )

    const basicTextVault = new XLocalVault(
      dir,
      makeFakeCipher({ available: true, backend: "basic_text" }),
      "linux"
    )
    expect(basicTextVault.available()).toBe(false)
    expect(() => basicTextVault.save(SAMPLE_RECORD)).toThrow(
      /keychain encryption is unavailable/i
    )
  })

  it("refuses symlinks at the vault path", () => {
    const dir = makeDir()
    const target = join(dir, "other.json")
    const vault = new XLocalVault(dir, makeFakeCipher(), "darwin")
    symlinkSync(target, vault.file)

    expect(() => vault.save(SAMPLE_RECORD)).toThrow(/symlink/i)
    expect(vault.read()).toBeNull()
  })
})
