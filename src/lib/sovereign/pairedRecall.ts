import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { DittoHTTPError } from "@/types/errors"
import type { SovereignTransport } from "@/api/sovereignMemory"
import {
  concat,
  fromB64,
  fromUtf8,
  toB64,
  utf8,
} from "@heyditto/sovereign-memory/bytes"
import {
  hpkeBlob,
  hpkeFromBlob,
  hpkeOpen,
  hpkeSeal,
  sign,
  verify,
} from "@heyditto/sovereign-memory/crypto"
import { withDeviceLock } from "@heyditto/sovereign-memory/deviceLock"
import type { SovereignDeviceStore } from "@heyditto/sovereign-memory/opfsStore"
import { loadVerifiedRoster } from "@heyditto/sovereign-memory/vault"

export class ApprovalRequired extends Error {
  constructor(readonly query: string) {
    super("Search needs approval")
  }
}
/** The desktop is reachable and allowed this device, but could not answer. */
export class DesktopPaused extends Error {
  constructor() {
    super("Paired desktop paused")
  }
}
type Context = {
  uid: string
  store: SovereignDeviceStore
  transport: SovereignTransport
  current: () => boolean
}
const packet = z
  .object({
    from: z.string(),
    to: z.string(),
    id: z.string().uuid(),
    expires: z.number().int(),
    signature: z.string().max(100),
    envelope: z.string().max(65536),
  })
  .strict()
type Packet = z.infer<typeof packet>
const request = z
  .object({
    operation: z.string().uuid(),
    question: z.string().min(1).max(1024),
    thread: z.string().min(1).max(256),
    approvedSearch: z.string().min(1).max(512).optional(),
  })
  .strict()
