import { z } from "zod"

// Re-export shared types for backwards compatibility
export type { ContentV2, Memory } from "@/types/memory"

// Zod schema for create_image tool result metadata
export const CreateImageResultSchema = z.object({
  title: z.string(),
  displayed: z.boolean().optional(),
  presented: z.boolean().optional(),
  pdfPreview: z.boolean().optional(),
  artifactId: z.string().optional(),
  agentId: z.string().optional(),
  artifactURI: z.string().optional(),
  markdownLink: z.string().optional(),
  instruction: z.string().optional(),
})
