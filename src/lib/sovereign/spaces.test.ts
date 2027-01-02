import { describe, expect, it } from "vitest"
import type { AgentGrantWire } from "@/api/sovereignMemory"
import {
  createMemoryDeviceStore,
  createMemoryRelay,
} from "@/test/sovereignRelay"
import {
  agentCheckCode,
  type AgentKeys,
  buildAgentGrant,
  decodeConnectCode,
  encodeConnectCode,
  recordAgentWatermarks,
  SPACE_INFO_ID,
  verifiedAgents,
} from "./agents"
import { fromB64, fromHex, randomBytes, toB64 } from "./bytes"
import {
  epochKeybagInfo,
  generateKemKey,
  generateRecoveryCode,
  generateSigningKey,
  hpkeOpen,
  hpkeSeal,
} from "./crypto"
import {
  deviceIdFromBytes,
  type LogicalOp,
  newSenderState,
  OP_DELTA_BATCH,
  OP_SNAPSHOT_CHUNK,
  sealEnvelope,
  verifyRoster,
} from "./dse1"
import {
  agentsWithAccess,
  approveSpaceAgent,
  listSpaceAgents,
  openSpace,
  removeSpaceAgent,
  startSovereignSpace,
} from "./spaces"
import {
  enrollSovereignVault,
  MAX_AGENT_TIME,
  pullAndMerge,
  pushMemories,
  restoreFromRecovery,
  revokeDeviceAndRotate,
} from "./vault"

const uid = "user-1"
const code = generateRecoveryCode()
const factor = { kind: "recovery" as const, code }
const kgId = `app_cases_${uid}`

async function setUp() {
  const relay = createMemoryRelay(uid)
  const store = createMemoryDeviceStore()
  const { transport } = relay
  await enrollSovereignVault({
    uid,
    transport,
    store,
    platform: "web",
    recoveryCode: code,
  })
  const space = { uid, transport, store, kgId }
  const { namespaceId } = await startSovereignSpace(space, factor)
  return { relay, store, transport, space, namespaceId }
}
type Setup = Awaited<ReturnType<typeof setUp>>

/** A connector: its own keys, and what it does with an approval. */
async function newAgent() {
  const signing = await generateSigningKey()
  const kem = await generateKemKey()
  const keys: AgentKeys = {
    agentId: deviceIdFromBytes(randomBytes(16)),
    signPub: toB64(signing.publicKey),
    kemPub: toB64(kem.publicKey),
  }
  return {
    keys,
    signing,
    /** The epoch key an approval holds for this agent. */
    async open(grant: AgentGrantWire) {
      return hpkeOpen(
        kem,
        { enc: fromB64(grant.hpkeEnc!), ciphertext: fromB64(grant.hpkeCt!) },
        epochKeybagInfo(
          uid,
          fromB64(grant.namespaceId),
          grant.epoch,
          keys.agentId
        ),
        new Uint8Array(0)
      )
    },
    async seal(
      grant: AgentGrantWire,
      ns: string,
      ops: LogicalOp[],
      opKind: 1 | 3 = OP_DELTA_BATCH,
      now = Date.now(),
      epoch = grant.epoch
    ) {
      const { raw } = await sealEnvelope({
        header: {
          userId: uid,
          deviceId: keys.agentId,
          table: "memory_pairs",
          opKind,
        },
        sender: await newSenderState(
          await this.open(grant),
          uid,
          ns,
          epoch,
          keys.agentId
        ),
        signingKey: signing,
        ops,
        now,
      })
      return toB64(raw)
    },
  }
}

async function approved(setup: Setup) {
  const agent = await newAgent()
  const approval = await approveSpaceAgent(
    setup.space,
    await encodeConnectCode(agent.keys)
  )
  const grant = () =>
    setup.relay.state.agents
      .filter((row) => row.agentId === agent.keys.agentId)
      .at(-1)!
  return { agent, approval, grant }
}

const values = async (setup: Setup, store = setup.store) =>
  Object.fromEntries(
    (await store.readMemories(uid)).map((memory) => [memory.id, memory.value])
  )

describe("keys for sovereign spaces alone", () => {
  it("change nothing else of the account", async () => {
    const { relay, transport, store } = await setUp()
    expect(await transport.status()).toMatchObject({
      enrolled: false,
      spacesOnly: true,
      legacyServerWrapPresent: true,
    })
    expect(relay.state.roster).toHaveLength(1)
    const state = await store.loadState(uid)
    expect(Object.keys(state.namespaces)).toEqual([kgId])
    expect(state.confirmedDevice).toBeDefined()
  })

  it("can start the same space again after a lost answer", async () => {
    const setup = await setUp()
    const other = { ...setup.space, kgId: `app_other_${uid}` }
    setup.relay.state.failAfter.addNamespace = new Error("lost")
    await expect(startSovereignSpace(other, factor)).rejects.toThrow("lost")
    const again = await startSovereignSpace(other, factor)
    expect(again.namespaceId).not.toBe(setup.namespaceId)
    await pushMemories({ ...other, ops: [{ id: "a", value: { n: 1 } }] })
    expect(await values(setup)).toMatchObject({ a: { n: 1 } })
  })

  it("need a factor that opens this vault", async () => {
    const { space } = await setUp()
    await expect(
      startSovereignSpace(
        { ...space, kgId: `app_other_${uid}` },
        { kind: "recovery", code: generateRecoveryCode() }
      )
    ).rejects.toThrow()
  })

  it("tell another device which space is which", async () => {
    const setup = await setUp()
    const store = createMemoryDeviceStore()
    await restoreFromRecovery({
      uid,
      transport: setup.transport,
      store,
      platform: "web",
      code,
    })
    expect((await store.loadState(uid)).namespaces).toEqual({
      [kgId]: setup.namespaceId,
    })
    const other = `app_other_${uid}`
    const { namespaceId } = await startSovereignSpace(
      { ...setup.space, kgId: other },
      factor
    )
    await pullAndMerge({ uid, transport: setup.transport, store })
    expect((await store.loadState(uid)).namespaces[other]).toBe(namespaceId)
  })

  it("believe only the root key about which space is which", async () => {
    const setup = await setUp()
    const reader = createMemoryDeviceStore()
    const other = `app_other_${uid}`
    const { signature } = (await values(setup))[SPACE_INFO_ID]!
    // A device that has not learned yet which space this is.
    await restoreFromRecovery({
      ...setup.space,
      store: reader,
      platform: "web",
      code,
    })
    await reader.saveState(uid, {
      ...(await reader.loadState(uid)),
      namespaces: {},
    })
    // A trusted device points this space's keys at another space.
    for (const value of [
      { kgId: other },
      { kgId: other, signature },
      { kgId: other, signature: "not base64" },
    ]) {
      await pushMemories({
        ...setup.space,
        ops: [{ id: SPACE_INFO_ID, value }],
      })
      await pullAndMerge({ ...setup.space, store: reader })
      expect((await reader.loadState(uid)).namespaces).toEqual({})
    }
    // Starting it again with the owner's code writes a good record.
    await startSovereignSpace(setup.space, factor)
    await pullAndMerge({ ...setup.space, store: reader })
    expect((await reader.loadState(uid)).namespaces).toEqual({
      [kgId]: setup.namespaceId,
    })
  })
})

