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

export const SkillFolderSchema = z.object({
  id: z.string(),
  owner: z.string(),
  home: z.string(),
  revision: z.number().int().positive(),
  files: z.record(z.string(), z.string()),
  skill: AgentSkillSchema,
  targets: z.array(z.string()).optional(),
})
export type SkillFolder = z.infer<typeof SkillFolderSchema>
export const AgentSkillsSchema = z.object({
  folders: z.array(SkillFolderSchema).optional(),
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

export function getAgentSkills(
  agentId: string,
  kgId: string,
  user: User,
  signal?: AbortSignal
) {
  return fetchDittoAPIOrThrow(
    agentSkillsUrl(agentId, kgId),
    AgentSkillsSchema,
    {
      user,
      signal,
    }
  )
}

export function saveAgentSkills(
  agentId: string,
  kgId: string,
  view: AgentSkillsView,
  user: User,
  signal?: AbortSignal
) {
  return fetchDittoAPIOrThrow(
    agentSkillsUrl(agentId, kgId),
    AgentSkillsSchema,
    {
      user,
      signal,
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

export function writeSkillFolder(
  kg: string,
  user: User,
  body: {
    action: "create" | "share" | "revoke" | "disconnect" | "delete" | "edit"
    id?: string
    target?: string
    revision?: number
    name?: string
    files?: Record<string, string>
  }
) {
  return fetchDittoAPIOrThrow(
    "/api/v5/skill-folders?kg=" + encodeURIComponent(kg),
    z.object({ ok: z.literal(true) }),
    { user, method: "POST", body }
  )
}

export function availableSkills(view: AgentSkillsView) {
  const seen = new Set(view.skills.map((s) => s.name))
  return [
    ...view.skills,
    ...(view.folders ?? [])
      .map((f) => f.skill)
      .filter((s) => {
        if (seen.has(s.name)) return false
        seen.add(s.name)
        return true
      }),
  ]
}
