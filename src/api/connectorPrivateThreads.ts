import { z } from "zod"
import type { User } from "firebase/auth"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import type { Result } from "@/types/common"

export const ConnectorPrivateThreadSchema = z.object({
  id: z.string(),
  connectorSessionId: z.string(),
  anchorMessageId: z.string().optional(),
  anchorSentAt: z.string().optional(),
  createdAt: z.string(),
})

export type ConnectorPrivateThread = z.infer<
  typeof ConnectorPrivateThreadSchema
>

export const ConnectorPrivateThreadsPageSchema = z.object({
  threads: z.array(ConnectorPrivateThreadSchema),
  hasMore: z.boolean(),
  nextCursor: z.string().optional().default(""),
})

export type ConnectorPrivateThreadsPage = z.infer<
  typeof ConnectorPrivateThreadsPageSchema
>

const privateThreadsURL = (uid: string, sessionId: string) =>
  `/api/v5/users/${encodeURIComponent(uid)}/connector-threads/${encodeURIComponent(sessionId)}/private-threads`

/** Restore the parent and anchor for a previously opened private thread. */
export function getConnectorPrivateThread(
  principal: User,
  threadId: string,
  signal?: AbortSignal
): Promise<Result<ConnectorPrivateThread>> {
  return fetchDittoAPI(
    (uid) =>
      `/api/v5/users/${encodeURIComponent(uid)}/private-threads/${encodeURIComponent(threadId)}`,
    ConnectorPrivateThreadSchema,
    { user: principal, signal }
  )
}

/** Capture the principal and retry key at submission; do not send to a provider. */
export function createConnectorPrivateThread(
  principal: User,
  sessionId: string,
  clientRequestId: string,
  anchorMessageId?: string
): Promise<Result<ConnectorPrivateThread>> {
  return fetchDittoAPI(
    (uid) => privateThreadsURL(uid, sessionId),
    ConnectorPrivateThreadSchema,
    {
      method: "POST",
      user: principal,
      body: { clientRequestId, anchorMessageId: anchorMessageId || undefined },
    }
  )
}

/** Read a page under the same captured account that selected the channel. */
export function listConnectorPrivateThreads(
  principal: User,
  sessionId: string,
  cursor?: string,
  signal?: AbortSignal
): Promise<Result<ConnectorPrivateThreadsPage>> {
  const params = new URLSearchParams()
  if (cursor) params.set("cursor", cursor)
  const suffix = params.size ? `?${params}` : ""
  return fetchDittoAPI(
    (uid) => `${privateThreadsURL(uid, sessionId)}${suffix}`,
    ConnectorPrivateThreadsPageSchema,
    { user: principal, signal }
  )
}
