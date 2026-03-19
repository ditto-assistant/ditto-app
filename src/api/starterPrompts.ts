import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

const StarterPromptSchema = z.object({
  label: z.string(),
  prompt: z.string(),
})

const StarterPromptsResponseSchema = z.object({
  prompts: z.array(StarterPromptSchema),
})

export type StarterPrompt = z.infer<typeof StarterPromptSchema>

export async function generateStarterPrompts(
  userId: string,
  sessionId: string
): Promise<StarterPrompt[]> {
  const result = await fetchDittoAPIOrThrow(
    `/api/v4/users/${userId}/starter-prompts`,
    StarterPromptsResponseSchema,
    {
      method: "POST",
      body: { session_id: sessionId },
    }
  )
  return result.prompts
}
