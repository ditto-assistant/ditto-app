import { ProfileConflict } from "./profiles"
import { z } from "zod"
import {
  requestLegacyImport,
  type SovereignTransport,
} from "@/api/sovereignMemory"
import {
  bind,
  fromB64,
  fromUtf8,
  randomBytes,
  toB64,
  toHex,
  utf8,
  zeroize,
} from "@heyditto/sovereign-memory/bytes"
import { importLegacy } from "./legacyImport"
import {
  aesGcmOpen,
  aesGcmSeal,
  hkdf,
  hpkeOpen,
  namespaceId,
  sign,
} from "@heyditto/sovereign-memory/crypto"
import { withDeviceLock } from "@heyditto/sovereign-memory/deviceLock"
import type { LogicalOp } from "@heyditto/sovereign-memory/dse1"
import type { SovereignDeviceStore } from "@heyditto/sovereign-memory/opfsStore"
import {
  type UnlockRequest,
  withVaultFactor,
} from "@heyditto/sovereign-memory/unlock"
import {
  pullAndMerge,
  pushMemories,
  unlockRoot,
  VaultError,
} from "@heyditto/sovereign-memory/vault"

const prefix = "vault-item:v1:"
const item = z
  .object({
    name: z.string().trim().min(1).max(128),
    value: z.string().min(1).max(8192),
    source: z.string().optional(),
  })
  .strict()
const sealed = z.object({ nonce: z.string(), ciphertext: z.string() }).strict()
interface Context {
  uid: string
  transport: SovereignTransport
  store: SovereignDeviceStore
  current: () => boolean
}

