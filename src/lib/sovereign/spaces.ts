/**
 * Sovereign spaces on this device (DITTO-4967): start one, approve an agent
 * for it, and remove that agent again. Callers hold `withDeviceLock`.
 */
import type { SovereignTransport } from "@/api/sovereignMemory"
import {
  addNamespaceMessage,
  agentCheckCode,
  type AgentKeys,
  buildAgentGrant,
  buildSpaceInfo,
  decodeConnectCode,
  SPACE_INFO_ID,
  type SpaceAgent,
  verifiedAgents,
  verifiedSpaceInfo,
} from "./agents"
import {
  type Bytes,
  fromB64,
  fromB64u,
  fromHex,
  randomBytes,
  toB64,
  zeroize,
} from "./bytes"
import {
  namespaceId as deriveNamespaceId,
  KEY_BYTES,
  sign,
  wireBytes,
} from "./crypto"
import {
  newSenderState,
  SyncError,
  type VerifiedRoster,
  verifyRoster,
} from "./dse1"
import {
  type SovereignDeviceStore,
  storeEpochKey,
  type VaultState,
} from "./opfsStore"
import {
  pullAndMerge,
  pushMemories,
  requireDevice,
  rotateNamespace,
  rowNamespace,
  sealEpochKeybag,
  type UnlockFactor,
  unlockRoot,
  VaultError,
} from "./vault"

export interface SpaceContext {
  uid: string
  transport: SovereignTransport
  store: SovereignDeviceStore
  /** `app_<app id>_<owner uid>`. */
  kgId: string
}

const activeDevices = (roster: VerifiedRoster) =>
  [...roster.devices.values()].filter((device) => device.status === "active")

/** The keybag and the device list, checked against the identity pinned here. */
async function trustedKeybag(ctx: SpaceContext) {
  const device = await requireDevice(ctx.store, ctx.uid)
  const keybag = await ctx.transport.keybag()
  const roster = await verifyRoster(
    keybag.roster,
    fromB64(device.identityPub),
    ctx.uid
  )
  if (roster.devices.get(device.deviceId)?.status !== "active")
    throw new VaultError("device_revoked")
  return { device, keybag, roster }
}

/**
 * Give a new space its own keys. It takes the owner's passkey, passphrase or
 * recovery code: the space's opaque id comes from the root key, which no device
 * keeps. Safe to repeat after a lost answer.
 */
export async function startSovereignSpace(
  ctx: SpaceContext,
  factor: UnlockFactor
): Promise<{ namespaceId: string }> {
  const { device, keybag, roster } = await trustedKeybag(ctx)
  if (keybag.rootIdentityPub !== device.identityPub)
    throw new VaultError("keybag_mismatch")
  const { lfrk, root } = await unlockRoot(keybag, ctx.uid, factor)
  let epochKey: Bytes | null = null
  try {
    const ns = await deriveNamespaceId(root.metaKey, ctx.kgId)
    if (!keybag.epochKeybags.some((row) => rowNamespace(row) === ns)) {
      epochKey = randomBytes(KEY_BYTES)
      const keybags = []
      for (const peer of activeDevices(roster))
        keybags.push(
          await sealEpochKeybag({
            uid: ctx.uid,
            namespaceId: ns,
            epoch: 1,
            targetDeviceId: peer.deviceId,
            targetKemPub: wireBytes(peer.kemPub),
            recoveryKemPub: fromB64(device.recoveryKemPub),
            epochKey,
          })
        )
      const unsigned = {
        deviceId: device.deviceId,
        namespaceId: toB64(fromHex(ns)),
        keybags,
      }
      await ctx.transport.addNamespace({
        ...unsigned,
        signature: toB64(
          await sign(
            device.signing.privateKey,
            addNamespaceMessage(ctx.uid, unsigned)
          )
        ),
      })
      const state = await ctx.store.loadState(ctx.uid)
      Object.assign(state, storeEpochKey(state, ns, 1, epochKey))
      state.senders[ns] = await newSenderState(
        epochKey,
        ctx.uid,
        ns,
        1,
        device.deviceId
      )
      state.namespaces[ctx.kgId] = ns
      await ctx.store.saveState(ctx.uid, state)
    } else {
      // An earlier try got this far. The pull opens the key sealed to us.
      await pullAndMerge(ctx)
      const state = await ctx.store.loadState(ctx.uid)
      if (!state.epochs[ns]) throw new VaultError("unknown_space")
      state.namespaces[ctx.kgId] = ns
      await ctx.store.saveState(ctx.uid, state)
    }
    const info = (await ctx.store.readMemories(ctx.uid)).find(
      (memory) => memory.namespaceId === ns && memory.id === SPACE_INFO_ID
    )
    const known = await verifiedSpaceInfo(
      ctx.uid,
      root.identity.publicKey,
      ns,
      info?.value
    )
    // The owner's other devices can't work out which space this is. One that is
    // stopped can't be written yet: the owner first removes the agent there.
    if (!known && !isSpaceStopped(await ctx.store.loadState(ctx.uid), ns))
      await pushMemories({
        ...ctx,
        ops: [
          {
            id: SPACE_INFO_ID,
            value: await buildSpaceInfo(
              ctx.uid,
              root.identity.privateKey,
              ns,
              ctx.kgId
            ),
          },
        ],
      })
    return { namespaceId: ns }
  } finally {
    zeroize(lfrk, root.metaKey, epochKey)
  }
}

