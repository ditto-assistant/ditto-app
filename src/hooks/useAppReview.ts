import { useMutation, useQueryClient } from "@tanstack/solid-query"
import {
  AppReviewListSchema,
  approveAppPublishRequest,
  rejectAppPublishRequest,
} from "@/api/appReview"
import { useDittoQuery } from "@/lib/useDittoQuery"

// useAppReview powers the staff App Review tab. The backend gates every call on
// a verified @omniaura.ai email (viewer baseline; reviewer to approve/reject),
// so a non-staff user who deep-links here gets an empty/forbidden response.
export function useAppReview() {
  return useDittoQuery({
    queryKey: "appReview",
    url: "/api/v5/admin/app-review/apps",
    schema: AppReviewListSchema,
    fallback: { apps: [] },
    staleTime: 30 * 1000,
  })
}

export function useApproveAppPublish() {
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (appId: string) => {
      const result = await approveAppPublishRequest(appId)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["appReview"] })
    },
  }))
}

export function useRejectAppPublish() {
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (input: { appId: string; reason?: string }) => {
      const result = await rejectAppPublishRequest(input.appId, input.reason)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["appReview"] })
    },
  }))
}
