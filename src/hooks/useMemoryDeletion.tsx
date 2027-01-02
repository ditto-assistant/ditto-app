import { toast, type ToastId } from "@/lib/toast"
import {
  deleteConversation,
  DeleteConversationResponse,
} from "@/api/userContent"
import { notifyError } from "@/lib/errors"
import { isMessageGone } from "@/lib/goneMessage"
import { track } from "@/lib/analytics"
import { dispatchMemoryUpdated } from "@/lib/memoryEvents"
import {
  isUnsavedMessageId,
  loadPendingDeletesForAccount,
  requestPendingMessageDelete,
} from "@/lib/pendingMessageDeletes"
import { useAuth } from "@/hooks/useAuth"
import { msg, useT } from "@/i18n"
import { useConfirmationDialog } from "./useConfirmationDialog"

interface MemoryDeletionOptions {
  kgID?: string
  /** What the person pressed Delete on; only the wording depends on it. */
  kind?: "message" | "memory"
  /** The chat the message is shown in; left out for one opened on its own. */
  sessionID?: string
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
      toast.success(t(msg("Message deleted. It won't be saved.")))
      options.onSuccess?.(docId)
      return
    }
    track("memory_detail", { action: "delete" })
    const isMessage = options.kind === "message"
    const failedText = () =>
      isMessage
        ? t(msg("Failed to delete message"))
        : t(msg("Failed to delete memory"))
    let toastId: ToastId | undefined
    try {
      toastId = toast.loading(
        isMessage ? t(msg("Deleting message...")) : t(msg("Deleting memory..."))
      )

      // Single v4 API call handles Firestore, attachments, and KG cleanup
      const result = options.kgID
        ? await deleteConversation(docId, options.kgID)
        : await deleteConversation(docId)

      // Already deleted in another tab or on another device: that is what was
      // asked for, so it counts as done.
      const gone = await isMessageGone(result, docId, options)

      if (result instanceof Error && !gone) {
        // notifyError files a notice of its own; it can't replace this one.
        toast.dismiss(toastId)
        notifyError(result, t, {
          operation: failedText(),
          where: "Delete memory",
          transient: true,
        })
        if (options.onError) {
          options.onError(result)
        }
        return
      }

      // Check if deletion succeeded overall
      if (!(result instanceof Error) && !result.success) {
        toast.error(failedText(), { id: toastId })
        if (options.onError) {
          options.onError(result)
        }
        return
      }

      toast.success(
        isMessage ? t(msg("Message deleted")) : t(msg("Memory deleted")),
        { id: toastId }
      )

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
      toast.error(failedText(), { id: toastId })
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
    const isMessage = options.kind === "message"

    showConfirmationDialog({
      title: isMessage ? t(msg("Delete message?")) : t(msg("Delete memory?")),
      // A message and its reply are saved, and deleted, as one.
      content: isMessage
        ? t(
            msg(
              "The message and its reply will be permanently deleted from this chat and from your memories. This can't be undone."
            )
          )
        : t(
            msg(
              "This memory will be permanently deleted. This can't be undone."
            )
          ),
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
