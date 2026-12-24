import { mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import type { SecretCipher } from "./localWallet"
import { PLAID_LOCAL_VAULT_FILE, PlaidLocalVault } from "./plaidLocalVault"

function makeFakeCipher(options?: {
  available?: boolean
  backend?: string
}): SecretCipher {
  const available = options?.available ?? true
  const backend = options?.backend ?? "gnome_libsecret"
  return {
    isEncryptionAvailable: () => available,
    getSelectedStorageBackend: () => backend,
    encryptString: (plaintext: string) =>
      // Simple reversible XOR+prefix envelope for unit testing (not plaintext).
      Buffer.from(Buffer.from(plaintext, "utf8").map((byte) => byte ^ 0x5a)),
    decryptString: (ciphertext: Buffer) =>
      Buffer.from(ciphertext.map((byte) => byte ^ 0x5a)).toString("utf8"),
  }
}

describe("PlaidLocalVault", () => {
  let dir: string

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "ditto-plaid-vault-"))
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it("seals tokens, item IDs, institution labels, and DEK with zero plaintext on disk", () => {
    const vault = new PlaidLocalVault(dir, makeFakeCipher(), "darwin")
    expect(vault.available()).toBe(true)
    expect(vault.storageBackend()).toBe("macos_keychain")

    const dek = vault.getOrCreateDataEncryptionKey()
    expect(dek.length).toBe(32)

    const accessToken = "access-sandbox-fixture-token-998877"
    const itemId = "item-fixture-id-445566"
    const institutionLabel = "Synthetic Credit Union"

    const saved = vault.saveConnection({
      itemId,
      accessToken,
      environment: "sandbox",
      institutionLabel,
    })

    // Raw file on disk must never contain plaintext secrets or institution names.
    const rawOnDisk = readFileSync(join(dir, PLAID_LOCAL_VAULT_FILE), "utf8")
    expect(rawOnDisk).not.toContain(accessToken)
    expect(rawOnDisk).not.toContain(itemId)
    expect(rawOnDisk).not.toContain(institutionLabel)
    expect(rawOnDisk).not.toContain(dek.toString("hex"))

    // Public summaries must never expose tokens, item IDs, or labels.
    const summaries = vault.listPublicSummaries()
    expect(summaries).toHaveLength(1)
    expect(summaries[0]).toEqual({
      connectionId: saved.connectionId,
      environment: "sandbox",
      connectedAt: saved.connectedAt,
      hasLabel: true,
    })
    expect(JSON.stringify(summaries)).not.toContain(accessToken)
    expect(JSON.stringify(summaries)).not.toContain(itemId)
    expect(JSON.stringify(summaries)).not.toContain(institutionLabel)

    // Decrypted read restores exact values and same DEK.
    expect(vault.getOrCreateDataEncryptionKey().equals(dek)).toBe(true)
    const conn = vault.getConnection(saved.connectionId)
    expect(conn?.accessToken).toBe(accessToken)
    expect(conn?.itemId).toBe(itemId)

    vault.clear()
    expect(vault.exists()).toBe(false)
    expect(vault.listConnections()).toEqual([])
  })

  it("fails closed when OS keychain is unavailable or Linux uses basic_text", () => {
    const unavailableVault = new PlaidLocalVault(
      dir,
      makeFakeCipher({ available: false }),
      "darwin"
    )
    expect(unavailableVault.available()).toBe(false)
    expect(unavailableVault.storageBackend()).toBe("unavailable")
    expect(() => unavailableVault.getOrCreateDataEncryptionKey()).toThrow(
      /unavailable/i
    )

    const linuxBasicTextVault = new PlaidLocalVault(
      dir,
      makeFakeCipher({ available: true, backend: "basic_text" }),
      "linux"
    )
    expect(linuxBasicTextVault.available()).toBe(false)
    expect(linuxBasicTextVault.storageBackend()).toBe("unavailable")
    expect(() =>
      linuxBasicTextVault.saveConnection({
        itemId: "item-1",
        accessToken: "access-sandbox-1",
        environment: "sandbox",
        institutionLabel: "Fixture",
      })
    ).toThrow(/unavailable/i)
  })

  it("refuses symlinked vault files", () => {
    const target = join(dir, "other.json")
    const vaultPath = join(dir, PLAID_LOCAL_VAULT_FILE)
    symlinkSync(target, vaultPath)

    const vault = new PlaidLocalVault(dir, makeFakeCipher(), "darwin")
    expect(() => vault.getOrCreateDataEncryptionKey()).toThrow(/symlink/i)
  })

  it("preserves connectionId when reconnecting the same itemId so SQLite cache is not orphaned", () => {
    const vault = new PlaidLocalVault(dir, makeFakeCipher(), "darwin")
    const first = vault.saveConnection({
      itemId: "item-reconnect-1",
      accessToken: "access-sandbox-old-token",
      environment: "sandbox",
      institutionLabel: "Fixture Institution",
    })
    const second = vault.saveConnection({
      itemId: "item-reconnect-1",
      accessToken: "access-sandbox-new-token",
      environment: "sandbox",
      institutionLabel: "Fixture Institution",
    })

    expect(second.connectionId).toBe(first.connectionId)
    expect(vault.listConnections()).toHaveLength(1)
    expect(vault.getConnection(first.connectionId)?.accessToken).toBe(
      "access-sandbox-new-token"
    )

    // Same itemId under a different Plaid environment must NOT reuse connectionId.
    const prod = vault.saveConnection({
      itemId: "item-reconnect-1",
      accessToken: "access-production-token",
      environment: "production",
      institutionLabel: "Fixture Institution",
    })
    expect(prod.connectionId).not.toBe(first.connectionId)
    expect(vault.listConnections()).toHaveLength(2)
  })
})
