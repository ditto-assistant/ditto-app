import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { Accessor } from "solid-js"
import { notifyError } from "@/lib/errors"
import { toast } from "@/lib/toast"
import {
  acceptAppInvite,
  acceptGraphTransfer,
  acceptTryout,
  createDedicatedGraph,
  declineGraphTransfer,
  GraphKeyThreadsListSchema,
  GraphSharesListSchema,
  IncomingGraphTransfersSchema,
  mintGraphKey,
  MyAppInvitesResponseSchema,
  provisionCompanyGraph,
  renameGraphSlug,
  revokeGraphShare,
  revokeSpaceSharedMCPServer,
  setGraphKeyThreads,
  shareGraph,
  shareMCPServerWithSpace,
  SpacePrivacySettingsSchema,
  SpaceSharedMCPServerListSchema,
  SpaceSharedMCPToolsResponseSchema,
  StoreAppsResponseSchema,
  updateGraphKeyTools,
  updateSpacePrivacySettings,
} from "@/api/appStore"
import { type MCPTool, MCPToolsResponseSchema } from "@/api/mcpTools"
import { useAuth } from "@/hooks/useAuth"
import { CHAT_AGENTS_QUERY_KEY } from "@/hooks/useChatAgents"
import { msg, useT } from "@/i18n"
import { useDittoQuery } from "@/lib/useDittoQuery"

// The public app-store catalog (approved, listed apps).
export function useStoreApps() {
  return useDittoQuery({
    queryKey: "storeApps",
    url: "/api/v5/apps",
    schema: StoreAppsResponseSchema,
    staleTime: 60 * 1000,
  })
}

// Tryout invites addressed to the current user (with requesting admin email).
export function useMyAppInvites() {
  return useDittoQuery({
    queryKey: "myAppInvites",
    url: "/api/v5/app-invites",
    schema: MyAppInvitesResponseSchema,
    staleTime: 30 * 1000,
  })
}

// Create a Space (a lightweight dedicated graph on the backend: no developer
// org, no My-apps entry). Pass parentAppID to create it OWNED BY one of your
// apps (app owns many graphs).
export function useCreateSpace() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const t = useT()
  return useMutation(() => ({
    mutationFn: async (
      input:
        | string
        | {
            name: string
            description?: string
            parent?: string
            parentAppID?: string
            parentGroupId?: string
            companyId?: string
            ownersOnly?: boolean
            metadata?: Record<string, unknown>
          }
    ) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const name = typeof input === "string" ? input : input.name
      const opts =
        typeof input === "string"
          ? undefined
          : {
              description: input.description,
              parent: input.parent,
              parentAppID: input.parentAppID,
              parentGroupId: input.parentGroupId,
              companyId: input.companyId,
              ownersOnly: input.ownersOnly,
              metadata: input.metadata,
            }
      const result = await createDedicatedGraph(name, opts)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: async (data, input) => {
      const invalidations = [
        queryClient.invalidateQueries({ queryKey: ["dedicatedGraphs"] }),
        queryClient.invalidateQueries({
          queryKey: ["accessibleKnowledgeGraphs"],
        }),
        // Refresh entitlements usage so the "X of Y graphs" badge + disabled state
        // update right after a create (prefix-matches the userId-suffixed key).
        queryClient.invalidateQueries({ queryKey: ["entitlements"] }),
      ]
      if (data?.kgID) {
        invalidations.push(
          queryClient.invalidateQueries({
            queryKey: [CHAT_AGENTS_QUERY_KEY, data.kgID],
          }),
          queryClient.invalidateQueries({
            queryKey: ["sessions", data.kgID],
          })
        )
      }
      // Company-owned graph also shows under that company's graphs list.
      const companyId =
        (typeof input === "string" ? undefined : input.companyId) ||
        data?.ownerCompanyID ||
        undefined
      if (companyId) {
        invalidations.push(
          queryClient.invalidateQueries({
            queryKey: ["companyGraphs", companyId],
          })
        )
      }
      // Wait for the access list refetch so callers switching into the new Space
      // can resolve its canonical alias right away.
      await Promise.all(invalidations)
      toast.success(t(msg("Space created")))
    },
    onError: (e: Error) =>
      notifyError(e, t, { operation: t(msg("Failed to create Space")) }),
  }))
}

