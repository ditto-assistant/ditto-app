import { IDBFactory } from "fake-indexeddb"
import { decodeAddress, ed25519Verify } from "@polkadot/util-crypto"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { loadLocalPaymentKey, loadOrCreateLocalPaymentKey } from "./localKey"

const toHex = (bytes: Uint8Array) =>
  `0x${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`

beforeEach(() => {
  vi.stubGlobal("indexedDB", new IDBFactory())
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe("local payment key", () => {
  it("has no key until one is created", async () => {
    await expect(loadLocalPaymentKey("user-1")).resolves.toBeNull()
  })

  it("creates one ed25519 key per account and loads the same one again", async () => {
    const created = await loadOrCreateLocalPaymentKey(
      "user-1",
      () => new Date("2026-11-29T10:00:00Z")
    )
    expect(created.cryptoType).toBe("ed25519")
    expect(created.address).toMatch(/^5[1-9A-HJ-NP-Za-km-z]{47}$/)
    expect(toHex(decodeAddress(created.address))).toBe(created.publicKey)
    expect(created.createdAt).toBe("2026-11-29T10:00:00.000Z")

    const again = await loadOrCreateLocalPaymentKey("user-1")
    expect(again.address).toBe(created.address)
    expect((await loadLocalPaymentKey("user-1"))?.address).toBe(created.address)

    const other = await loadOrCreateLocalPaymentKey("user-2")
    expect(other.address).not.toBe(created.address)
  })

  it("ends with one key when two tabs create at once", async () => {
    const [a, b] = await Promise.all([
      loadOrCreateLocalPaymentKey("user-1"),
      loadOrCreateLocalPaymentKey("user-1"),
    ])
    expect(a.address).toBe(b.address)
  })

  it("signs the exact message bytes, verifiable with its public key", async () => {
    const key = await loadOrCreateLocalPaymentKey("user-1")
    const message = new TextEncoder().encode(
      "Ditto | link-deposit-key | 5Grw… | nonce 1"
    )
    const signature = await key.sign(message)
    expect(signature).toMatch(/^0x[0-9a-f]{128}$/)
    expect(ed25519Verify(message, signature, key.publicKey)).toBe(true)
    // Not a signature over <Bytes>-wrapped data.
    const wrapped = new TextEncoder().encode(
      "<Bytes>Ditto | link-deposit-key | 5Grw… | nonce 1</Bytes>"
    )
    expect(ed25519Verify(wrapped, signature, key.publicKey)).toBe(false)
  })

  it("refuses a key without an account", async () => {
    await expect(loadOrCreateLocalPaymentKey("")).rejects.toThrow()
    await expect(loadLocalPaymentKey("")).resolves.toBeNull()
  })
})
