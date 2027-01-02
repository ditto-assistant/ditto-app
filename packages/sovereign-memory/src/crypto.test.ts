import "./testing/nodeWebCrypto"
import { afterEach, describe, expect, it, vi } from "vitest"
import { fromHex, randomBytes, toB64, toHex, utf8 } from "./bytes"
import {
  aesGcmOpen,
  aesGcmSeal,
  derivePassphraseKek,
  derivePrfKek,
  deriveRecoveryKek,
  deriveRootKeys,
  ed25519FromSeed,
  generateKemKey,
  generateRecoveryCode,
  generateRootKey,
  hkdf,
  HPKE_AEAD_AES128GCM,
  hpkeOpen,
  hpkeSeal,
  namespaceId,
  rootWrapAAD,
  sign,
  SovereignCryptoError,
  unwrapRoot,
  verify,
  wrapRoot,
  x25519FromSeed,
} from "./crypto"

describe("known-answer vectors", () => {
  it("HKDF-SHA256 matches RFC 5869 test case 1", async () => {
    const okm = await hkdf(
      fromHex("0b".repeat(22)),
      fromHex("000102030405060708090a0b0c"),
      fromHex("f0f1f2f3f4f5f6f7f8f9"),
      42
    )
    expect(toHex(okm)).toBe(
      "3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865"
    )
  })

  it("Ed25519 from seed matches RFC 8032 test 1", async () => {
    const pair = await ed25519FromSeed(
      fromHex(
        "9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60"
      )
    )
    expect(toHex(pair.publicKey)).toBe(
      "d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a"
    )
    const signature = await sign(pair.privateKey, utf8(""))
    expect(toHex(signature)).toBe(
      "e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b"
    )
    expect(await verify(pair.publicKey, signature, utf8(""))).toBe(true)
    expect(await verify(pair.publicKey, signature, utf8("x"))).toBe(false)
  })

  it("HPKE base mode matches RFC 9180 A.1.1 (sequence 0)", async () => {
    const ephemeral = await x25519FromSeed(
      fromHex(
        "52c4a758a802cd8b936eceea314432798d5baf2d7e9235dc084ab1b9cfa2f736"
      )
    )
    expect(toHex(ephemeral.publicKey)).toBe(
      "37fda3567bdbd628e88668c3c8d7e97d1d1253b6d4ea6d44c150f741f1bf4431"
    )
    const recipient = await x25519FromSeed(
      fromHex(
        "4612c550263fc8ad58375df3f557aac531d26850903e55a9f23f21d8534e8ac8"
      )
    )
    expect(toHex(recipient.publicKey)).toBe(
      "3948cfe0ad1ddb695d780e59077195da6c56506b027329794ab02bca80815c4d"
    )
    const info = fromHex("4f6465206f6e2061204772656369616e2055726e")
    const aad = fromHex("436f756e742d30")
    const pt = fromHex(
      "4265617574792069732074727574682c20747275746820626561757479"
    )
    const sealed = await hpkeSeal(recipient.publicKey, info, aad, pt, {
      aead: HPKE_AEAD_AES128GCM,
      ephemeral,
    })
    expect(toHex(sealed.enc)).toBe(toHex(ephemeral.publicKey))
    expect(toHex(sealed.ciphertext)).toBe(
      "f938558b5d72f1a23810b4be2ab4f84331acc02fc97babc53a52ae8218a355a96d8770ac83d07bea87e13c512a"
    )
    const opened = await hpkeOpen(recipient, sealed, info, aad, {
      aead: HPKE_AEAD_AES128GCM,
    })
    expect(toHex(opened)).toBe(toHex(pt))
  })
})

