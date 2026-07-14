import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { Accessor } from "solid-js"
import { toast } from "sonner-solid"
import { z } from "zod"
import {
  acceptAppInvite,
  acceptGraphTransfer,
  acceptTryout,
  AppInvitesResponseSchema,
  type AppResponse,
  AppsListResponseSchema,
  cancelGraphTransfer,
  type CompanyGraph,
  CompanyGraphsListSchema,
  CompanySearchResultsSchema,
  createApp,
  createDedicatedGraph,
  createGraphTransfer,
  declineGraphTransfer,
  deleteApp,
  type GraphKey,
  GraphKeysListSchema,
  type GraphKeyThread,
  GraphKeyThreadsListSchema,
  type GraphShare,
  GraphSharesListSchema,
  GraphsListResponseSchema,
  type IncomingGraphTransfer,
  IncomingGraphTransfersSchema,
  mintGraphKey,
  MyAppInvitesResponseSchema,
  promoteGraphToApp,
  provisionCompanyGraph,
  type PublishRequestInput,
  PublishRequestSchema,
  putTryoutLink,
  renameGraphSlug,
  revokeGraphKey,
  revokeGraphShare,
  setGraphKeyThreads,
  shareGraph,
  StoreAppsResponseSchema,
  submitPublishRequest,
  TryoutLinkSchema,
  updateApp,
  updateGraphKeyTools,
  uploadAppIcon,
} from "@/api/appStore"
import { type MCPTool, MCPToolsResponseSchema } from "@/api/mcpTools"
import { useAuth } from "@/hooks/useAuth"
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

// The admin account's apps. One Ditto Admin account owns N apps; each app has
// its own keys, publish request, invites, and icon.
export function useApps(companyId: Accessor<string>) {
  return useDittoQuery({
    queryKey: () => ["adminApps", companyId()],
    url: () => `/api/v5/admin/apps?company=${encodeURIComponent(companyId())}`,
    schema: AppsListResponseSchema,
    enabled: () => companyId().length > 0,
    staleTime: 30 * 1000,
    fallback: { apps: [] as AppResponse[] },
  })
}

export function useCreateApp() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (input: { name: string; companyId: string }) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await createApp(input.name, input.companyId)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["adminApps"] })
      queryClient.invalidateQueries({ queryKey: ["dedicatedGraphs"] })
      // Refresh entitlements usage so the "X of Y apps" badge + disabled state
      // update right after a create (prefix-matches the userId-suffixed key).
      queryClient.invalidateQueries({ queryKey: ["entitlements"] })
      toast.success("App created")
    },
    onError: (e: Error) => toast.error(e.message || "Failed to create app"),
  }))
}

// The caller's lightweight dedicated graphs (kind='graph'). Owner-scoped — needs
// no developer org, so this works even before the user becomes a developer.
export function useGraphs() {
  return useDittoQuery({
    queryKey: "dedicatedGraphs",
    url: "/api/v5/graphs",
    schema: GraphsListResponseSchema,
    staleTime: 30 * 1000,
    fallback: { graphs: [] as AppResponse[] },
  })
}

// Create a lightweight dedicated graph (no developer org, no My-apps entry).
// Pass parentAppID to create it OWNED BY one of your apps (app owns many graphs).
export function useCreateDedicatedGraph() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (
      input:
        | string
        | {
            name: string
            parentAppID?: string
            parentGroupId?: string
            companyId?: string
          }
    ) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const name = typeof input === "string" ? input : input.name
      const opts =
        typeof input === "string"
          ? undefined
          : {
              parentAppID: input.parentAppID,
              parentGroupId: input.parentGroupId,
              companyId: input.companyId,
            }
      const result = await createDedicatedGraph(name, opts)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: (_data, input) => {
      queryClient.invalidateQueries({ queryKey: ["dedicatedGraphs"] })
      queryClient.invalidateQueries({ queryKey: ["accessibleKnowledgeGraphs"] })
      // Refresh entitlements usage so the "X of Y graphs" badge + disabled state
      // update right after a create (prefix-matches the userId-suffixed key).
      queryClient.invalidateQueries({ queryKey: ["entitlements"] })
      // Company-owned graph also shows under that company's graphs list.
      const companyId = typeof input === "string" ? undefined : input.companyId
      if (companyId) {
        queryClient.invalidateQueries({
          queryKey: ["companyGraphs", companyId],
        })
      }
      toast.success("Group created")
    },
    onError: (e: Error) => toast.error(e.message || "Failed to create group"),
  }))
}