// The ordinary memory reader, snapshots and local memory store see only sealed
// items. Opening the inner envelope always requires a fresh vault unlock.
export async function openSecretSession(ctx: Context, request: UnlockRequest) {
  const { uid, transport, store } = ctx
  const kgId = "user_memories_" + uid
  const device = await store.loadDevice(uid)
  if (!device || !ctx.current()) throw new VaultError("not_enrolled_here")
  const bag = await transport.keybag()
  if (device.identityPub !== bag.rootIdentityPub || !ctx.current())
    throw new VaultError("keybag_mismatch")
  const { ns, key, proof } = await withVaultFactor(
    bag,
    request,
    async (factor) => {
      const { root, lfrk } = await unlockRoot(bag, uid, factor)
      try {
        const ns = await namespaceId(root.metaKey, kgId)
        const raw = await hkdf(lfrk, utf8(uid), "ditto/vault-items/v1/" + ns)
        try {
          const timestamp = Math.floor(Date.now() / 1000)
          const info = utf8(
            ["ditto/legacy-import/v1", uid, device.deviceId, timestamp].join(
              "\0"
            )
          )
          return {
            proof: {
              timestamp,
              info,
              signature: toB64(await sign(root.identity.privateKey, info)),
            },
            ns,
            key: await crypto.subtle.importKey("raw", raw, "AES-GCM", false, [
              "encrypt",
              "decrypt",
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
  let closed = false
  const close = () => {
    closed = true
  }
  const check = () => {
    if (closed || !ctx.current()) {
      close()
      throw new VaultError("not_enrolled_here")
    }
  }
  const aad = (id: string) =>
    bind("ditto/vault-items/v1", utf8(uid), utf8(ns), utf8(id))
  const run = <T>(
    fn: (
      rows: Awaited<ReturnType<typeof store.readMemories>>,
      write: (op: LogicalOp) => Promise<void>
    ) => Promise<T>
  ) =>
    withDeviceLock(uid, async () => {
      check()
      const currentDevice = await store.loadDevice(uid)
      if (currentDevice?.deviceId !== device.deviceId)
        throw new VaultError("not_enrolled_here")
      await pullAndMerge({ uid, transport, store })
      const state = await store.loadState(uid)
      if (
        state.pendingRotation ||
        state.pendingJoin ||
        state.namespaces[kgId] !== ns
      )
        throw new VaultError("no_epoch_key")
      const rows = (await store.readMemories(uid)).filter(
        (row) =>
          row.namespaceId === ns && row.id.startsWith(prefix) && !row.deleted
      )
      check()
      const result = await fn(rows, async (op) => {
        check()
        const time = rows.reduce(
          (now, row) => Math.max(now, row.updatedAt + 1),
          Date.now()
        )
        await pushMemories({
          uid,
          transport,
          store,
          kgId,
          ops: [op],
          now: () => time,
        })
      })
      check()
      return result
    })
  const open = async (id: string, value: unknown) => {
    const payload = sealed.parse(value)
    const bytes = await aesGcmOpen(
      key,
      fromB64(payload.nonce),
      fromB64(payload.ciphertext),
      aad(id)
    )
    try {
      return item.parse(JSON.parse(fromUtf8(bytes)))
    } finally {
      zeroize(bytes)
    }
  }
  const sealItem = async (
    id: string,
    name: string,
    value: string,
    source?: string
  ) => {
    const bytes = utf8(JSON.stringify(item.parse({ name, value, source })))
    try {
      const { nonce, ciphertext } = await aesGcmSeal(key, bytes, aad(id))
      return { nonce: toB64(nonce), ciphertext: toB64(ciphertext) }
    } finally {
      zeroize(bytes)
    }
  }
  const session = {
    close,
    list: () =>
      run(async (rows) =>
        Promise.all(
          rows.map(async (row) => {
            const { name, source } = await open(row.id, row.value)
            return { id: row.id, name, source }
          })
        )
      ),
    reveal: (id: string) =>
      run(async (rows) => {
        const row = rows.find((r) => r.id === id)
        if (!row) throw new Error("Unknown vault item")
        return (await open(id, row.value)).value
      }),
    save: (
      name: string,
      value: string,
      id?: string,
      source?: string,
      expected?: string
    ) =>
      run(async (rows, write) => {
        // Keep the legacy identity inside the encrypted item. A retry after
        // a lost acknowledgement must never overwrite a replacement.
        let origin = source
        if (id !== undefined) {
          const previous = rows.find((r) => r.id === id)
          if (!previous || source !== undefined)
            throw new Error("Unknown vault item")
          const prior = await open(id, previous.value)
          if (expected !== undefined && prior.value !== expected)
            throw new ProfileConflict("Item changed")
          origin = prior.source?.replace(/^pending:/, "")
        } else if (source !== undefined) {
          for (const row of rows) {
            const prior = await open(row.id, row.value)
            if (prior.source === source) {
              if (prior.name === name && prior.value === value) return row.id
              throw new Error("Already saved")
            }
          }
        }
        const target = id ?? prefix + toHex(randomBytes(16))
        await write({
          id: target,
          value: await sealItem(target, name, value, origin),
        })
        return target
      }),
    // Promote the source only after read-back. Recheck under the device lock
    // so a retry cannot overwrite a user edit or a peer's replacement.
    confirmImport: (id: string, source: string, value: string) =>
      run(async (rows, write) => {
        let label: string | undefined
        for (const row of rows) {
          const prior = await open(row.id, row.value)
          if (prior.source === source) throw new Error("Already saved")
          if (
            row.id === id &&
            prior.source === "pending:" + source &&
            prior.value === value
          )
            label = prior.name
        }
        if (!label) throw new Error("Import changed")
        await write({ id, value: await sealItem(id, label, value, source) })
      }),
    remove: (id: string) =>
      run(async (rows, write) => {
        if (!rows.some((r) => r.id === id))
          throw new Error("Unknown vault item")
        await write({ id, value: null, deleted: true })
      }),
  }
  return {
    ...session,
    async importOlder(password: string) {
      check()
      const box = await requestLegacyImport(
        device.deviceId,
        proof.timestamp,
        proof.signature,
        uid
      )
      check()
      const raw = await hpkeOpen(
        device.kem,
        { enc: fromB64(box.enc), ciphertext: fromB64(box.ciphertext) },
        proof.info,
        utf8("")
      )
      try {
        check()
        return await importLegacy(
          JSON.parse(fromUtf8(raw)),
          password,
          session,
          check
        )
      } finally {
        zeroize(raw)
      }
    },
  }
}
