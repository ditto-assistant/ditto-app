import { serviceURL } from "@/lib/previewEnvironment"

/**
 * The Admin console control that raises an organization's monthly spending
 * limit. Settings › Usage shows the personal plan and has no such control.
 * Without a company the page opens on the last one selected there.
 */
export function orgSpendLimitsURL(companyId?: string): string {
  const scope = companyId ? `?company=${encodeURIComponent(companyId)}` : ""
  return serviceURL("admin", `/spend${scope}#spending-limits`)
}
