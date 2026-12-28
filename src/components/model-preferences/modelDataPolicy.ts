import type { LLMModel } from "@/api/services"

/**
 * What the model details screen can truthfully say about a model's data
 * handling on Ditto's own key (DITTO-2772):
 *
 * - `zero-retention`: the server reports the model as zero retention. Ditto
 *   sends it only to endpoints that keep no copy (OpenRouter `zdr: true`).
 *   A confidential (TEE) model is not zero retention because of its TEE.
 * - `no-training`: Ditto sends it only to providers that do not train on
 *   prompts: through OpenRouter with `data_collection: "deny"`, or to the
 *   vendor's own API. They may still keep prompts for a limited time.
 * - `provider-terms`: a provider picked by prefix (gm/, chutes/, engy/,
 *   instant/, google-ai/) serves it under its own terms.
 * - `unknown`: a prefix-picked provider with no data policy metadata.
 *
 * Sources, checked 2026-11-13; re-check when a vendor changes its terms:
 * - OpenRouter `data_collection` / `zdr`:
 *   https://openrouter.ai/docs/guides/routing/provider-selection and
 *   https://openrouter.ai/docs/guides/features/zdr
 * - OpenAI API data usage (no training by default, abuse-monitoring
 *   retention): https://developers.openai.com/api/docs/guides/your-data
 * - Anthropic commercial API (no training on API data):
 *   https://www.anthropic.com/legal/commercial-terms and
 *   https://privacy.claude.com/en/articles/7996868-is-my-data-used-for-model-training
 * - Backend routing: ditto-assistant/backend#4560 (DITTO-2772).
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

/** Providers a person picks by prefix; they serve under their own terms. */
const PREFIX_PROVIDERS = ["gm", "chutes", "engy", "instant", "google-ai"]

/**
 * Whether Ditto applies its own no-training routing to this model. A user's
 * own provider key is sent as is, under that account's settings.
 */
export function routedWithDittoPrivacy(model: PolicyFields): boolean {
  if (
    model.catalogProvider &&
    PREFIX_PROVIDERS.includes(model.catalogProvider)
  ) {
    return false
  }
  const id = String(model.openrouterName || model.name || "").toLowerCase()
  return !PREFIX_PROVIDERS.some((prefix) => id.startsWith(`${prefix}/`))
}

export function modelDataPolicy(model: PolicyFields): ModelDataPolicy {
  if (model.zeroDataRetentionSupported === true) return "zero-retention"
  if (routedWithDittoPrivacy(model)) return "no-training"
  if (model.zeroDataRetentionSupported === false) return "provider-terms"
  return "unknown"
}
