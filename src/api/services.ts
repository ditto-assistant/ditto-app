import { z } from "zod"
// Import shared model schemas
import {
  ImageModelSchema,
  LLMModelSchema,
  PageParamsSchema,
  PaginatedResponseSchema,
} from "@/api/schemas/model"
import { BASE_URL } from "@/firebaseConfig"
import { fetchWithDittoHeaders } from "@/lib/fetch"
import { Result } from "@/types/common"

// Re-export types for backwards compatibility
export type {
  ImageModel,
  LLMModel,
  PageParams,
  PaginatedImageModels,
  PaginatedLLMModels,
} from "@/api/schemas/model"

import type {
  PageParams,
  PaginatedImageModels,
  PaginatedLLMModels,
} from "@/api/schemas/model"

/**
 * Fetches available prompt (LLM) models with pagination support
 */
export async function getPromptModels(
  params: PageParams = { page: 1, pageSize: 50 }
): Promise<Result<PaginatedLLMModels>> {
  try {
    // Validate and parse input parameters
    const validParams = PageParamsSchema.parse(params)

    // Build query parameters
    const queryParams = new URLSearchParams({
      page: validParams.page.toString(),
      pageSize: validParams.pageSize.toString(),
    })

    const response = await fetchWithDittoHeaders(
      () => `${BASE_URL}/api/v2/services/prompt?${queryParams}`,
      {
        method: "GET",
        headers: { Accept: "application/json" },
      }
    )

    if (response.status === 401) {
      return { err: "User not logged in" }
    }

    if (response.ok) {
      const rawData: unknown = await response.json()
      const schema = PaginatedResponseSchema(LLMModelSchema)
      const result = schema.safeParse(rawData)

      if (result.success) {
        return { ok: result.data }
      } else {
        console.error("Zod validation error:", result.error.flatten())
        return {
          err: `getPromptModels: Invalid data received. Error: ${result.error.message}`,
        }
      }
    } else {
      return {
        err: `getPromptModels: Unable to fetch models: ${response.status}`,
      }
    }
  } catch (error) {
    console.error("Fetch error:", error)
    return { err: `getPromptModels: Network error: ${error}` }
  }
}

/**
 * Fetches available image generation models with pagination support
 */
export async function getImageModels(
  params: PageParams = { page: 1, pageSize: 50 }
): Promise<Result<PaginatedImageModels>> {
  try {
    // Validate and parse input parameters
    const validParams = PageParamsSchema.parse(params)

    // Build query parameters
    const queryParams = new URLSearchParams({
      page: validParams.page.toString(),
      pageSize: validParams.pageSize.toString(),
    })

    const response = await fetchWithDittoHeaders(
      () => `${BASE_URL}/api/v2/services/image?${queryParams}`,
      {
        method: "GET",
        headers: { Accept: "application/json" },
      }
    )

    if (response.status === 401) {
      return { err: "User not logged in" }
    }

    if (response.ok) {
      const rawData: unknown = await response.json()
      const schema = PaginatedResponseSchema(ImageModelSchema)
      const result = schema.safeParse(rawData)

      if (result.success) {
        return { ok: result.data }
      } else {
        console.error("Zod validation error:", result.error.flatten())
        return {
          err: `getImageModels: Invalid data received. Error: ${result.error.message}`,
        }
      }
    } else {
      return {
        err: `getImageModels: Unable to fetch models: ${response.status}`,
      }
    }
  } catch (error) {
    console.error("Fetch error:", error)
    return { err: `getImageModels: Network error: ${error}` }
  }
}
