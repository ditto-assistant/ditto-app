import type { KeyStorageStatus } from "@/api/keyStorage"
import type { LLMModel } from "@/api/services"
import {
  PROVIDER_CATALOG_ORDER,
  providerCatalogHasOwnKey,
} from "@/lib/provider-catalogs"
import { msg } from "@/i18n"
import { isTEEModel } from "@/lib/tee"

/**
 * What the model details screen can truthfully say about a model's data
 * handling on Ditto's own key (DITTO-2772):
 *
 * - `tee`: the server marks the model as running in a Trusted Execution
 *   Environment. That is the provider's statement, which Ditto does not check,
 *   so it says nothing about retention or training. It comes before the rest,
 *   whatever the retention flag says.
 * - `zero-retention`: the server reports the model as zero retention. Ditto names
 *   providers that keep nothing in every request, except in Ditto Code: its requests
 *   go through Ditto Router, which asks OpenRouter for `zdr`, and that also allows
 *   providers that keep prompts for a while to look for abuse.
 * - `may-keep`: the server says it has no zero retention. A request can go to several
 *   companies, so nothing is said beyond their own terms.
 * - `unknown`: the server says neither, for example because the person's own key
 *   answers the model.
 *
 * https://openrouter.ai/docs/guides/features/zdr describes `zdr`.
 */
export type ModelDataPolicy = "tee" | "zero-retention" | "may-keep" | "unknown"

/** What to say about a model that may keep prompts, for `t()`. True on every route. */
export const MAY_KEEP_PROMPTS_NOTE = msg(
  "The company that runs this model may keep your prompts under its own terms."
)

/** The same for Auto, which can use several companies' models. */
export const AUTO_MAY_KEEP_PROMPTS_NOTE = msg(
  "Auto picks a model for each message. Some of the companies that run these models may keep your prompts under their own terms."
)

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

/** Whether Ditto chooses the model's providers, rather than the person by a prefix. */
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
  // The name a request goes out with. A listed model's own name can lack the provider.
  const vendor = (model.openrouterName || model.name)
    .trim()
    .toLowerCase()
    .split("/")[0]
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
  return mayKeepPrompts(model) ? "may-keep" : "unknown"
}
