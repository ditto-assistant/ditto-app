import { checkPollError } from "./scheduledRecall"
import { desktopJob, owner, setJobs } from "./desktopOwner"
import { z } from "zod"
import {
  getAutomationRun,
  listAutomationRuns,
  type ProposedAction,
} from "@/api/automations"
import {
  recordDeviceRecall,
  sovereignHttpTransport,
} from "@/api/sovereignMemory"
import type { DesktopChannelBridge } from "@/types/desktopChannels"
import { localQueries, runRecall } from "./deviceRecall"
import { openFactSession } from "./facts"
import { createBrowserDeviceStore } from "./opfsStore"
import { toB64, utf8 } from "./bytes"
import { sign } from "./crypto"
import type { UnlockRequest } from "./unlock"

const snowflake = z.string().regex(/^[1-9][0-9]{15,19}$/)
const discord = z
  .object({
    account_id: snowflake,
    channel_id: snowflake,
    limit: z.number().int().min(1).max(20),
    source: z.literal("live"),
  })
  .strict()
export function readScope(a: ProposedAction) {
  if (a.status !== "pending" && a.status !== "applied") return
  const queries = localQueries({ ...a, status: "pending" })
  if (queries) return { queries }
  if (
    a.toolName !== "discord_read_messages" ||
    a.summary !== "Waiting for a trusted device · discord_read_messages"
  )
    return
  const parsed = discord.safeParse(a.args)
  if (parsed.success) return { discord: parsed.data }
}

export async function readChannel(
  bridge: DesktopChannelBridge,
  scope: z.infer<typeof discord>,
  current: () => boolean
) {
  const { account_id, channel_id, limit } = scope
  const accounts = await bridge.channelAccounts?.("discord")
  if (
    !current() ||
    !accounts?.some((a) => a.connected && a.accountId === account_id)
  )
    throw new Error("Local account unavailable")
  const messages = await bridge.channelMessages(
    "discord",
    channel_id,
    limit,
    undefined,
    account_id
  )
  if (
    !current() ||
    messages.length > limit ||
    messages.some(
      (m) => m.channelId !== channel_id || m.accountId !== account_id
    )
  )
    throw new Error("Unexpected channel")
  return messages.map((m) => m.content ?? "")
}

interface Poll {
  current: () => boolean
  runs: typeof listAutomationRuns
  detail: typeof getAutomationRun
  execute: (action: ProposedAction) => Promise<string[]>
}
export function desktopPoll(template: ProposedAction, gate: Poll) {
  const start = Date.now()
  const { userId, automationId, id, runId } = template
  const expected = JSON.stringify(readScope(template))
  if (!expected || !id || !userId || !automationId || !runId)
    throw new Error("Invalid scope")
  const seen = new Set<string>()
  let busy = false
  let initial = template.status === "pending"
  return async () => {
    if (busy || !gate.current()) return
    busy = true
    try {
      const first = initial
      let ids = [runId]
      if (!first) {
        const list = await gate.runs(userId, automationId)
        if (!gate.current()) return
        if (list.err) return checkPollError(list.err)
        ids = list.ok.runs
          .filter(
            (r) =>
              r.userId === userId &&
              r.automationId === automationId &&
              r.trigger === "scheduled" &&
              r.status === "awaiting_approval" &&
              Date.parse(r.startedAt ?? "") > start &&
              r.id !== runId
          )
          .map((r) => r.id)
          .reverse()
      }
      for (const next of ids) {
        if (!gate.current()) return
        const d = await gate.detail(userId, next)
        if (!gate.current()) return
        if (d.err) return checkPollError(d.err)
        const { run, actions } = d.ok
        const a = actions[0]
        if (
          run.id !== next ||
          run.userId !== userId ||
          run.automationId !== automationId ||
          run.status !== "awaiting_approval" ||
          actions.length !== 1 ||
          !a?.id ||
          seen.has(a.id) ||
          a.runId !== next ||
          a.userId !== userId ||
          a.automationId !== automationId ||
          a.status !== "pending" ||
          JSON.stringify(readScope(a)) !== expected ||
          (first
            ? a.id !== id
            : a.id === id ||
              run.trigger !== "scheduled" ||
              !(
                Date.parse(run.startedAt ?? "") > start &&
                Date.parse(a.createdAt) > start
              ))
        ) {
          if (first) throw new Error("Pending action changed")
          continue
        }
        initial = false
        seen.add(a.id)
        const result = await gate.execute(a)
        if (gate.current()) return result
        return
      }
    } finally {
      busy = false
    }
  }
}

