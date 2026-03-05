import { VoicesResponseSchema } from "@/api/voices"
import { useDittoQuery } from "@/lib/useDittoQuery"

export function useVoices() {
  return useDittoQuery({
    queryKey: "voices",
    url: "/api/v3/voices",
    schema: VoicesResponseSchema,
    requiresAuth: false,
    staleTime: 24 * 60 * 60 * 1000, // 24 hours
  })
}
