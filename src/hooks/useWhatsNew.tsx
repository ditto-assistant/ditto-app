import { useState, useEffect, useCallback } from "react"
import { getUpdateState } from "@/lib/updateService"
import { useModal } from "./useModal"
import { useAuth } from "./useAuth"
import {
  useWhatsNewDismissedVersions,
  useSaveWhatsNewDismissedVersions,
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
  const openWhatsNewModal = createOpenHandler("whatsNew")
  const [currentVersion, setCurrentVersion] = useState<string | null>(null)
  const { user } = useAuth()
  const { data: dismissedVersions = [] } = useWhatsNewDismissedVersions(
    user?.uid
  )
  const saveDismissedVersions = useSaveWhatsNewDismissedVersions()

  // Get dismissed versions from API or localStorage fallback
  const getDismissedVersions = useCallback(async () => {
    // Use API data if available
    if (dismissedVersions.length > 0) {
      return dismissedVersions
    }

    // Fall back to localStorage
    const savedVersions = localStorage.getItem(STORAGE_KEY)
    return savedVersions ? JSON.parse(savedVersions) : []
  }, [dismissedVersions])

  // Save dismissed version to API and localStorage
  const saveDismissedVersion = useCallback(
    async (version: string) => {
      try {
        const currentVersions = await getDismissedVersions()
        if (currentVersions.includes(version)) return

        const newDismissedVersions = [...currentVersions, version]

        // Save to localStorage first as a fallback
        localStorage.setItem(STORAGE_KEY, JSON.stringify(newDismissedVersions))

        // Save to API if user is authenticated
        if (user?.uid) {
          try {
            await saveDismissedVersions.mutateAsync(newDismissedVersions)
          } catch (error) {
            console.error("Error saving dismissed version to API:", error)
            // Continue - localStorage already saved
          }
        }
      } catch (error) {
        console.error("Error saving dismissed version:", error)
      }
    },
    [getDismissedVersions, user?.uid, saveDismissedVersions]
  )

  // Check if we should show the modal for a specific version
  const shouldShowForVersion = useCallback(
    async (version: string) => {
      const currentVersions = await getDismissedVersions()
      return !currentVersions.includes(version)
    },
    [getDismissedVersions]
  )

  // Open What's New modal
  const openWhatsNew = useCallback(
    async (version?: string, force: boolean = false) => {
      const versionToShow = version || getUpdateState().currentVersion

      // Always open if force=true, otherwise check if it has been dismissed
      if (force || (await shouldShowForVersion(versionToShow))) {
        setCurrentVersion(versionToShow)
        openWhatsNewModal()

        // Mark this version as seen if not forced
        if (!force) {
          await saveDismissedVersion(versionToShow)
        }
      }
    },
    [openWhatsNewModal, shouldShowForVersion, saveDismissedVersion]
  )

  // Check on mount if we should show What's New
  useEffect(() => {
    const checkForUpdate = async () => {
      const updateState = getUpdateState()

      if (updateState.justUpdated) {
        // Wait a moment before showing What's New
        setTimeout(async () => {
          // Only show if user hasn't seen this version yet
          if (await shouldShowForVersion(updateState.currentVersion)) {
            setCurrentVersion(updateState.currentVersion)
            openWhatsNewModal()
            await saveDismissedVersion(updateState.currentVersion)
          }
        }, 1500)
      }
    }

    checkForUpdate()
  }, [openWhatsNewModal, shouldShowForVersion, saveDismissedVersion])

  return {
    openWhatsNew,
    currentVersion,
  }
}
