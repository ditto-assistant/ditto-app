import { createMutation, useQuery, useQueryClient } from "@tanstack/solid-query"
import type { Accessor } from "solid-js"
import { toast } from "sonner-solid"
import {
  type CreateAgentInput,
  createAgentThread,
  type CreateAgentThreadInput,
  createCollaborationAgent,
  createOrg,
  type CreateOrgInput,
  createOrgMember,
  type CreateOrgMemberInput,
  createProject,
  type CreateProjectInput,
  deleteOrgMember,
  deleteProject,
  grantAgentACL,
  type GrantAgentACLInput,
  grantAgentResource,
  type GrantAgentResourceInput,
  grantProjectACL,
  type GrantProjectACLInput,
  listAgentACL,
  listAgentResources,
  listAgentThreads,
  listCollaborationAgents,
  listOrgMembers,
  listOrgs,
  listProjectACL,
  listProjects,
  revokeAgentACL,
  revokeAgentResource,
  revokeProjectACL,
  updateAgentACL,
  type UpdateAgentACLInput,
  type UpdateAgentInput,
  updateCollaborationAgent,
  updateOrg,
  type UpdateOrgInput,
  updateOrgMember,
  type UpdateOrgMemberInput,
  updateProject,
  updateProjectACL,
  type UpdateProjectACLInput,
  type UpdateProjectInput,
} from "@/api/collaboration"
import { useAuth } from "@/hooks/useAuth"

export const collaborationKeys = {
  agents: (userId?: string) =>
    ["collaboration", "agents", userId ?? ""] as const,
  agentACL: (agentId: string | null | undefined, userId?: string) =>
    ["collaboration", "agents", agentId ?? "", "acl", userId ?? ""] as const,
  agentResources: (agentId: string | null | undefined, userId?: string) =>
    [
      "collaboration",
      "agents",
      agentId ?? "",
      "resources",
      userId ?? "",
    ] as const,
  agentThreads: (agentId: string | null | undefined, userId?: string) =>
    [
      "collaboration",
      "agents",
      agentId ?? "",
      "threads",
      userId ?? "",
    ] as const,
  orgs: (userId?: string) => ["collaboration", "orgs", userId ?? ""] as const,
  orgMembers: (orgId: string | null | undefined, userId?: string) =>
    ["collaboration", "orgs", orgId ?? "", "members", userId ?? ""] as const,
  projects: (userId?: string) =>
    ["collaboration", "projects", userId ?? ""] as const,
  projectACL: (projectId: string | null | undefined, userId?: string) =>
    [
      "collaboration",
      "projects",
      projectId ?? "",
      "acl",
      userId ?? "",
    ] as const,
}

export function useCollaborationAgents() {
  const { user } = useAuth()
  return useQuery(() => {
    const userId = user()?.uid
    return {
      queryKey: collaborationKeys.agents(userId),
      queryFn: () => listCollaborationAgents(),
      enabled: !!userId,
      staleTime: 30 * 1000,
    }
  })
}

export function useCollaborationOrgs() {
  const { user } = useAuth()
  return useQuery(() => {
    const userId = user()?.uid
    return {
      queryKey: collaborationKeys.orgs(userId),
      queryFn: () => listOrgs(),
      enabled: !!userId,
      staleTime: 30 * 1000,
    }
  })
}

export function useOrgMembers(orgId: Accessor<string | null>) {
  const { user } = useAuth()
  return useQuery(() => {
    const userId = user()?.uid
    const currentOrgId = orgId()
    return {
      queryKey: collaborationKeys.orgMembers(currentOrgId, userId),
      queryFn: () => listOrgMembers(currentOrgId ?? ""),
      enabled: !!userId && !!currentOrgId,
      staleTime: 30 * 1000,
    }
  })
}

export function useCollaborationProjects() {
  const { user } = useAuth()
  return useQuery(() => {
    const userId = user()?.uid
    return {
      queryKey: collaborationKeys.projects(userId),
      queryFn: () => listProjects(),
      enabled: !!userId,
      staleTime: 30 * 1000,
    }
  })
}

export function useProjectACL(projectId: Accessor<string | null>) {
  const { user } = useAuth()
  return useQuery(() => {
    const userId = user()?.uid
    const currentProjectId = projectId()
    return {
      queryKey: collaborationKeys.projectACL(currentProjectId, userId),
      queryFn: () => listProjectACL(currentProjectId ?? ""),
      enabled: !!userId && !!currentProjectId,
      staleTime: 15 * 1000,
    }
  })
}

export function useAgentACL(agentId: Accessor<string | null>) {
  const { user } = useAuth()
  return useQuery(() => {
    const userId = user()?.uid
    const currentAgentId = agentId()
    return {
      queryKey: collaborationKeys.agentACL(currentAgentId, userId),
      queryFn: () => listAgentACL(currentAgentId ?? ""),
      enabled: !!userId && !!currentAgentId,
      staleTime: 15 * 1000,
    }
  })
}

