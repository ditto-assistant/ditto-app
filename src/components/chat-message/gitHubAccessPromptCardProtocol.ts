import { z } from "zod"

const GitHubAccessRepoSchema = z.object({
  repository: z.string().min(1),
  owner: z.string().optional(),
  ownerType: z.string().optional(),
  state: z.string().min(1),
  admin: z.boolean().optional(),
  installationId: z.number().optional(),
  actionUrl: z.string().optional(),
  installUrl: z.string().optional(),
  configureUrl: z.string().optional(),
})

export const GitHubAccessPromptSchema = z.object({
  kind: z.literal("github_access_prompt"),
  status: z.string().optional(),
  state: z.enum([
    "not_connected",
    "reconnect_required",
    "not_installed",
    "repository_not_selected",
    "permissions_pending",
    "suspended",
    "repository_not_visible",
  ]),
  repositories: z.array(GitHubAccessRepoSchema).default([]),
  actionUrl: z.string().optional(),
  installUrl: z.string().optional(),
  configureUrl: z.string().optional(),
  prompt: z.string().optional(),
})

export type GitHubAccessPrompt = z.infer<typeof GitHubAccessPromptSchema>