describe("connect code", () => {
  it("survives a line break and refuses a typo", async () => {
    const { keys } = await newAgent()
    const text = await encodeConnectCode(keys)
    expect(
      await decodeConnectCode(` ${text.slice(0, 50)}\n${text.slice(50)} `)
    ).toEqual(keys)
    const wrong = text.slice(0, 20) + (text[20] === "A" ? "B" : "A")
    expect(await decodeConnectCode(wrong + text.slice(21))).toBeNull()
    expect(await decodeConnectCode("hello")).toBeNull()
  })

  it("has a check code tied to the account and the space", async () => {
    const { keys: agent } = await newAgent()
    const base = {
      uid,
      rootIdentityPub: toB64(randomBytes(32)),
      namespaceId: "ab".repeat(32),
      agent,
    }
    const check = await agentCheckCode(base)
    expect(check).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){3}[0-9A-HJKMNP-TV-Z]{4}$/)
    for (const change of [
      { rootIdentityPub: toB64(randomBytes(32)) },
      { namespaceId: "cd".repeat(32) },
      { uid: "user-2" },
    ])
      expect(await agentCheckCode({ ...base, ...change })).not.toBe(check)
  })
})

describe("an agent in a space", () => {
  it("reads and writes that space, and shows the same code twice", async () => {
    const setup = await setUp()
    const { agent, approval, grant } = await approved(setup)
    const again = await approveSpaceAgent(
      setup.space,
      await encodeConnectCode(agent.keys)
    )
    expect(again.checkCode).toBe(approval.checkCode)
    expect(setup.relay.state.agents).toHaveLength(1)
    await setup.relay.agentPush(
      await agent.seal(grant(), setup.namespaceId, [
        { id: "note", value: { text: "from the agent" }, by: "dev_x" },
      ])
    )
    await pullAndMerge(setup.space)
    const note = (await setup.store.readMemories(uid)).find(
      (memory) => memory.id === "note"
    )
    expect(note).toMatchObject({
      value: { text: "from the agent" },
      deviceId: agent.keys.agentId, // not who it says it is
    })
  })

  it("can't say which space a namespace belongs to", async () => {
    const setup = await setUp()
    const { agent, grant } = await approved(setup)
    await setup.relay.agentPush(
      await agent.seal(grant(), setup.namespaceId, [
        { id: SPACE_INFO_ID, value: { kgId: `app_private_${uid}` } },
      ])
    )
    await pullAndMerge(setup.space)
    expect((await values(setup))[SPACE_INFO_ID]).toMatchObject({ kgId })
    const store = createMemoryDeviceStore()
    await restoreFromRecovery({ ...setup.space, store, platform: "web", code })
    expect((await store.loadState(uid)).namespaces).toEqual({
      [kgId]: setup.namespaceId,
    })
  })

  it("can't stop the space with something broken", async () => {
    const setup = await setUp()
    const { agent, grant } = await approved(setup)
    await setup.relay.agentPush(
      await agent.seal(
        grant(),
        setup.namespaceId,
        [{ id: "x", value: {} }],
        OP_SNAPSHOT_CHUNK
      )
    )
    await pushMemories({ ...setup.space, ops: [{ id: "ok", value: {} }] })
    const reader = createMemoryDeviceStore()
    await restoreFromRecovery({
      ...setup.space,
      store: reader,
      platform: "web",
      code,
    })
    const read = await values(setup, reader)
    expect(read).toHaveProperty("ok")
    expect(read).not.toHaveProperty("x")
  })

  it("is nobody without a trusted device's signature", async () => {
    const setup = await setUp()
    const forged = await newAgent()
    const device = (await setup.store.loadDevice(uid))!
    const row = await buildAgentGrant({
      uid,
      device: { deviceId: device.deviceId, signing: forged.signing },
      namespaceId: setup.namespaceId,
      epoch: 1,
      epochKey: randomBytes(32),
      agent: forged.keys,
    })
    setup.relay.state.agents = [row]
    expect(await listSpaceAgents(setup.space)).toEqual([])
    // Nor does a malformed row hide the agents that are approved.
    setup.relay.state.agents = [{ ...row, signature: "%" }]
    const real = await approved(setup)
    expect(
      (await listSpaceAgents(setup.space)).map((agent) => agent.agentId)
    ).toEqual([real.agent.keys.agentId])
    setup.relay.state.agents = [row]
    // Neither is an approval for another space.
    const other = { ...setup.space, kgId: `app_other_${uid}` }
    await startSovereignSpace(other, factor)
    const elsewhere = await newAgent()
    await approveSpaceAgent(other, await encodeConnectCode(elsewhere.keys))
    expect(await listSpaceAgents(setup.space)).toEqual([])
    expect(await listSpaceAgents(other)).toHaveLength(1)
  })

  it("loses the space when it is removed, and the others keep it", async () => {
    const setup = await setUp()
    const gone = await approved(setup)
    const kept = await approved(setup)
    const old = gone.grant()
    await setup.relay.agentPush(
      await gone.agent.seal(old, setup.namespaceId, [
        { id: "before", value: { n: 1 } },
      ])
    )
    const removed = await removeSpaceAgent(setup.space, gone.agent.keys.agentId)
    expect(removed.epoch).toBe(2)
    expect(
      (await listSpaceAgents(setup.space)).map((agent) => agent.agentId)
    ).toEqual([kept.agent.keys.agentId])
    expect(gone.grant().epoch).toBe(1)
    await expect(
      setup.relay.agentPush(
        await gone.agent.seal(old, setup.namespaceId, [{ id: "z", value: {} }])
      )
    ).rejects.toThrow("sovereign_agent_removed")
    // A relay that lets it write after all is not believed.
    setup.relay.state.envelopes.push({
      ...setup.relay.state.envelopes.at(-1)!,
      relayCursor: 1000,
      deviceId: gone.agent.keys.agentId,
      epoch: 1,
      envelope: await gone.agent.seal(old, setup.namespaceId, [
        { id: "late", value: {} },
      ]),
    })
    await setup.relay.agentPush(
      await kept.agent.seal(kept.grant(), setup.namespaceId, [
        { id: "after", value: { n: 2 } },
      ])
    )
    await pullAndMerge(setup.space)
    const read = await values(setup)
    expect(read).toMatchObject({ before: { n: 1 }, after: { n: 2 } })
    expect(read).not.toHaveProperty("late")
    // Removing it again changes nothing.
    expect((await removeSpaceAgent(setup.space, old.agentId)).epoch).toBe(2)
  })

  it.each([
    ["ten minutes ahead", () => Date.now() + 600_000],
    ["in the year 2100", () => Date.UTC(2100, 5)],
    ["too large to add one to", () => Number.MAX_VALUE],
  ])("doesn't outlast the owner's edits with a clock %s", async (_, clock) => {
    const setup = await setUp()
    const { agent, grant } = await approved(setup)
    const ids = ["edited", "deleted", "removed"]
    await setup.relay.agentPush(
      await agent.seal(
        grant(),
        setup.namespaceId,
        ids.map((id) => ({ id, value: { text: "agent" } })),
        OP_DELTA_BATCH,
        clock()
      )
    )
    const second = createMemoryDeviceStore()
    await restoreFromRecovery({
      ...setup.space,
      store: second,
      platform: "web",
      code,
    })
    await pullAndMerge(setup.space)
    const write = (op: LogicalOp) => pushMemories({ ...setup.space, ops: [op] })
    await write({ id: "edited", value: { text: "first" } })
    await write({ id: "edited", value: { text: "owner" } })
    await write({ id: "deleted", value: null, deleted: true })
    await removeSpaceAgent(setup.space, agent.keys.agentId)
    await write({ id: "removed", value: null, deleted: true })

    await pullAndMerge({ ...setup.space, store: second })
    const later = createMemoryDeviceStore()
    await restoreFromRecovery({
      ...setup.space,
      store: later,
      platform: "web",
      code,
    })
    for (const store of [setup.store, second, later])
      expect(await values(setup, store)).toMatchObject({
        edited: { text: "owner" },
        deleted: null,
        removed: null,
      })
  })

  it("has the same time on every device, also in a copy of the space", async () => {
    const setup = await setUp()
    const { agent, grant } = await approved(setup)
    await setup.relay.agentPush(
      await agent.seal(
        grant(),
        setup.namespaceId,
        [{ id: "note", value: {}, at: Number.MAX_VALUE }],
        OP_DELTA_BATCH
      )
    )
    await pullAndMerge(setup.space)
    // A device that kept the time as the agent gave it.
    const rows = await setup.store.readMemories(uid)
    await setup.store.writeMemories(
      uid,
      rows.map((row) =>
        row.id === "note" ? { ...row, updatedAt: Number.MAX_VALUE } : row
      )
    )
    await removeSpaceAgent(setup.space, agent.keys.agentId)
    const store = createMemoryDeviceStore()
    await restoreFromRecovery({ ...setup.space, store, platform: "web", code })
    expect(
      (await store.readMemories(uid)).find((row) => row.id === "note")
    ).toMatchObject({
      updatedAt: MAX_AGENT_TIME,
      deviceId: agent.keys.agentId,
    })
  })

  it("goes with the device that approved it", async () => {
    const setup = await setUp()
    const byFirst = await approved(setup)
    const second = createMemoryDeviceStore()
    await restoreFromRecovery({
      ...setup.space,
      store: second,
      platform: "web",
      code,
    })
    const bySecond = await approved({
      ...setup,
      space: { ...setup.space, store: second },
    })
    expect(await listSpaceAgents(setup.space)).toHaveLength(2)
    await setup.relay.agentPush(
      await bySecond.agent.seal(bySecond.grant(), setup.namespaceId, [
        { id: "kept", value: { n: 3 } },
      ])
    )
    await pullAndMerge(setup.space)
    const lost = (await second.loadDevice(uid))!.deviceId
    await revokeDeviceAndRotate({ ...setup.space, targetDeviceId: lost })
    expect(
      (await listSpaceAgents(setup.space)).map((agent) => agent.agentId)
    ).toEqual([byFirst.agent.keys.agentId])
    expect(bySecond.grant().epoch).toBe(1)
    // What it wrote stays, and does not stop a device that joins later.
    const later = createMemoryDeviceStore()
    await restoreFromRecovery({
      ...setup.space,
      store: later,
      platform: "web",
      code,
    })
    expect(await values(setup, later)).toMatchObject({ kept: { n: 3 } })
  })

  it("is removed even when the answer gets lost", async () => {
    const setup = await setUp()
    const { agent } = await approved(setup)
    await pushMemories({ ...setup.space, ops: [{ id: "a", value: { n: 1 } }] })
    setup.relay.state.failAfter.rotate = new Error("lost")
    await expect(
      removeSpaceAgent(setup.space, agent.keys.agentId)
    ).rejects.toThrow("rotation_incomplete")
    await removeSpaceAgent(setup.space, agent.keys.agentId)
    await pushMemories({ ...setup.space, ops: [{ id: "b", value: { n: 2 } }] })
    const store = createMemoryDeviceStore()
    await restoreFromRecovery({ ...setup.space, store, platform: "web", code })
    expect(await values(setup, store)).toMatchObject({
      a: { n: 1 },
      b: { n: 2 },
    })
  })

  it("has no access when approvals disagree about its keys", async () => {
    const setup = await setUp()
    const { agent, grant } = await approved(setup)
    const imposter = await newAgent()
    const other = await buildAgentGrant({
      uid,
      device: (await setup.store.loadDevice(uid))!,
      namespaceId: setup.namespaceId,
      epoch: 1,
      epochKey: randomBytes(32),
      agent: { ...imposter.keys, agentId: agent.keys.agentId },
    })
    const real = grant()
    await setup.relay.agentPush(
      await agent.seal(real, setup.namespaceId, [{ id: "x", value: {} }])
    )
    for (const rows of [
      [real, other],
      [other, real],
    ]) {
      setup.relay.state.agents = rows
      expect(await listSpaceAgents(setup.space)).toEqual([])
    }
  })

  it("is read again once it is approved again", async () => {
    const setup = await setUp()
    const state = await setup.store.loadState(uid)
    const { agent } = await approved(setup)
    const { agentId } = agent.keys
    const key = `${setup.namespaceId}:1:${agentId}`
    state.receivers[key] = { deviceId: agentId, nextSeq: 4 } as never
    const access = (active: boolean) =>
      recordAgentWatermarks(state, setup.namespaceId, [
        { ...agent.keys, active, grantorDeviceId: "", epoch: 1 },
      ])
    access(false)
    expect(state.revokedCutoffs[key]).toBe(4)
    access(true)
    expect(state.revokedCutoffs).not.toHaveProperty(key)
  })
})

