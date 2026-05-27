import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"

export const UserDraftSchema = z.object({
  agentID: z.string().optional().default("main"),
  prompt: z.string(),
  metadata: z.record(z.string(), z.unknown()).optional().default({}),
  updatedAt: z.string().optional().default(""),
})

export type UserDraft = z.infer<typeof UserDraftSchema>

export function savePromptDraft(
  prompt: string,
  agentId = "main",
  metadata?: Record<string, unknown>
) {
  if (agentId && agentId !== "main") {
    return fetchDittoAPI(
      `/api/v5/agents/${encodeURIComponent(agentId)}/draft`,
      UserDraftSchema,
      {
        method: "PATCH",
        body: { prompt, metadata },
      }
    )
  }
  return fetchDittoAPI((userID) => `/api/v3/users/${userID}/drafts`, z.void(), {
    method: "PATCH",
    body: { prompt },
  })
}