// Mint the company's default/main graph (manager-only, idempotent).
export function useProvisionCompanyGraph() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const t = useT()
  return useMutation(() => ({
    mutationFn: async (companyId: string) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await provisionCompanyGraph(companyId)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: (_data, companyId) => {
      queryClient.invalidateQueries({ queryKey: ["companies"] })
      queryClient.invalidateQueries({ queryKey: ["companyGraphs", companyId] })
      queryClient.invalidateQueries({ queryKey: ["accessibleKnowledgeGraphs"] })
      toast.success(t(msg("Company Space created")))
    },
    onError: (e: Error) =>
      notifyError(e, t, { operation: t(msg("Failed to create Space")) }),
  }))
}

// A graph's resource_acl shares (company/user/agent grants), for the sharing UI.
export function useGraphShares(appId: Accessor<string>) {
  // Function-form key + url so the query tracks the accessor: the access
  // managers stay mounted across graph switches, and a statically captured
  // appId would keep showing graph A's ACL while mutations act on graph B.
  return useDittoQuery({
    queryKey: () => ["graphShares", appId()],
    url: () => `/api/v5/graphs/${encodeURIComponent(appId())}/shares`,
    schema: GraphSharesListSchema,
    enabled: () => appId().length > 0,
    staleTime: 15 * 1000,
  })
}

export function useShareGraph(appId: Accessor<string>) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const t = useT()
  return useMutation(() => ({
    mutationFn: async (input: {
      companyId?: string
      groupId?: string
      userUid?: string
      userEmail?: string
      userUsername?: string
      role: string
    }) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await shareGraph(appId(), input)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ["graphShares", appId()] }),
    onError: (e: Error) =>
      notifyError(e, t, { operation: t(msg("Failed to update sharing")) }),
  }))
}

export function useRevokeGraphShare(appId: Accessor<string>) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const t = useT()
  return useMutation(() => ({
    mutationFn: async (shareId: string) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await revokeGraphShare(appId(), shareId)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ["graphShares", appId()] }),
    onError: (e: Error) =>
      notifyError(e, t, { operation: t(msg("Failed to update sharing")) }),
  }))
}

export function useSpaceSharedMCPServers(appId: Accessor<string>) {
  return useDittoQuery({
    queryKey: () => ["spaceSharedMCPServers", appId()],
    url: () => `/api/v5/graphs/${encodeURIComponent(appId())}/mcp-servers`,
    schema: SpaceSharedMCPServerListSchema,
    enabled: () => appId().length > 0,
    staleTime: 15 * 1000,
  })
}

export function useSpaceSharedMCPServerTools(
  appId: Accessor<string>,
  serverId: Accessor<string>,
  enabled: Accessor<boolean>
) {
  return useDittoQuery({
    queryKey: () => ["spaceSharedMCPServerTools", appId(), serverId()],
    url: () =>
      `/api/v5/graphs/${encodeURIComponent(appId())}/mcp-servers/${encodeURIComponent(serverId())}/tools`,
    schema: SpaceSharedMCPToolsResponseSchema,
    enabled: () => enabled() && appId().length > 0 && serverId().length > 0,
    staleTime: 60 * 1000,
  })
}

export function useShareMCPServerWithSpace(appId: Accessor<string>) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const t = useT()
  return useMutation(() => ({
    mutationFn: async (serverId: string) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await shareMCPServerWithSpace(appId(), serverId)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () => {
      toast.success(t(msg("Shared MCP connection with this Space")))
      return Promise.all([
        queryClient.invalidateQueries({
          queryKey: ["spaceSharedMCPServers"],
        }),
        queryClient.invalidateQueries({
          queryKey: ["spaceSharedMCPServerTools"],
        }),
      ])
    },
    onError: (e: Error) =>
      notifyError(e, t, {
        operation: t(msg("Failed to share MCP connection")),
      }),
  }))
}

