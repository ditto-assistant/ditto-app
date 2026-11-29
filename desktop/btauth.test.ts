import { createPublicKey, verify } from "node:crypto"
import { DEV_PHRASE } from "@polkadot/keyring"
import {
  cryptoWaitReady,
  ed25519PairFromSeed,
  keyExtractPath,
  keyFromPath,
  mnemonicToMiniSecret,
  sr25519PairFromSeed,
  sr25519Sign,
  sr25519Verify,
} from "@polkadot/util-crypto"
import { beforeAll, describe, expect, it, vi } from "vitest"

import {
  type BtauthSigner,
  btauthHeaders,
  btauthPayload,
  freshNonce,
  isSs58Address,
  requestTarget,
  sha256Hex,
  ss58Decode,
} from "./btauth"
import { ed25519PublicKey, ed25519Sign, ss58Encode } from "./localWallet"

// localWallet.ts (ss58 and ed25519 helpers) imports Electron; nothing here
// needs it. vi.mock is hoisted above the imports.
vi.mock("electron", () => ({}))

// The normative golden vectors in the SDK's "Signed requests" guide
// (btauth/1): sender //Alice, receiver //Bob (sr25519), nonce
// 1752076800000000000, body {"prompt": "hello"}, POST /generate?stream=false.
// Public development keys only.
const BOB = "5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty"
const ALICE_SR = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY"
const ALICE_ED = "5FA9nQDVg267DEd8m1ZypXLBnvN7SFxYwV7ndqSYGiN9TTpu"
const NONCE = "1752076800000000000"
const BODY = new TextEncoder().encode('{"prompt": "hello"}')
const BODY_SHA =
  "341c57448e531310fbbe83f44cea2a5e838bd9e8a6b82b269f01d0dbbc23c3cc"
const GOLDEN_ED25519_SIGNATURE =
  "0x1a6b631988bf1f7ea093ab9d5acf61f05c316d0b0e428b24b487b75a5f6ee0e1a56a26918fdf871b6cf09437e6588023a4ce423cf622621b2a7feee17612f704"
const SR_PAYLOAD = [
  "btauth/1",
  "sr25519",
  "POST",
  "/generate?stream=false",
  BODY_SHA,
  NONCE,
  ALICE_SR,
  BOB,
].join("\n")

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex")

let aliceEdSeed: Uint8Array
let aliceSr: { publicKey: Uint8Array; secretKey: Uint8Array }

beforeAll(async () => {
  await cryptoWaitReady()
  const { path } = keyExtractPath("//Alice")
  const mini = mnemonicToMiniSecret(DEV_PHRASE)
  aliceEdSeed = keyFromPath(
    ed25519PairFromSeed(mini),
    path,
    "ed25519"
  ).secretKey.slice(0, 32)
  aliceSr = keyFromPath(sr25519PairFromSeed(mini), path, "sr25519")
})

const edSigner = (): BtauthSigner => ({
  scheme: "ed25519",
  address: ss58Encode(ed25519PublicKey(aliceEdSeed)),
  sign: (message) => `0x${hex(ed25519Sign(aliceEdSeed, message))}`,
})

function edVerify(payload: Uint8Array, signature: string): boolean {
  const spki = Buffer.concat([
    Buffer.from("302a300506032b6570032100", "hex"),
    Buffer.from(ed25519PublicKey(aliceEdSeed)),
  ])
  return verify(
    null,
    payload,
    createPublicKey({ key: spki, format: "der", type: "spki" }),
    Buffer.from(signature.slice(2), "hex")
  )
}

