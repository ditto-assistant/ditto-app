import type { LLMModel } from "@/api/services"

/**
 * What the model details screen can truthfully say about a model's data
 * handling on Ditto's own key (DITTO-2772):
 *
 * - `zero-retention`: the model is ZDR-badged. Ditto sends it only to
 *   endpoints that keep no copy (OpenRouter `zdr: true`), or it runs on a
 *   provider's confidential (TEE) tier.
 * - `no-training`: Ditto sends it through OpenRouter with
 *   `data_collection: "deny"`, so only providers that do not train on prompts
 *   serve it. They may still keep prompts for a limited time.
 * - `provider-terms`: a provider picked by prefix (gm/, chutes/, engy/,
 *   instant/, google-ai/) serves it under its own terms.
 * - `unknown`: no data policy is known.
 */
export type ModelDataPolicy =
  | "zero-retention"
  | "no-training"
  | "provider-terms"
  | "unknown"

type PolicyFields = Pick<
  LLMModel,
  "name" | "openrouterName" | "catalogProvider" | "zeroDataRetentionSupported"
>

const PROVIDER_PREFIXES = ["gm/", "chutes/", "engy/", "instant/", "google-ai/"]

/**
 * Whether Ditto sends this model through OpenRouter with its provider privacy
 * preferences. A user's own OpenRouter key is sent as is, under that account's
 * privacy settings.
 */
export function routedWithDittoPrivacy(model: PolicyFields): boolean {
  if (model.catalogProvider && model.catalogProvider !== "openrouter") {
    return false
  }
  const id = String(model.openrouterName ?? model.name ?? "").toLowerCase()
  return !PROVIDER_PREFIXES.some((prefix) => id.startsWith(prefix))
}

export function modelDataPolicy(model: PolicyFields): ModelDataPolicy {
  if (model.zeroDataRetentionSupported === true) return "zero-retention"
  if (routedWithDittoPrivacy(model)) return "no-training"
  if (model.zeroDataRetentionSupported === false) return "provider-terms"
  return "unknown"
}
