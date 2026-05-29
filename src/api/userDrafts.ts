import { z } from "zod"
import { createSignal } from "solid-js"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import type { Result } from "@/types/common"
import { DittoHTTPError } from "@/types/errors"

export const UserDraftSchema = z.object({
  agentID: z.string().optional().default("main"),
  prompt: z.string(),
  metadata: z.record(z.string(), z.unknown()).optional().default({}),
  updatedAt: z.string().optional().default(""),
})

export type UserDraft = z.infer<typeof UserDraftSchema>

const [agentDraftAPIEnabled, setAgentDraftAPIEnabled] = createSignal(true)

export const agentDraftsEnabled = agentDraftAPIEnabled

const skipRemoteDrafts = import.meta.env.MODE === "staging"

function isHTMLFallback(error: DittoHTTPError): boolean {
  return (
    error.status === 200 && error.message.toLowerCase().includes("text/html")
  )
}

export async function savePromptDraft(
  prompt: string,
  agentId = "main",
  metadata?: Record<string, unknown>
): Promise<Result<UserDraft | void>> {
  if (skipRemoteDrafts) return { ok: undefined }
  if (agentId && agentId !== "main") {
    if (!agentDraftAPIEnabled()) return { ok: undefined }
    const result = await fetchDittoAPI(
      `/api/v5/agents/${encodeURIComponent(agentId)}/draft`,
      UserDraftSchema,
      {
        method: "PATCH",
        body: { prompt, metadata },
      }
    )
    if (result.err instanceof DittoHTTPError && isHTMLFallback(result.err)) {
      setAgentDraftAPIEnabled(false)
      return { ok: undefined }
    }
    return result
  }
  return fetchDittoAPI((userID) => `/api/v3/users/${userID}/drafts`, z.void(), {
    method: "PATCH",
    body: { prompt },
  })
}