/**
 * The space as it is now, after a pull. Null until it has keys. `returned` are
 * the ids of the agents that stop this space from syncing until the owner
 * removes them. The relay may leave them out of `agents`.
 */
export async function openSpace(
  ctx: SpaceContext,
  /** See `readStopped` in `pullAndMerge`. */
  options: { removingAgent?: boolean } = {}
) {
  // One answer for both: two could differ, and hide what the pull found.
  const trusted = await trustedKeybag(ctx)
  await pullAndMerge({
    ...ctx,
    keybag: trusted.keybag,
    ...(options.removingAgent && {
      readStopped: (ns, { namespaces }) => namespaces[ctx.kgId] === ns,
    }),
  })
  const state = await ctx.store.loadState(ctx.uid)
  const namespaceId = state.namespaces[ctx.kgId]
  if (!namespaceId) return null
  const held = state.epochs[namespaceId]
  if (!held) throw new VaultError("unknown_space")
  const agents = await verifiedAgents(
    ctx.uid,
    trusted.roster,
    trusted.keybag.agents ?? [],
    namespaceId,
    held.epoch
  )
  const returned = state.agentChains?.[namespaceId]?.stopped?.agents ?? []
  return { ...trusted, state, namespaceId, held, agents, returned }
}

const isSpaceStopped = (state: VaultState, namespaceId: string) =>
  state.agentChains?.[namespaceId]?.stopped !== undefined

async function currentSpace(
  ctx: SpaceContext,
  options?: { removingAgent?: boolean }
) {
  const space = await openSpace(ctx, options)
  if (!space) throw new VaultError("unknown_space")
  return space
}

/** The ids of the agents with access to the space, and of those that stop it. */
export const agentsWithAccess = ({
  agents,
  returned,
}: NonNullable<Awaited<ReturnType<typeof openSpace>>>) => [
  ...new Set([
    ...returned,
    ...agents.filter((agent) => agent.active).map((agent) => agent.agentId),
  ]),
]

/** The agents with access to the space, by approvals that this device checked. */
export async function listSpaceAgents(
  ctx: SpaceContext
): Promise<SpaceAgent[]> {
  return (await currentSpace(ctx)).agents.filter((agent) => agent.active)
}

export interface AgentApproval {
  agent: AgentKeys
  /** The owner types this into the connector, which then trusts this account. */
  checkCode: string
}

/** Let the agent with this connect code read and write this one space. */
export async function approveSpaceAgent(
  ctx: SpaceContext,
  connectCode: string
): Promise<AgentApproval> {
  const agent = await decodeConnectCode(connectCode)
  if (!agent) throw new VaultError("bad_connect_code")
  const space = await currentSpace(ctx)
  if (isSpaceStopped(space.state, space.namespaceId))
    throw new SyncError("ERR_SYNC_AGENT_RETURNED")
  const approval = {
    agent,
    checkCode: await agentCheckCode({
      uid: ctx.uid,
      rootIdentityPub: space.device.identityPub,
      namespaceId: space.namespaceId,
      agent,
    }),
  }
  // The answer to an earlier try may have been lost: show the same code.
  if (
    space.agents.some(
      (known) =>
        known.active &&
        known.agentId === agent.agentId &&
        known.signPub === agent.signPub &&
        known.kemPub === agent.kemPub
    )
  )
    return approval
  const epochKey = fromB64u(space.held.key)
  try {
    await ctx.transport.addAgent(
      await buildAgentGrant({
        uid: ctx.uid,
        device: space.device,
        namespaceId: space.namespaceId,
        epoch: space.held.epoch,
        epochKey,
        agent,
      })
    )
  } finally {
    zeroize(epochKey)
  }
  return approval
}

/**
 * Take an agent's access away. The space gets a new key that the agent never
 * sees; what it read before, it may have kept.
 */
export async function removeSpaceAgent(
  ctx: SpaceContext,
  agentId: string
): Promise<{ epoch: number }> {
  const space = await currentSpace(ctx, { removingAgent: true })
  if (!agentsWithAccess(space).includes(agentId))
    return { epoch: space.held.epoch }
  // Saved before the relay is asked: if its answer is lost, the next write still
  // sends what a device restored later needs.
  if (!space.state.pendingSnapshots.includes(space.namespaceId)) {
    space.state.pendingSnapshots.push(space.namespaceId)
    await ctx.store.saveState(ctx.uid, space.state)
  }
  const { epoch } = await rotateNamespace({
    ...ctx,
    device: space.device,
    state: space.state,
    keybag: space.keybag,
    roster: space.roster,
    peers: activeDevices(space.roster),
    namespaceId: space.namespaceId,
    dropAgentId: agentId,
  })
  return { epoch }
}
