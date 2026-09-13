import { z } from "zod"
import { fetchDittoAPI, fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { ErrorPaymentRequired } from "@/types/errors"

/**
 * Remote Control: a Ditto Router session thread whose harness (Claude Code,
 * Codex) runs somewhere the app can drive — a linked device (`local`) or a
 * Ditto Code sandbox (`cloud`). The thread's chat input posts *turns* to that
 * placement instead of Ditto chat messages; the harness records the
 * conversation into the same thread through the inference gateway, so the
 * feed keeps rendering as usual.
 */

export const SessionPlacementKindSchema = z.enum(["cloud", "local", "none"])
export type SessionPlacementKind = z.infer<typeof SessionPlacementKindSchema>

export const SessionHostSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(["cli", "desktop"]).catch("cli"),
  platform: z.string().optional(),
  online: z.boolean(),
  lastSeenAt: z.string().nullish(),
})
export type SessionHost = z.infer<typeof SessionHostSchema>

export const SessionTurnStatusSchema = z.enum([
  "delivered",
  "queued",
  "host_offline",
  "running",
  "finished",
  "interrupted",
  "failed",
])

export const SessionControlSchema = z.object({
  placement: z.object({
    kind: SessionPlacementKindSchema.catch("none"),
    hostId: z.string().optional(),
    executionRef: z.string().optional(),
  }),
  host: SessionHostSchema.optional(),
  harness: z.string().optional(),
  mode: z.enum(["tui", "headless"]).optional(),
  lastTurn: z
    .object({
      turnId: z.string(),
      status: SessionTurnStatusSchema.catch("finished"),
      startedAt: z.string().optional(),
    })
    .optional(),
})
export type SessionControl = z.infer<typeof SessionControlSchema>

export const SubmitTurnResponseSchema = z.object({
  turnId: z.string(),
  status: z.enum(["delivered", "queued", "host_offline"]),
})
export type SubmitTurnResponse = z.infer<typeof SubmitTurnResponseSchema>

export const HostSessionSchema = z.object({
  threadId: z.string(),
  harness: z.string().optional(),
  cwd: z.string().optional(),
  mode: z.enum(["tui", "headless"]).optional(),
  status: z.string().optional(),
})

export const HostSchema = SessionHostSchema.extend({
  sessions: z.array(HostSessionSchema).default([]),
})
export type Host = z.infer<typeof HostSchema>

export const HostListSchema = z.object({ hosts: z.array(HostSchema) })

export const REMOTE_CONTROL_TIER = 3

/** Thrown when the account's plan is below the Remote Control tier. */
export class RemoteControlTierError extends Error {
  readonly requiredTier = REMOTE_CONTROL_TIER
  constructor(message = "Remote Control needs a higher plan tier") {
    super(message)
    this.name = "RemoteControlTierError"
  }
}

export function isRemoteControlTierError(
  error: unknown
): error is RemoteControlTierError {
  return (
    error instanceof RemoteControlTierError || error === ErrorPaymentRequired
  )
}

const sessionPath = (threadId: string) =>
  `/api/v5/sessions/${encodeURIComponent(threadId)}`

export async function getSessionControl(
  threadId: string
): Promise<SessionControl> {
  const result = await fetchDittoAPI(
    sessionPath(threadId),
    SessionControlSchema
  )
  if (result.err) throw result.err
  if (!result.ok) throw new Error("Failed to load session placement")
  return result.ok
}

export type SubmitTurnParams = {
  text: string
  /** Upload ids from the uploads API (`fileID`); any mime type. */
  attachmentIds: string[]
}

export async function submitSessionTurn(
  threadId: string,
  params: SubmitTurnParams
): Promise<SubmitTurnResponse> {
  try {
    return await fetchDittoAPIOrThrow(
      `${sessionPath(threadId)}/turns`,
      SubmitTurnResponseSchema,
      { method: "POST", body: params }
    )
  } catch (error) {
    if (error === ErrorPaymentRequired) throw new RemoteControlTierError()
    throw error
  }
}

export async function interruptSessionTurn(threadId: string): Promise<void> {
  await fetchDittoAPIOrThrow(
    `${sessionPath(threadId)}/interrupt`,
    z.object({ status: z.string().optional() }).passthrough(),
    { method: "POST", body: {} }
  )
}

export async function listHosts(): Promise<Host[]> {
  const result = await fetchDittoAPI("/api/v5/hosts", HostListSchema)
  if (result.err) throw result.err
  if (!result.ok) return []
  return result.ok.hosts
}

// Continue in the cloud: when the linked device is offline, restore the thread's
// last teleport capsule generation into a Ditto Code session (backend
// `POST /api/v5/teleport/capsules/{capsule}/cloud-session`) and hand the user
// the resumed thread.
export const CloudSessionResponseSchema = z
  .object({
    jobId: z.string().optional(),
    threadId: z.string().optional(),
    threadUrl: z.string().optional(),
    harness: z.string().optional(),
  })
  .passthrough()
export type CloudSessionResponse = z.infer<typeof CloudSessionResponseSchema>

export async function continueSessionInCloud(
  capsuleId: string,
  params: { prompt: string; harness?: string; endpointId?: string }
): Promise<CloudSessionResponse> {
  try {
    return await fetchDittoAPIOrThrow(
      `/api/v5/teleport/capsules/${encodeURIComponent(capsuleId)}/cloud-session`,
      CloudSessionResponseSchema,
      { method: "POST", body: params }
    )
  } catch (error) {
    if (error === ErrorPaymentRequired) throw new RemoteControlTierError()
    throw error
  }
}

/** Human label for a placement, used by the composer strip and Devices list. */
export function placementLabel(control: SessionControl | undefined): string {
  if (!control) return ""
  switch (control.placement.kind) {
    case "local":
      return control.host?.name ?? "linked device"
    case "cloud":
      return "Ditto Code"
    default:
      return ""
  }
}
