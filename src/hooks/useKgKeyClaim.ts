import { useMutation } from "@tanstack/solid-query"
import { Accessor } from "solid-js"
import { toast } from "sonner-solid"
import {
  claimKgKey,
  getKgKeyClaim,
  KgKeyClaimPreviewSchema,
} from "@/api/kgKeyClaims"
import { useAuth } from "@/hooks/useAuth"
import { msg, useT } from "@/i18n"
import { useDittoQuery } from "@/lib/useDittoQuery"

// Preview a pending key claim (no secret). Disabled until a token is present.
export function useKgKeyClaimPreview(token: Accessor<string>) {
  return useDittoQuery({
    queryKey: () => ["kg-key-claim", token()],
    url: () => `/api/v5/kg/claims/${encodeURIComponent(token())}`,
    schema: KgKeyClaimPreviewSchema,
    enabled: () => token().length > 0,
    staleTime: 30 * 1000,
  })
}

// Redeem a key claim: mints the scoped key bound to the signed-in owner and
// returns it once (the caller shows it + offers copy / .env export).
export function useClaimKgKey() {
  const { user } = useAuth()
  const t = useT()
  return useMutation(() => ({
    mutationFn: async (token: string) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await claimKgKey(token)
      if (result.err) throw result.err
      return result.ok
    },
    onError: (e: Error) =>
      toast.error(e.message || t(msg("Failed to claim key"))),
  }))
}

export { getKgKeyClaim }
