import { z } from "zod"

export const saved = z.object({
  kind: z.literal("skill_imported"),
  status: z.literal("created"),
  name: z.string().trim().min(1),
  source: z.string().trim().min(1),
  invocation: z.string().trim().min(1),
  limitations: z.array(z.string()).nullish(),
  kgId: z.string().min(1),
  agentId: z.string().min(1),
})

export const SkillImportSchema = z.discriminatedUnion("type", [
  saved.extend({
    type: z.literal("skill"),
    folderId: z.string().uuid().optional(),
    owner: z.string().optional(),
    revision: z.number().int().positive(),
  }),
  saved.extend({
    type: z.literal("workflow"),
    agentId: z.literal("main"),
    recipeId: z.string().min(1),
  }),
])

export type Receipt = z.infer<typeof SkillImportSchema>

// Keep this exact match in sync with streamSkillImport's plain-text answer.
// If the server adds anything to it, the extra guidance must remain visible.
export function skillImportFallback(receipt: Receipt) {
  const answer =
    receipt.type === "workflow"
      ? `Workflow saved. To start it here, say “${receipt.invocation}”.`
      : `Skill saved. Type \`${receipt.invocation}\` followed by your input to try it here.`
  return receipt.limitations?.length
    ? answer + "\n\n" + receipt.limitations.join(" ")
    : answer
}