describe("HPKE AES-256-GCM", () => {
  it("round-trips and rejects a wrong recipient, info or AAD", async () => {
    const recipient = await generateKemKey()
    const other = await generateKemKey()
    const secret = randomBytes(32)
    const sealed = await hpkeSeal(
      recipient.publicKey,
      utf8("info"),
      utf8("aad"),
      secret
    )
    expect(
      toHex(await hpkeOpen(recipient, sealed, utf8("info"), utf8("aad")))
    ).toBe(toHex(secret))
    await expect(
      hpkeOpen(other, sealed, utf8("info"), utf8("aad"))
    ).rejects.toMatchObject({ code: "unwrap_failed" })
    await expect(
      hpkeOpen(recipient, sealed, utf8("other"), utf8("aad"))
    ).rejects.toMatchObject({ code: "unwrap_failed" })
    await expect(
      hpkeOpen(recipient, sealed, utf8("info"), utf8("tampered"))
    ).rejects.toMatchObject({ code: "unwrap_failed" })
  })
})

describe("root key wraps", () => {
  const uid = "user-a"

  it("unwraps with the recovery code and refuses another code or account", async () => {
    const code = generateRecoveryCode()
    expect(code).toMatch(/^ditto_rec_[0-9a-f]{64}$/)
    const lfrk = generateRootKey()
    const aad = rootWrapAAD(uid, "recovery", 1)
    const wrapped = await wrapRoot(await deriveRecoveryKek(code), lfrk, aad)
    // nonce || AES-256-GCM(32-byte key): the relay requires at least 60 bytes.
    expect(wrapped).toHaveLength(60)
    expect(
      toHex(await unwrapRoot(await deriveRecoveryKek(code), wrapped, aad))
    ).toBe(toHex(lfrk))
    // Leading or trailing whitespace from a scan is the same code.
    expect(toHex(await deriveRecoveryKek(` ${code}\n`))).toBe(
      toHex(await deriveRecoveryKek(code))
    )
    await expect(
      unwrapRoot(await deriveRecoveryKek(generateRecoveryCode()), wrapped, aad)
    ).rejects.toMatchObject({ code: "unwrap_failed" })
    // The wrap is bound to the account in its AAD.
    await expect(
      unwrapRoot(
        await deriveRecoveryKek(code),
        wrapped,
        rootWrapAAD("user-b", "recovery", 1)
      )
    ).rejects.toMatchObject({ code: "unwrap_failed" })
  })

  it("rejects malformed recovery material", async () => {
    await expect(deriveRecoveryKek("ditto_rec_123")).rejects.toThrow(
      SovereignCryptoError
    )
    await expect(
      deriveRecoveryKek("https://evil.example/ditto_rec_" + "a".repeat(64))
    ).rejects.toMatchObject({ code: "invalid_recovery_code" })
  })

  it("maps malformed relay base64 to unwrap_failed", async () => {
    const kek = randomBytes(32)
    const aad = rootWrapAAD(uid, "recovery", 1)
    for (const wrapped of ["A", "@@@@", "AAAA", toB64(randomBytes(59))])
      await expect(unwrapRoot(kek, wrapped, aad)).rejects.toMatchObject({
        name: "SovereignCryptoError",
        code: "unwrap_failed",
      })
  })

  it("binds the wrap to its factor kind and root version", async () => {
    const kek = randomBytes(32)
    const lfrk = generateRootKey()
    const wrapped = await wrapRoot(kek, lfrk, rootWrapAAD(uid, "passphrase", 1))
    await expect(
      unwrapRoot(kek, wrapped, rootWrapAAD(uid, "recovery", 1))
    ).rejects.toMatchObject({ code: "unwrap_failed" })
    await expect(
      unwrapRoot(kek, wrapped, rootWrapAAD(uid, "passphrase", 2))
    ).rejects.toMatchObject({ code: "unwrap_failed" })
  })

  it("derives a stable passkey PRF KEK per account", async () => {
    const prf = randomBytes(32)
    const a = await derivePrfKek(prf, uid)
    expect(toHex(a)).toBe(toHex(await derivePrfKek(prf, uid)))
    expect(toHex(a)).not.toBe(toHex(await derivePrfKek(prf, "user-b")))
    await expect(derivePrfKek(randomBytes(16), uid)).rejects.toMatchObject({
      code: "prf_unavailable",
    })
  })

  it("derives passphrase KEKs with Argon2id and PBKDF2", async () => {
    const salt = randomBytes(16)
    const argon = { kind: "argon2id" as const, t: 1, m: 64, p: 1 }
    const pass = "correct horse battery"
    const a = await derivePassphraseKek(pass, argon, salt, uid)
    expect(toHex(a)).toBe(
      toHex(await derivePassphraseKek(pass, argon, salt, uid))
    )
    expect(toHex(a)).not.toBe(
      toHex(await derivePassphraseKek(`${pass}!`, argon, salt, uid))
    )
    expect(toHex(a)).not.toBe(
      toHex(await derivePassphraseKek(pass, argon, randomBytes(16), uid))
    )
    const pbkdf2 = { kind: "pbkdf2-sha256" as const, iterations: 100_000 }
    await expect(
      derivePassphraseKek(pass, { ...argon, t: 7 }, salt, uid)
    ).rejects.toMatchObject({ code: "kdf_params_rejected" })
    const b = await derivePassphraseKek(pass, pbkdf2, salt, uid)
    expect(toHex(b)).not.toBe(toHex(a))
    await expect(
      derivePassphraseKek("short", argon, salt, uid)
    ).rejects.toMatchObject({ code: "passphrase_too_short" })
    await expect(
      derivePassphraseKek(pass, { ...argon, m: 4_000_000 }, salt, uid)
    ).rejects.toMatchObject({ code: "kdf_params_rejected" })
    await expect(
      derivePassphraseKek(pass, argon, randomBytes(8), uid)
    ).rejects.toMatchObject({ code: "kdf_params_rejected" })
  })
})