// Graphs the company owns or has been shared (member-scoped).
export function useCompanyGraphs(companyId: Accessor<string>) {
  return useDittoQuery({
    queryKey: () => ["companyGraphs", companyId()],
    url: () => `/api/v5/companies/${encodeURIComponent(companyId())}/graphs`,
    schema: CompanyGraphsListSchema,
    enabled: () => companyId().length > 0,
    fallback: { graphs: [] as CompanyGraph[] },
    staleTime: 15 * 1000,
  })
}

// Mint the company's default/main graph (manager-only, idempotent).
export function useProvisionCompanyGraph() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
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
      toast.success("Company workspace created")
    },
    onError: (e: Error) =>
      toast.error(e.message || "Failed to create workspace"),
  }))
}

// A graph's resource_acl shares (company/user/agent grants), for the sharing UI.
export function useGraphShares(appId: Accessor<string>) {
  return useDittoQuery({
    queryKey: ["graphShares", appId()],
    url: `/api/v5/graphs/${encodeURIComponent(appId())}/shares`,
    schema: GraphSharesListSchema,
    enabled: () => appId().length > 0,
    fallback: { shares: [] as GraphShare[] },
    staleTime: 15 * 1000,
  })
}

export function useShareGraph(appId: Accessor<string>) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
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
    onError: (e: Error) => toast.error(e.message || "Failed to update sharing"),
  }))
}

export function useRevokeGraphShare(appId: Accessor<string>) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (shareId: string) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await revokeGraphShare(appId(), shareId)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ["graphShares", appId()] }),
    onError: (e: Error) => toast.error(e.message || "Failed to update sharing"),
  }))
}

// Promote a dedicated graph into a full developer app inside an existing
// company. Invalidates graphs and the selected company's app list.
export function usePromoteGraph() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (input: { appId: string; companyId: string }) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await promoteGraphToApp(input.appId, input.companyId)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["dedicatedGraphs"] })
      queryClient.invalidateQueries({ queryKey: ["adminApps"] })
      // A company-owned graph can also be promoted by a company manager.
      queryClient.invalidateQueries({ queryKey: ["companyGraphs"] })
      toast.success("Workspace promoted to an app")
    },
    onError: (e: Error) =>
      toast.error(e.message || "Failed to promote workspace"),
  }))
}

// Mint a one-time CI/agent key scoped to a dedicated graph. Returns the full
// response (incl. the plaintext apiKey, shown once) so the caller can display it.
export function useMintGraphKey() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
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
    onError: (e: Error) => toast.error(e.message || "Failed to mint key"),
  }))
}

// The live keys scoped to one dedicated graph (for the manage/edit UI).
export function useGraphKeys(appId: Accessor<string>) {
  return useDittoQuery({
    queryKey: ["graphKeys", appId()],
    url: `/api/v5/admin/apps/${encodeURIComponent(appId())}/graph-keys`,
    schema: GraphKeysListSchema,
    staleTime: 15 * 1000,
    fallback: { keys: [] as GraphKey[] },
  })
}

// Revoke one of a graph's CI/agent keys. Refreshes that graph's key list.
export function useRevokeGraphKey() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (input: { appId: string; keyId: number }) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await revokeGraphKey(input.appId, input.keyId)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["graphKeys"] })
      toast.success("Key revoked")
    },
    onError: (e: Error) => toast.error(e.message || "Failed to revoke key"),
  }))
}

// Edit an existing key's tool allowlist (empty = all tools).
export function useUpdateGraphKeyTools() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (input: { keyId: number; tools: string[] }) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await updateGraphKeyTools(input.keyId, input.tools)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["graphKeys"] })
      toast.success("Tools updated")
    },
    onError: (e: Error) => toast.error(e.message || "Failed to update tools"),
  }))
}

// A graph key's read/write thread allow-lists (for the per-key thread editor).
export function useGraphKeyThreads(
  appId: Accessor<string>,
  keyId: Accessor<number>
) {
  return useDittoQuery({
    queryKey: ["graphKeyThreads", appId(), keyId()],
    url: `/api/v5/admin/apps/${encodeURIComponent(appId())}/graph-keys/${keyId()}/threads`,
    schema: GraphKeyThreadsListSchema,
    enabled: () => appId().length > 0 && keyId() > 0,
    fallback: { threads: [] as GraphKeyThread[] },
    staleTime: 15 * 1000,
  })
}

// Replace-all a key's read/write thread allow-lists. Invalidates only that key's
// threads query so an open editor isn't torn down.
export function useSetGraphKeyThreads() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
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
      toast.success("Thread access updated")
    },
    onError: (e: Error) => toast.error(e.message || "Failed to update threads"),
  }))
}

