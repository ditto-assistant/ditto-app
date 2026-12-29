import type { KeyStorageStatus } from "@/api/keyStorage"
import type { LLMModel } from "@/api/services"
import {
  PROVIDER_CATALOG_ORDER,
  providerCatalogHasOwnKey,
} from "@/lib/provider-catalogs"
import { isTEEModel } from "@/lib/tee"

/**
 * What the model details screen can truthfully say about a model's data
 * handling on Ditto's own key (DITTO-2772):
 *
 * - `tee`: the server marks the model as running in a Trusted Execution
 *   Environment. That is the provider's statement, which Ditto does not check,
 *   so it says nothing about retention or training. It comes before the rest,
 *   whatever the retention flag says.
 * - `zero-retention`: the server reports the model as zero retention. Through
 *   OpenRouter, Ditto sends it only to endpoints that keep no copy
 *   (`zdr: true`).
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
  | "tee"
  | "zero-retention"
  | "no-training"
  | "provider-terms"
  | "unknown"

type PolicyFields = Pick<
  LLMModel,
  | "name"
  | "openrouterName"
  | "catalogProvider"
  | "zeroDataRetentionSupported"
  | "tee"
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

/**
 * Whether one of the person's own keys certainly answers the model in chat: the key of
 * the provider its name starts with, else their OpenRouter key. Their agreement with
 * that company applies then.
 */
export function ownKeyServes(
  model: PolicyFields,
  keys: KeyStorageStatus[]
): boolean {
  const vendor = model.name.trim().toLowerCase().split("/")[0]
  const own = PROVIDER_CATALOG_ORDER.find((id) => id === vendor)
  return (
    (!!own && providerCatalogHasOwnKey(keys, own)) ||
    (!PREFIX_PROVIDERS.includes(vendor) &&
      providerCatalogHasOwnKey(keys, "openrouter"))
  )
}

/**
 * Whether to say that prompts may be kept. True only when the catalog says the
 * model has no zero retention; missing metadata says nothing, and a TEE model
 * is described by its provider's statement instead.
 */
export function mayKeepPrompts(model: PolicyFields): boolean {
  return model.zeroDataRetentionSupported === false && !isTEEModel(model)
}

export function modelDataPolicy(model: PolicyFields): ModelDataPolicy {
  if (isTEEModel(model)) return "tee"
  if (model.zeroDataRetentionSupported === true) return "zero-retention"
  if (routedWithDittoPrivacy(model)) return "no-training"
  if (model.zeroDataRetentionSupported === false) return "provider-terms"
  return "unknown"
}
