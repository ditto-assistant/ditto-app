import { z } from "zod"

export const OpenRouterModelPricingSchema = z.object({
  prompt: z.string().optional(),
  completion: z.string().optional(),
  request: z.string().optional(),
  image: z.string().optional(),
})

export const OpenRouterModelSchema = z.object({
  id: z.string(),
  canonicalSlug: z.string().optional(),
  name: z.string(),
  description: z.string().optional(),
  contextLength: z.number().optional(),
  maxCompletionTokens: z.number().optional(),
  inputModalities: z.array(z.string()).optional(),
  outputModalities: z.array(z.string()).optional(),
  supportedParameters: z.array(z.string()).optional(),
  pricing: OpenRouterModelPricingSchema,
  free: z.boolean(),
  recommended: z.boolean(),
  zeroDataRetentionSupported: z.boolean().optional(),
})

export const OpenRouterModelsResponseSchema = z.object({
  models: z.array(OpenRouterModelSchema),
  recommendedModelIds: z.array(z.string()),
})

export type OpenRouterModel = z.infer<typeof OpenRouterModelSchema>
