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
})
