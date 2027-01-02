import "@heyditto/sovereign-memory/testing/nodeWebCrypto"
import { describe, expect, it } from "vitest"
import { createMemoryDeviceStore, createMemoryRelay } from "@/test/memoryRelay"
import { generateRecoveryCode } from "@heyditto/sovereign-memory/crypto"
import { openFactSession } from "./facts"
import {
  enrollSovereignVault,
  restoreFromRecovery,
  revokeDeviceAndRotate,
} from "@heyditto/sovereign-memory/vault"

const uid = "synthetic-facts"
const kgId = "user_memories_" + uid
const home = { topic: "home", entity: "", value: "Synthetic house" }
async function setup() {
  const relay = createMemoryRelay(uid)
  const code = generateRecoveryCode()
  const store = createMemoryDeviceStore()
  const ctx = {
    uid,
    transport: relay.transport,
    store,
    platform: "web" as const,
    current: () => true,
  }
  await enrollSovereignVault({ ...ctx, kgId, recoveryCode: code })
  const request = { kind: "recovery" as const, code }
  const session = await openFactSession(ctx, request)
  return { relay, session, request, ctx }
}
describe("encrypted About you edits", () => {
  it("syncs corrections, deletes and undo across two devices and rejects a revoked writer", async () => {
    const { ctx, session, request, relay } = await setup()
    await session.save(home)
    const phone = { ...ctx, store: createMemoryDeviceStore() }
    const { deviceId } = await restoreFromRecovery({
      ...phone,
      code: request.code,
      kgIds: [kgId],
    })
    const other = await openFactSession(phone, request)
    expect(other.initial.facts[0]?.value).toBe(home.value)
    const { fact } = await other.save({ ...home, value: "Changed house" })
    expect((await session.sync()).facts).toEqual([fact])
    const { token } = await session.remove(fact.id)
    expect((await other.sync()).facts).toEqual([])
    await session.undo(token)
    expect((await other.sync()).facts).toEqual([fact])
    const hobby = await session.save({ ...home, topic: "hobby" })
    await session.save(
      { ...home, topic: "hobby", value: "Sculpting" },
      hobby.fact.id
    )
    expect((await other.sync()).facts.map((f) => f.value)).toEqual([
      "Changed house",
      "Sculpting",
    ])
    await revokeDeviceAndRotate({ ...ctx, targetDeviceId: deviceId })
    await expect(other.save(home)).rejects.toMatchObject({
      code: "device_revoked",
    })
    for (const value of [
      home.value,
      "Changed house",
      "Sculpting",
      request.code,
    ])
      expect(relay.state.wire.join("")).not.toContain(value)
  })
  it.each(["failBefore", "failAfter"] as const)(
    "replays a failed push once without a chain gap (%s)",
    async (failure) => {
      const { session, relay } = await setup()
      relay.state[failure].push = new Error("offline")
      await expect(session.save(home)).rejects.toThrow("offline")
      expect((await session.sync()).facts[0]?.value).toBe(home.value)
      expect(relay.state.envelopes).toHaveLength(1)
      await session.save({ ...home, value: "new" })
      expect(relay.state.envelopes).toHaveLength(2)
    }
  )
  it("does not undo over a more recent edit or use a closed session", async () => {
    const { session, ctx } = await setup()
    const { fact } = await session.save(home)
    const { token } = await session.remove(fact.id)
    await session.save({ ...home, value: "new" })
    await expect(session.undo(token)).rejects.toThrow("expired")
    ctx.current = () => false
    await expect(session.save(home)).rejects.toThrow()
  })
})
it.each([false, true])(
  "handles an interrupted edit after peer rotation (envelopes only: %s)",
  async (legacy) => {
    const { ctx, request, relay } = await setup()
    const tablet = { ...ctx, store: createMemoryDeviceStore() }
    await restoreFromRecovery({ ...tablet, code: request.code, kgIds: [kgId] })
    const { deviceId } = await restoreFromRecovery({
      ...ctx,
      store: createMemoryDeviceStore(),
      code: request.code,
      kgIds: [kgId],
    })
    const session = await openFactSession(tablet, request)
    relay.state.failBefore.push = new Error("offline")
    await expect(session.save(home)).rejects.toThrow("offline")
    await revokeDeviceAndRotate({ ...ctx, targetDeviceId: deviceId })
    if (legacy) {
      const state = await tablet.store.loadState(uid)
      delete state.pendingDelta!.chunks
      delete state.pendingDelta!.now
      await tablet.store.saveState(uid, state)
      relay.state.failBefore.push = new Error("retry later")
      await expect(session.sync()).rejects.toThrow("retry later")
      expect((await tablet.store.loadState(uid)).pendingDelta).toEqual(
        state.pendingDelta
      )
      return
    }
    expect((await session.sync()).facts[0]?.value).toBe(home.value)
    expect((await openFactSession(ctx, request)).initial.facts[0]?.value).toBe(
      home.value
    )
  }
)
