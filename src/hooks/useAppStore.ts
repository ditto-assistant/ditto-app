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
  createApp,
  createDedicatedGraph,
  createGraphTransfer,
  declineGraphTransfer,
  deleteApp,
  type GraphKey,
  GraphKeysListSchema,
  GraphsListResponseSchema,
  type IncomingGraphTransfer,
  IncomingGraphTransfersSchema,
  mintGraphKey,
  MyAppInvitesResponseSchema,
  promoteGraphToApp,
  type PublishRequestInput,
  PublishRequestSchema,
  putTryoutLink,
  renameGraphSlug,
  revokeGraphKey,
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
export function useApps() {
  return useDittoQuery({
    queryKey: "adminApps",
    url: "/api/v5/admin/apps",
    schema: AppsListResponseSchema,
    staleTime: 30 * 1000,
    fallback: { apps: [] as AppResponse[] },
  })
}

export function useCreateApp() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (name: string) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await createApp(name)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["adminApps"] })
      queryClient.invalidateQueries({ queryKey: ["dedicatedGraphs"] })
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
      input: string | { name: string; parentAppID?: string }
    ) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const name = typeof input === "string" ? input : input.name
      const parentAppID =
        typeof input === "string" ? undefined : input.parentAppID
      const result = await createDedicatedGraph(name, parentAppID)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["dedicatedGraphs"] })
      queryClient.invalidateQueries({ queryKey: ["accessibleKnowledgeGraphs"] })
      toast.success("Graph created")
    },
    onError: (e: Error) => toast.error(e.message || "Failed to create graph"),
  }))
}

// Promote a dedicated graph into a full developer app (enables the org + flips
// kind in place). Invalidates graphs (it leaves the graph list), apps + admin
// account (it joins My apps / enables the org).
export function usePromoteGraph() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (input: { appId: string; orgName?: string }) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await promoteGraphToApp(input.appId, input.orgName)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["dedicatedGraphs"] })
      queryClient.invalidateQueries({ queryKey: ["adminApps"] })
      queryClient.invalidateQueries({ queryKey: ["dedicatedGraphs"] })
      queryClient.invalidateQueries({ queryKey: ["adminAccount"] })
      toast.success("Graph promoted to an app")
    },
    onError: (e: Error) => toast.error(e.message || "Failed to promote graph"),
  }))
}

// Mint a one-time CI/agent key scoped to a dedicated graph. Returns the full
// response (incl. the plaintext apiKey, shown once) so the caller can display it.
export function useMintGraphKey() {
  const { user } = useAuth()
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
      toast.success("Graph renamed")
    },
    onError: (e: Error) => toast.error(e.message || "Failed to rename graph"),
  }))
}

// Address a transfer of a graph you own to another account (by @username or
// email). The target approves/denies in their own Ditto UI.
export function useCreateGraphTransfer() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (input: { appId: string; target: string }) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await createGraphTransfer(input.appId, input.target)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["adminApps"] })
      queryClient.invalidateQueries({ queryKey: ["dedicatedGraphs"] })
      toast.success(`Transfer sent to @${res?.targetUsername || "the account"}`)
    },
    onError: (e: Error) => toast.error(e.message || "Failed to send transfer"),
  }))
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
      toast.success("Graph transferred to you")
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