export function useRevokeSpaceSharedMCPServer(appId: Accessor<string>) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const t = useT()
  return useMutation(() => ({
    mutationFn: async (serverId: string) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await revokeSpaceSharedMCPServer(appId(), serverId)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () => {
      toast.success(t(msg("Revoked shared MCP connection")))
      return Promise.all([
        queryClient.invalidateQueries({
          queryKey: ["spaceSharedMCPServers"],
        }),
        queryClient.invalidateQueries({
          queryKey: ["spaceSharedMCPServerTools"],
        }),
      ])
    },
    onError: (e: Error) =>
      notifyError(e, t, {
        operation: t(msg("Failed to revoke MCP connection")),
      }),
  }))
}

export function useSpacePrivacySettings(appId: Accessor<string>) {
  return useDittoQuery({
    queryKey: () => ["spacePrivacySettings", appId()],
    url: () => `/api/v5/graphs/${encodeURIComponent(appId())}/settings`,
    schema: SpacePrivacySettingsSchema,
    enabled: () => appId().length > 0,
    staleTime: 15 * 1000,
  })
}

export function useUpdateSpacePrivacySettings(appId: Accessor<string>) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const t = useT()
  return useMutation(() => ({
    mutationFn: async (patch: {
      adminCanViewPrivateThreads?: boolean
      privateMemberThreads?: boolean
    }) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await updateSpacePrivacySettings(appId(), patch)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: (next) => {
      const uid = user()?.uid
      if (uid) {
        queryClient.setQueryData(["spacePrivacySettings", appId(), uid], next)
      }
      queryClient.invalidateQueries({
        queryKey: ["spacePrivacySettings", appId()],
      })
    },
    onError: (e: Error) =>
      notifyError(e, t, {
        operation: t(msg("Couldn't update Space privacy settings")),
        where: "Settings › Spaces › Thread privacy",
      }),
  }))
}

// Mint a one-time CI/agent key scoped to a dedicated graph. Returns the full
// response (incl. the plaintext apiKey, shown once) so the caller can display it.
export function useMintGraphKey() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const t = useT()
  return useMutation(() => ({
    mutationFn: async (input: {
      appId: string
      name?: string
      tools?: string[]
    }) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await mintGraphKey(input.appId, input.name, input.tools)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: (_data, input) => {
      // The new key should show up in that graph's keys list right away.
      queryClient.invalidateQueries({ queryKey: ["graphKeys", input.appId] })
    },
    onError: (e: Error) =>
      notifyError(e, t, { operation: t(msg("Failed to mint key")) }),
  }))
}

// Edit an existing key's tool allowlist (empty = all tools).
export function useUpdateGraphKeyTools() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const t = useT()
  return useMutation(() => ({
    mutationFn: async (input: { keyId: number; tools: string[] }) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await updateGraphKeyTools(input.keyId, input.tools)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["graphKeys"] })
      toast.success(t(msg("Tools updated")))
    },
    onError: (e: Error) =>
      notifyError(e, t, { operation: t(msg("Failed to update tools")) }),
  }))
}

// A graph key's read/write thread allow-lists (for the per-key thread editor).
export function useGraphKeyThreads(
  appId: Accessor<string>,
  keyId: Accessor<number>
) {
  // Function-form key + url keep the query in sync if either accessor changes
  // while the editor stays mounted (same static-capture bug as useGraphShares).
  return useDittoQuery({
    queryKey: () => ["graphKeyThreads", appId(), keyId()],
    url: () =>
      `/api/v5/admin/apps/${encodeURIComponent(appId())}/graph-keys/${keyId()}/threads`,
    schema: GraphKeyThreadsListSchema,
    enabled: () => appId().length > 0 && keyId() > 0,
    staleTime: 15 * 1000,
  })
}

// Replace-all a key's read/write thread allow-lists. Invalidates only that key's
// threads query so an open editor isn't torn down.
export function useSetGraphKeyThreads() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const t = useT()
  return useMutation(() => ({
    mutationFn: async (input: {
      appId: string
      keyId: number
      read: string[]
      write: string[]
    }) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await setGraphKeyThreads(input.appId, input.keyId, {
        read: input.read,
        write: input.write,
      })
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: (_data, input) => {
      queryClient.invalidateQueries({
        queryKey: ["graphKeyThreads", input.appId, input.keyId],
      })
      toast.success(t(msg("Thread access updated")))
    },
    onError: (e: Error) =>
      notifyError(e, t, { operation: t(msg("Failed to update threads")) }),
  }))
}

