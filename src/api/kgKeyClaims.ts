import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"

// Agent-native API key claim. An agent/MCP that creates a dedicated graph
// returns a claim_url (/kg/claim/{token}) instead of a raw key; the owner
// redeems it here, in the dashboard, where the scoped key is minted + shown
// once.

// Preview of a pending claim (no secret). `managedByAgentId` is provenance — the
// agent/credential that created the graph.
export const KgKeyClaimPreviewSchema = z.object({
  appID: z.string().optional().default(""),
  graphName: z.string().optional().default(""),
  managedByAgentId: z.string().optional().default(""),
  status: z.string().optional().default(""),
  claimable: z.boolean().optional().default(false),
  expiresAt: z.string().optional().default(""),
})
export type KgKeyClaimPreview = z.infer<typeof KgKeyClaimPreviewSchema>

export function getKgKeyClaim(
  token: string
): Promise<Result<KgKeyClaimPreview>> {
  return fetchDittoAPI(
    `/api/v5/kg/claims/${encodeURIComponent(token)}`,
    KgKeyClaimPreviewSchema
  )
}

// The minted key — returned ONCE on redemption. envSnippet is ready to paste
// into CI secrets / a .env file.
export const KgKeyClaimResultSchema = z.object({
  apiKey: z.string().optional().default(""),
  keyID: z.number().optional().default(0),
  appID: z.string().optional().default(""),
  alias: z.string().optional().default(""),
  kgID: z.string().optional().default(""),
  name: z.string().optional().default(""),
  tools: z.array(z.string()).nullish(),
  envSnippet: z.string().optional().default(""),
})
export type KgKeyClaimResult = z.infer<typeof KgKeyClaimResultSchema>

export function claimKgKey(token: string): Promise<Result<KgKeyClaimResult>> {
  return fetchDittoAPI(
    `/api/v5/kg/claims/${encodeURIComponent(token)}/claim`,
    KgKeyClaimResultSchema,
    { method: "POST", body: {} }
  )
}
