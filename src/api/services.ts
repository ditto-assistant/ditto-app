import { z } from "zod"
import { LLMModelSchema, PageParamsSchema } from "@/api/schemas/model"
import { ModelsV4ResponseSchema } from "@/api/v4/models"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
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

export type PromptModelsCatalogResponse = z.infer<
  typeof PromptModelsCatalogResponseSchema
>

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
  params: PageParams = { page: 1, pageSize: 50 }
): Promise<Result<PaginatedLLMModels>> {
  // Validate and parse input parameters
  const validParams = PageParamsSchema.parse(params)

  const result = await getPromptModelCatalog()
  if (result.err) return { err: result.err }

  const items = result.ok
  const page = validParams.page
  const pageSize = validParams.pageSize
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
    },
  }
}
