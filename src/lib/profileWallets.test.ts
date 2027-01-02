/// <reference lib="dom" />
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  profileSignCommand,
  readPastedSignature,
  signInBrowserWallet,
} from "./profileWallets"

const ETH = {
  kind: "ethereum",
  value: "0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf",
}
const TAO = {
  kind: "bittensor_coldkey",
  value: "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY",
}
// The address of the key whose seed is 32 zero bytes, and that secret key.
const SOL = {
  kind: "solana",
  value: "4zvwRjXUKGfvwnParsHAS3HuSVzV5cA4McphgmoCtajS",
}
const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
const fromBase58 = (s: string) =>
  [...s].reduce((n, c) => n * 58n + BigInt(B58.indexOf(c)), 0n)
const toBase58 = (n: bigint) => {
  let out = ""
  for (; n > 0n; n /= 58n) out = B58[Number(n % 58n)] + out
  return out
}

const code = (run: () => unknown) => {
  try {
    run()
  } catch (error) {
    return (error as { code?: string }).code
  }
  return undefined
}

describe("readPastedSignature", () => {
  const sig128 = "ab".repeat(64)
  const sig130 = "cd".repeat(65)

  it("finds the signature in a tool's whole output", () => {
    expect(
      readPastedSignature(TAO, `Message signed!\nSignature: ${sig128}\n`)
    ).toBe(`0x${sig128}`)
    expect(readPastedSignature(ETH, `{"sig":"0x${sig130}"}`)).toBe(
      `0x${sig130}`
    )
    expect(readPastedSignature(SOL, sig128)).toBe(sig128)
    const base58 = toBase58(BigInt(`0x${sig128}`))
    expect(readPastedSignature(SOL, ` ${base58}\n`)).toBe(base58)
  })

  it("never passes on a seed phrase or a private key", () => {
    const words = Array.from({ length: 12 }, () => "abandon").join(" ")
    for (const entry of [TAO, ETH, SOL])
      expect(code(() => readPastedSignature(entry, words))).toBe(
        "profile_secret_pasted"
      )
    // 32 bytes of hex: a private key or a raw seed.
    for (const entry of [TAO, ETH, SOL])
      expect(
        code(() => readPastedSignature(entry, `0x${"11".repeat(32)}`))
      ).toBe("profile_signature_unreadable")
    // A Solana secret key has the length of a signature. It ends in the address.
    const secret = toBase58((7n << 504n) | fromBase58(SOL.value))
    expect(code(() => readPastedSignature(SOL, secret))).toBe(
      "profile_secret_pasted"
    )
  })
})

describe("signInBrowserWallet", () => {
  afterEach(() => vi.unstubAllGlobals())

  it("signs only with the address on the profile", async () => {
    const request = vi.fn(async ({ method }: { method: string }) =>
      method === "eth_requestAccounts" ? [ETH.value.toLowerCase()] : "0xsigned"
    )
    vi.stubGlobal("ethereum", { request })
    await expect(signInBrowserWallet(ETH, "hi")).resolves.toEqual({
      signature: "0xsigned",
    })
    expect(request).toHaveBeenLastCalledWith({
      method: "personal_sign",
      params: ["0x6869", ETH.value],
    })
    request.mockResolvedValue(["0x0000000000000000000000000000000000000001"])
    await expect(signInBrowserWallet(ETH, "hi")).rejects.toMatchObject({
      code: "profile_wallet_other_address",
    })
  })
})

it("signs with the hotkey when the address is a hotkey", () => {
  expect(profileSignCommand("bittensor_hotkey", "m")).toContain(
    "btcli wallet sign --use-hotkey --message"
  )
  expect(profileSignCommand("bittensor_coldkey", "m")).not.toContain("hotkey")
})