// Rename a dedicated graph's handle-namespaced slug. The old slug keeps
// resolving via a permanent redirect; refreshes the apps + accessible-graphs
// caches so the new slug shows everywhere.
export function useRenameGraphSlug() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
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
      toast.success("Workspace renamed")
    },
    onError: (e: Error) =>
      toast.error(e.message || "Failed to rename workspace"),
  }))
}

// Address a transfer of a graph you own to another account (by @username or
// email). The target approves/denies in their own Ditto UI.
export function useCreateGraphTransfer() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (input: {
      appId: string
      target?: string
      targetCompanyId?: string
      targetCompanySlug?: string
    }) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await createGraphTransfer(input.appId, {
        target: input.target,
        targetCompanyId: input.targetCompanyId,
        targetCompanySlug: input.targetCompanySlug,
      })
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["adminApps"] })
      queryClient.invalidateQueries({ queryKey: ["dedicatedGraphs"] })
      queryClient.invalidateQueries({ queryKey: ["companyGraphs"] })
      toast.success(
        res?.companyName
          ? `Transfer sent to ${res.companyName}`
          : `Transfer sent to @${res?.targetUsername || "the account"}`
      )
    },
    onError: (e: Error) => toast.error(e.message || "Failed to send transfer"),
  }))
}

// Company-handle typeahead for the transfer form. Returns FriendUser[]-shaped
// rows (username=slug, firstName=name) so it can be passed as UsernameAutocomplete's
// `useSuggestions` source. Enabled once the trimmed term reaches 2 chars.
export function useCompanySearch(term: Accessor<string>) {
  const q = () => term().trim().replace(/^@/, "")
  return useDittoQuery({
    queryKey: () => ["company-search", q()],
    url: () => `/api/v5/companies/search?q=${encodeURIComponent(q())}`,
    schema: CompanySearchResultsSchema,
    enabled: () => q().length >= 2,
    fallback: [],
    staleTime: 30 * 1000,
  })
}

// Cancel a graph's pending outgoing transfer (owner).
export function useCancelGraphTransfer() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (appId: string) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await cancelGraphTransfer(appId)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["adminApps"] })
      queryClient.invalidateQueries({ queryKey: ["dedicatedGraphs"] })
      queryClient.invalidateQueries({ queryKey: ["companyGraphs"] })
      toast.success("Transfer cancelled")
    },
    onError: (e: Error) =>
      toast.error(e.message || "Failed to cancel transfer"),
  }))
}

// Incoming graph transfers addressed to the current account (the inbox).
export function useIncomingGraphTransfers() {
  return useDittoQuery({
    queryKey: "incomingGraphTransfers",
    url: "/api/v5/graph-transfers/incoming",
    schema: IncomingGraphTransfersSchema,
    staleTime: 30 * 1000,
    fallback: { transfers: [] as IncomingGraphTransfer[] },
  })
}

// Accept an incoming transfer: reparents the graph + ownership to the signed-in
// user. Refreshes apps + accessible graphs + the inbox.
export function useAcceptGraphTransfer() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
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
      toast.success("Workspace transferred to you")
    },
    onError: (e: Error) => toast.error(e.message || "Accept failed"),
  }))
}

// Decline an incoming transfer.
export function useDeclineGraphTransfer() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (transferId: number) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await declineGraphTransfer(transferId)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["incomingGraphTransfers"] })
      toast.success("Transfer declined")
    },
    onError: (e: Error) => toast.error(e.message || "Decline failed"),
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

export function useUpdateApp() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (input: {
      appId: string
      name?: string
      enabled?: boolean
      archived?: boolean
      description?: string
      landingURL?: string
      appURL?: string
      xURL?: string
      youtubeURL?: string
      instagramURL?: string
      linkedinURL?: string
    }) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const { appId, ...updates } = input
      const result = await updateApp(appId, updates)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["adminApps"] })
      queryClient.invalidateQueries({ queryKey: ["dedicatedGraphs"] })
      // Company managers can archive/rename company graphs from the
      // Companies tab; keep that list fresh too.
      queryClient.invalidateQueries({ queryKey: ["companyGraphs"] })
    },
    onError: (e: Error) => toast.error(e.message || "Failed to update app"),
  }))
}

// Permanently delete an app. The user's app knowledge graphs/memories persist
// server-side (a dev cannot delete user KGs); this only removes the app itself.
export function useDeleteApp() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (appId: string) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await deleteApp(appId)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["adminApps"] })
      queryClient.invalidateQueries({ queryKey: ["dedicatedGraphs"] })
      queryClient.invalidateQueries({ queryKey: ["companyGraphs"] })
      toast.success("App deleted")
    },
    onError: (e: Error) => toast.error(e.message || "Failed to delete app"),
  }))
}

