/**
 * Shared model schema definitions for the Ditto app.
 * Single source of truth for LLM and Image model schemas used across API services.
 */

import { z } from "zod"
import { Model } from "@/types/llm"

// ============================================================================
// Model taxonomy
// ============================================================================

export const ModelIndexEntrySchema = z.object({
  canonicalId: z.string(),
  vendor: z.string(),
  line: z.string(),
  familyKey: z.string(),
  familyLabel: z.string(),
  generation: z.string().default(""),
  tier: z.string().default(""),
  tierLabel: z.string().default(""),
  tierRank: z.number().default(0),
  variants: z.array(z.string()).default([]),
  size: z.string().default(""),
  snapshot: z.string().default(""),
  confidential: z.boolean().default(false),
  openWeights: z.boolean().default(false),
  displayName: z.string().default(""),
})

export type ModelIndexEntry = z.infer<typeof ModelIndexEntrySchema>

// ============================================================================
// Base Model Schema
// ============================================================================

/**
 * Base schema for common model capabilities shared between image and LLM models.
 * Used internally to extend LLMModelSchema and ImageModelSchema.
 */
const BaseModelCapabilitiesSchema = z.object({
  name: z.string() as z.ZodType<Model>,
  openrouterName: z.string().optional(),
  displayName: z.string(),
  description: z.string(),
  version: z.string(),
  provider: z.string(),
  modelFamily: z.string(),
  modelFamilyDisplayName: z.string(),
  modelFlavor: z.string(),
  speedLevel: z.number(),
  intelligenceLevel: z.number(),
  creativityLevel: z.number(),
  staminaLevel: z.number(),
  characterClass: z.string(),
  personality: z.string(),
  specialAbility: z.string(),
  strengths: z.string(),
  weaknesses: z.string(),
  avatarStyle: z.string(),
  minimumTier: z.number().optional().default(0),
  catalogProvider: z
    .enum([
      "openrouter",
      "gm",
      "openai",
      "anthropic",
      "chutes",
      "engy",
      "google-ai",
    ])
    .optional(),
  catalogLabel: z.string().optional(),
  index: ModelIndexEntrySchema.optional(),
})

// ============================================================================
// LLM Model Schema
// ============================================================================

/**
 * Schema for LLM model capabilities with additional fields for chat/prompt models.
 */
export const LLMModelSchema = BaseModelCapabilitiesSchema.extend({
  supportsTools: z.boolean(),
  isDateTagged: z.boolean(),
  isDisabled: z.boolean().optional(),
  inputModalities: z.array(z.string()).optional(),
  attachableImageCount: z.number(),
  attachableFileCount: z.number().optional(),
  attachableAudioFiles: z.number().optional(),
  costPerMillionInputTokens: z.number(),
  costPerMillionOutputTokens: z.number(),
  hasCatalogPricing: z.boolean().optional(),
  maxReasoningLevel: z.number().optional().default(0),
  reasoningEfforts: z
    .array(z.enum(["minimal", "low", "medium", "high", "xhigh"]))
    .optional(),
  zeroDataRetentionSupported: z.boolean().optional(),
  recommended: z.boolean().optional(),
  releaseTimestamp: z.number().optional(),
  contextLength: z.number().optional(),
})

export type LLMModel = z.infer<typeof LLMModelSchema>

// ============================================================================
// Image Model Schema
// ============================================================================

/**
 * Schema for image generation model capabilities.
 * Used internally to define ImageModel type.
 */
const ImageModelSchema = BaseModelCapabilitiesSchema.extend({
  imageSize: z.string(),
  imageOrientation: z.string(),
  isDateTagged: z.boolean(),
  isDisabled: z.boolean().optional(),
  cost: z.number(),
})

export type ImageModel = z.infer<typeof ImageModelSchema>

// ============================================================================
// Pagination Helpers
// ============================================================================

/**
 * Generic pagination response schema factory.
 */
export const PaginatedResponseSchema = <T extends z.ZodTypeAny>(
  itemsSchema: T
) =>
  z.object({
    items: z.array(itemsSchema).nullable(),
    page: z.number(),
    nextPage: z.number(),
    prevPage: z.number().optional(),
    pageSize: z.number(),
    releaseWindowMonths: z.number().optional(),
    releaseCutoff: z.number().optional(),
  })

export type PaginatedLLMModels = z.infer<
  ReturnType<typeof PaginatedResponseSchema<typeof LLMModelSchema>>
>

/**
 * Request parameters schema for pagination.
 */
export const PageParamsSchema = z.object({
  page: z.number().optional().default(0),
  pageSize: z.number().optional().default(10),
})

export type PageParams = z.infer<typeof PageParamsSchema>