const probe = z.object({ probe: z.literal(true) }).strict()
const ready = z.object({ ready: z.literal(true) }).strict()
const response = z.union([
  z.object({ answer: z.string().min(1) }).strict(),
  z.object({ approval: z.string().min(1) }).strict(),
  z.object({ paused: z.literal(true) }).strict(),
])
function ensure(ok: unknown): asserts ok {
  if (!ok) throw new Error("Paired recall unavailable")
}
async function exchange(ctx: Context, body: unknown, signal?: AbortSignal) {
  ensure(ctx.current() && !signal?.aborted)
  return (
    await fetchDittoAPIOrThrow(
      "/api/v2/users/" + encodeURIComponent(ctx.uid) + "/private-relay",
      z.object({ packet: packet.nullable() }),
      { method: "POST", body, signal }
    )
  ).packet
}
async function endpoint(ctx: Context) {
  const d = await ctx.store.loadDevice(ctx.uid)
  ensure(d && d.uid === ctx.uid && ctx.current())
  const bag = await ctx.transport.keybag()
  ensure(bag.rootIdentityPub === d.identityPub)
  const roster = await loadVerifiedRoster(bag, ctx.uid, d.identityPub)
  const own = roster.devices.get(d.deviceId)
  ensure(
    ctx.current() &&
      own?.status === "active" &&
      own.signPub === toB64(d.signing.publicKey) &&
      own.kemPub === toB64(d.kem.publicKey)
  )
  const peers = Array.from(roster.devices.values()).filter(
    (x) => x.status === "active" && x.deviceId !== d.deviceId
  )
  const info = utf8("ditto/sovereign/paired-recall/v1")
  function header(
    kind: "ask" | "reply",
    p: Pick<Packet, "from" | "to" | "id" | "expires">
  ) {
    ensure(
      ctx.current() &&
        p.expires > Date.now() &&
        p.expires <= Date.now() + 120000
    )
    return utf8(
      JSON.stringify([
        kind,
        ctx.uid,
        roster.headHash,
        p.from,
        p.to,
        p.id,
        p.expires,
      ])
    )
  }
  async function seal(to: string, value: unknown, reply?: Packet) {
    const peer = peers.find((x) => x.deviceId === to)
    ensure(peer)
    const p = {
      from: d!.deviceId,
      to,
      id: reply?.id ?? crypto.randomUUID(),
      expires: reply?.expires ?? Date.now() + 75000,
    }
    const aad = header(reply ? "reply" : "ask", p)
    const blob = hpkeBlob(
      await hpkeSeal(
        fromB64(peer.kemPub),
        info,
        aad,
        utf8(JSON.stringify(value))
      )
    )
    ensure(blob.length <= 49152)
    return {
      ...p,
      envelope: toB64(blob),
      signature: toB64(await sign(d!.signing.privateKey, concat(aad, blob))),
    }
  }
  async function open(raw: Packet, original?: Packet) {
    const p = packet.parse(raw)
    const peer = peers.find((x) => x.deviceId === p.from)
    ensure(peer && p.to === d!.deviceId)
    if (original)
      ensure(
        p.id === original.id &&
          p.from === original.to &&
          p.expires === original.expires
      )
    const aad = header(original ? "reply" : "ask", p)
    const blob = fromB64(p.envelope)
    ensure(
      await verify(
        fromB64(peer.signPub),
        fromB64(p.signature),
        concat(aad, blob)
      )
    )
    return JSON.parse(
      fromUtf8(await hpkeOpen(d!.kem, hpkeFromBlob(blob), info, aad))
    ) as unknown
  }
  return {
    device: d.deviceId,
    desktop: d.platform === "desktop",
    head: roster.headHash,
    peers: peers.map((x) => x.deviceId),
    seal,
    open,
  }
}
export async function pairedDevices(ctx: Context) {
  const { device, peers } = await endpoint(ctx)
  return { device, peers }
}
// Check availability without sending a question, thread ID or history.
export async function checkPairedDesktop(
  ctx: Context,
  to: string,
  signal: AbortSignal
) {
  const local = await endpoint(ctx)
  const sent = await local.seal(to, { probe: true })
  const reply = await exchange(ctx, { action: "ask", packet: sent }, signal)
  ensure(reply && !signal.aborted)
  ready.parse(await (await endpoint(ctx)).open(reply, sent))
  ensure(ctx.current() && !signal.aborted)
}
// A locked client can sign its own request. It never loads Vault state or receives keys or a transcript.
export function pairedSession(ctx: Context, to: string, signal: AbortSignal) {
  let pending:
    | { question: string; thread: string; operation: string }
    | undefined
  const rows: { id: string; question: string; answer: string }[] = []
  return {
    history: async () => [...rows],
    async ask(question: string, thread = "main", approvedSearch?: string) {
      const local = await endpoint(ctx)
      if (
        !pending ||
        pending.thread !== thread ||
        pending.question !== question
      )
        pending = { question, thread, operation: crypto.randomUUID() }
      const sent = await local.seal(
        to,
        request.parse({ ...pending, approvedSearch })
      )
      const reply = await exchange(ctx, { action: "ask", packet: sent }, signal)
      ensure(reply && !signal.aborted)
      const result = response.parse(
        await (await endpoint(ctx)).open(reply, sent)
      )
      ensure(ctx.current() && !signal.aborted)
      if ("paused" in result) throw new DesktopPaused()
      if ("approval" in result) throw new ApprovalRequired(result.approval)
      pending = undefined
      rows.push({ id: sent.id, question, answer: result.answer })
      return [...rows]
    },
  }
}
type Ask = (
  question: string,
  thread: string,
  approved: string | undefined,
  current: () => boolean,
  receive: (answer: string) => void,
  operation: string
) => Promise<unknown>
export function desktopRelay(ctx: Context, ask: Ask) {
  const { uid, store } = ctx
  let generation = 0
  async function settings(update?: { head: string; peers: string[] }) {
    if (update) generation++
    return withDeviceLock(uid, async () => {
      const local = await endpoint(ctx)
      ensure(local.desktop)
      const state = await store.loadState(uid)
      if (update) {
        ensure(
          ctx.current() &&
            update.head === local.head &&
            update.peers.every((id) => local.peers.includes(id))
        )
        state.recallGrant = update
        await store.saveState(uid, state)
      }
      return {
        device: local.device,
        head: local.head,
        peers: local.peers,
        allowed:
          state.recallGrant?.head === local.head ? state.recallGrant.peers : [],
      }
    })
  }
  async function handle(p: Packet, signal: AbortSignal) {
    const initial = generation
    const active = () =>
      ctx.current() &&
      !signal.aborted &&
      initial === generation &&
      p.expires > Date.now()
    const local = await endpoint(ctx)
    ensure(local.desktop && active())
    const q = z.union([request, probe]).parse(await local.open(p))
    async function authorize(consume: boolean) {
      await withDeviceLock(uid, async () => {
        const state = await store.loadState(uid)
        ensure(
          active() &&
            state.recallGrant?.head === local.head &&
            state.recallGrant.peers.includes(p.from)
        )
        if (!consume) return
        const seen = Object.fromEntries(
          Object.entries(state.recallSeen ?? {}).filter(
            ([, expiry]) => expiry > Date.now()
          )
        )
        ensure(!seen[p.id] && Object.keys(seen).length < 128)
        state.recallSeen = { ...seen, [p.id]: p.expires }
        await store.saveState(uid, state)
      })
    }
    await authorize(true)
    if ("probe" in q) {
      const packet = await local.seal(p.from, { ready: true }, p)
      ensure(active())
      await exchange(ctx, { action: "reply", packet }, signal)
      return
    }
    let result: z.infer<typeof response> = { paused: true }
    try {
      let answer = ""
      await ask(
        q.question,
        q.thread,
        q.approvedSearch,
        active,
        (v) => {
          answer = v
        },
        p.from + ":" + q.operation
      )
      if (answer) result = { answer }
    } catch (error) {
      if (error instanceof ApprovalRequired) result = { approval: error.query }
    }
    await authorize(false)
    ensure((await endpoint(ctx)).head === local.head && active())
    const reply = await local.seal(p.from, result, p)
    ensure(active())
    await exchange(ctx, { action: "reply", packet: reply }, signal)
  }
  // Signing in again or fixing billing needs the owner, so waiting cannot
  // help. Everything else (offline, a busy relay, one bad packet) can recover.
  const terminal = (error: unknown) =>
    error instanceof DittoHTTPError &&
    (error.status === 401 || error.status === 402)
  /** Resolves when stopped. Rejects when only the owner can restart it. */
  async function listen(device: string, signal: AbortSignal) {
    while (ctx.current() && !signal.aborted) {
      try {
        const p = await exchange(ctx, { action: "listen", device }, signal)
        if (p) await handle(p, signal)
      } catch (error) {
        if (signal.aborted) return
        if (terminal(error)) throw error
        await new Promise((resolve) => setTimeout(resolve, 2500))
      }
    }
  }
  return { settings, listen, handle }
}
