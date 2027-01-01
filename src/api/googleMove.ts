import { z } from "zod"
import type { RecipeWriteSpec } from "@/api/recipes"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"

/**
 * Workflows that still use an older Google connection, and moving one to the
 * one Google sign-in. A move is a draft: the app tries it and saves it only
 * when the try passes. Neither call touches a connection.
 */
const base = (userId: string) => `/api/v2/users/${encodeURIComponent(userId)}`

export const OlderGoogleUseSchema = z.object({
  id: z.string(),
  name: z.string(),
  kgId: z.string().optional(),
  // "automation" is a single scheduled step: it is edited by hand.
  kind: z.enum(["workflow", "automation"]).catch("automation"),
  /** Toolkit slugs, such as "gmail". */
  products: z.array(z.string()),
  tools: z.array(z.string()),
})
export type OlderGoogleUse = z.infer<typeof OlderGoogleUseSchema>

/** An agent whose list of tools names older Google ones. */
export const OlderGoogleAgentSchema = z.object({
  id: z.string(),
  name: z.string(),
  products: z.array(z.string()),
  tools: z.array(z.string()),
  /** Its template sets its tools, so they can't be moved here. */
  template: z.boolean().optional().default(false),
})
export type OlderGoogleAgent = z.infer<typeof OlderGoogleAgentSchema>

export const OlderGoogleUsesSchema = z.object({
  uses: z.array(OlderGoogleUseSchema),
  agents: z.array(OlderGoogleAgentSchema).optional().default([]),
})

/** True while removing an older connection would take tools from something. */
export const olderGoogleInUse = (
  listed: z.infer<typeof OlderGoogleUsesSchema>
): boolean => listed.uses.length > 0 || listed.agents.length > 0

export const olderGoogleUsesPath = (userId: string) =>
  `${base(userId)}/google-connections/uses`

const GoogleMoveDraftSchema = z.object({
  updatedAt: z.string(),
  // Sent back as it came, to be tried and then saved.
  spec: z.custom<RecipeWriteSpec>(
    (value) => !!value && Array.isArray((value as { steps?: unknown }).steps)
  ),
  summary: z.string().optional().default(""),
  rewritten: z.boolean(),
})
export type GoogleMoveDraft = z.infer<typeof GoogleMoveDraftSchema>

export const draftGoogleMove = (
  userId: string,
  recipeId: string,
  connectionId: string
) =>
  fetchDittoAPI(
    `${base(userId)}/recipes/${encodeURIComponent(recipeId)}/google-move`,
    GoogleMoveDraftSchema,
    { method: "POST", body: { connectionId } }
  )

/** Renames the tools in an agent's list. This is saved at once. */
export const moveAgentGoogleTools = (
  userId: string,
  agentId: string,
  connectionId: string
) =>
  fetchDittoAPI(
    `${base(userId)}/agents/${encodeURIComponent(agentId)}/google-move`,
    z.object({ left: z.array(z.string()) }),
    { method: "POST", body: { connectionId } }
  )

export const listOlderGoogleUses = (userId: string) =>
  fetchDittoAPI(olderGoogleUsesPath(userId), OlderGoogleUsesSchema)
