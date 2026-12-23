import {
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import {
  GOOGLE_MESSAGES_VAULT_FILE,
  GoogleMessagesVault,
} from "./googleMessagesVault"
import type { SecretCipher } from "./localWallet"

function createMockCipher(overrides: Partial<SecretCipher> = {}): SecretCipher {
  return {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => "gnome_libsecret",
    encryptString: (plaintext: string) =>
      Buffer.from(`SEALED:${Buffer.from(plaintext, "utf8").toString("hex")}`),
    decryptString: (ciphertext: Buffer) => {
      const text = ciphertext.toString("utf8")
      if (!text.startsWith("SEALED:")) {
        throw new Error("invalid ciphertext")
      }
      return Buffer.from(text.slice("SEALED:".length), "hex").toString("utf8")
    },
    ...overrides,
  }
}

const tempDirs: string[] = []
function makeDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "ditto-gm-vault-test-"))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe("GoogleMessagesVault", () => {
  it("seals and unseals the bridge session without writing plaintext to disk", () => {
    const dir = makeDir()
    const vault = new GoogleMessagesVault(dir, createMockCipher(), "darwin")

    expect(vault.available()).toBe(true)
    expect(vault.read()).toBeNull()

    const secretSession = "super-secret-tachyon-session-token-123456"
    vault.save({
      accountId: "gm-pixel-abc123",
      displayName: "Pixel 9",
      session: secretSession,
    })

    const filePath = join(dir, GOOGLE_MESSAGES_VAULT_FILE)
    const rawOnDisk = readFileSync(filePath, "utf8")
    expect(rawOnDisk).not.toContain(secretSession)
    if (process.platform !== "win32") {
      expect(statSync(filePath).mode & 0o777).toBe(0o600)
    }

    expect(vault.read()).toEqual({
      accountId: "gm-pixel-abc123",
      displayName: "Pixel 9",
      session: secretSession,
    })

    vault.clear()
    expect(vault.read()).toBeNull()
  })

  it("fails closed when OS keychain encryption is unavailable or uses basic_text on Linux", () => {
    const dir = makeDir()
    const unavailableVault = new GoogleMessagesVault(
      dir,
      createMockCipher({ isEncryptionAvailable: () => false }),
      "darwin"
    )
    expect(unavailableVault.available()).toBe(false)
    expect(() =>
      unavailableVault.save({
        accountId: "gm-1",
        displayName: "Phone",
        session: "secret",
      })
    ).toThrow(/keychain encryption is unavailable/i)

    const basicTextLinuxVault = new GoogleMessagesVault(
      dir,
      createMockCipher({ getSelectedStorageBackend: () => "basic_text" }),
      "linux"
    )
    expect(basicTextLinuxVault.available()).toBe(false)
    expect(() =>
      basicTextLinuxVault.save({
        accountId: "gm-1",
        displayName: "Phone",
        session: "secret",
      })
    ).toThrow(/keychain encryption is unavailable/i)
  })

  it("refuses symlinked vault files on read and write", () => {
    const dir = makeDir()
    const target = join(dir, "other.json")
    writeFileSync(target, "{}")
    symlinkSync(target, join(dir, GOOGLE_MESSAGES_VAULT_FILE))

    const vault = new GoogleMessagesVault(dir, createMockCipher(), "darwin")
    expect(vault.read()).toBeNull()
    expect(() =>
      vault.save({
        accountId: "gm-1",
        displayName: "Phone",
        session: "secret",
      })
    ).toThrow(/refusing symlink/i)
  })

  it("inspects absent, valid, and invalid vaults non-destructively without deleting credentials", () => {
    const dir = makeDir()
    const filePath = join(dir, GOOGLE_MESSAGES_VAULT_FILE)
    const cipher = createMockCipher()
    const vault = new GoogleMessagesVault(dir, cipher, "darwin")

    expect(vault.inspect()).toEqual({ state: "absent" })

    vault.save({
      accountId: "gm-pixel-1",
      displayName: "Pixel 9",
      session: "secret-session-token",
    })
    const rawSaved = readFileSync(filePath, "utf8")
    expect(vault.inspect()).toMatchObject({
      state: "valid",
      version: 1,
      ownerAccountHash: null,
      record: {
        accountId: "gm-pixel-1",
        displayName: "Pixel 9",
        session: "secret-session-token",
      },
    })

    // Decryption failure (e.g. keychain identity change on unsigned build) reports
    // decryption_failed and leaves the vault file intact on disk.
    const brokenDecryptVault = new GoogleMessagesVault(
      dir,
      createMockCipher({
        decryptString: () => {
          throw new Error("keychain key changed")
        },
      }),
      "darwin"
    )
    expect(brokenDecryptVault.inspect()).toEqual({
      state: "invalid",
      reason: "decryption_failed",
      accountId: "gm-pixel-1",
      displayName: "Pixel 9",
    })
    expect(readFileSync(filePath, "utf8")).toBe(rawSaved)

    // Keychain unavailable reports keychain_unavailable and leaves file intact.
    const lockedVault = new GoogleMessagesVault(
      dir,
      createMockCipher({ isEncryptionAvailable: () => false }),
      "darwin"
    )
    expect(lockedVault.inspect()).toEqual({
      state: "invalid",
      reason: "keychain_unavailable",
      accountId: "gm-pixel-1",
      displayName: "Pixel 9",
    })
    expect(readFileSync(filePath, "utf8")).toBe(rawSaved)

    // Corrupt JSON reports corrupt_envelope and does not delete the file.
    writeFileSync(filePath, "{corrupt-json", { mode: 0o600 })
    expect(vault.inspect()).toEqual({
      state: "invalid",
      reason: "corrupt_envelope",
    })
    expect(readFileSync(filePath, "utf8")).toBe("{corrupt-json")
  })

  it("migrates v1 -> v2 idempotently and supports legacy-file migration", () => {
    const dir = makeDir()
    const filePath = join(dir, GOOGLE_MESSAGES_VAULT_FILE)
    const cipher = createMockCipher()
    const vault = new GoogleMessagesVault(dir, cipher, "darwin")
    const ownerHash = "0123456789abcdef0123456789abcdef"

    // Seed a v1 vault.
    vault.save({
      accountId: "gm-pixel-9",
      displayName: "Pixel 9",
      session: "tachyon-session-v1",
    })
    expect(JSON.parse(readFileSync(filePath, "utf8")).v).toBe(1)

    // First migration upgrades v1 -> v2.
    const first = vault.migrate({
      ownerAccountHash: ownerHash,
      appVersion: "3.298.0",
      now: () => new Date("2026-12-09T12:00:00.000Z"),
    })
    expect(first).toEqual({
      status: "migrated",
      fromVersion: 1,
      toVersion: 2,
      preservedExisting: true,
    })
    const rawAfterFirst = readFileSync(filePath, "utf8")
    const parsedAfterFirst = JSON.parse(rawAfterFirst)
    expect(parsedAfterFirst.v).toBe(2)
    expect(parsedAfterFirst.ownerAccountHash).toBe(ownerHash)
    expect(parsedAfterFirst.appVersion).toBe("3.298.0")
    expect(rawAfterFirst).not.toContain("tachyon-session-v1")

    // Repeat migrations are idempotent and do not rewrite the file.
    const second = vault.migrate({
      ownerAccountHash: ownerHash,
      appVersion: "3.299.0",
    })
    const third = vault.migrate({
      ownerAccountHash: ownerHash,
      appVersion: "3.300.0",
    })
    expect(second).toEqual({
      status: "already_current",
      version: 2,
      preservedExisting: true,
    })
    expect(third).toEqual({
      status: "already_current",
      version: 2,
      preservedExisting: true,
    })
    expect(readFileSync(filePath, "utf8")).toBe(rawAfterFirst)
    expect(vault.read({ expectedOwnerAccountHash: ownerHash })).toEqual({
      accountId: "gm-pixel-9",
      displayName: "Pixel 9",
      session: "tachyon-session-v1",
    })
    // Owner mismatch is detected without deleting the file, and migrate() never adopts another account's v2 vault.
    const otherOwnerHash = "fedcba9876543210fedcba9876543210"
    expect(
      vault.inspect({
        expectedOwnerAccountHash: otherOwnerHash,
      })
    ).toEqual({
      state: "invalid",
      reason: "owner_mismatch",
      accountId: "gm-pixel-9",
      displayName: "Pixel 9",
    })
    expect(
      vault.migrate({
        ownerAccountHash: otherOwnerHash,
        appVersion: "3.301.0",
      })
    ).toEqual({
      status: "failed",
      reason: "owner_mismatch",
      preservedExisting: true,
    })
    expect(readFileSync(filePath, "utf8")).toBe(rawAfterFirst)

    // Legacy file migration when canonical file is absent.
    const legacyDir = makeDir()
    const targetDir = makeDir()
    const legacyVault = new GoogleMessagesVault(legacyDir, cipher, "darwin")
    legacyVault.save({
      accountId: "gm-legacy-1",
      displayName: "Legacy Pixel",
      session: "legacy-session-secret",
    })
    const targetVault = new GoogleMessagesVault(targetDir, cipher, "darwin")
    const legacyResult = targetVault.migrate({
      ownerAccountHash: ownerHash,
      appVersion: "3.298.0",
      legacyFiles: [legacyVault.file],
    })
    expect(legacyResult).toEqual({
      status: "migrated_from_legacy",
      fromVersion: 1,
      toVersion: 2,
      preservedExisting: true,
    })
    expect(targetVault.read({ expectedOwnerAccountHash: ownerHash })).toEqual({
      accountId: "gm-legacy-1",
      displayName: "Legacy Pixel",
      session: "legacy-session-secret",
    })
  })

  it("preserves existing credentials byte-for-byte when migration fails (decrypt, keychain, or write error)", () => {
    const dir = makeDir()
    const filePath = join(dir, GOOGLE_MESSAGES_VAULT_FILE)
    const ownerHash = "0123456789abcdef0123456789abcdef"

    const workingVault = new GoogleMessagesVault(
      dir,
      createMockCipher(),
      "darwin"
    )
    workingVault.save({
      accountId: "gm-pixel-safe",
      displayName: "Pixel Safe",
      session: "must-never-be-deleted",
    })
    const originalBytes = readFileSync(filePath, "utf8")

    // 1. Keychain unavailable during migration -> fails, keeps original v1 file untouched.
    const lockedVault = new GoogleMessagesVault(
      dir,
      createMockCipher({ isEncryptionAvailable: () => false }),
      "darwin"
    )
    expect(
      lockedVault.migrate({
        ownerAccountHash: ownerHash,
        appVersion: "3.298.0",
      })
    ).toEqual({
      status: "failed",
      reason: "keychain_unavailable",
      preservedExisting: true,
    })
    expect(readFileSync(filePath, "utf8")).toBe(originalBytes)

    // 2. Decryption failure during migration -> fails, keeps original file untouched.
    const badDecryptVault = new GoogleMessagesVault(
      dir,
      createMockCipher({
        decryptString: () => {
          throw new Error("decrypt failed")
        },
      }),
      "darwin"
    )
    expect(
      badDecryptVault.migrate({
        ownerAccountHash: ownerHash,
        appVersion: "3.298.0",
      })
    ).toEqual({
      status: "failed",
      reason: "decryption_failed",
      preservedExisting: true,
    })
    expect(readFileSync(filePath, "utf8")).toBe(originalBytes)

    // 3. Re-encryption / write failure during migration -> fails, keeps original v1 file readable!
    const badEncryptVault = new GoogleMessagesVault(
      dir,
      createMockCipher({
        encryptString: () => {
          throw new Error("disk or keychain write failure")
        },
      }),
      "darwin"
    )
    expect(
      badEncryptVault.migrate({
        ownerAccountHash: ownerHash,
        appVersion: "3.298.0",
      })
    ).toEqual({
      status: "failed",
      reason: "write_failed",
      preservedExisting: true,
    })
    expect(readFileSync(filePath, "utf8")).toBe(originalBytes)
    expect(workingVault.read()).toEqual({
      accountId: "gm-pixel-safe",
      displayName: "Pixel Safe",
      session: "must-never-be-deleted",
    })
  })
})
