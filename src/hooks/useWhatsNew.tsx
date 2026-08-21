import { createEffect, createSignal, onCleanup } from "solid-js"
import { track } from "@/lib/analytics"
import { isMinorOrLargerUpdate } from "@/lib/appVersion"
import { getUpdateState } from "@/lib/updateService"
import { ModalId, useModal } from "./useModal"
import {
  useSaveWhatsNewDismissedVersions,
  useWhatsNewDismissedVersions,
} from "./useWhatsNewPreferences"

interface UseWhatsNewReturn {
  openWhatsNew: (version?: string, force?: boolean) => void
  currentVersion: string | null
}

const STORAGE_KEY = "whats-new-dismissed-versions"

/**
 * Hook to manage What's New dialog visibility
 *
 * Features:
 * - Automatically shows What's New when app is updated
 * - Can manually trigger showing What's New for any version
 * - Only shows What's New once per version using Firebase or localStorage
 */
export default function useWhatsNew(): UseWhatsNewReturn {
  const { createOpenHandler } = useModal()
  const openWhatsNewModal = createOpenHandler(ModalId.whatsNew)
  const [currentVersion, setCurrentVersion] = createSignal<string | null>(null)
  const dismissedVersionsQuery = useWhatsNewDismissedVersions()
  // Access data reactively - don't destructure query result in SolidJS.
  // Guard with isPending so a consumer reading this during render doesn't suspend
  // the app-wide boundary while the (persist-rehydrated) query is idle-pending.
  const dismissedVersions = () =>
    dismissedVersionsQuery.isLoading || dismissedVersionsQuery.isPending
      ? []
      : (dismissedVersionsQuery.data ?? [])
  const saveDismissedVersions = useSaveWhatsNewDismissedVersions()

  // Get dismissed versions from API or localStorage fallback
  const getDismissedVersions = async () => {
    // Use API data if available
    const versions = dismissedVersions()
    if (versions.length > 0) {
      return versions
    }

    // Fall back to localStorage
    const savedVersions = localStorage.getItem(STORAGE_KEY)
    return savedVersions ? JSON.parse(savedVersions) : []
  }

  // Save dismissed version to API and localStorage
  const saveDismissedVersion = async (version: string) => {
    try {
      const currentVersions = await getDismissedVersions()
      if (currentVersions.includes(version)) return

      const newDismissedVersions = [...currentVersions, version]
      localStorage.setItem(STORAGE_KEY, JSON.stringify(newDismissedVersions))
      await saveDismissedVersions.mutateAsync(newDismissedVersions)
    } catch (error) {
      console.error("Error saving dismissed version:", error)
    }
  }

  // Check if we should show the modal for a specific version
  const shouldShowForVersion = async (version: string) => {
    const currentVersions = await getDismissedVersions()
    return !currentVersions.includes(version)
  }

  // Open What's New modal
  const openWhatsNew = async (version?: string, force: boolean = false) => {
    const versionToShow = version || getUpdateState().currentVersion

    // Always open if force=true, otherwise check if it has been dismissed
    if (force || (await shouldShowForVersion(versionToShow))) {
      setCurrentVersion(versionToShow)
      track("whats_new", { action: "view", entry: "nav" })
      openWhatsNewModal()

      // Mark this version as seen if not forced
      if (!force) {
        await saveDismissedVersion(versionToShow)
      }
    }
  }

  // Check on mount if we should show What's New
  createEffect(() => {
    const updateState = getUpdateState()
    if (!updateState.justUpdated) return

    // Modal-fatigue guard: with per-merge semantic-release bumps most deploys
    // are patches. Only auto-open for minor-or-larger updates; patch bumps
    // still update the About tab history and can be opened manually.
    if (
      !isMinorOrLargerUpdate(
        updateState.lastCheckedVersion ?? "",
        updateState.currentVersion
      )
    ) {
      return
    }

    // Wait a moment before showing What's New
    const timer = setTimeout(async () => {
      // Only show if user hasn't seen this version yet
      if (await shouldShowForVersion(updateState.currentVersion)) {
        setCurrentVersion(updateState.currentVersion)
        track("whats_new", { action: "view", entry: "auto" })
        openWhatsNewModal()
        await saveDismissedVersion(updateState.currentVersion)
      }
    }, 1500)

    onCleanup(() => clearTimeout(timer))
  })

  return {
    openWhatsNew,
    // Use getter to preserve reactivity - don't return currentVersion() directly
    get currentVersion() {
      return currentVersion()
    },
  }
}
