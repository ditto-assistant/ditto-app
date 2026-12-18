import {
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import type { SecretCipher } from "./localWallet"
import {
  DEFAULT_X_LOCAL_POLICY,
  type XLocalSessionRecord,
  XLocalVault,
} from "./xLocalVault"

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

const SAMPLE_RECORD: XLocalSessionRecord = {
  cookies: {
    auth_token: "x_auth_token_cookie_secret_991122",
    ct0: "x_ct0_csrf_cookie_secret_883344",
    twid: "u%3D123456789",
  },
  connectedAt: "2026-12-08T04:00:00.000Z",
  account: {
    id: "123456789",
    username: "ditto_tester",
    name: "Ditto Tester",
  },
  policy: { ...DEFAULT_X_LOCAL_POLICY },
}

describe("XLocalVault (device-only x.com session cookies)", () => {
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

  it("seals x.com cookies via safeStorage and never writes plaintext cookies to disk", () => {
    const dir = makeDir()
    const vault = new XLocalVault(dir, makeFakeCipher(), "darwin")

    expect(vault.available()).toBe(true)
    expect(vault.storageBackend()).toBe("macos_keychain")

    vault.save(SAMPLE_RECORD)

    const onDisk = readFileSync(vault.file, "utf8")
    expect(onDisk).not.toContain(SAMPLE_RECORD.cookies.auth_token)
    expect(onDisk).not.toContain(SAMPLE_RECORD.cookies.ct0)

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

  it("fails closed when persisted policy is missing or malformed", () => {
    const dir = makeDir()
    const vault = new XLocalVault(dir, makeFakeCipher(), "darwin")
    vault.save({
      ...SAMPLE_RECORD,
      policy: {
        requireUserPresence: true,
        writeApprovalMode: "always_ask",
      },
    })

    const raw = JSON.parse(readFileSync(vault.file, "utf8")) as Record<
      string,
      unknown
    >
    delete raw.policy
    writeFileSync(vault.file, JSON.stringify(raw), "utf8")

    const loadedMissing = vault.read()
    expect(loadedMissing).not.toBeNull()
    expect(loadedMissing?.policy).toEqual({
      requireUserPresence: true,
      writeApprovalMode: "always_ask",
    })

    raw.policy = {
      requireUserPresence: "false",
      writeApprovalMode: "allow_autonomous",
    }
    writeFileSync(vault.file, JSON.stringify(raw), "utf8")

    const loadedMalformed = vault.read()
    expect(loadedMalformed).not.toBeNull()
    expect(loadedMalformed?.policy).toEqual({
      requireUserPresence: true,
      writeApprovalMode: "always_ask",
    })
  })

  it("repairs malformed vault contents on login and requires explicit recovery of a saved sibling", () => {
    const vault = new XLocalVault(makeDir(), makeFakeCipher(), "darwin")
    for (const invalid of ["{", "{}"]) {
      writeFileSync(vault.file, invalid)
      vault.save(SAMPLE_RECORD)
      expect(vault.read()).toEqual(SAMPLE_RECORD)
    }
    vault.save({
      ...SAMPLE_RECORD,
      account: { ...SAMPLE_RECORD.account, id: "222" },
    })
    const raw = JSON.parse(readFileSync(vault.file, "utf8"))
    raw.sealed = "invalid"
    writeFileSync(vault.file, JSON.stringify(raw))
    expect(vault.read()).toBeNull()
    expect(vault.readAll()).toEqual([SAMPLE_RECORD])
    expect(vault.select(SAMPLE_RECORD.account.id)).toBe(true)
    expect(vault.read()).toEqual(SAMPLE_RECORD)
  })

  it("preserves a damaged sibling when saving or removing another account", () => {
    const vault = new XLocalVault(makeDir(), makeFakeCipher(), "darwin")
    vault.save(SAMPLE_RECORD)
    const read = () => JSON.parse(readFileSync(vault.file, "utf8"))
    const damaged = { ...read(), account: null }
    writeFileSync(vault.file, JSON.stringify({ ...read(), others: [damaged] }))
    vault.save(SAMPLE_RECORD)
    expect(read().others).toEqual([damaged])
    vault.remove(SAMPLE_RECORD.account.id)
    expect(read().others).toEqual([damaged])
    expect(vault.readAll()).toEqual([])
    vault.clear()
    expect(vault.read()).toBeNull()
  })
})
