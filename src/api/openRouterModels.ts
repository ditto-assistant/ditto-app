import { z } from "zod"
import { ModelIndexEntrySchema } from "@/api/schemas/model"

export const OpenRouterModelPricingSchema = z.object({
  prompt: z.string().optional(),
  completion: z.string().optional(),
  request: z.string().optional(),
  image: z.string().optional(),
})

export const OpenRouterModelReasoningSchema = z.object({
  supportedEfforts: z.array(z.string()).optional(),
  defaultEffort: z.string().optional(),
})

export const OpenRouterModelSchema = z.object({
  id: z.string(),
  canonicalSlug: z.string().optional(),
  name: z.string(),
  created: z.number().optional(),
  description: z.string().optional(),
  contextLength: z.number().optional(),
  maxCompletionTokens: z.number().optional(),
  inputModalities: z.array(z.string()).optional(),
  outputModalities: z.array(z.string()).optional(),
  supportedParameters: z.array(z.string()).optional(),
  supportedApis: z.array(z.string()).optional(),
  reasoning: OpenRouterModelReasoningSchema.optional(),
  pricing: OpenRouterModelPricingSchema,
  free: z.boolean(),
  recommended: z.boolean(),
  zeroDataRetentionSupported: z.boolean().optional(),
  index: ModelIndexEntrySchema.optional(),
})

export const OpenRouterModelFilterOptionSchema = z.object({
  id: z.string(),
  label: z.string(),
  count: z.number(),
})

export const OpenRouterModelFilterOptionsSchema = z.object({
  providers: z.array(OpenRouterModelFilterOptionSchema),
  inputModalities: z.array(OpenRouterModelFilterOptionSchema),
  supportedParameters: z.array(OpenRouterModelFilterOptionSchema),
  flags: z.array(OpenRouterModelFilterOptionSchema),
})

export const OpenRouterModelsResponseSchema = z.object({
  models: z.array(OpenRouterModelSchema),
  recommendedModelIds: z.array(z.string()),
  filterOptions: OpenRouterModelFilterOptionsSchema.optional().default({
    providers: [],
    inputModalities: [],
    supportedParameters: [],
    flags: [],
  }),
  page: z.number().optional().default(1),
  nextPage: z.number().optional().default(0),
  prevPage: z.number().optional(),
  pageSize: z.number().optional().default(50),
  releaseWindowMonths: z.number().optional(),
  releaseCutoff: z.number().optional(),
})

export type OpenRouterModel = z.infer<typeof OpenRouterModelSchema>
export type OpenRouterModelsResponse = z.infer<
  typeof OpenRouterModelsResponseSchema
>
export type OpenRouterModelFilterOption = z.infer<
  typeof OpenRouterModelFilterOptionSchema
>
export type OpenRouterModelFilterOptions = z.infer<
  typeof OpenRouterModelFilterOptionsSchema
>
