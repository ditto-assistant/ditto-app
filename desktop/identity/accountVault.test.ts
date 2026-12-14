import {
  copyFileSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
} from "node:fs"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { AccountVault, isAccountId, redactSecrets } from "./accountVault"
import { fakeCipher, tempDir } from "./testSupport"

const KEY_A = "ditto_mcp_aaaaaaaaaaaaaaaaaaaaaaaaaaaa"
const KEY_B = "ditto_mcp_bbbbbbbbbbbbbbbbbbbbbbbbbbbb"

describe("AccountVault", () => {
  const dirs: { remove(): void }[] = []
  afterEach(() => dirs.splice(0).forEach((dir) => dir.remove()))
  const vault = (cipher = fakeCipher()) => {
    const dir = tempDir("ditto-vault-")
    dirs.push(dir)
    return { vault: new AccountVault(dir.path, cipher), dir: dir.path, cipher }
  }

  it("keeps each account's key in its own private, encrypted scope", () => {
    const { vault: v, dir } = vault()
    v.saveKey("uid-a", KEY_A, "https://api.heyditto.ai")
    v.saveKey("uid-b", KEY_B, "https://api.heyditto.ai")
    expect(v.readKey("uid-a")).toBe(KEY_A)
    expect(v.readKey("uid-b")).toBe(KEY_B)
    expect(v.scopeDir("uid-a")).not.toBe(v.scopeDir("uid-b"))
    for (const scope of readdirSync(join(dir, "accounts"))) {
      const file = join(dir, "accounts", scope, "account.json")
      const raw = readFileSync(file, "utf8")
      expect(raw).not.toContain("ditto_mcp_")
      expect(raw).not.toContain("uid-")
      // POSIX mode bits are not implemented on Windows.
      if (process.platform !== "win32") {
        expect(statSync(file).mode & 0o777).toBe(0o600)
        expect(statSync(join(dir, "accounts", scope)).mode & 0o777).toBe(0o700)
      }
    }
  })

  it("does not accept another account's ciphertext copied into a scope", () => {
    const { vault: v } = vault()
    v.saveKey("uid-a", KEY_A, "https://api.heyditto.ai")
    mkdirSync(v.scopeDir("uid-b"), { recursive: true })
    copyFileSync(
      join(v.scopeDir("uid-a"), "account.json"),
      join(v.scopeDir("uid-b"), "account.json")
    )
    expect(v.readKey("uid-b")).toBeNull()
    expect(v.readKey("uid-a")).toBe(KEY_A)
  })

  it("clears one account without touching another", () => {
    const { vault: v } = vault()
    v.saveKey("uid-a", KEY_A, "https://api.heyditto.ai")
    v.saveKey("uid-b", KEY_B, "https://api.heyditto.ai")
    v.updateSettings("uid-a", { deviceNetworkEnabled: true, hostId: "x" })
    v.writeSecret("uid-a", "tailnet-peers", "[]")
    v.clear("uid-a")
    expect(v.readKey("uid-a")).toBeNull()
    expect(v.readSettings("uid-a")).toEqual({})
    expect(v.readSecret("uid-a", "tailnet-peers")).toBeNull()
    expect(v.readKey("uid-b")).toBe(KEY_B)
  })

  it("refuses to store without keychain encryption and reads nothing", () => {
    const cipher = fakeCipher()
    const { vault: v } = vault(cipher)
    v.saveKey("uid-a", KEY_A, "https://api.heyditto.ai")
    cipher.available = false
    expect(v.readKey("uid-a")).toBeNull()
    expect(() => v.saveKey("uid-a", KEY_A, "x")).toThrow(/keychain/)
  })

  it("only stores Ditto device keys and validates account ids", () => {
    const { vault: v } = vault()
    expect(() => v.saveKey("uid-a", "sk-live-123", "x")).toThrow(/unexpected/)
    expect(() => v.scopeDir("../escape")).toThrow(/Invalid/)
    expect(isAccountId("Abc_123-x")).toBe(true)
    expect(isAccountId("a/b")).toBe(false)
    expect(isAccountId("")).toBe(false)
  })

  it("redacts keys, bearer tokens and pairing codes", () => {
    const text = `failed ${KEY_A} Authorization: Bearer abc.def https://x.ts.net/#token=SECRET tskey-auth-123`
    const redacted = redactSecrets(text)
    expect(redacted).not.toContain(KEY_A)
    expect(redacted).not.toContain("abc.def")
    expect(redacted).not.toContain("SECRET")
    expect(redacted).not.toContain("tskey-auth-123")
  })
})