// The dev's current publish request for a specific app. 404 (never submitted)
// falls back to a sentinel "none" status so the form can render its empty
// state.
//
// IMPORTANT: this hook must stay mounted per app row (inside the row's
// `<Show when={expandedAppId() === app.appID}>`) where appId is always truthy.
// The function-form queryKey includes appId() so per-app caches don't collide;
// if hoisted above the <Show>, two apps would share one cache entry and bleed
// publish-request data across each other. No `enabled` gate is used: a disabled
// query is pending+idle and an isLoading-guarded read of it would still suspend.
export function usePublishRequest(appId: Accessor<string>) {
  return useDittoQuery({
    queryKey: () => ["appPublishRequest", appId()],
    url: () =>
      `/api/v5/admin/apps/${encodeURIComponent(appId())}/publish-request`,
    schema: PublishRequestSchema,
    staleTime: 30 * 1000,
    fallback: {
      appId: "",
      name: "",
      tagline: "",
      description: "",
      iconUrl: "",
      status: "none",
      reviewNotes: "",
      requestedAt: "",
      reviewedAt: null,
    },
  })
}

// The dev's outstanding TestFlight invites for a specific app.
//
// IMPORTANT: like usePublishRequest, this must stay mounted per app row so the
// appId()-scoped queryKey isolates per-app caches. No `enabled` gate.
export function useAppInvites(appId: Accessor<string>) {
  return useDittoQuery({
    queryKey: () => ["appInvites", appId()],
    url: () => `/api/v5/admin/apps/${encodeURIComponent(appId())}/invites`,
    schema: AppInvitesResponseSchema,
    staleTime: 30 * 1000,
  })
}

// The app's single tryout link. 404 (never created) falls back to a sentinel
// "no link yet" shape (empty token, disabled) so the dev tab can render its
// create/enable affordance without an error state.
//
// IMPORTANT: like usePublishRequest/useAppInvites, this must stay mounted per
// app row so the appId()-scoped queryKey isolates per-app caches. No `enabled`
// gate (a disabled query is pending+idle and an isLoading-guarded read of it
// would still suspend).
export function useTryoutLink(appId: Accessor<string>) {
  return useDittoQuery({
    queryKey: () => ["appTryoutLink", appId()],
    url: () => `/api/v5/admin/apps/${encodeURIComponent(appId())}/tryout-link`,
    schema: z.object({ tryoutLink: TryoutLinkSchema }),
    staleTime: 30 * 1000,
    fallback: {
      tryoutLink: {
        appID: "",
        token: "",
        acceptURL: "",
        enabled: false,
        requestedScopes: [] as string[],
        scopesLocked: false,
        createdAt: "",
        rotatedAt: null,
      },
    },
  })
}

// Create / update the app's tryout link (enable/disable, set pre-requested
// scopes, rotate the token). Replaces the retired per-user createAppInvite path.
export function usePutTryoutLink() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (input: {
      appId: string
      enabled: boolean
      requestedScopes: string[]
      rotate?: boolean
    }) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const { appId, ...body } = input
      const result = await putTryoutLink(appId, body)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({
        queryKey: ["appTryoutLink", variables.appId],
      })
    },
    onError: (e: Error) =>
      toast.error(e.message || "Failed to update tryout link"),
  }))
}

// Redeem a tryout link: provisions the app KG for the user and issues the
// checked subset of pre-requested scopes (validated server-side).
export function useAcceptTryout() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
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
    onError: (e: Error) => toast.error(e.message || "Accept failed"),
  }))
}

export function useSubmitPublishRequest() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (input: PublishRequestInput & { appId: string }) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const { appId, ...body } = input
      const result = await submitPublishRequest(appId, body)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({
        queryKey: ["appPublishRequest", variables.appId],
      })
      toast.success("Submitted for review")
    },
    onError: (e: Error) => toast.error(e.message || "Submit failed"),
  }))
}

export function useUploadAppIcon() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (input: {
      appId: string
      contentType: string
      dataBase64: string
    }) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await uploadAppIcon(
        input.appId,
        input.contentType,
        input.dataBase64
      )
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({
        queryKey: ["appPublishRequest", variables.appId],
      })
      toast.success("Icon uploaded")
    },
    onError: (e: Error) => toast.error(e.message || "Icon upload failed"),
  }))
}

export function useAcceptAppInvite() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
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
      toast.success("App connected")
    },
    onError: (e: Error) => toast.error(e.message || "Accept failed"),
  }))
}
