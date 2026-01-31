import { JSX } from "solid-js"
import { toast } from "sonner-solid"
import {
  DeleteConversationResponse,
  deleteConversation,
} from "@/api/userContent"
import { trackAction } from "@/lib/analytics"
import { dispatchMemoryUpdated } from "@/lib/memoryEvents"
import { useAuth } from "./useAuth"
import { useConfirmationDialog } from "./useConfirmationDialog"

interface MemoryDeletionOptions {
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
  const { showConfirmationDialog } = useConfirmationDialog()
  const { user } = useAuth()

  const deleteMemory = async (
    docId: string,
    options: MemoryDeletionOptions = {}
  ): Promise<void> => {
    if (!user()?.uid) return
    if (!docId) return
    trackAction("delete_memory")
    try {
      const toastId = toast.loading("Deleting memory...")

      // Single v4 API call handles Firestore, attachments, and KG cleanup
      const result = await deleteConversation(docId)

      if (!(result instanceof Error) && result.success) {
        // Build success message with cleanup details
        let successMessage = "Memory deleted"
        const stats = result.cleanupStats
        if (stats) {
          const details: string[] = []
          if (stats.firestoreDeleted) details.push("conversation")
          if (stats.kgPairDeleted) details.push("knowledge graph")
          if (stats.subjectsOrphaned > 0)
            details.push(`${stats.subjectsOrphaned} orphaned subjects`)

          if (details.length > 0) {
            successMessage += ` (${details.join(", ")})`
          }
        }

        toast.success(successMessage, { id: toastId })

        // Fire event to notify other parts of the app
        dispatchMemoryUpdated({ memoryId: docId, action: "deleted" })

        if (options.onSuccess) {
          options.onSuccess(docId)
        }
      } else {
        const errorMessage =
          result instanceof Error ? result.message : "Failed to delete memory"
        toast.error(errorMessage, { id: toastId })
        if (options.onError) {
          options.onError(result)
        }
      }
    } catch (error) {
      console.error("Error deleting memory:", error)
      toast.error("Failed to delete memory")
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
    const title = "Delete Memory?"
    const content =
      "Are you sure you want to delete this memory? This will permanently remove it from your memory collection and clean up any orphaned subjects in your knowledge graph. This action cannot be undone."

    showConfirmationDialog({
      title,
      content: (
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
              Document ID: {docId}
            </div>
          )}
        </div>
      ) as JSX.Element,
      confirmLabel: "Delete",
      cancelLabel: "Cancel",
      variant: "destructive",
      analyticsId: "delete_message",
      onConfirm: () => deleteMemory(docId, options),
    })
  }

  return {
    deleteMemory,
    confirmMemoryDeletion,
  }
}
