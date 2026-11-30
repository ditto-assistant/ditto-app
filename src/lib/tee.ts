import type { KeyStorageStatus } from "@/api/keyStorage"
import type { LLMModel } from "@/api/services"
import {
  providerCatalogEnabled,
  type ProviderCatalogID,
} from "@/lib/provider-catalogs"

/** Provider catalogs that offer confidential TEE models. */
export const TEE_PROVIDER_CATALOGS = ["gm", "chutes"] as const

/** Default manual model chosen when leaving Auto while TEE-only mode is on. */
export const DEFAULT_TEE_MANUAL_MODEL = "gm/glm-5.3-flash-tee"

/** Chutes fallback when leaving Auto in TEE-only mode with GM disabled. */
export const DEFAULT_CHUTES_TEE_MANUAL_MODEL = "chutes/zai-org/GLM-5.2-TEE"

export function defaultTEEManualModel(
  keys?: KeyStorageStatus[]
): string | undefined {
  if (providerCatalogEnabled(keys, "gm")) return DEFAULT_TEE_MANUAL_MODEL
  if (providerCatalogEnabled(keys, "chutes")) {
    return DEFAULT_CHUTES_TEE_MANUAL_MODEL
  }
  return undefined
}

export function isTEECatalogProvider(
  provider: ProviderCatalogID | string | undefined
): boolean {
  return provider === "gm" || provider === "chutes"
}

/**
 * Reports whether a canonical model id identifies a confidential TEE model
 * served by GM (gm/...-tee) or Chutes (chutes/...-TEE).
 */
export function isTEEModelId(modelId: string | undefined | null): boolean {
  if (!modelId) return false
  const trimmed = modelId.trim()
  const lower = trimmed.toLowerCase()
  let native = ""
  if (lower.startsWith("gm/")) {
    native = lower.slice("gm/".length)
  } else if (lower.startsWith("chutes/")) {
    native = lower.slice("chutes/".length)
  } else {
    return false
  }
  if (!native.endsWith("-tee")) return false
  const stem = native.slice(0, -"-tee".length)
  return stem.length > 0 && !stem.endsWith("/")
}

/**
 * Reports whether a catalog model runs in a confidential TEE. Honors the
 * backend `tee` flag when present and falls back to model-id classification.
 */
export function isTEEModel(
  model: Pick<LLMModel, "name" | "openrouterName" | "catalogProvider" | "tee">
): boolean {
  if (model.tee === true) return true
  if (model.tee === false) return false
  if (model.catalogProvider && !isTEECatalogProvider(model.catalogProvider)) {
    return false
  }
  return isTEEModelId(model.name) || isTEEModelId(model.openrouterName)
}