export function useAgentResources(agentId: Accessor<string | null>) {
  const { user } = useAuth()
  return useQuery(() => {
    const userId = user()?.uid
    const currentAgentId = agentId()
    return {
      queryKey: collaborationKeys.agentResources(currentAgentId, userId),
      queryFn: () => listAgentResources(currentAgentId ?? ""),
      enabled: !!userId && !!currentAgentId,
      staleTime: 15 * 1000,
    }
  })
}

export function useAgentThreads(agentId: Accessor<string | null>) {
  const { user } = useAuth()
  return useQuery(() => {
    const userId = user()?.uid
    const currentAgentId = agentId()
    return {
      queryKey: collaborationKeys.agentThreads(currentAgentId, userId),
      queryFn: () => listAgentThreads(currentAgentId ?? ""),
      enabled: !!userId && !!currentAgentId,
      staleTime: 15 * 1000,
    }
  })
}

export function useCreateCollaborationAgent() {
  const queryClient = useQueryClient()
  return createMutation(() => ({
    mutationFn: (input: CreateAgentInput) => createCollaborationAgent(input),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["collaboration", "agents"] })
      toast.success("Agent created")
    },
    onError: (error) => {
      console.error("Failed to create agent:", error)
      toast.error("Failed to create agent")
    },
  }))
}

export function useUpdateCollaborationAgent() {
  const queryClient = useQueryClient()
  return createMutation(() => ({
    mutationFn: (input: UpdateAgentInput) => updateCollaborationAgent(input),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["collaboration", "agents"] })
      toast.success("Agent updated")
    },
    onError: (error) => {
      console.error("Failed to update agent:", error)
      toast.error("Failed to update agent")
    },
  }))
}

export function useCreateAgentThread() {
  const queryClient = useQueryClient()
  return createMutation(() => ({
    mutationFn: (input: CreateAgentThreadInput) => createAgentThread(input),
    onSuccess: (_thread, input) => {
      queryClient.invalidateQueries({
        queryKey: ["collaboration", "agents", input.agentId, "threads"],
      })
      toast.success("Conversation created")
    },
    onError: (error) => {
      console.error("Failed to create agent conversation:", error)
      toast.error("Failed to create conversation")
    },
  }))
}

export function useCreateOrg() {
  const queryClient = useQueryClient()
  return createMutation(() => ({
    mutationFn: (input: CreateOrgInput) => createOrg(input),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["collaboration", "orgs"] })
      toast.success("Team created")
    },
    onError: (error) => {
      console.error("Failed to create team:", error)
      toast.error("Failed to create team")
    },
  }))
}

export function useUpdateOrg() {
  const queryClient = useQueryClient()
  return createMutation(() => ({
    mutationFn: (input: UpdateOrgInput) => updateOrg(input),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["collaboration", "orgs"] })
      toast.success("Team updated")
    },
    onError: (error) => {
      console.error("Failed to update team:", error)
      toast.error("Failed to update team")
    },
  }))
}

export function useCreateOrgMember() {
  const queryClient = useQueryClient()
  return createMutation(() => ({
    mutationFn: (input: CreateOrgMemberInput) => createOrgMember(input),
    onSuccess: (_member, input) => {
      queryClient.invalidateQueries({
        queryKey: ["collaboration", "orgs", input.orgId, "members"],
      })
      toast.success("Member added")
    },
    onError: (error) => {
      console.error("Failed to add team member:", error)
      toast.error("Failed to add member")
    },
  }))
}

export function useUpdateOrgMember() {
  const queryClient = useQueryClient()
  return createMutation(() => ({
    mutationFn: (input: UpdateOrgMemberInput) => updateOrgMember(input),
    onSuccess: (_member, input) => {
      queryClient.invalidateQueries({
        queryKey: ["collaboration", "orgs", input.orgId, "members"],
      })
      toast.success("Member updated")
    },
    onError: (error) => {
      console.error("Failed to update team member:", error)
      toast.error("Failed to update member")
    },
  }))
}

export function useDeleteOrgMember() {
  const queryClient = useQueryClient()
  return createMutation(() => ({
    mutationFn: (input: { orgId: string; membershipId: string }) =>
      deleteOrgMember(input.orgId, input.membershipId),
    onSuccess: (_result, input) => {
      queryClient.invalidateQueries({
        queryKey: ["collaboration", "orgs", input.orgId, "members"],
      })
      toast.success("Member removed")
    },
    onError: (error) => {
      console.error("Failed to remove team member:", error)
      toast.error("Failed to remove member")
    },
  }))
}

export function useCreateProject() {
  const queryClient = useQueryClient()
  return createMutation(() => ({
    mutationFn: (input: CreateProjectInput) => createProject(input),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["collaboration", "projects"] })
      toast.success("Project created")
    },
    onError: (error) => {
      console.error("Failed to create project:", error)
      toast.error("Failed to create project")
    },
  }))
}