export async function startDesktop(
  template: ProposedAction,
  request: UnlockRequest,
  confirmed: () => boolean
) {
  const uid = template.userId
  const key = template.automationId
  const get = owner()
  if (!get || get() !== uid || desktopJob(key) || !confirmed())
    throw new Error("Unavailable")
  const controller = new AbortController()
  const ctx = desktopContext(uid, get, controller.signal)
  const device = await ctx.store.loadDevice(uid)
  if (!device || !ctx.current() || !confirmed()) throw new Error("Unavailable")
  const { sync } = await openFactSession(ctx, request)
  if (!ctx.current() || !confirmed() || desktopJob(key))
    throw new Error("Unavailable")
  schedule(
    { ...template, args: JSON.parse(JSON.stringify(template.args)) },
    ctx,
    device.deviceId,
    sync,
    controller
  )
}
function desktopContext(
  uid: string,
  get: () => string | undefined,
  signal: AbortSignal
) {
  return {
    uid,
    current: () => !signal.aborted && owner() === get && get() === uid,
    platform: "desktop" as const,
    store: createBrowserDeviceStore(),
    transport: sovereignHttpTransport,
  }
}

function schedule(
  template: ProposedAction,
  ctx: ReturnType<typeof desktopContext>,
  deviceId: string,
  sync: Awaited<ReturnType<typeof openFactSession>>["sync"],
  controller: AbortController
) {
  const key = template.automationId
  const { uid, current } = ctx
  let timer: ReturnType<typeof setTimeout>
  let expiry: ReturnType<typeof setTimeout>
  function stop() {
    controller.abort()
    clearTimeout(timer)
    clearTimeout(expiry)
    setJobs((xs) => xs.filter((j) => j.stop !== stop))
  }
  const poll = desktopPoll(template, {
    current,
    runs: listAutomationRuns,
    detail: getAutomationRun,
    execute: async (a) => {
      const device = await ctx.store.loadDevice(uid)
      if (!current() || device?.deviceId !== deviceId)
        throw new Error("Device changed")
      const scope = readScope(a)?.discord
      if (!scope) return runRecall(ctx, a, sync)
      await sync()
      if (!current()) throw new Error("Stopped")
      const lines = await readChannel(
        window.dittoDesktop?.channels as DesktopChannelBridge,
        scope,
        current
      )
      const timestamp = Math.floor(Date.now() / 1000)
      const message = utf8(
        [
          "ditto/device-discord-read/v1",
          uid,
          deviceId,
          a.id,
          timestamp,
          scope.account_id,
          scope.channel_id,
          scope.limit,
          scope.source,
        ].join("\0")
      )
      const signature = toB64(await sign(device.signing.privateKey, message))
      if (!current()) throw new Error("Stopped")
      await recordDeviceRecall(deviceId, a.id, timestamp, signature, uid)
      return lines
    },
  })
  function publish(result?: string[]) {
    setJobs((xs) =>
      xs.map((j) => (j.stop === stop ? { key, stop, result } : j))
    )
  }
  async function tick() {
    try {
      const result = await poll()
      if (!current()) return stop()
      if (result) {
        publish(result)
        clearTimeout(expiry)
        expiry = setTimeout(() => publish(), 60000)
      }
      timer = setTimeout(() => void tick(), 30000)
    } catch {
      const report = current()
      stop()
      if (report)
        setJobs((xs) => [
          ...xs,
          {
            key,
            failed: true,
            stop: () => setJobs((all) => all.filter((j) => j.key !== key)),
          },
        ])
    }
  }
  setJobs((xs) => [...xs, { key, stop }])
  void tick()
}