describe("what the relay says beside an envelope", () => {
  /** A space with an agent, and a second device that has read all of it. */
  async function withReader() {
    const setup = await setUp()
    const { agent, grant } = await approved(setup)
    const reader = createMemoryDeviceStore()
    await restoreFromRecovery({
      ...setup.space,
      store: reader,
      platform: "web",
      code,
    })
    return {
      ...setup,
      agent,
      grant,
      reader,
      rows: setup.relay.state.envelopes,
      pull: (transport = setup.transport) =>
        pullAndMerge({ uid, transport, store: reader }),
      cursor: async () =>
        (await reader.loadState(uid)).cursors[setup.namespaceId],
    }
  }
  const flipLastByte = (envelope: string) => {
    const raw = fromB64(envelope)
    raw[raw.length - 1]! ^= 0xff
    return toB64(raw)
  }

  it("cannot hide a trusted device's missing envelope behind an agent", async () => {
    const { space, agent, rows, pull, cursor } = await withReader()
    const before = await cursor()
    for (const id of ["a", "b"])
      await pushMemories({ ...space, ops: [{ id, value: { id } }] })
    const last = rows.pop()!
    rows.pop()
    rows.push({ ...last, deviceId: agent.keys.agentId })
    await expect(pull()).rejects.toMatchObject({ code: "ERR_SYNC_CHAIN_GAP" })
    expect(await cursor()).toBe(before)
  })

  it("cannot pass a changed or repeated envelope off as an agent's", async () => {
    const { space, agent, rows, pull } = await withReader()
    await pushMemories({ ...space, ops: [{ id: "a", value: { n: 1 } }] })
    const real = rows.pop()!
    const deviceId = agent.keys.agentId
    rows.push({ ...real, deviceId, envelope: flipLastByte(real.envelope) })
    await expect(pull()).rejects.toMatchObject({
      code: "ERR_SYNC_BAD_SIGNATURE",
    })
    rows.pop()
    rows.push(real, { ...real, deviceId, relayCursor: real.relayCursor + 1 })
    await expect(pull()).rejects.toMatchObject({ code: "ERR_SYNC_REPLAY" })
    rows.pop()
    await pull()
  })

  it("cannot hide an agent's envelope by holding back its epoch key", async () => {
    const { agent, grant, namespaceId, rows, pull } = await withReader()
    const row = rows.at(-1)!
    rows.push({
      ...row,
      deviceId: agent.keys.agentId,
      relayCursor: row.relayCursor + 1,
      envelope: await agent.seal(
        grant(),
        namespaceId,
        [{ id: "x", value: { n: 1 } }],
        OP_DELTA_BATCH,
        Date.now(),
        2
      ),
    })
    await expect(pull()).rejects.toMatchObject({
      code: "ERR_SYNC_NO_EPOCH_KEY",
    })
  })

  it("cannot forge an agent's broken envelope, or move one between spaces", async () => {
    const { agent, grant, namespaceId, rows, pull } = await withReader()
    const ops = [{ id: "x", value: { n: 1 } }]
    const row = {
      ...rows.at(-1)!,
      deviceId: agent.keys.agentId,
      relayCursor: rows.at(-1)!.relayCursor + 1,
    }
    const own = await agent.seal(grant(), namespaceId, ops)
    rows.push({ ...row, envelope: flipLastByte(own) })
    await expect(pull()).rejects.toMatchObject({
      code: "ERR_SYNC_BAD_SIGNATURE",
    })
    rows.pop()
    const elsewhere = await agent.seal(
      grant(),
      "ab".repeat(namespaceId.length / 2),
      ops
    )
    rows.push({ ...row, envelope: elsewhere })
    await expect(pull()).rejects.toMatchObject({
      code: "ERR_SYNC_AAD_MISMATCH",
    })
    rows.pop()
    // One that the agent did sign is still skipped.
    rows.push({
      ...row,
      deviceId: "anything",
      envelope: await agent.seal(grant(), namespaceId, ops, OP_SNAPSHOT_CHUNK),
    })
    expect(await pull()).toEqual({ merged: 0, skipped: 1 })
  })

  it("cannot make a newer epoch look like lost history", async () => {
    const { space, agent, transport, pull, cursor } = await withReader()
    const before = await cursor()
    await removeSpaceAgent(space, agent.keys.agentId)
    await pushMemories({ ...space, ops: [{ id: "new", value: { n: 2 } }] })
    await expect(
      pull({
        ...transport,
        keybag: async () => {
          const bag = await transport.keybag()
          return {
            ...bag,
            epochKeybags: bag.epochKeybags.filter((row) => row.epoch < 2),
          }
        },
        pull: async (...args) => {
          const page = await transport.pull(...args)
          return {
            ...page,
            envelopes: page.envelopes.map((row) => ({ ...row, epoch: 0 })),
          }
        },
      })
    ).rejects.toMatchObject({ code: "ERR_SYNC_NO_EPOCH_KEY" })
    expect(await cursor()).toBe(before)
    await pull()
    expect(await cursor()).toBeGreaterThan(before!)
  })

  /** Envelopes of one agent, in one chain. */
  async function chainOf({
    agent,
    grant,
    namespaceId,
  }: Awaited<ReturnType<typeof withReader>>) {
    const header = {
      userId: uid,
      deviceId: agent.keys.agentId,
      table: "memory_pairs" as const,
    }
    let sender = await newSenderState(
      await agent.open(grant()),
      uid,
      namespaceId,
      grant().epoch,
      agent.keys.agentId
    )
    return async (id: string, opKind: 1 | 3 = OP_DELTA_BATCH) => {
      const sealed = await sealEnvelope({
        header: { ...header, opKind },
        sender,
        signingKey: agent.signing,
        ops: [{ id, value: { id } }],
        now: Date.now(),
      })
      sender = sealed.sender
      return toB64(sealed.raw)
    }
  }

  it("cannot leave out an agent's envelope", async () => {
    const setup = await withReader()
    const { relay, rows, pull, cursor, reader } = setup
    const seal = await chainOf(setup)
    await relay.agentPush(await seal("a"))
    await pull()
    const before = await cursor()
    await relay.agentPush(await seal("b"))
    await relay.agentPush(await seal("c"))
    const [withheld] = rows.splice(-2, 1)
    await expect(pull()).rejects.toMatchObject({ code: "ERR_SYNC_CHAIN_GAP" })
    expect(await cursor()).toBe(before)
    // It reads on once the relay hands it over.
    rows.splice(-1, 0, withheld!)
    await pull()
    expect(await values(setup, reader)).toMatchObject({
      a: { id: "a" },
      b: { id: "b" },
      c: { id: "c" },
    })
  })

  it("cannot leave out an agent's first envelope, also for a new device", async () => {
    const setup = await withReader()
    const seal = await chainOf(setup)
    await setup.relay.agentPush(await seal("a"))
    await setup.relay.agentPush(await seal("b"))
    setup.rows.splice(-2, 1)
    await expect(setup.pull()).rejects.toMatchObject({
      code: "ERR_SYNC_CHAIN_GAP",
    })
    await expect(
      restoreFromRecovery({
        ...setup.space,
        store: createMemoryDeviceStore(),
        platform: "web",
        code,
      })
    ).rejects.toMatchObject({ code: "ERR_SYNC_CHAIN_GAP" })
  })

  it("is not blamed for an agent whose own chain broke", async () => {
    const setup = await withReader()
    const { relay, pull, space, reader, rows, agent, grant, namespaceId } =
      setup
    const seal = await chainOf(setup)
    // Another key than the grant's, so nobody can read it or what follows.
    const unreadable = await sealEnvelope({
      header: {
        userId: uid,
        deviceId: agent.keys.agentId,
        table: "memory_pairs",
        opKind: OP_DELTA_BATCH,
      },
      sender: await newSenderState(
        randomBytes(32),
        uid,
        namespaceId,
        grant().epoch,
        agent.keys.agentId
      ),
      signingKey: agent.signing,
      ops: [{ id: "x", value: {} }],
      now: Date.now(),
    })
    await seal("never sent")
    await relay.agentPush(toB64(unreadable.raw))
    expect(await pull()).toEqual({ merged: 0, skipped: 1 })
    await relay.agentPush(await seal("after"))
    await pushMemories({ ...space, ops: [{ id: "own", value: { n: 1 } }] })
    // Also in a later pull, and on a device that starts from nothing.
    expect(await pull()).toEqual({ merged: 1, skipped: 1 })
    const fresh = createMemoryDeviceStore()
    await restoreFromRecovery({
      ...space,
      store: fresh,
      platform: "web",
      code,
    })
    for (const store of [reader, fresh])
      expect(await values(setup, store)).toMatchObject({ own: { n: 1 } })
    // The relay still cannot leave one out of the broken chain.
    await relay.agentPush(await seal("third"))
    await relay.agentPush(await seal("fourth"))
    rows.splice(-2, 1)
    await expect(pull()).rejects.toMatchObject({ code: "ERR_SYNC_CHAIN_GAP" })
  })

  it("counts on after an older app pulled without counting", async () => {
    const setup = await withReader()
    const { relay, pull, reader, rows } = setup
    const seal = await chainOf(setup)
    await relay.agentPush(await seal("a"))
    await pull()
    const old = (await reader.loadState(uid)).agentChains
    await relay.agentPush(await seal("b"))
    await pull()
    // What an app from before this leaves: no count, or one that stood still.
    for (const agentChains of [undefined, old]) {
      await reader.saveState(uid, {
        ...(await reader.loadState(uid)),
        agentChains,
      })
      await relay.agentPush(await seal(`next-${agentChains ? 2 : 1}`))
      expect(await pull()).toEqual({ merged: 1, skipped: 0 })
    }
    await relay.agentPush(await seal("withheld"))
    await relay.agentPush(await seal("last"))
    rows.splice(-2, 1)
    await expect(pull()).rejects.toMatchObject({ code: "ERR_SYNC_CHAIN_GAP" })
  })

  it("cannot hide an agent's envelopes by holding back its approval", async () => {
    const setup = await withReader()
    const { relay, space, agent, grant, transport, pull, cursor, reader } =
      setup
    // Another agent leaves, and the first is approved again in the new epoch.
    const other = await approved(setup)
    await removeSpaceAgent(space, other.agent.keys.agentId)
    expect(grant().epoch).toBe(2)
    const seal = await chainOf(setup)
    await relay.agentPush(await seal("early"))
    await pull()
    const before = await cursor()
    await relay.agentPush(await seal("hidden"))
    const keybag = async () => {
      const bag = await transport.keybag()
      const agents = bag.agents!.filter(
        (row) => row.agentId !== agent.keys.agentId || row.epoch < 2
      )
      return { ...bag, agents }
    }
    await expect(pull({ ...transport, keybag })).rejects.toMatchObject({
      code: "ERR_SYNC_REVOKED_DEVICE",
    })
    expect(await cursor()).toBe(before)
    await relay.agentPush(await seal("later"))
    await pull()
    expect(await values(setup, reader)).toMatchObject({
      early: { id: "early" },
      hidden: { id: "hidden" },
      later: { id: "later" },
    })
  })

  it("cannot leave out the first envelope of an agent approved after the count began", async () => {
    const setup = await withReader()
    const { relay, pull, reader, rows } = setup
    // A vault from before envelopes were counted.
    await reader.saveState(uid, {
      ...(await reader.loadState(uid)),
      agentChains: undefined,
    })
    await pull()
    const added = await approved(setup)
    const seal = await chainOf({ ...setup, ...added })
    await relay.agentPush(await seal("a"))
    await relay.agentPush(await seal("b"))
    rows.splice(-2, 1)
    await expect(pull()).rejects.toMatchObject({ code: "ERR_SYNC_CHAIN_GAP" })
  })

  it("cannot restart the count by failing a pull after a rotation", async () => {
    const setup = await withReader()
    const { relay, space, transport, pull, reader, rows, namespaceId } = setup
    const kgId = `app_second_${uid}`
    const second = await startSovereignSpace({ ...space, kgId }, factor)
    await pull()
    await reader.saveState(uid, {
      ...(await reader.loadState(uid)),
      agentChains: undefined,
    })
    const other = await approved(setup)
    await removeSpaceAgent(space, other.agent.keys.agentId)
    const seal = await chainOf(setup)
    await relay.agentPush(await seal("a"))
    await relay.agentPush(await seal("b"))
    // The other space is saved first, with the new epoch of this one.
    await pushMemories({ ...space, kgId, ops: [{ id: "x", value: {} }] })
    await readFirst(reader, second.namespaceId)
    await expect(
      pull({
        ...transport,
        pull: async (ns, ...rest) => {
          if (ns === namespaceId) throw new Error("lost")
          return transport.pull(ns, ...rest)
        },
      })
    ).rejects.toThrow("lost")
    expect((await reader.loadState(uid)).epochs[namespaceId]?.epoch).toBe(2)
    rows.splice(
      rows.findIndex((row) => row.deviceId === setup.agent.keys.agentId),
      1
    )
    await expect(pull()).rejects.toMatchObject({ code: "ERR_SYNC_CHAIN_GAP" })
  })

  it("cannot disable an agent by putting a revoked device's approval first", async () => {
    const setup = await withReader()
    const { agent, grant, namespaceId, store, transport } = setup
    const row = grant()
    const { roster } = await transport.keybag()
    const identity = fromB64((await store.loadDevice(uid))!.identityPub)
    const verified = await verifyRoster(roster, identity, uid)
    const revoked = await newAgent()
    verified.devices.set(revoked.keys.agentId, {
      ...verified.devices.get(row.grantorDeviceId)!,
      deviceId: revoked.keys.agentId,
      signPub: revoked.keys.signPub,
      status: "revoked",
    })
    const stale = await buildAgentGrant({
      uid,
      device: {
        ...(await store.loadDevice(uid))!,
        deviceId: revoked.keys.agentId,
        signing: revoked.signing,
      },
      namespaceId,
      epoch: 1,
      epochKey: randomBytes(32),
      agent: agent.keys,
    })
    for (const grants of [
      [stale, row],
      [row, stale],
    ])
      expect(
        await verifiedAgents(uid, verified, grants, namespaceId, 1)
      ).toMatchObject([{ active: true }])
  })

  /** A pull reads the spaces in the order in which this device got them. */
  const readFirst = async (
    store: ReturnType<typeof createMemoryDeviceStore>,
    ns: string
  ) => {
    const state = await store.loadState(uid)
    await store.saveState(uid, {
      ...state,
      epochs: { [ns]: state.epochs[ns]!, ...state.epochs },
    })
  }

  const stopped = async ({
    reader,
    namespaceId,
  }: Awaited<ReturnType<typeof withReader>>) =>
    !!(await reader.loadState(uid)).agentChains?.[namespaceId]?.stopped

  const withoutGrant =
    (setup: Awaited<ReturnType<typeof withReader>>, epoch: number) =>
    async () => {
      const bag = await setup.transport.keybag()
      const { agentId } = setup.agent.keys
      return {
        ...bag,
        agents: bag.agents!.filter(
          (row) => row.agentId !== agentId || row.epoch !== epoch
        ),
      }
    }
  /** Another agent leaves, so the space moves on to its next epoch. */
  const rotate = async (setup: Setup) => {
    const other = await approved(setup)
    await removeSpaceAgent(setup.space, other.agent.keys.agentId)
  }

  it("cannot hide an old epoch's envelopes by making an agent look removed", async () => {
    const setup = await withReader()
    const { relay, pull, transport, reader } = setup
    const seal = await chainOf(setup)
    await relay.agentPush(await seal("early"))
    await pull()
    await relay.agentPush(await seal("hidden"))
    await rotate(setup)
    // Skipped as a removed agent's, which is what the relay makes it look like.
    expect(
      await pull({ ...transport, keybag: withoutGrant(setup, 2) })
    ).toMatchObject({ skipped: 1 })
    await pull()
    expect(await stopped(setup)).toBe(true)
    // Removing the agent for good lets the space go on, also from here.
    const { agentId } = setup.agent.keys
    const here = { ...setup.space, store: reader }
    const state = await reader.loadState(uid)
    await reader.saveState(uid, {
      ...state,
      namespaces: { [kgId]: setup.namespaceId },
    })
    expect((await listSpaceAgents(here)).map((known) => known.agentId)).toEqual(
      [agentId]
    )
    const write = { ...here, ops: [{ id: "no", value: {} }] }
    await expect(pushMemories(write)).rejects.toMatchObject({
      code: "ERR_SYNC_AGENT_RETURNED",
    })
    await removeSpaceAgent(here, agentId)
    await pushMemories({ ...here, ops: [{ id: "on", value: { n: 1 } }] })
    await pull()
    expect(await values(setup, reader)).toMatchObject({ on: { n: 1 } })
  })

  it("cannot use a revoked device's approval to switch an agent off and on", async () => {
    const setup = await withReader()
    const { relay, pull, transport, store, agent, grant, namespaceId } = setup
    const thief = createMemoryDeviceStore()
    await restoreFromRecovery({
      ...setup.space,
      store: thief,
      platform: "web",
      code,
    })
    const stolen = (await thief.loadDevice(uid))!
    await revokeDeviceAndRotate({
      uid,
      transport,
      store,
      targetDeviceId: stolen.deviceId,
    })
    await pull()
    const { epoch } = grant()
    const seal = await chainOf(setup)
    await relay.agentPush(await seal("a"))
    const forge = (keys: AgentKeys) =>
      buildAgentGrant({
        uid,
        device: stolen,
        namespaceId,
        epoch,
        epochKey: randomBytes(32),
        agent: keys,
      })
    const keybag =
      (agents: AgentGrantWire[], real = true) =>
      async () => {
        const bag = real
          ? await transport.keybag()
          : await withoutGrant(setup, epoch)()
        return { ...bag, agents: [...agents, ...bag.agents!] }
      }
    // Other keys for the same agent, next to the real approval: no effect.
    const otherKeys = await forge({
      ...agent.keys,
      kemPub: (await newAgent()).keys.kemPub,
    })
    expect(
      await pull({ ...transport, keybag: keybag([otherKeys]) })
    ).toMatchObject({ merged: 1, skipped: 0 })
    // In place of the real approval: noticed once that is back.
    await relay.agentPush(await seal("b"))
    const sameKeys = await forge(agent.keys)
    await pull({ ...transport, keybag: keybag([sameKeys], false) })
    await pull()
    expect(await stopped(setup)).toBe(true)
  })

  it("cannot send an old epoch's envelopes after their key is gone", async () => {
    const setup = await withReader()
    const { relay, pull, transport } = setup
    const seal = await chainOf(setup)
    await relay.agentPush(await seal("first"))
    await rotate(setup)
    await pull({
      ...transport,
      pull: async (_ns, after) => ({
        ...(await transport.pull(_ns, after)),
        envelopes: [],
        nextCursor: after,
      }),
    })
    await expect(pull()).rejects.toMatchObject({ code: "ERR_SYNC_REPLAY" })
  })

  it("reads what an agent sent right before a rotation", async () => {
    const setup = await withReader()
    const { relay, pull, transport, reader } = setup
    const seal = await chainOf(setup)
    // The pull asks for envelopes and keys at once. The envelopes are read
    // first, and then the agent writes and the space rotates.
    let early: Promise<unknown> | undefined
    await pull({
      ...transport,
      pull: (ns, after, limit) => {
        const page = transport.pull(ns, after, limit)
        early ??= page
        return page
      },
      keybag: async () => {
        await early
        await relay.agentPush(await seal("last"))
        await rotate(setup)
        return transport.keybag()
      },
    })
    await pull()
    expect(await values(setup, reader)).toMatchObject({ last: { id: "last" } })
  })

  it("cannot hide a changed envelope behind an agent that looks removed", async () => {
    const setup = await withReader()
    const { relay, pull, transport, rows, cursor } = setup
    await rotate(setup)
    const seal = await chainOf(setup)
    await relay.agentPush(await seal("a"))
    await pull()
    const before = await cursor()
    await relay.agentPush(await seal("hidden"))
    const real = rows.pop()!
    rows.push({ ...real, envelope: flipLastByte(real.envelope) })
    for (const epoch of [1, 2])
      await expect(
        pull({ ...transport, keybag: withoutGrant(setup, epoch) })
      ).rejects.toThrow()
    expect(await cursor()).toBe(before)
    rows.pop()
    rows.push(real)
    expect(await pull()).toEqual({ merged: 1, skipped: 0 })
  })

  it("loses nothing when a pull fails after another space moved on", async () => {
    const setup = await withReader()
    const { relay, space, transport, pull, reader, rows, namespaceId } = setup
    const kgId = `app_second_${uid}`
    const second = await startSovereignSpace({ ...space, kgId }, factor)
    await pull()
    await rotate(setup)
    // What the rotating device did not see, so its snapshot has no copy.
    const snapshot = rows.length
    const agentId = setup.agent.keys.agentId
    const old = relay.state.agents.find(
      (row) => row.agentId === agentId && row.epoch === 1
    )!
    const missed = await setup.agent.seal(old, namespaceId, [
      { id: "missed", value: { n: 1 } },
    ])
    rows.splice(snapshot - 1, 0, {
      ...rows[snapshot - 1]!,
      deviceId: agentId,
      epoch: 1,
      seq: 0,
      envelope: missed,
    })
    rows.forEach((row, index) => (row.relayCursor = index + 1))
    await pushMemories({ ...space, kgId, ops: [{ id: "x", value: {} }] })
    let lost = true
    await readFirst(reader, second.namespaceId)
    const flaky = {
      ...transport,
      pull: async (ns: string, after: number, limit?: number) => {
        if (lost && ns === namespaceId) throw new Error("lost")
        return transport.pull(ns, after, limit)
      },
    }
    await expect(pull(flaky)).rejects.toThrow("lost")
    expect((await reader.loadState(uid)).epochs[namespaceId]?.epoch).toBe(2)
    lost = false
    await pull(flaky)
    expect(await values(setup, reader)).toMatchObject({ missed: { n: 1 } })
    // The old key goes once everything is read.
    expect((await reader.loadState(uid)).replacedEpochs).toEqual({})
  })

  it("asks again when the keys are newer than the device list", async () => {
    const setup = await withReader()
    const { relay, space, pull, transport, reader } = setup
    const seal = await chainOf(setup)
    const stale = (await transport.keybag()).roster
    await relay.agentPush(await seal("unread"))
    // Another device joins and rotates while the relay puts its answer together.
    const store = createMemoryDeviceStore()
    await restoreFromRecovery({ ...space, store, platform: "web", code })
    await rotate({ ...setup, space: { ...space, store } })
    await expect(
      pull({
        ...transport,
        keybag: async () => ({ ...(await transport.keybag()), roster: stale }),
      })
    ).rejects.toThrow("keybag_mismatch")
    await pull()
    expect(await values(setup, reader)).toMatchObject({
      unread: { id: "unread" },
    })
  })

  it("cannot replace a key that this device holds", async () => {
    const setup = await withReader()
    const { relay, pull, transport, reader, namespaceId } = setup
    const seal = await chainOf(setup)
    await relay.agentPush(await seal("a"))
    const { deviceId, kem } = (await reader.loadDevice(uid))!
    const forged = await hpkeSeal(
      kem.publicKey,
      epochKeybagInfo(uid, fromHex(namespaceId), 1, deviceId),
      new Uint8Array(0),
      randomBytes(32)
    )
    const keybag = async () => {
      const bag = await transport.keybag()
      return {
        ...bag,
        epochKeybags: [
          {
            ...bag.epochKeybags[0]!,
            targetDeviceId: deviceId,
            hpkeEnc: toB64(forged.enc),
            hpkeCt: toB64(forged.ciphertext),
          },
        ],
      }
    }
    await expect(pull({ ...transport, keybag })).rejects.toThrow(
      "keybag_mismatch"
    )
    await pull()
    expect(await values(setup, reader)).toMatchObject({ a: { id: "a" } })
  })

  it("stops only the space of an agent that came back", async () => {
    const setup = await withReader()
    const { relay, pull, transport, reader, space, namespaceId, cursor } = setup
    const second = { ...space, kgId: `app_second_${uid}` }
    const { namespaceId: secondNs } = await startSovereignSpace(second, factor)
    const seal = await chainOf(setup)
    await relay.agentPush(await seal("hidden"))
    await rotate(setup)
    await pull({ ...transport, keybag: withoutGrant(setup, 2) })
    const renewed = await chainOf(setup)
    await relay.agentPush(await renewed("unread"))
    await pushMemories({ ...second, ops: [{ id: "s", value: { n: 1 } }] })
    const before = await cursor()
    const state = await reader.loadState(uid)
    await reader.saveState(uid, {
      ...state,
      namespaces: { [kgId]: namespaceId, [second.kgId]: secondNs },
    })
    const here = { ...second, store: reader }
    expect((await openSpace(here))!.returned).toEqual([])
    await listSpaceAgents({ ...here, kgId })
    expect(await values(setup, reader)).toMatchObject({ s: { n: 1 } })
    // The other space is written and read as always.
    await pushMemories({ ...here, ops: [{ id: "mine", value: { n: 2 } }] })
    // Looking at either space passes nothing over in the one that stopped.
    expect(await cursor()).toBe(before)
    expect((await openSpace({ ...here, kgId }))!.returned).toEqual([
      setup.agent.keys.agentId,
    ])
    // A lost device can still be revoked. That gives every space a new key, and
    // the agent loses its access, so this one goes on.
    const lost = (await setup.store.loadDevice(uid))!.deviceId
    await pushMemories({ ...space, ops: [{ id: "trusted", value: { n: 3 } }] })
    await revokeDeviceAndRotate({
      uid,
      transport,
      store: reader,
      targetDeviceId: lost,
    })
    await pull()
    expect(await stopped(setup)).toBe(false)
    expect(await values(setup, reader)).toMatchObject({ trusted: { n: 3 } })
    expect(await listSpaceAgents({ ...here, kgId })).toEqual([])
  })

  it("can name a stopped space that this device did not know yet", async () => {
    const setup = await withReader()
    const { relay, pull, transport, reader, space } = setup
    const seal = await chainOf(setup)
    await relay.agentPush(await seal("hidden"))
    await rotate(setup)
    await pull({ ...transport, keybag: withoutGrant(setup, 2) })
    await reader.saveState(uid, {
      ...(await reader.loadState(uid)),
      namespaces: {},
    })
    const here = { ...space, store: reader }
    await startSovereignSpace(here, factor)
    const { agentId } = setup.agent.keys
    expect((await openSpace(here))!.returned).toEqual([agentId])
    await removeSpaceAgent(here, agentId)
    expect((await openSpace(here))!.returned).toEqual([])
  })

  it("cannot spell one key in two ways to disable an agent", async () => {
    const setup = await withReader()
    const { relay, pull, transport, reader } = setup
    const seal = await chainOf(setup)
    await relay.agentPush(await seal("a"))
    // The last character before the padding has two bits that decode to nothing.
    const respell = (key: string) => {
      const letters =
        "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
      const last = letters.indexOf(key.at(-2)!)
      return key.slice(0, -2) + letters[last ^ 1] + "="
    }
    await pull({
      ...transport,
      keybag: async () => {
        const bag = await transport.keybag()
        return {
          ...bag,
          agents: bag.agents!.flatMap((row) => [
            row,
            { ...row, signPub: respell(row.signPub) },
          ]),
        }
      },
    })
    expect(await values(setup, reader)).toMatchObject({ a: { id: "a" } })
  })

  /** A space that stopped on the reader, which knows both of its names. */
  async function withStopped() {
    const setup = await withReader()
    const { relay, pull, transport, reader, space } = setup
    const seal = await chainOf(setup)
    await relay.agentPush(await seal("hidden"))
    // Another one wrote something and was then removed for good.
    const left = await approved(setup)
    const last = [{ id: "last", value: {} }]
    await relay.agentPush(
      await left.agent.seal(left.grant(), setup.namespaceId, last)
    )
    await removeSpaceAgent(space, left.agent.keys.agentId)
    await pull({ ...transport, keybag: withoutGrant(setup, 2) })
    await pull()
    expect(await stopped(setup)).toBe(true)
    const { agentId } = setup.agent.keys
    return { ...setup, agentId, here: { ...space, store: reader } }
  }

  it("cannot make a stopped space look healthy, or its agent removed", async () => {
    const setup = await withStopped()
    const { here, transport, agentId, grant } = setup
    // The agent's approvals come and go between two answers.
    let answers = 0
    const hide = async () => {
      const bag = await transport.keybag()
      const agents = bag.agents!.filter((row) => row.agentId !== agentId)
      return { ...bag, agents }
    }
    const twoFaced = (first: number) => ({
      ...here,
      transport: {
        ...transport,
        keybag: () => (answers++ % 2 === first ? transport.keybag() : hide()),
      },
    })
    for (const first of [0, 1]) {
      const ctx = twoFaced(first)
      answers = 0
      expect((await openSpace(ctx))!.returned).toEqual([agentId])
      answers = 0
      // Not the agent that left earlier, which has not come back.
      expect(agentsWithAccess((await openSpace(ctx))!)).toEqual([agentId])
      answers = 0
      const other = await encodeConnectCode((await newAgent()).keys)
      await expect(approveSpaceAgent(ctx, other)).rejects.toMatchObject({
        code: "ERR_SYNC_AGENT_RETURNED",
      })
    }
    answers = 0
    expect((await removeSpaceAgent(twoFaced(1), agentId)).epoch).toBe(3)
    expect(grant().epoch).toBe(2)
    expect(await stopped(setup)).toBe(false)
  })

  it("stays stopped when removing the agent or a device fails", async () => {
    const setup = await withStopped()
    const { here, transport, agentId, pull, reader } = setup
    const write = { ...here, ops: [{ id: "x", value: { n: 1 } }] }
    const refused = { code: "ERR_SYNC_AGENT_RETURNED" }
    const offline = {
      ...transport,
      rotate: () => Promise.reject(new Error("offline")),
    }
    await expect(
      removeSpaceAgent({ ...here, transport: offline }, agentId)
    ).rejects.toThrow("rotation_incomplete")
    await expect(pushMemories(write)).rejects.toMatchObject(refused)
    await removeSpaceAgent(here, deviceIdFromBytes(randomBytes(16)))
    await expect(pushMemories(write)).rejects.toMatchObject(refused)
    await expect(
      revokeDeviceAndRotate({
        uid,
        transport,
        store: reader,
        targetDeviceId: deviceIdFromBytes(randomBytes(16)),
      })
    ).rejects.toThrow("unknown_device")
    await expect(pushMemories(write)).rejects.toMatchObject(refused)

    await removeSpaceAgent(here, agentId)
    await pushMemories(write)
    await pull()
    expect(await values(setup, reader)).toMatchObject({ x: { n: 1 } })
  })

  it("goes on once another device removed the agent", async () => {
    const setup = await withStopped()
    await removeSpaceAgent(setup.space, setup.agentId)
    await setup.pull()
    expect(await stopped(setup)).toBe(false)
    expect((await openSpace(setup.here))!.returned).toEqual([])
  })

  it("can name a stopped space whose name never arrived", async () => {
    const setup = await withStopped()
    const { reader, here, agentId } = setup
    await reader.saveState(uid, {
      ...(await reader.loadState(uid)),
      namespaces: {},
    })
    await reader.writeMemories(uid, [])
    await startSovereignSpace(here, factor)
    expect((await openSpace(here))!.returned).toEqual([agentId])
  })
})