describe("passphrase KDF fallback", () => {
  afterEach(() => {
    vi.doUnmock("@noble/hashes/argon2")
    vi.resetModules()
  })

  it.each([
    [
      "an allocation failure falls back to PBKDF2",
      new RangeError("Array buffer allocation failed"),
      "pbkdf2-sha256",
    ],
    [
      "any other Argon2id failure is surfaced",
      new TypeError("module failed to load"),
      null,
    ],
  ])("%s", async (_name, failure, expected) => {
    vi.resetModules()
    vi.doMock("@noble/hashes/argon2", () => ({
      argon2idAsync: async () => {
        throw failure
      },
    }))
    const { derivePassphraseKekWithFallback: derive } = await import("./crypto")
    const run = derive("correct horse battery staple", "user-a")
    if (expected)
      await expect(run).resolves.toMatchObject({ params: { kind: expected } })
    else await expect(run).rejects.toThrow("module failed to load")
  })
})

describe("root-derived keys", () => {
  it("are deterministic per root key and hide graph names", async () => {
    const lfrk = generateRootKey()
    const a = await deriveRootKeys(lfrk, "u")
    const b = await deriveRootKeys(lfrk, "u")
    expect(toHex(a.identity.publicKey)).toBe(toHex(b.identity.publicKey))
    const ns = await namespaceId(a.metaKey, "user_memories_u")
    expect(ns).toMatch(/^[0-9a-f]{64}$/)
    expect(ns).not.toContain("user_memories")
    expect(ns).toBe(await namespaceId(b.metaKey, "user_memories_u"))
  })

  it("AES-GCM refuses tampered ciphertext", async () => {
    const key = randomBytes(32)
    const { nonce, ciphertext } = await aesGcmSeal(key, utf8("hi"), utf8("aad"))
    ciphertext[0] = ciphertext[0]! ^ 1
    await expect(
      aesGcmOpen(key, nonce, ciphertext, utf8("aad"))
    ).rejects.toMatchObject({ code: "unwrap_failed" })
  })
})