// Rename a dedicated graph's handle-namespaced slug. The old slug keeps
// resolving via a permanent redirect; refreshes the apps + accessible-graphs
// caches so the new slug shows everywhere.
export function useRenameGraphSlug() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const t = useT()
  return useMutation(() => ({
    mutationFn: async (input: { appId: string; slug: string }) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await renameGraphSlug(input.appId, input.slug)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["adminApps"] })
      queryClient.invalidateQueries({ queryKey: ["dedicatedGraphs"] })
      queryClient.invalidateQueries({ queryKey: ["accessibleKnowledgeGraphs"] })
      queryClient.invalidateQueries({ queryKey: ["companyGraphs"] })
      toast.success(t(msg("Space renamed")))
    },
    onError: (e: Error) =>
      notifyError(e, t, { operation: t(msg("Failed to rename Space")) }),
  }))
}

// Incoming graph transfers addressed to the current account (the inbox).
export function useIncomingGraphTransfers() {
  return useDittoQuery({
    queryKey: "incomingGraphTransfers",
    url: "/api/v5/graph-transfers/incoming",
    schema: IncomingGraphTransfersSchema,
    staleTime: 30 * 1000,
  })
}

// Accept an incoming transfer: reparents the graph + ownership to the signed-in
// user. Refreshes apps + accessible graphs + the inbox.
export function useAcceptGraphTransfer() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const t = useT()
  return useMutation(() => ({
    mutationFn: async (transferId: number) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await acceptGraphTransfer(transferId)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["adminApps"] })
      queryClient.invalidateQueries({ queryKey: ["dedicatedGraphs"] })
      queryClient.invalidateQueries({ queryKey: ["accessibleKnowledgeGraphs"] })
      queryClient.invalidateQueries({ queryKey: ["incomingGraphTransfers"] })
      queryClient.invalidateQueries({ queryKey: ["companyGraphs"] })
      toast.success(t(msg("Space transferred to you")))
    },
    onError: (e: Error) =>
      notifyError(e, t, { operation: t(msg("Accept failed")) }),
  }))
}

// Decline an incoming transfer.
export function useDeclineGraphTransfer() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const t = useT()
  return useMutation(() => ({
    mutationFn: async (transferId: number) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await declineGraphTransfer(transferId)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["incomingGraphTransfers"] })
      toast.success(t(msg("Transfer declined")))
    },
    onError: (e: Error) =>
      notifyError(e, t, { operation: t(msg("Decline failed")) }),
  }))
}

// The MCP tool catalog — the tools a developer can pick from when building a
// custom key surface.
export function useMCPTools() {
  return useDittoQuery({
    queryKey: "mcpTools",
    url: "/api/v5/mcp/tools",
    schema: MCPToolsResponseSchema,
    staleTime: 5 * 60 * 1000,
    fallback: { tools: [] as MCPTool[] },
  })
}

// Redeem a tryout link: provisions the app KG for the user and issues the
// checked subset of pre-requested scopes (validated server-side).
export function useAcceptTryout() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const t = useT()
  return useMutation(() => ({
    mutationFn: async (input: { token: string; selectedScopes: string[] }) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await acceptTryout(input.token, input.selectedScopes)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["accessibleKnowledgeGraphs"] })
      queryClient.invalidateQueries({ queryKey: ["appGrants"] })
    },
    onError: (e: Error) =>
      notifyError(e, t, { operation: t(msg("Accept failed")) }),
  }))
}

export function useAcceptAppInvite() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const t = useT()
  return useMutation(() => ({
    mutationFn: async (token: string) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await acceptAppInvite(token)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["myAppInvites"] })
      queryClient.invalidateQueries({ queryKey: ["accessibleKnowledgeGraphs"] })
      toast.success(t(msg("App connected")))
    },
    onError: (e: Error) =>
      notifyError(e, t, { operation: t(msg("Accept failed")) }),
  }))
}
