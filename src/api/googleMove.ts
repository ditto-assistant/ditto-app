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

export const OlderGoogleUsesSchema = z.object({
  uses: z.array(OlderGoogleUseSchema),
})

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

export const listOlderGoogleUses = (userId: string) =>
  fetchDittoAPI(olderGoogleUsesPath(userId), OlderGoogleUsesSchema)
