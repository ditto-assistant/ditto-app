import { z } from "zod"
import { LLMModelSchema, PageParamsSchema } from "@/api/schemas/model"
import { ModelsV4ResponseSchema } from "@/api/v4/models"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { isTEEModel } from "@/lib/tee"
import { Result } from "@/types/common"

// Re-export types for backwards compatibility
export type { ImageModel, LLMModel } from "@/api/schemas/model"

import type {
  LLMModel,
  PageParams,
  PaginatedLLMModels,
} from "@/api/schemas/model"

export const PromptModelsCatalogResponseSchema = z.object({
  models: z.array(LLMModelSchema),
})

export const PromptModelsPageResponseSchema =
  PromptModelsCatalogResponseSchema.extend({
    page: z.number().optional().default(1),
    nextPage: z.number().optional().default(0),
    prevPage: z.number().optional(),
    pageSize: z.number().optional().default(50),
    releaseWindowMonths: z.number().optional(),
    releaseCutoff: z.number().optional(),
  })

export type PromptModelsCatalogResponse = z.infer<
  typeof PromptModelsCatalogResponseSchema
>

export type PromptModelsPageResponse = z.infer<
  typeof PromptModelsPageResponseSchema
>

export interface PromptModelsParams extends PageParams {
  includeLegacy?: boolean
  search?: string
  pricing?: string | null
  zdrOnly?: boolean
  teeOnly?: boolean
  minContextLength?: string | null
  inputModality?: string | null
  releaseSort?: string | null
  vendor?: string | null
  capability?: string | null
}

export async function getPromptModelCatalog(): Promise<Result<LLMModel[]>> {
  const v5Result = await fetchDittoAPI(
    "/api/v5/models/prompt-catalog",
    PromptModelsCatalogResponseSchema
  )
  if (v5Result.ok) return { ok: v5Result.ok.models }

  const v4Result = await fetchDittoAPI("/api/v4/models", ModelsV4ResponseSchema)
  if (v4Result.err) return { err: v4Result.err }

  return {
    ok: v4Result.ok.families.flatMap((family) => family.flavors),
  }
}

export async function getPromptModelCatalogOrThrow(): Promise<LLMModel[]> {
  const result = await getPromptModelCatalog()
  if (result.err) throw result.err
  return result.ok
}

/**
 * Fetches available prompt (LLM) models with pagination support
 */
export async function getPromptModels(
  params: PromptModelsParams = { page: 1, pageSize: 50, includeLegacy: false }
): Promise<Result<PaginatedLLMModels>> {
  const validParams = PageParamsSchema.parse(params)
  const page = validParams.page <= 0 ? 1 : validParams.page
  const pageSize = validParams.pageSize
  const query = new URLSearchParams({
    page: String(page),
    pageSize: String(pageSize),
    includeLegacy: params.includeLegacy ? "true" : "false",
    sort: params.releaseSort || "release_desc",
  })
  const search = params.search?.trim()
  if (search) query.set("q", search)
  if (params.pricing === "free" || params.pricing === "paid") {
    query.set("pricing", params.pricing)
  }
  if (params.zdrOnly) query.set("zdr", "true")
  if (params.teeOnly) query.set("tee", "true")
  if (params.minContextLength) {
    query.set("minContextLength", params.minContextLength)
  }
  if (params.inputModality) {
    query.set("inputModality", params.inputModality)
  }
  if (params.vendor) {
    query.set("provider", params.vendor)
  }
  if (params.capability) {
    query.set("capability", params.capability)
  }

  const result = await fetchDittoAPI(
    `/api/v5/models/prompt-catalog?${query.toString()}`,
    PromptModelsPageResponseSchema
  )
  if (result.ok) {
    return {
      ok: {
        items: result.ok.models,
        page: result.ok.page,
        nextPage: result.ok.nextPage,
        prevPage: result.ok.prevPage,
        pageSize: result.ok.pageSize,
        releaseWindowMonths: result.ok.releaseWindowMonths,
        releaseCutoff: result.ok.releaseCutoff,
      },
    }
  }

  const fallback = await fetchDittoAPI("/api/v4/models", ModelsV4ResponseSchema)
  if (fallback.err) return { err: result.err }

  const allFallbackModels = fallback.ok.families.flatMap(
    (family) => family.flavors
  )
  const eligibleFallbackModels = params.teeOnly
    ? allFallbackModels.filter((model) => isTEEModel(model))
    : allFallbackModels
  const items = params.includeLegacy
    ? eligibleFallbackModels
    : latestModelsByProvider(eligibleFallbackModels)
  const offset = page <= 1 ? 0 : (page - 1) * pageSize
  const pageItems = items.slice(offset, offset + pageSize)
  const nextPage = offset + pageSize < items.length ? page + 1 : 0

  return {
    ok: {
      items: pageItems,
      page,
      nextPage,
      prevPage: page > 0 ? page - 1 : undefined,
      pageSize,
      releaseWindowMonths: params.includeLegacy ? undefined : 12,
    },
  }
}

function latestModelsByProvider(models: LLMModel[]) {
  const latestByProvider = new Map<string, LLMModel>()
  for (const model of models) {
    const provider = model.provider.toLowerCase()
    const current = latestByProvider.get(provider)
    if (!current || compareModelFreshness(model, current) < 0) {
      latestByProvider.set(provider, model)
    }
  }
  return [...latestByProvider.values()].sort(compareModelFreshness)
}

function compareModelFreshness(a: LLMModel, b: LLMModel) {
  const releaseA = a.releaseTimestamp ?? 0
  const releaseB = b.releaseTimestamp ?? 0
  if (releaseA !== releaseB) return releaseB - releaseA

  const versionA = extractVersionNumber(a.modelFamilyDisplayName || a.name)
  const versionB = extractVersionNumber(b.modelFamilyDisplayName || b.name)
  if (versionA !== versionB) return versionB - versionA

  if (a.intelligenceLevel !== b.intelligenceLevel) {
    return b.intelligenceLevel - a.intelligenceLevel
  }
  return a.displayName.localeCompare(b.displayName)
}

function extractVersionNumber(value: string) {
  const match = value.match(/\d+(\.\d+)?/)
  return match ? Number.parseFloat(match[0]) : 0
}
