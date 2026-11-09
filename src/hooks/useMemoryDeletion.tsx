import { toast, type ToastId } from "@/lib/toast"
import {
  deleteConversation,
  DeleteConversationResponse,
} from "@/api/userContent"
import { track } from "@/lib/analytics"
import { dispatchMemoryUpdated } from "@/lib/memoryEvents"
import {
  isUnsavedMessageId,
  loadPendingDeletesForAccount,
  requestPendingMessageDelete,
} from "@/lib/pendingMessageDeletes"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, useT, Var } from "@/i18n"
import { useConfirmationDialog } from "./useConfirmationDialog"
import type { JSX } from "@solidjs/web"

interface MemoryDeletionOptions {
  kgID?: string
  onSuccess?: (docId: string) => void
  onError?: (error: Error | DeleteConversationResponse) => void
}

interface MemoryDeletionResult {
  deleteMemory: (
    docId: string,
    options?: MemoryDeletionOptions
  ) => Promise<void>
  confirmMemoryDeletion: (
    docId: string,
    options?: MemoryDeletionOptions
  ) => void
}

export const createMemoryDeletion = (): MemoryDeletionResult => {
  const t = useT()
  const { showConfirmationDialog } = useConfirmationDialog()
  const { user } = useAuth()

  const deleteMemory = async (
    docId: string,
    options: MemoryDeletionOptions = {}
  ): Promise<void> => {
    if (!user()?.uid) return
    if (!docId) return
    // A message that is still saving has only a client id
    // (`sending-*`/`remote-*`/`pending-*`), which the delete endpoint does not
    // know. Hide it now, cancel its turn and delete its pair once it is saved
    // (ditto-app#4064).
    if (isUnsavedMessageId(docId)) {
      track("memory_detail", { action: "delete_while_saving" })
      loadPendingDeletesForAccount(user()?.uid ?? "")
      requestPendingMessageDelete(docId, { kgID: options.kgID })
      toast.success(t(msg("Message deleted. Its save was cancelled.")))
      options.onSuccess?.(docId)
      return
    }
    track("memory_detail", { action: "delete" })
    let toastId: ToastId | undefined
    try {
      toastId = toast.loading(t(msg("Deleting memory...")))

      // Single v4 API call handles Firestore, attachments, and KG cleanup
      const result = options.kgID
        ? await deleteConversation(docId, options.kgID)
        : await deleteConversation(docId)

      if (result instanceof Error) {
        toast.error(result.message, { id: toastId })
        if (options.onError) {
          options.onError(result)
        }
        return
      }

      // Check if deletion succeeded overall
      if (!result.success) {
        const errorMessage =
          result.message ||
          t(
            msg(
              "Failed to delete memory. The conversation may still be visible."
            )
          )
        toast.error(errorMessage, { id: toastId })
        if (options.onError) {
          options.onError(result)
        }
        return
      }

      // Build success message with cleanup details
      // Note: success=true means the deletion completed (even if firestoreDeleted=false,
      // which just means the Firestore doc was already gone). The backend returns
      // success=false only for real Firestore failures.
      const stats = result.cleanupStats
      let successMessage = t(msg("Memory deleted"))
      if (stats) {
        const details: string[] = []
        if (stats.firestoreDeleted) details.push(t(msg("conversation")))
        if (stats.kgPairDeleted) details.push(t(msg("memory index")))
        if (stats.subjectsOrphaned > 0)
          details.push(
            t(msg("{{count}} orphaned subjects"), {
              count: stats.subjectsOrphaned,
            })
          )
        if (stats.orphanPairsCleaned && stats.orphanPairsCleaned > 0)
          details.push(
            t(msg("{{count}} stale pairs cleaned"), {
              count: stats.orphanPairsCleaned,
            })
          )
        if (stats.orphanSubjectsCleaned && stats.orphanSubjectsCleaned > 0)
          details.push(
            t(msg("{{count}} stale subjects cleaned"), {
              count: stats.orphanSubjectsCleaned,
            })
          )

        if (details.length > 0) {
          successMessage += ` (${details.join(", ")})`
        }
      }
      toast.success(successMessage, { id: toastId })

      // Fire event to notify other parts of the app
      dispatchMemoryUpdated({
        memoryId: docId,
        action: "deleted",
        ...(options.kgID !== undefined ? { kgID: options.kgID } : {}),
      })

      if (options.onSuccess) {
        options.onSuccess(docId)
      }
    } catch (error) {
      console.error("Error deleting memory:", error)
      toast.error(t(msg("Failed to delete memory")), { id: toastId })
      if (options.onError) {
        options.onError(
          error instanceof Error ? error : new Error("Unknown error")
        )
      }
    }
  }

  const confirmMemoryDeletion = (
    docId: string,
    options: MemoryDeletionOptions = {}
  ): void => {
    if (!user()?.uid) return
    const title = t(msg("Delete Memory?"))
    const content = t(
      msg(
        "Are you sure you want to delete this memory? This will permanently remove it from your memory collection and clean up any orphaned subjects in your memory index. This action cannot be undone."
      )
    )

    showConfirmationDialog({
      title,
      // Rendered by the dialog provider, not here: this runs from a menu tap
      // with no reactive owner, where <T> throws in production builds.
      content: () =>
        (
          <div>
            <div>{content}</div>
            {docId && (
              <div
                style={{
                  "margin-top": "10px",
                  "font-size": "0.85rem",
                  opacity: 0.7,
                  padding: "6px 10px",
                  background: "rgba(0, 0, 0, 0.2)",
                  "border-radius": "4px",
                }}
              >
                <T>
                  Document ID: <Var>{docId}</Var>
                </T>
              </div>
            )}
          </div>
        ) as JSX.Element,
      confirmLabel: t(msg("Delete")),
      cancelLabel: t(msg("Cancel")),
      variant: "destructive",
      onConfirm: () => deleteMemory(docId, options),
    })
  }

  return {
    deleteMemory,
    confirmMemoryDeletion,
  }
}