describe("btauth/1 payload", () => {
  it("hashes the raw body bytes", () => {
    expect(BODY.length).toBe(19)
    expect(sha256Hex(BODY)).toBe(BODY_SHA)
  })

  it("is exactly the eight golden lines, no trailing newline", () => {
    const payload = btauthPayload({
      scheme: "sr25519",
      method: "post",
      target: "/generate?stream=false",
      body: BODY,
      nonce: NONCE,
      sender: ALICE_SR,
      receiver: BOB,
    })
    expect(new TextDecoder().decode(payload)).toBe(SR_PAYLOAD)
    expect(payload.at(-1)).not.toBe(0x0a)
    expect(payload.length).toBe(new TextEncoder().encode(SR_PAYLOAD).length)
  })

  it("marks an unbound receiver with -", () => {
    const text = new TextDecoder().decode(
      btauthPayload({
        scheme: "ed25519",
        method: "GET",
        target: "/v1/models",
        body: new Uint8Array(),
        nonce: "1",
        sender: ALICE_ED,
        receiver: "",
      })
    )
    expect(text.split("\n")).toEqual([
      "btauth/1",
      "ed25519",
      "GET",
      "/v1/models",
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
      "1",
      ALICE_ED,
      "-",
    ])
  })

  it("refuses a non-decimal nonce or a multi-line target", () => {
    const base = {
      scheme: "ed25519" as const,
      method: "GET",
      body: new Uint8Array(),
      sender: ALICE_ED,
      receiver: BOB,
    }
    expect(() =>
      btauthPayload({ ...base, target: "/x", nonce: "1.5e18" })
    ).toThrow()
    expect(() =>
      btauthPayload({ ...base, target: "/x\nX-Evil: 1", nonce: "1" })
    ).toThrow()
    expect(() => btauthPayload({ ...base, target: "x", nonce: "1" })).toThrow()
  })
})

describe("request target", () => {
  it("is the percent-encoded path plus query, as fetch sends it", () => {
    expect(requestTarget("https://router.heyditto.ai/a b?q=1")).toBe(
      "/a%20b?q=1"
    )
    expect(
      requestTarget("https://router.heyditto.ai/a%20b?q=hello world")
    ).toBe("/a%20b?q=hello%20world")
    expect(requestTarget("https://x.heyditto.ai/generate?stream=false")).toBe(
      "/generate?stream=false"
    )
    expect(requestTarget("https://x.heyditto.ai")).toBe("/")
    expect(requestTarget("https://x.heyditto.ai/v1/models#frag")).toBe(
      "/v1/models"
    )
  })
})

describe("ed25519 golden vector", () => {
  it("derives //Alice's ed25519 address", () => {
    expect(ss58Encode(ed25519PublicKey(aliceEdSeed))).toBe(ALICE_ED)
  })

  it("signs the exact pinned signature", async () => {
    const headers = await btauthHeaders(edSigner(), {
      method: "POST",
      url: "https://router.heyditto.ai/generate?stream=false",
      body: BODY,
      receiver: BOB,
      nonce: NONCE,
    })
    expect(headers["X-Bittensor-Signature"]).toBe(GOLDEN_ED25519_SIGNATURE)
    expect(headers).toEqual({
      "X-Bittensor-Version": "1",
      "X-Bittensor-Hotkey": ALICE_ED,
      "X-Bittensor-Receiver": BOB,
      "X-Bittensor-Nonce": NONCE,
      "X-Bittensor-Crypto": "ed25519",
      "X-Bittensor-Signature": GOLDEN_ED25519_SIGNATURE,
    })
  })

  it("a changed body, target or receiver breaks the signature", async () => {
    const signature = GOLDEN_ED25519_SIGNATURE
    const payload = (overrides: Partial<Parameters<typeof btauthPayload>[0]>) =>
      btauthPayload({
        scheme: "ed25519",
        method: "POST",
        target: "/generate?stream=false",
        body: BODY,
        nonce: NONCE,
        sender: ALICE_ED,
        receiver: BOB,
        ...overrides,
      })
    expect(edVerify(payload({}), signature)).toBe(true)
    expect(
      edVerify(
        payload({ body: new TextEncoder().encode('{"prompt": "hellO"}') }),
        signature
      )
    ).toBe(false)
    expect(
      edVerify(
        payload({ body: new TextEncoder().encode('{"prompt":"hello"}') }),
        signature
      )
    ).toBe(false)
    expect(
      edVerify(payload({ target: "/generate?stream=true" }), signature)
    ).toBe(false)
    expect(edVerify(payload({ receiver: ALICE_SR }), signature)).toBe(false)
    expect(edVerify(payload({ nonce: "1752076800000000001" }), signature)).toBe(
      false
    )
  })
})

