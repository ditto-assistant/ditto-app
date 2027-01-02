import { type CBORType, encodeCBOR } from "@levischuck/tiny-cbor"
import { p256 } from "@noble/curves/p256"
import { getDomain } from "tldts"
import { z } from "zod"
import type { SovereignTransport } from "@/api/sovereignMemory"
import {
  bind,
  concat,
  copyBytes,
  fromB64,
  fromB64uStrict,
  fromUtf8,
  randomBytes,
  toB64,
  toB64u,
  utf8,
  zeroize,
} from "@heyditto/sovereign-memory/bytes"
import {
  aesGcmOpen,
  aesGcmSeal,
  hkdf,
  namespaceId,
  sha256,
} from "@heyditto/sovereign-memory/crypto"
import { withDeviceLock } from "@heyditto/sovereign-memory/deviceLock"
import type { SovereignDeviceStore } from "@heyditto/sovereign-memory/opfsStore"
import { withVaultFactor } from "@heyditto/sovereign-memory/unlock"
import {
  pullAndMerge,
  pushMemories,
  unlockRoot,
  VaultError,
} from "@heyditto/sovereign-memory/vault"

// A credential provider for Desktop's validated cloud-browser relay. This is
// independent of the passkey used to unlock Ditto itself. There is no export
// or generic signing API. Each unlock authorizes only the displayed ceremony.
export interface WebsiteRequest {
  operation: "get" | "create"
  rpId: string
  origin: string
  crossOrigin: boolean
  userName?: string
  vault: {
    uid: string
    userHandle?: string
    clientDataJSON: string
    allow: string[]
    exclude: string[]
  }
}

interface Context {
  uid: string
  store: SovereignDeviceStore
  transport: SovereignTransport
  current: () => boolean
  // False means Desktop definitively declined the response. A transport
  // exception is ambiguous and must not destroy a potentially registered key.
  deliver?: (response: Record<string, string>) => Promise<boolean>
}
const prefix = "website-key:v1:"
const domain = "ditto/website-key/v1"
const envelope = z
  .object({ nonce: z.string(), ciphertext: z.string() })
  .strict()
const record = z
  .object({
    rpId: z.string(),
    account: z.string(),
    userHandle: z.string(),
    publicKey: z.string(),
    wrapped: envelope,
  })
  .strict()
const algorithm = { name: "ECDSA", namedCurve: "P-256" }
const signAlgorithm = { name: "ECDSA", hash: "SHA-256" }

