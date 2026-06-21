import { z } from "zod"

// One knowledge graph the user can browse in the Memories tab. The UI labels and
// switches by `alias` ("main" for the user's main KG, or the app id for an app
// KG); the resolved `kgID` is what backend reads scope to via the `?kg=` param.
export const AccessibleKnowledgeGraphSchema = z.object({
  alias: z.string(),
  kgID: z.string(),
  isMain: z.boolean().optional().default(false),
  appID: z.string().optional().default(""),
  canRead: z.boolean().optional().default(true),
  canWrite: z.boolean().optional().default(false),
})

export type AccessibleKnowledgeGraph = z.infer<
  typeof AccessibleKnowledgeGraphSchema
>

export const AccessibleKnowledgeGraphsResponseSchema = z.object({
  knowledgeGraphs: z.array(AccessibleKnowledgeGraphSchema),
})

// MAIN is the stable alias for the user's primary KG (matches kgauth.MainAlias).
export const MAIN_KG_ALIAS = "main"

// Human-readable label for a KG in the selector.
export function knowledgeGraphLabel(kg: AccessibleKnowledgeGraph): string {
  return kg.isMain || kg.alias === MAIN_KG_ALIAS ? "Main memory" : kg.alias
}
