import type { User } from "@/api/getUser"

export function effectivePlanTier(user: User | undefined) {
  const planTier = user?.planTier ?? 0
  if (
    (user?.openRouterKey?.enabled ||
      user?.gmKey?.enabled ||
      user?.openAIKey?.enabled ||
      user?.claudeKey?.enabled ||
      user?.chutesKey?.enabled ||
      user?.engyKey?.enabled ||
      user?.instantKey?.enabled) &&
    planTier < 1
  ) {
    return 1
  }
  return planTier
}
