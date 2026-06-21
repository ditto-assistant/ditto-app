import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { Accessor } from "solid-js"
import { toast } from "sonner-solid"
import {
  acceptAppInvite,
  AppInvitesResponseSchema,
  AppsListResponseSchema,
  createApp,
  createAppInvite,
  deleteApp,
  MyAppInvitesResponseSchema,
  type PublishRequestInput,
  PublishRequestSchema,
  StoreAppsResponseSchema,
  submitPublishRequest,
  updateApp,
  uploadAppIcon,
} from "@/api/appStore"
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
    fallback: { apps: [] },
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
      toast.success("App created")
    },
    onError: (e: Error) => toast.error(e.message || "Failed to create app"),
  }))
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
    }) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const { appId, ...updates } = input
      const result = await updateApp(appId, updates)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["adminApps"] })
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

export function useCreateAppInvite() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (input: {
      appId: string
      email?: string
      username?: string
    }) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const { appId, ...body } = input
      const result = await createAppInvite(appId, body)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({
        queryKey: ["appInvites", variables.appId],
      })
      toast.success("Invite created")
    },
    onError: (e: Error) => toast.error(e.message || "Invite failed"),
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
