import { z } from "zod"
import type { User } from "firebase/auth"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

/** Maximum number of models that can be blended together in Fusion mode. */
export const MAX_FUSION_MODELS = 5

/**
 * Fusion selection persisted on the backend.
 *
 * - `models`: array of OpenRouter slugs (e.g. "openai/gpt-5.4-mini")
 * - `enabled`: whether Fusion mode is active for the user
 */
export const FusionSelectionSchema = z.object({
  models: z.array(z.string()),
  enabled: z.boolean(),
})

export type FusionSelection = z.infer<typeof FusionSelectionSchema>

/**
 * Persists the user's Fusion selection.
 *
 * Backend validates the slug shape and enforces a cap of
 * {@link MAX_FUSION_MODELS}; the UI also enforces the cap client-side.
 */
export async function updateFusionSelection(
  selection: FusionSelection,
  kgId?: string,
  user?: User
): Promise<FusionSelection> {
  return await fetchDittoAPIOrThrow(
    `/api/v5/models/fusion${kgId ? `?kgId=${encodeURIComponent(kgId)}` : ""}`,
    FusionSelectionSchema,
    {
      method: "PUT",
      body: selection,
      ...(user ? { user } : {}),
    }
  )
}