describe("sr25519", () => {
  it("signs the golden payload so it verifies under //Alice and omits the crypto header", async () => {
    expect(ss58Encode(aliceSr.publicKey)).toBe(ALICE_SR)
    const signer: BtauthSigner = {
      scheme: "sr25519",
      address: ALICE_SR,
      sign: (message) => `0x${hex(sr25519Sign(message, aliceSr))}`,
    }
    const headers = await btauthHeaders(signer, {
      method: "POST",
      url: "https://router.heyditto.ai/generate?stream=false",
      body: BODY,
      receiver: BOB,
      nonce: NONCE,
    })
    expect("X-Bittensor-Crypto" in headers).toBe(false)
    const signature = Buffer.from(
      headers["X-Bittensor-Signature"].slice(2),
      "hex"
    )
    expect(
      sr25519Verify(
        new TextEncoder().encode(SR_PAYLOAD),
        signature,
        aliceSr.publicKey
      )
    ).toBe(true)
    expect(
      sr25519Verify(
        new TextEncoder().encode(
          SR_PAYLOAD.replace(BODY_SHA, sha256Hex(new Uint8Array()))
        ),
        signature,
        aliceSr.publicKey
      )
    ).toBe(false)
  })
})

describe("nonce", () => {
  it("is unix nanoseconds as a decimal string and always fresh", () => {
    const first = freshNonce(1_752_076_800_000)
    expect(first).toBe(NONCE)
    const second = freshNonce(1_752_076_800_000)
    expect(BigInt(second)).toBeGreaterThan(BigInt(first))
    const now = BigInt(freshNonce())
    expect(now).toBeGreaterThan(BigInt(second))
    expect(now > BigInt(Number.MAX_SAFE_INTEGER)).toBe(true)
  })

  it("signs a new nonce on every attempt with identical inputs", async () => {
    const input = {
      method: "POST",
      url: "https://router.heyditto.ai/v1/chat/completions",
      body: BODY,
      receiver: BOB,
    }
    const a = await btauthHeaders(edSigner(), input)
    const b = await btauthHeaders(edSigner(), input)
    expect(a["X-Bittensor-Nonce"]).not.toBe(b["X-Bittensor-Nonce"])
    expect(a["X-Bittensor-Signature"]).not.toBe(b["X-Bittensor-Signature"])
  })
})

describe("ss58Decode", () => {
  it("round-trips addresses and rejects bad checksums", () => {
    expect(hex(ss58Decode(ALICE_ED)!)).toBe(hex(ed25519PublicKey(aliceEdSeed)))
    expect(isSs58Address(BOB)).toBe(true)
    const tampered = `${ALICE_SR.slice(0, -1)}${ALICE_SR.endsWith("Y") ? "Z" : "Y"}`
    expect(isSs58Address(tampered)).toBe(false)
    expect(isSs58Address("not an address")).toBe(false)
    expect(isSs58Address(42)).toBe(false)
  })
})

// After "nonce": a real-time signature here would move the nonce floor.
describe("receiver", () => {
  it("refuses to sign without a real receiver instead of a header that disagrees with the payload", async () => {
    for (const receiver of ["", "-", "not-an-address"])
      await expect(
        btauthHeaders(edSigner(), {
          method: "GET",
          url: "https://router.heyditto.ai/v1/models",
          receiver,
        })
      ).rejects.toThrow(/receiver/)
    const headers = await btauthHeaders(edSigner(), {
      method: "GET",
      url: "https://router.heyditto.ai/v1/models",
      receiver: BOB,
    })
    expect(headers["X-Bittensor-Receiver"]).toBe(BOB)
  })
})