export function useUpdateProject() {
  const queryClient = useQueryClient()
  return createMutation(() => ({
    mutationFn: (input: UpdateProjectInput) => updateProject(input),
    onSuccess: (_project, input) => {
      queryClient.invalidateQueries({ queryKey: ["collaboration", "projects"] })
      queryClient.invalidateQueries({
        queryKey: ["collaboration", "projects", input.projectId],
      })
      toast.success("Project updated")
    },
    onError: (error) => {
      console.error("Failed to update project:", error)
      toast.error("Failed to update project")
    },
  }))
}

export function useDeleteProject() {
  const queryClient = useQueryClient()
  return createMutation(() => ({
    mutationFn: (projectId: string) => deleteProject(projectId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["collaboration", "projects"] })
      toast.success("Project archived")
    },
    onError: (error) => {
      console.error("Failed to archive project:", error)
      toast.error("Failed to archive project")
    },
  }))
}

export function useGrantProjectACL() {
  const queryClient = useQueryClient()
  return createMutation(() => ({
    mutationFn: (input: GrantProjectACLInput) => grantProjectACL(input),
    onSuccess: (_grant, input) => {
      queryClient.invalidateQueries({
        queryKey: ["collaboration", "projects", input.projectId, "acl"],
      })
      toast.success("Access granted")
    },
    onError: (error) => {
      console.error("Failed to grant project access:", error)
      toast.error("Failed to grant access")
    },
  }))
}

export function useUpdateProjectACL() {
  const queryClient = useQueryClient()
  return createMutation(() => ({
    mutationFn: (input: UpdateProjectACLInput) => updateProjectACL(input),
    onSuccess: (_grant, input) => {
      queryClient.invalidateQueries({
        queryKey: ["collaboration", "projects", input.projectId, "acl"],
      })
      toast.success("Access updated")
    },
    onError: (error) => {
      console.error("Failed to update project access:", error)
      toast.error("Failed to update access")
    },
  }))
}

export function useRevokeProjectACL() {
  const queryClient = useQueryClient()
  return createMutation(() => ({
    mutationFn: (input: { projectId: string; aclId: string }) =>
      revokeProjectACL(input.projectId, input.aclId),
    onSuccess: (_result, input) => {
      queryClient.invalidateQueries({
        queryKey: ["collaboration", "projects", input.projectId, "acl"],
      })
      toast.success("Access revoked")
    },
    onError: (error) => {
      console.error("Failed to revoke project access:", error)
      toast.error("Failed to revoke access")
    },
  }))
}

export function useGrantAgentACL() {
  const queryClient = useQueryClient()
  return createMutation(() => ({
    mutationFn: (input: GrantAgentACLInput) => grantAgentACL(input),
    onSuccess: (_grant, input) => {
      queryClient.invalidateQueries({
        queryKey: ["collaboration", "agents", input.agentId, "acl"],
      })
      toast.success("Agent shared")
    },
    onError: (error) => {
      console.error("Failed to share agent:", error)
      toast.error("Failed to share agent")
    },
  }))
}

export function useUpdateAgentACL() {
  const queryClient = useQueryClient()
  return createMutation(() => ({
    mutationFn: (input: UpdateAgentACLInput) => updateAgentACL(input),
    onSuccess: (_grant, input) => {
      queryClient.invalidateQueries({
        queryKey: ["collaboration", "agents", input.agentId, "acl"],
      })
      toast.success("Agent access updated")
    },
    onError: (error) => {
      console.error("Failed to update agent access:", error)
      toast.error("Failed to update agent access")
    },
  }))
}

export function useRevokeAgentACL() {
  const queryClient = useQueryClient()
  return createMutation(() => ({
    mutationFn: (input: { agentId: string; aclId: string }) =>
      revokeAgentACL(input.agentId, input.aclId),
    onSuccess: (_result, input) => {
      queryClient.invalidateQueries({
        queryKey: ["collaboration", "agents", input.agentId, "acl"],
      })
      toast.success("Agent access revoked")
    },
    onError: (error) => {
      console.error("Failed to revoke agent access:", error)
      toast.error("Failed to revoke agent access")
    },
  }))
}

export function useGrantAgentResource() {
  const queryClient = useQueryClient()
  return createMutation(() => ({
    mutationFn: (input: GrantAgentResourceInput) => grantAgentResource(input),
    onSuccess: (_grant, input) => {
      queryClient.invalidateQueries({
        queryKey: ["collaboration", "agents", input.agentId, "resources"],
      })
      toast.success("Project linked")
    },
    onError: (error) => {
      console.error("Failed to link project:", error)
      toast.error("Failed to link project")
    },
  }))
}

export function useRevokeAgentResource() {
  const queryClient = useQueryClient()
  return createMutation(() => ({
    mutationFn: (input: { agentId: string; aclId: string }) =>
      revokeAgentResource(input.agentId, input.aclId),
    onSuccess: (_result, input) => {
      queryClient.invalidateQueries({
        queryKey: ["collaboration", "agents", input.agentId, "resources"],
      })
      toast.success("Project unlinked")
    },
    onError: (error) => {
      console.error("Failed to unlink project:", error)
      toast.error("Failed to unlink project")
    },
  }))
}
