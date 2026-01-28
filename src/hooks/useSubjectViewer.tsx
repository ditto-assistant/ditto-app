import { Component, createEffect } from "solid-js"
import { createStore } from "solid-js/store"
import { toast } from "sonner-solid"
import { getSubjectById } from "@/api/kg"
import { ModalId, useModal } from "@/hooks/useModal"

/**
 * Module-level store for subject viewer state.
 * Follows the same decoupled pattern as useMemoryNodeViewer.tsx
 * (pendingMemory -> nodeData two-phase pattern).
 *
 * Flow:
 * 1. Consumer calls viewSubject() or viewSubjectById()
 * 2. pendingSubject is set in the store
 * 3. SubjectLinkHandler (in App.tsx) watches the store, atomically clears
 *    pendingSubject and sets activeSubject, then opens ModalId.memories
 * 4. On mobile: MemoriesDashboardContent watches activeSubject,
 *    switches to fullscreen mode, and triggers handleSearch(subject.name)
 * 5. On desktop: DesktopLayout intercepts the modal open, reads activeSubject,
 *    opens the sidebar in graph view, and triggers handleGraphSearch(subject.name)
 */
interface SubjectViewerStore {
  pendingSubject: { id: string; name: string } | null
  activeSubject: { id: string; name: string } | null
}

const [subjectViewerStore, setSubjectViewerStore] =
  createStore<SubjectViewerStore>({
    pendingSubject: null,
    activeSubject: null,
  })

// Export store accessors for SubjectLinkHandler and consumers
export const getPendingSubject = () => subjectViewerStore.pendingSubject
export const clearPendingSubject = () =>
  setSubjectViewerStore("pendingSubject", null)

/** Read the active subject (set by SubjectLinkHandler after clearing pending) */
export const getActiveSubject = () => subjectViewerStore.activeSubject
/** Clear the active subject after consuming it */
export const clearActiveSubject = () =>
  setSubjectViewerStore("activeSubject", null)

/**
 * Set a pending subject to be viewed. This triggers the SubjectLinkHandler
 * to open the memories dashboard modal.
 */
export const setPendingSubject = (subject: { id: string; name: string }) =>
  setSubjectViewerStore("pendingSubject", subject)

/**
 * Renderless component that bridges the subject viewer store to the modal system.
 * Must be rendered inside ModalProvider.
 * Watches the store for pending subjects, atomically promotes them to
 * activeSubject (preventing re-trigger), and opens the memories dashboard modal.
 *
 * This mirrors MemoryLinkHandler's pattern: atomically clear pending and set
 * active in one store update to avoid synchronous reactive cascades that
 * cause stack overflow (RangeError: Maximum call stack size exceeded).
 */
export const SubjectLinkHandler: Component = () => {
  const { createOpenHandler } = useModal()
  const openMemoriesDashboard = createOpenHandler(ModalId.memories)

  // Watch for pending subject: atomically clear it and set as active
  createEffect(() => {
    const pending = subjectViewerStore.pendingSubject
    if (pending) {
      // Atomically clear pending and promote to active in one store update.
      // This prevents the deep synchronous cascade that caused stack overflow:
      // setPendingSubject -> SubjectLinkHandler effect -> openModal ->
      // MemoriesDashboardContent mount -> effect reads pending -> clearPending
      // -> SubjectLinkHandler re-fires -> ... all in one call stack.
      setSubjectViewerStore({
        pendingSubject: null,
        activeSubject: pending,
      })
      openMemoriesDashboard()
    }
  })

  return null
}

/**
 * Hook for viewing subjects by opening the memories dashboard and searching
 * for the subject's memories. Supports two entry points:
 *
 * - viewSubject({id, name}): Direct call when subject data is already available
 *   (e.g., from tool result cards)
 * - viewSubjectById(subjectId): Fetches subject by ID first, then opens viewer
 *   (e.g., from ditto://subject/ markdown links)
 */
export function useSubjectViewer() {
  const [loadingIds, setLoadingIds] = createStore<Record<string, boolean>>({})
  const isLoading = (subjectId: string) => loadingIds[subjectId] ?? false

  /**
   * Open the memory dashboard for a subject when data is already available.
   * Used by tool result subject cards.
   */
  const viewSubject = (subject: { id: string; name: string }) => {
    setPendingSubject(subject)
  }

  /**
   * Fetch a subject by ID and then open the memory dashboard.
   * Used by ditto://subject/ markdown links where we only have the ID.
   */
  const viewSubjectById = async (subjectId: string) => {
    setLoadingIds(subjectId, true)
    try {
      const result = await getSubjectById({ subjectId })
      if ("err" in result) {
        toast.error(`Failed to load subject: ${result.err}`)
        return
      }
      const subject = result.ok
      setPendingSubject({ id: subject.id, name: subject.subjectText })
    } catch (error) {
      const errorMessage = `Failed to load subject: ${error}`
      console.error(errorMessage)
      toast.error(errorMessage)
    } finally {
      setLoadingIds(subjectId, false)
    }
  }

  return { viewSubject, viewSubjectById, isLoading }
}
