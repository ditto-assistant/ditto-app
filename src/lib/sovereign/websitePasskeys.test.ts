import "@heyditto/sovereign-memory/testing/nodeWebCrypto"
import { describe, expect, it, vi } from "vitest"
import { decodeCBOR } from "@levischuck/tiny-cbor"
import { p256 } from "@noble/curves/p256"
import { createMemoryDeviceStore, createMemoryRelay } from "@/test/memoryRelay"
import {
  concat,
  copyBytes,
  fromB64u,
  randomBytes,
  toB64u,
  utf8,
} from "@heyditto/sovereign-memory/bytes"
import { generateRecoveryCode, sha256 } from "@heyditto/sovereign-memory/crypto"
import {
  enrollSovereignVault,
  restoreFromRecovery,
} from "@heyditto/sovereign-memory/vault"
import { unlockWebsiteRequest, type WebsiteRequest } from "./websitePasskeys"

// Exercise the supported WebCrypto fallback for the repeated unlocks here.
// The full Argon2id path is covered in vault.test.ts.
vi.mock("@noble/hashes/argon2", () => ({
  argon2idAsync: () => {
    throw new RangeError("fixture simulates low memory")
  },
}))

const uid = "synthetic-passkey"
const kgId = "user_memories_" + uid
const passphrase = "disposable vault fixture only"
function request(
  operation: "create" | "get",
  rpId = "example.test"
): WebsiteRequest {
  const origin = "https://" + rpId
  const clientDataJSON = toB64u(
    utf8(
      JSON.stringify({
        type: "webauthn." + operation,
        origin,
        crossOrigin: false,
        challenge: toB64u(randomBytes(32)),
      })
    )
  )
  return {
    operation,
    origin,
    rpId,
    crossOrigin: false,
    userName: "fixture@example.test",
    vault: {
      uid,
      clientDataJSON,
      userHandle: toB64u(randomBytes(16)),
      allow: [],
      exclude: [],
    },
  }
}
async function fixture() {
  const transport = createMemoryRelay(uid).transport
  const store = createMemoryDeviceStore()
  const code = generateRecoveryCode()
  const ctx = { uid, store, transport, current: () => true }
  await enrollSovereignVault({
    ...ctx,
    kgId,
    passphrase,
    recoveryCode: code,
    platform: "desktop",
  })
  return { ctx, code }
}
describe("website passkeys", () => {
  it("recovers on a second trusted device and signs a fresh challenge with the same credential", async () => {
    const { ctx, code } = await fixture()
    const create = request("create")
    const registration = await unlockWebsiteRequest(ctx, create, passphrase)
    const saved = await registration.approve()
    if (!("publicKey" in saved)) throw new Error("No public key")
    const att = decodeCBOR(fromB64u(saved.attestationObject))
    expect(att).toBeInstanceOf(Map)
    if (!(att instanceof Map)) throw new Error("attestation")
    expect(att.get("fmt")).toBe("none")
    expect(att.get("authData")).toEqual(fromB64u(saved.authenticatorData))
    expect(JSON.stringify(await ctx.store.readMemories(uid))).not.toContain(
      "fixture@example.test"
    )
    await expect(registration.approve()).rejects.toThrow()
    const restored = { ...ctx, store: createMemoryDeviceStore() }
    await restoreFromRecovery({
      ...restored,
      code,
      kgIds: [kgId],
      platform: "desktop",
    })
    const get = request("get")
    const signing = await unlockWebsiteRequest(restored, get, passphrase)
    expect(signing.accounts).toEqual([
      { id: saved.id, account: create.userName },
    ])
    const answer = await signing.approve(saved.id)
    if (!("signature" in answer)) throw new Error("Missing assertion")
    expect(answer.userHandle).toBe(create.vault.userHandle)
    const key = await crypto.subtle.importKey(
      "spki",
      fromB64u(saved.publicKey),
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"]
    )
    const sig = copyBytes(
      p256.Signature.fromDER(fromB64u(answer.signature)).toCompactRawBytes()
    )
    const auth = fromB64u(answer.authenticatorData)
    expect(auth.slice(0, 32)).toEqual(await sha256(utf8(get.rpId)))
    const verify = async (r: WebsiteRequest) =>
      crypto.subtle.verify(
        { name: "ECDSA", hash: "SHA-256" },
        key,
        sig,
        concat(auth, await sha256(fromB64u(r.vault.clientDataJSON)))
      )
    expect(await verify(get)).toBe(true)
    expect(await verify(request("get"))).toBe(false)
  })
  it("requires a fresh unlock and account selection and checks cancellation, exclusions and the verified site", async () => {
    const { ctx } = await fixture()
    const open = (r: WebsiteRequest) => unlockWebsiteRequest(ctx, r, passphrase)
    await expect(
      open({ ...request("get"), crossOrigin: true })
    ).rejects.toThrow()
    await expect(
      open({ ...request("get"), rpId: "different.test" })
    ).rejects.toThrow()
    await expect(
      unlockWebsiteRequest(ctx, request("create"), "incorrect")
    ).rejects.toThrow()
    const saved = await (await open(request("create"))).approve()
    await expect(
      open({ ...request("get", "tenant.github.io"), rpId: "github.io" })
    ).rejects.toThrow("Invalid website request")
    const duplicate = request("create")
    duplicate.vault.exclude = [saved.id]
    await expect(open(duplicate)).rejects.toThrow()
    expect((await open(request("get", "another.test"))).accounts).toEqual([])
    const restricted = request("get")
    restricted.vault.allow = ["someoneelse"]
    expect((await open(restricted)).accounts).toEqual([])
    await expect((await open(request("get"))).approve()).rejects.toThrow()
    const stale = await open(request("get"))
    ctx.current = () => false
    await expect(stale.approve(saved.id)).rejects.toThrow()
  })
  it("removes only the undelivered key if cancelled during the relay write or declined by Desktop", async () => {
    const { ctx } = await fixture()
    const saved = await (
      await unlockWebsiteRequest(ctx, request("create"), passphrase)
    ).approve()
    const refused = await unlockWebsiteRequest(
      { ...ctx, deliver: async () => false },
      request("create"),
      passphrase
    )
    await expect(refused.approve()).rejects.toThrow("Registration cancelled")
    let active = true
    const pending = await unlockWebsiteRequest(
      { ...ctx, current: () => active },
      request("create"),
      passphrase
    )
    const push = ctx.transport.push.bind(ctx.transport)
    vi.spyOn(ctx.transport, "push").mockImplementationOnce(async (batch) => {
      const accepted = await push(batch)
      active = false
      return accepted
    })
    await expect(pending.approve()).rejects.toThrow("Registration cancelled")
    const next = await unlockWebsiteRequest(ctx, request("get"), passphrase)
    expect(next.accounts.map((item) => item.id)).toEqual([saved.id])
  })
})
