import { z } from "zod"

// Re-export shared types for backwards compatibility
export type { ContentV2, Memory } from "@/types/memory"

// Zod schema for create_image tool result metadata
export const CreateImageResultSchema = z.object({
  title: z.string(),
})
