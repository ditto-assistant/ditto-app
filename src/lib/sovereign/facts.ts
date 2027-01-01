import { privateSession } from "./privateSession"
import {
  type MemoryFact,
  type MemoryFactList,
  MemoryFactSchema,
  type SaveMemoryFactInput,
} from "@/api/memoryFacts"
import type { SovereignTransport } from "@/api/sovereignMemory"
import { MEMORY_FACT_TOPICS } from "@/lib/memoryFactTopics"
import { toHex, utf8, zeroize } from "@heyditto/sovereign-memory/bytes"
import { namespaceId, sha256 } from "@heyditto/sovereign-memory/crypto"
import { withDeviceLock } from "@heyditto/sovereign-memory/deviceLock"
import type { LogicalOp } from "@heyditto/sovereign-memory/dse1"
import type {
  DevicePlatform,
  LocalMemory,
  SovereignDeviceStore,
} from "@heyditto/sovereign-memory/opfsStore"
import {
  joinWithPasskey,
  type UnlockRequest,
  withVaultFactor,
} from "@heyditto/sovereign-memory/unlock"
import {
  deviceStanding,
  pullAndMerge,
  pushMemories,
  unlockRoot,
  VaultError,
} from "@heyditto/sovereign-memory/vault"

const prefix = "about-you:v1:"
interface Context {
  uid: string
  store: SovereignDeviceStore
  transport: SovereignTransport
  platform: DevicePlatform
  current: () => boolean
  onRevoked?: () => void
}

/** Only this mounted view holds the decoded facts and undo records. */
export async function openFactSession(ctx: Context, request: UnlockRequest) {
  const { uid, store, transport } = ctx
  const kgId = "user_memories_" + uid
  const check = () => {
    if (!ctx.current()) throw new VaultError("not_enrolled_here")
  }
  const device = await store.loadDevice(uid)
  const unlock = async () => {
    check()
    if (!device) {
      if (request.kind !== "passkey") throw new VaultError("not_enrolled_here")
      await joinWithPasskey(ctx)
      return (await store.loadState(uid)).namespaces[kgId]
    }
    const bag = await transport.keybag()
    check()
    if (
      request.kind === "passkey" &&
      ((await store.loadState(uid)).pendingJoin === device.deviceId ||
        // Joining replaces only what has another root.
        (device.identityPub !== bag.rootIdentityPub &&
          (await deviceStanding(store, device)) !== "confirmed")) &&
      !bag.roster.some((row) => row.deviceId === device.deviceId)
    ) {
      await joinWithPasskey(ctx)
      return (await store.loadState(uid)).namespaces[kgId]
    }
    if (device.identityPub !== bag.rootIdentityPub)
      throw new VaultError("keybag_mismatch")
    return withVaultFactor(bag, request, async (factor) => {
      check()
      const { root, lfrk } = await unlockRoot(bag, uid, factor)
      try {
        return await namespaceId(root.metaKey, kgId)
      } finally {
        zeroize(lfrk, root.metaKey)
      }
    })
  }
  const ns = await unlock()
  if (!ns) throw new VaultError("no_epoch_key")
  return createSession(ctx, ns)
}

// Long-lived sync callbacks must not retain the unlock request.
async function createSession(ctx: Context, ns: string) {
  const { uid, store } = ctx
  const kgId = "user_memories_" + uid
  const check = () => {
    if (!ctx.current()) throw new VaultError("not_enrolled_here")
  }
  const removals = new Map<
    string,
    { fact: MemoryFact; at: number; by: string }
  >()
  const read = async () =>
    (await store.readMemories(uid)).filter(
      (m) => m.namespaceId === ns && m.id.startsWith(prefix)
    )
  const live = (records: LocalMemory[]) =>
    records
      .filter((m) => !m.deleted)
      .map((m) => {
        const fact = MemoryFactSchema.parse(m.value)
        if (fact.id !== m.id || fact.origin !== "user")
          throw new VaultError("keybag_mismatch")
        return fact
      })
  type Edit = (records: LocalMemory[], time: number) => Promise<LogicalOp[]>
  const sync = (edit?: Edit): Promise<MemoryFactList> =>
    withDeviceLock(uid, async () => {
      check()
      try {
        await pullAndMerge(ctx)
      } catch (error) {
        if (
          ctx.current() &&
          error instanceof VaultError &&
          error.code === "device_revoked"
        )
          ctx.onRevoked?.()
        throw error
      }
      const state = await store.loadState(uid)
      if (state.namespaces[kgId] !== ns || state.pendingRotation)
        throw new VaultError("no_epoch_key")
      check()
      let records = await read()
      if (edit) {
        const time = records.reduce(
          (t, row) => Math.max(t, row.updatedAt + 1),
          Date.now()
        )
        const ops = await edit(records, time)
        check()
        await pushMemories({ ...ctx, kgId, ops, now: () => time })
        records = await read()
      }
      check()
      return { topics: MEMORY_FACT_TOPICS, facts: live(records), past: [] }
    })
  const initial = await sync()
  return {
    recall: privateSession(ctx, kgId, ns),
    initial,
    sync,
    async save(input: SaveMemoryFactInput, replaceId?: string) {
      let id = ""
      const list = await sync(async (records) => {
        const topic = MEMORY_FACT_TOPICS.find((t) => t.key === input.topic)
        const entity = input.entity.trim() || "self"
        const value = input.value.trim()
        if (!topic || !value) throw new Error("Invalid fact")
        const identity = [
          topic.key,
          entity.toLowerCase(),
          topic.multiple ? value.toLowerCase() : "",
        ]
        id = prefix + toHex(await sha256(utf8(JSON.stringify(identity))))
        const fact: MemoryFact = {
          id,
          topic: topic.key,
          entity,
          value,
          since: new Date().toISOString(),
          origin: "user",
        }
        const ops: LogicalOp[] = [{ id, value: fact }]
        if (replaceId && replaceId !== id) {
          if (
            !live(records).some(
              (f) =>
                f.id === replaceId &&
                f.topic === topic.key &&
                f.entity === entity
            )
          )
            throw new Error("Fact changed")
          ops.push({ id: replaceId, value: null, deleted: true })
        }
        return ops
      })
      return { list, fact: list.facts.find((f) => f.id === id)! }
    },
    async remove(id: string) {
      const token = crypto.randomUUID()
      const list = await sync(async (records, time) => {
        const fact = live(records).find((f) => f.id === id)
        const local = await store.loadDevice(uid)
        if (!fact || !local) throw new Error("Missing fact")
        removals.set(token, { fact, at: time, by: local.deviceId })
        return [{ id, value: null, deleted: true }]
      }).catch((error: unknown) => {
        removals.delete(token)
        throw error
      })
      return { list, token }
    },
    async undo(token: string) {
      const list = await sync(async (records) => {
        const removal = removals.get(token)
        if (
          !removal ||
          !records.some(
            (m) =>
              m.id === removal.fact.id &&
              m.deleted &&
              m.updatedAt === removal.at &&
              m.deviceId === removal.by
          )
        )
          throw new Error("Removal expired")
        return [{ id: removal.fact.id, value: removal.fact }]
      })
      removals.delete(token)
      return list
    },
  }
}
