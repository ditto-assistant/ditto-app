import { type Accessor, createMemo } from "solid-js"
import { ENCRYPTION_OFFER } from "@/api/onboardingNotifications"
import type { OnboardingStepResolution } from "@/api/onboardingProfile"
import { useAuth } from "@/hooks/useAuth"
import { useComposioApps } from "@/hooks/useComposioApps"
import { SETUP_APPS_STEP } from "@/lib/conversationalOnboarding"
import { queryData } from "@/lib/queryData"
import type { SetupFollowUp } from "./setupFollowUp"

/**
 * The apps the setup chat's inbox question offers (DITTO-2777), sorted the
 * way ChatAppConnectionsCard keys its catalog read, so both share one cache
 * entry.
 */
export const INBOX_APP_SLUGS = ["gmail", "googlecalendar"] as const

/**
 * The answer a Gmail or Google Calendar connection gives the inbox question:
 * the steps it records, then the optional memory encryption offer
 * (DITTO-2779). Settled as skipped when that offer is off for the account.
 */
export function inboxConnectedAnswer(
  connectedSlugs: readonly string[]
): SetupFollowUp {
  const steps: Record<string, OnboardingStepResolution> = {
    [SETUP_APPS_STEP]: "completed",
    inbox: "completed",
  }
  if (connectedSlugs.includes("gmail")) steps["inbox-gmail"] = "completed"
  if (connectedSlugs.includes("googlecalendar"))
    steps["inbox-calendar"] = "completed"
  return {
    steps,
    then: ENCRYPTION_OFFER,
    where: "Setup chat › Email & calendar",
    question: "inbox",
    ifUnavailable: { encryption: "skipped" },
  }
}

/**
 * The inbox apps the account has connected, read from the same catalog the
 * setup chat's card shows. Empty while that read is disabled, loading or a
 * placeholder, so a cold cache never reads as an answer.
 */
export function useConnectedInboxApps(
  enabled: Accessor<boolean>
): Accessor<string[]> {
  const { user } = useAuth()
  const catalog = useComposioApps(() => ({
    slugs: [...INBOX_APP_SLUGS],
    limit: 5,
    enabled: enabled(),
  }))
  return createMemo(() => {
    if (!enabled() || !user()?.uid) return []
    if (catalog.isPending || catalog.isPlaceholderData) return []
    const apps = queryData(catalog)?.pages.flatMap((page) => page.apps) ?? []
    return INBOX_APP_SLUGS.filter((slug) =>
      apps.some(
        (app) => app.slug === slug && app.connectionStatus === "connected"
      )
    )
  })
}
