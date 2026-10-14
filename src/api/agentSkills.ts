import type { User } from "firebase/auth"
import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

export const AgentSkillSchema = z.object({
  name: z.string(),
  description: z.string(),
  markdown: z.string(),
  requiredApps: z
    .array(z.string())
    .nullable()
    .transform((apps) => apps ?? []),
  enabled: z.boolean(),
})
export type AgentSkill = z.infer<typeof AgentSkillSchema>

export const AgentSkillsSchema = z.object({
  scope: z.object({
    userId: z.string(),
    agentId: z.string(),
    kgId: z.string(),
  }),
  skills: z.array(AgentSkillSchema),
  revision: z.number().int().nonnegative(),
})
export type AgentSkillsView = z.infer<typeof AgentSkillsSchema>

export function agentSkillsUrl(agentId: string, kgId = "") {
  return `/api/v5/chat-agents/${encodeURIComponent(agentId)}/skills?kg=${encodeURIComponent(kgId)}`
}

export function saveAgentSkills(
  agentId: string,
  kgId: string,
  view: AgentSkillsView,
  user: User
) {
  return fetchDittoAPIOrThrow(
    agentSkillsUrl(agentId, kgId),
    AgentSkillsSchema,
    {
      user,
      method: "PUT",
      body: { skills: view.skills, revision: view.revision },
    }
  )
}

export function importAgentSkill(
  agentId: string,
  kgId: string,
  text: string,
  user: User
) {
  return fetchDittoAPIOrThrow(
    `/api/v5/chat-agents/${encodeURIComponent(agentId)}/skills/import?kg=${encodeURIComponent(kgId)}`,
    AgentSkillSchema,
    {
      user,
      method: "POST",
      body: { text },
    }
  )
}
