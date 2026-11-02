import type { User } from "firebase/auth"
import { z } from "zod"
import {
  CommandCatalogSchema,
  RemoteControlTierError,
  SessionControlSchema,
  type SubmitTurnParams,
  SubmitTurnResponseSchema,
} from "@/api/sessionControl"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { ErrorPaymentRequired } from "@/types/errors"

/** The launcher alias is distinct from the visible thread and its workspace. */
export interface RemoteSessionTarget {
  readonly threadId: string
  readonly graphKgId: string
  readonly controlId: string
}

export const noRemoteSessionCapabilities = {
  canPrompt: false,
  canManageAccess: false,
  canInterrupt: false,
  canRunCommands: false,
  canAnswerPrompts: false,
  canContinueInCloud: false,
} as const

/** Current exact session socket, not a machine-wide declaration. */
export const PromptDeliveryCapabilitiesSchema = z.object({
  queue: z.boolean(),
  steer: z.boolean(),
  interrupt: z.boolean(),
  nativeScheduling: z.boolean().optional().default(false),
})

export const RemoteSessionCapabilitiesSchema = z
  .object({
    // Keep a malformed new declaration from discarding valid legacy controls.
    promptDelivery:
      PromptDeliveryCapabilitiesSchema.optional().catch(undefined),
    canPrompt: z.boolean(),
    canManageAccess: z.boolean(),
    canInterrupt: z.boolean(),
    canRunCommands: z.boolean(),
    canAnswerPrompts: z.boolean(),
    canContinueInCloud: z.boolean(),
  })
  .catch({ ...noRemoteSessionCapabilities })

export const RemoteSessionControlSchema = SessionControlSchema.extend({
  placement: SessionControlSchema.shape.placement
    .nullable()
    .transform((value) => value ?? { kind: "none" as const }),
  threadId: z.string(),
  graphKgId: z.string(),
  controlId: z.string(),
  capabilities: RemoteSessionCapabilitiesSchema,
  permissionReason: z
    .enum(["owner", "granted", "not_shared"])
    .catch("not_shared"),
})
export type RemoteSessionControl = z.infer<typeof RemoteSessionControlSchema>

export const RemoteSessionGrantSchema = z.object({
  action: z.literal("remote_session.control"),
  id: z.string(),
  granteeUid: z.string(),
  username: z.string(),
  displayName: z.string(),
  createdAt: z.string(),
  expiresAt: z.string().nullish(),
})
export type RemoteSessionGrant = z.infer<typeof RemoteSessionGrantSchema>

export function normalizeTrustedSessionText(text: string): string {
  return text.replace(/\r\n/g, "\n")
}

/** This restricts terminal syntax; trusted input can still answer a native dialog. */
export function validTrustedSessionText(text: string): boolean {
  const normalized = normalizeTrustedSessionText(text)
  return (
    !/^[/!$]/u.test(normalized.trimStart()) &&
    !/\p{Cc}/u.test(normalized.replace(/[\n\t]/g, ""))
  )
}

export function sameRemoteSessionTarget(
  left: RemoteSessionTarget,
  right: RemoteSessionTarget
): boolean {
  return (
    left.threadId === right.threadId &&
    left.graphKgId === right.graphKgId &&
    left.controlId === right.controlId
  )
}

export function remoteSessionPath(
  target: RemoteSessionTarget,
  action = ""
): string {
  const query = new URLSearchParams({
    graphKgId: target.graphKgId,
    controlId: target.controlId,
  })
  return `/api/v5/sessions/${encodeURIComponent(target.threadId)}${action}?${query}`
}

export async function getRemoteSessionControl(
  target: RemoteSessionTarget,
  user: User,
  signal?: AbortSignal
): Promise<RemoteSessionControl> {
  const result = await fetchDittoAPIOrThrow(
    remoteSessionPath(target),
    RemoteSessionControlSchema,
    { user, signal }
  )
  if (!sameRemoteSessionTarget(target, result))
    throw new Error("Remote session is unavailable")
  return result
}

export async function listRemoteSessionGrants(
  target: RemoteSessionTarget,
  user: User,
  signal?: AbortSignal
) {
  const response = await fetchDittoAPIOrThrow(
    remoteSessionPath(target, "/access"),
    z.object({ grants: z.array(RemoteSessionGrantSchema) }),
    { user, signal }
  )
  return response.grants
}

export async function grantRemoteSessionControl(
  target: RemoteSessionTarget,
  granteeUid: string,
  user: User
): Promise<void> {
  await fetchDittoAPIOrThrow(
    remoteSessionPath(target, `/access/${encodeURIComponent(granteeUid)}`),
    z.unknown(),
    { method: "PUT", body: { action: "remote_session.control" }, user }
  )
}

export async function revokeRemoteSessionControl(
  target: RemoteSessionTarget,
  granteeUid: string,
  user: User
): Promise<void> {
  await fetchDittoAPIOrThrow(
    remoteSessionPath(target, `/access/${encodeURIComponent(granteeUid)}`),
    z.void(),
    { method: "DELETE", user }
  )
}

export async function submitRemoteSessionTurn(
  target: RemoteSessionTarget,
  params: SubmitTurnParams,
  user: User
) {
  try {
    return await fetchDittoAPIOrThrow(
      remoteSessionPath(target, "/turns"),
      SubmitTurnResponseSchema,
      { method: "POST", body: params, user }
    )
  } catch (error) {
    if (error === ErrorPaymentRequired) throw new RemoteControlTierError()
    throw error
  }
}

export async function getRemoteSessionCommands(
  target: RemoteSessionTarget,
  user: User,
  signal?: AbortSignal
) {
  return fetchDittoAPIOrThrow(
    remoteSessionPath(target, "/commands"),
    CommandCatalogSchema,
    { user, signal }
  )
}

export async function interruptRemoteSessionTurn(
  target: RemoteSessionTarget,
  user: User
): Promise<void> {
  await fetchDittoAPIOrThrow(
    remoteSessionPath(target, "/interrupt"),
    z.unknown(),
    { method: "POST", body: {}, user }
  )
}

export async function answerRemoteSessionPrompt(
  target: RemoteSessionTarget,
  promptId: string,
  value: string,
  user: User
): Promise<void> {
  await fetchDittoAPIOrThrow(
    remoteSessionPath(
      target,
      `/prompts/${encodeURIComponent(promptId)}/answer`
    ),
    z.unknown(),
    { method: "POST", body: { value }, user }
  )
}
