import { afterEach, expect, it, vi } from "vitest"
import {
  encodeBase64URL,
  evaluatePasskeyPrf,
  PasskeyPrfError,
} from "./webauthn"

const passkey = (fill: number) => ({
  id: new Uint8Array(16).fill(fill),
  credentialId: encodeBase64URL(new Uint8Array(16).fill(fill)),
  salt: new Uint8Array(32).fill(fill + 100),
})
const first = passkey(1)
const second = passkey(2)

/** A browser that answers the way WebAuthn says, for the passkey `used`. */
function browser(used: ReturnType<typeof passkey>, hasPrf = true) {
  const get = vi.fn(async ({ publicKey }: CredentialRequestOptions) => {
    const prf = publicKey?.extensions?.prf
    const input = prf?.evalByCredential?.[used.credentialId] ?? prf?.eval
    const salt = input?.first as Uint8Array<ArrayBuffer>
    return {
      rawId: used.id.buffer,
      getClientExtensionResults: () => ({
        // The salt stands in for the output, so the test sees which was used.
        prf: hasPrf ? { results: { first: salt.slice().buffer } } : {},
      }),
    }
  })
  vi.stubGlobal("window", { PublicKeyCredential: class {} })
  vi.stubGlobal("navigator", { credentials: { create: vi.fn(), get } })
  return get
}

afterEach(() => vi.unstubAllGlobals())

it("offers every passkey and returns the output of the one used", async () => {
  const get = browser(second)
  const result = await evaluatePasskeyPrf({ passkeys: [first, second] })
  expect(result).toEqual({
    credentialId: second.credentialId,
    prfOutput: second.salt,
  })
  const { publicKey } = get.mock.calls[0]![0]
  expect(publicKey?.allowCredentials).toHaveLength(2)
  expect(publicKey?.extensions?.prf).toEqual({
    evalByCredential: {
      [first.credentialId]: { first: first.salt },
      [second.credentialId]: { first: second.salt },
    },
  })
})

it("asks a lone passkey directly", async () => {
  const get = browser(first)
  const result = await evaluatePasskeyPrf({ passkeys: [first] })
  expect(result.prfOutput).toEqual(first.salt)
  expect(get.mock.calls[0]![0].publicKey?.extensions?.prf).toEqual({
    eval: { first: first.salt },
  })
})

it("refuses a passkey that gives no output", async () => {
  browser(second, false)
  await expect(
    evaluatePasskeyPrf({ passkeys: [first, second] })
  ).rejects.toEqual(new PasskeyPrfError("prf_unavailable"))
})
