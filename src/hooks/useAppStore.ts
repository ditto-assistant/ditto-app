import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { toast } from "sonner-solid"
import {
  acceptAppInvite,
  AppInvitesResponseSchema,
  createAppInvite,
  MyAppInvitesResponseSchema,
  type PublishRequestInput,
  PublishRequestSchema,
  StoreAppsResponseSchema,
  submitPublishRequest,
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

// The dev's current publish request. 404 (never submitted) falls back to a
// sentinel "none" status so the form can render its empty state.
export function usePublishRequest() {
  return useDittoQuery({
    queryKey: "appPublishRequest",
    url: "/api/v5/admin/app/publish-request",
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

// The dev's outstanding TestFlight invites for their app.
export function useAppInvites() {
  return useDittoQuery({
    queryKey: "appInvites",
    url: "/api/v5/admin/app/invites",
    schema: AppInvitesResponseSchema,
    staleTime: 30 * 1000,
  })
}

export function useSubmitPublishRequest() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (input: PublishRequestInput) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await submitPublishRequest(input)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["appPublishRequest"] })
      toast.success("Submitted for review")
    },
    onError: (e: Error) => toast.error(e.message || "Submit failed"),
  }))
}

export function useUploadAppIcon() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (input: { contentType: string; dataBase64: string }) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await uploadAppIcon(input.contentType, input.dataBase64)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["appPublishRequest"] })
      toast.success("Icon uploaded")
    },
    onError: (e: Error) => toast.error(e.message || "Icon upload failed"),
  }))
}

export function useCreateAppInvite() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (input: { email?: string; username?: string }) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await createAppInvite(input)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["appInvites"] })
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
