import { queryData } from "@/lib/queryData"
import {
  openWhatsNewVersion,
  selectedWhatsNewVersion,
} from "@/components/WhatsNew/whatsNewState"
import { markNotificationSeen } from "@/components/notifications/notificationList"
import { getUpdateState } from "@/lib/updateService"
import {
  useSaveWhatsNewDismissedVersions,
  useWhatsNewDismissedVersions,
} from "./useWhatsNewPreferences"

export {
  closeWhatsNew,
  openWhatsNewVersion,
  selectedWhatsNewVersion,
} from "@/components/WhatsNew/whatsNewState"

const STORAGE_KEY = "whats-new-dismissed-versions"

function readLocalVersions(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]")
    return Array.isArray(saved)
      ? saved.filter(
          (version): version is string => typeof version === "string"
        )
      : []
  } catch {
    return []
  }
}

/** User-initiated release notes. Update announcements are owned by the inbox. */
export default function useWhatsNew() {
  const dismissedVersionsQuery = useWhatsNewDismissedVersions()
  const saveDismissedVersions = useSaveWhatsNewDismissedVersions()
  const dismissedVersions = (): string[] => [
    ...new Set([
      ...readLocalVersions(),
      ...(dismissedVersionsQuery.isPending || dismissedVersionsQuery.isLoading
        ? []
        : (queryData(dismissedVersionsQuery) ?? [])),
    ]),
  ]

  const acknowledgeVersion = async (version: string): Promise<void> => {
    markNotificationSeen(`app-updated:${version}`)
    const versions = dismissedVersions()
    if (versions.includes(version)) return

    const next = [...versions, version]
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
    } catch {
      // The server can acknowledge the note even when local storage is blocked.
    }
    try {
      // This endpoint replaces the full list. A note opened before preferences
      // load must merge server history before writing, including other devices.
      const saved =
        dismissedVersionsQuery.isPending || dismissedVersionsQuery.isError
          ? (await dismissedVersionsQuery.refetch({ throwOnError: true })).data
          : queryData(dismissedVersionsQuery)
      const merged = [
        ...new Set([...(saved ?? []), ...next, ...readLocalVersions()]),
      ]
      await saveDismissedVersions.mutate(merged)
    } catch (error) {
      // Acknowledgement must not prevent the user from reading release notes.
      console.warn("Could not sync release note acknowledgement", error)
    }
  }

  const openWhatsNew = (version?: string, force = false): void => {
    const versionToShow = version ?? getUpdateState().currentVersion
    if (force || !dismissedVersions().includes(versionToShow)) {
      openWhatsNewVersion(versionToShow)
    }
  }

  return {
    openWhatsNew,
    acknowledgeVersion,
    get currentVersion() {
      return selectedWhatsNewVersion()
    },
  }
}