export async function unlockWebsiteRequest(
  ctx: Context,
  request: WebsiteRequest,
  passphrase: string
) {
  const { uid, transport, store } = ctx
  const { origin, rpId, operation, userName } = request
  const vault = {
    ...request.vault,
    allow: [...request.vault.allow],
    exclude: [...request.vault.exclude],
  }
  const url = new URL(origin)
  const clientData = fromB64uStrict(vault.clientDataJSON)
  const data = JSON.parse(fromUtf8(clientData))
  if (
    !passphrase ||
    (operation !== "create" && operation !== "get") ||
    !ctx.current() ||
    uid !== vault.uid ||
    request.crossOrigin ||
    url.protocol !== "https:" ||
    url.origin !== origin ||
    !rpId ||
    !getDomain(rpId, { allowPrivateDomains: true }) ||
    (url.hostname !== rpId && !url.hostname.endsWith("." + rpId)) ||
    data.origin !== origin ||
    data.type !== "webauthn." + operation ||
    data.crossOrigin !== false ||
    fromB64uStrict(data.challenge).length < 16
  )
    throw new Error("Invalid website request")
  const kgId = "user_memories_" + uid
  const device = await store.loadDevice(uid)
  if (!device || !ctx.current()) throw new VaultError("not_enrolled_here")
  const bag = await transport.keybag()
  if (device.identityPub !== bag.rootIdentityPub || !ctx.current())
    throw new VaultError("keybag_mismatch")
  const { key, ns, scope } = await withVaultFactor(
    bag,
    { kind: "passphrase", passphrase },
    async (factor) => {
      const { root, lfrk } = await unlockRoot(bag, uid, factor)
      try {
        const ns = await namespaceId(root.metaKey, kgId)
        const raw = await hkdf(lfrk, utf8(uid), domain + "/" + ns + "/" + rpId)
        try {
          return {
            ns,
            scope:
              prefix +
              toB64u(
                await hkdf(
                  lfrk,
                  utf8(uid),
                  domain + "/index/" + ns + "/" + rpId
                )
              ) +
              ":",
            key: await crypto.subtle.importKey("raw", raw, "AES-GCM", false, [
              "encrypt",
              "decrypt",
              "wrapKey",
              "unwrapKey",
            ]),
          }
        } finally {
          zeroize(raw)
        }
      } finally {
        zeroize(lfrk, root.metaKey)
      }
    }
  )
  const expires = Date.now() + 60_000
  let closed = false
  function check() {
    if (closed || !ctx.current() || Date.now() >= expires)
      throw new Error("Request expired")
  }
  const aad = (id: string, part: string) =>
    bind(domain, utf8(uid), utf8(ns), utf8(rpId), utf8(id), utf8(part))
  async function rows() {
    check()
    const local = await store.loadDevice(uid)
    if (local?.deviceId !== device?.deviceId)
      throw new VaultError("not_enrolled_here")
    await pullAndMerge({ uid, transport, store })
    const state = await store.loadState(uid)
    if (
      state.pendingJoin ||
      state.pendingRotation ||
      state.namespaces[kgId] !== ns
    )
      throw new VaultError("no_epoch_key")
    const entries = (await store.readMemories(uid)).filter(
      (row) =>
        row.namespaceId === ns && row.id.startsWith(scope) && !row.deleted
    )
    check()
    return entries
  }
  type Row = Awaited<ReturnType<typeof rows>>[number]
  async function read(row: Row) {
    const id = row.id.slice(scope.length)
    const sealed = envelope.parse(row.value)
    const bytes = await aesGcmOpen(
      key,
      fromB64(sealed.nonce),
      fromB64(sealed.ciphertext),
      aad(id, "record")
    )
    try {
      const value = record.parse(JSON.parse(fromUtf8(bytes)))
      if (value.rpId !== rpId) throw new Error("Wrong site")
      return { id, ...value }
    } finally {
      zeroize(bytes)
    }
  }
  function eligible(entries: Row[]) {
    if (operation === "create") {
      if (
        entries.some((row) =>
          vault.exclude.includes(row.id.slice(scope.length))
        )
      )
        throw new Error("Already registered")
      return []
    }
    return entries.filter(
      (row) =>
        !vault.allow.length || vault.allow.includes(row.id.slice(scope.length))
    )
  }
  const accounts = await withDeviceLock(uid, async () =>
    Promise.all(
      eligible(await rows()).map(async (row) => {
        const { id, account } = await read(row)
        return { id, account }
      })
    )
  )
  check()
  const rpHash = await sha256(utf8(rpId))
  const clientHash = await sha256(clientData)
  let used = false
  return {
    accounts,
    close() {
      closed = true
    },
    async approve(selected?: string) {
      check()
      if (used) throw new Error("Already used")
      used = true
      try {
        return await withDeviceLock(uid, async () => {
          const entries = eligible(await rows())
          // Explicit approval after successful credential-specific vault
          // verification. Synced credentials use a zero signature counter.
          const flags = 0x01 | 0x04 | 0x08 | 0x10
          if (operation === "create") {
            if (
              !vault.userHandle ||
              !userName ||
              fromB64uStrict(vault.userHandle).length > 64
            )
              throw new Error("Missing account")
            const pair = await crypto.subtle.generateKey(algorithm, true, [
              "sign",
              "verify",
            ])
            const raw = copyBytes(
              await crypto.subtle.exportKey("raw", pair.publicKey)
            )
            const spki = copyBytes(
              await crypto.subtle.exportKey("spki", pair.publicKey)
            )
            const idBytes = randomBytes(32)
            const id = toB64u(idBytes)
            const nonce = randomBytes(12)
            const ciphertext = await crypto.subtle.wrapKey(
              "pkcs8",
              pair.privateKey,
              key,
              { name: "AES-GCM", iv: nonce, additionalData: aad(id, "key") }
            )
            const value = {
              rpId,
              account: userName,
              userHandle: vault.userHandle,
              publicKey: toB64(spki),
              wrapped: {
                nonce: toB64(nonce),
                ciphertext: toB64(new Uint8Array(ciphertext)),
              },
            }
            const bytes = utf8(JSON.stringify(value))
            const sealed = await aesGcmSeal(
              key,
              bytes,
              aad(id, "record")
            ).finally(() => zeroize(bytes))
            const cose = encodeCBOR(
              new Map<number, CBORType>([
                [1, 2],
                [3, -7],
                [-1, 1],
                [-2, raw.slice(1, 33)],
                [-3, raw.slice(33)],
              ])
            )
            const auth = concat(
              rpHash,
              new Uint8Array([flags | 0x40, 0, 0, 0, 0]),
              new Uint8Array(16),
              new Uint8Array([0, idBytes.length]),
              idBytes,
              cose
            )
            const attestation = encodeCBOR(
              new Map<string, CBORType>([
                ["fmt", "none"],
                ["attStmt", new Map()],
                ["authData", auth],
              ])
            )
            check()
            await pushMemories({
              uid,
              store,
              transport,
              kgId,
              ops: [
                {
                  id: scope + id,
                  value: {
                    nonce: toB64(sealed.nonce),
                    ciphertext: toB64(sealed.ciphertext),
                  },
                },
              ],
            })
            const response = {
              id,
              publicKey: toB64u(spki),
              authenticatorData: toB64u(auth),
              attestationObject: toB64u(attestation),
            }
            // The relay write may outlive a cancellation. Compensate only
            // this new id, under the same device lock, before releasing it.
            const accepted =
              !closed &&
              ctx.current() &&
              Date.now() < expires &&
              (!ctx.deliver || (await ctx.deliver(response)))
            if (!accepted) {
              const local = await store.loadDevice(uid)
              if (local?.deviceId === device?.deviceId) {
                const saved = (await store.readMemories(uid)).find(
                  (row) => row.id === scope + id && row.namespaceId === ns
                )
                if (saved)
                  await pushMemories({
                    uid,
                    store,
                    transport,
                    kgId,
                    now: () => Math.max(Date.now(), saved.updatedAt + 1),
                    ops: [{ id: scope + id, value: null, deleted: true }],
                  })
              }
              throw new Error("Registration cancelled")
            }
            return response
          }
          const row = entries.find((entry) => entry.id === scope + selected)
          if (!row || !accounts.some((account) => account.id === selected))
            throw new Error("Choose a saved login")
          const item = await read(row)
          const signingKey = await crypto.subtle.unwrapKey(
            "pkcs8",
            fromB64(item.wrapped.ciphertext),
            key,
            {
              name: "AES-GCM",
              iv: fromB64(item.wrapped.nonce),
              additionalData: aad(item.id, "key"),
            },
            algorithm,
            false,
            ["sign"]
          )
          const auth = concat(rpHash, new Uint8Array([flags, 0, 0, 0, 0]))
          check()
          const sig = await crypto.subtle.sign(
            signAlgorithm,
            signingKey,
            concat(auth, clientHash)
          )
          check()
          const response = {
            id: item.id,
            authenticatorData: toB64u(auth),
            signature: toB64u(
              p256.Signature.fromCompact(new Uint8Array(sig)).toDERRawBytes()
            ),
            userHandle: item.userHandle,
          }
          if (ctx.deliver && !(await ctx.deliver(response)))
            throw new Error("Request expired")
          return response
        })
      } finally {
        closed = true
      }
    },
  }
}
