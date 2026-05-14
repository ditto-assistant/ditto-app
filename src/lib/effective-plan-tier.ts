import type { User } from "@/api/getUser"

export function effectivePlanTier(user: User | undefined) {
  const planTier = user?.planTier ?? 0
  if (user?.openRouterKey?.enabled && planTier < 1) {
    return 1
  }
  return planTier
}
