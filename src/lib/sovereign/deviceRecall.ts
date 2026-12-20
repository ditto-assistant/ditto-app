import { z } from "zod"
import { recordDeviceRecall } from "@/api/sovereignMemory"
import type { ProposedAction } from "@/api/automations"
import { toB64, utf8 } from "./bytes"
import { sign } from "./crypto"
import { openFactSession } from "./facts"
import type { UnlockRequest } from "./unlock"

export function localQueries(action: ProposedAction) {
  if (
    action.status !== "pending" ||
    action.toolName !== "search_memories" ||
    action.summary !== "Waiting for a trusted device · search_memories"
  )
    return
  const args = z
    .object({
      queries: z
        .array(
          z
            .string()
            .refine(
              (q) =>
                !!q.trim() &&
                !q.includes("\0") &&
                !q.includes("${{") &&
                utf8(q).length <= 512
            )
        )
        .min(1)
        .max(8),
    })
    .strict()
    .safeParse(action.args)
  return args.success ? args.data.queries : undefined
}

export async function recallLocally(
  ctx: Parameters<typeof openFactSession>[0],
  action: ProposedAction,
  request: UnlockRequest
) {
  return runRecall(
    ctx,
    action,
    async () => (await openFactSession(ctx, request)).initial
  )
}

export async function runRecall(
  ctx: Parameters<typeof openFactSession>[0],
  action: ProposedAction,
  read: Awaited<ReturnType<typeof openFactSession>>["sync"]
) {
  const queries = localQueries(action)
  const uid = ctx.uid
  const id = action.id
  const check = () => {
    if (
      !ctx.current() ||
      action.userId !== uid ||
      action.id !== id ||
      !queries ||
      JSON.stringify(localQueries(action)) !== JSON.stringify(queries)
    )
      throw new Error("Unavailable action")
  }
  if (!queries) throw new Error("Unsupported action")
  check()
  const device = await ctx.store.loadDevice(uid)
  if (!device) throw new Error("Device unavailable")
  check()
  const initial = await read()
  check()
  const hits = initial.facts
    .filter((f) =>
      queries.some((q) =>
        [f.topic, f.entity, f.value].some((v) =>
          v.toLowerCase().includes(q.trim().toLowerCase())
        )
      )
    )
    .slice(0, 20)
    .map((f) => f.value)
  const timestamp = Math.floor(Date.now() / 1000)
  const message = utf8(
    [
      "ditto/device-recall/v1",
      uid,
      device.deviceId,
      id,
      timestamp,
      ...queries,
    ].join("\0")
  )
  const signature = toB64(await sign(device.signing.privateKey, message))
  check()
  await recordDeviceRecall(device.deviceId, id, timestamp, signature, uid)
  check()
  return hits
}
