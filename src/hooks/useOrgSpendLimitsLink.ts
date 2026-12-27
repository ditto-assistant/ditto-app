import { useAppStorefront } from "@/hooks/useAppStorefront"
import { isNativePlatform } from "@/lib/platform"

/**
 * Whether this build may link out to an organization's spending limits. The
 * page also shows plan and payment details, so native builds follow the rule
 * the billing card already uses for web billing: a link only on the US App
 * Store, and text elsewhere.
 */
export function useOrgSpendLimitsLink(): () => boolean {
  const storefront = useAppStorefront()
  return () => !isNativePlatform() || storefront.isUSAppStorefront()
}
