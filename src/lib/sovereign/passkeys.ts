/**
 * The passkeys that open a vault. Each holds its own wrap of the root key, so
 * any one of them is enough. Every change sends the whole list, signed by the
 * root identity: a sign-in alone, or the relay, can't add, swap or drop one.
 */
import type {
  Keybag,
  PasskeysWire,
  PasskeyWire,
  SovereignTransport,
} from "@/api/sovereignMemory"
import {
  bind,
  type Bytes,
  fromB64,
  toB64,
  u32be,
  u64be,
  utf8,
  zeroize,
} from "./bytes"
import {
  derivePrfKek,
  rootWrapAAD,
  sign,
  verify,
  wireBytes,
  wrapRoot,
} from "./crypto"
import type { SovereignDeviceStore } from "./opfsStore"
import {
  keybagParams,
  type PasskeyFactorInput,
  requireDevice,
  type UnlockFactor,
  unlockRoot,
  VaultError,
} from "./vault"

/** The relay's limits (`MaxPasskeys`, and 60 characters a name). */
export const MAX_PASSKEYS = 10
export const MAX_PASSKEY_NAME = 60

/** `PasskeysMessage`: what the root identity key signs. */
export const passkeysMessage = (
  uid: string,
  list: Pick<PasskeysWire, "passkeys" | "version">
): Bytes =>
  bind(
    "ditto.sovereign.passkeys.v1",
    utf8(uid),
    u32be(list.version),
    ...list.passkeys.flatMap((passkey) => [
      utf8(passkey.credentialId),
      utf8(passkey.rpId),
      utf8(passkey.name),
      fromB64(passkey.salt),
      fromB64(passkey.wrapped),
      u64be(passkey.addedAt),
    ])
  )

/** The vault's passkeys, checked against `identityPub` (else the keybag's). */
export async function vaultPasskeys(
  keybag: Keybag,
  uid: string,
  identityPub = keybag.rootIdentityPub
): Promise<{ version: number; passkeys: PasskeyWire[] }> {
  const list = keybag.passkeys
  if (list) {
    const signed = await verify(
      wireBytes(identityPub),
      wireBytes(list.signature),
      passkeysMessage(uid, list)
    )
    if (!signed) throw new VaultError("keybag_mismatch")
    return { version: list.version, passkeys: list.passkeys }
  }
  const first = keybagParams(keybag).passkey
  if (!first || !keybag.passkeyPrfSalt || !keybag.wrappedPasskeyPrf)
    return { version: 0, passkeys: [] }
  return {
    version: 0,
    passkeys: [
      {
        ...first,
        name: "",
        salt: keybag.passkeyPrfSalt,
        wrapped: keybag.wrappedPasskeyPrf,
        addedAt: 0,
      },
    ],
  }
}

interface PasskeysContext {
  uid: string
  transport: SovereignTransport
  store: SovereignDeviceStore
}

/** Open the vault with `factor` and sign the changed list. */
async function changePasskeys(
  ctx: PasskeysContext,
  keybag: Keybag,
  factor: UnlockFactor,
  change: (passkeys: PasskeyWire[], lfrk: Bytes) => Promise<PasskeyWire[]>
) {
  const device = await requireDevice(ctx.store, ctx.uid)
  if (keybag.rootIdentityPub !== device.identityPub)
    throw new VaultError("keybag_mismatch")
  const { version, passkeys } = await vaultPasskeys(keybag, ctx.uid)
  const { lfrk, root } = await unlockRoot(keybag, ctx.uid, factor)
  try {
    const next = {
      version: version + 1,
      passkeys: await change(passkeys, lfrk),
    }
    await ctx.transport.replacePasskeys({
      ...next,
      signature: toB64(
        await sign(root.identity.privateKey, passkeysMessage(ctx.uid, next))
      ),
    })
  } finally {
    zeroize(lfrk, root.metaKey)
  }
}

export const addVaultPasskey = (
  ctx: PasskeysContext,
  keybag: Keybag,
  factor: UnlockFactor,
  added: PasskeyFactorInput & { name: string },
  now = new Date()
) =>
  changePasskeys(ctx, keybag, factor, async (passkeys, lfrk) => {
    const kek = await derivePrfKek(added.prfOutput, ctx.uid)
    try {
      const wrapped = await wrapRoot(
        kek,
        lfrk,
        rootWrapAAD(ctx.uid, "passkey_prf", keybag.rootVersion)
      )
      return [
        ...passkeys,
        {
          credentialId: added.credentialId,
          rpId: added.rpId,
          name: added.name,
          salt: toB64(added.salt),
          wrapped: toB64(wrapped),
          addedAt: Math.floor(now.getTime() / 1000),
        },
      ]
    } finally {
      zeroize(kek)
    }
  })

export const removeVaultPasskey = (
  ctx: PasskeysContext,
  keybag: Keybag,
  factor: UnlockFactor,
  credentialId: string
) =>
  changePasskeys(ctx, keybag, factor, async (passkeys) =>
    passkeys.filter((passkey) => passkey.credentialId !== credentialId)
  )
