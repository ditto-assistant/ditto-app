import { createSignal, onCleanup, Show, untrack } from "solid-js"
import type { AgentArtifact } from "@/api/agentArtifacts"
import FileDeleteDialog from "@/components/files/FileDeleteDialog"
import { previewTitle } from "@/components/files/filePreviewChrome"
import {
  renamedFile,
  renameSelection,
  renameValue,
} from "@/components/files/fileRename"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import {
  useDeleteAgentArtifact,
  useRenameAgentArtifact,
} from "@/hooks/useAgentArtifacts"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { msg, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { clearFileDraft } from "@/lib/fileDrafts"
import { holdFocusWhileDropped } from "@/lib/restoreFocusIfDropped"

type FileRowDialogProps = {
  file: AgentArtifact
  /** The row's menu button, which asked for the dialog. */
  trigger: () => HTMLElement | undefined
  onClose: () => void
}

/** Renames a file from its row. Mount it to open it. */
export function FileRenameDialog(props: FileRowDialogProps) {
  const t = useT()
  const graph = useActiveGraphState()
  // Freeze the file, Space and revision the person saw when asking.
  const { file, kg } = untrack(() => ({
    file: { ...props.file },
    kg: graph().kgID,
  }))
  const initial = renameValue(file)
  const [name, setName] = createSignal(initial)
  const [error, setError] = createSignal("")
  const [busy, setBusy] = createSignal(false)
  let input: HTMLInputElement | undefined
  let disposed = false
  onCleanup(() => {
    disposed = true
  })
  const rename = useRenameAgentArtifact({
    onFailure: (message) => {
      if (!disposed) setError(message)
    },
  })

  const submit = async (): Promise<void> => {
    if (busy() || !name().trim()) return
    const renamed = renamedFile(file, name())
    if (!renamed) {
      props.onClose()
      return
    }
    setError("")
    setBusy(true)
    try {
      await rename.mutate({
        agentId: file.agentId,
        artifactId: file.id,
        kg,
        ...renamed,
        baseRevision: file.revision,
      })
    } catch {
      // The mutation reports the failure. Keep the typed name to try again.
      if (!disposed) setBusy(false)
      return
    }
    track("files", { action: "rename", entry: "file_row_menu" })
    if (!disposed) props.onClose()
  }

  return (
    <Dialog
      open
      returnFocusTo={props.trigger}
      onOpenChange={(open) => {
        if (!open && !busy()) props.onClose()
      }}
    >
      <DialogContent
        class="max-w-md"
        onOpenAutoFocus={(event) => {
          if (!input) return
          event.preventDefault()
          input.focus()
          input.setSelectionRange(...renameSelection(initial))
        }}
      >
        <DialogHeader>
          <DialogTitle>{t(msg("Rename file"))}</DialogTitle>
        </DialogHeader>
        <form
          class="grid min-w-0 gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            void submit()
          }}
        >
          <label class="grid min-w-0 gap-1.5 text-sm font-medium">
            {t(msg("File name"))}
            <Input
              ref={(element: HTMLInputElement) => {
                input = element
              }}
              value={name()}
              // Disabling the field would drop focus while it saves.
              readonly={busy()}
              onInput={(event) => {
                setName(event.currentTarget.value)
                setError("")
              }}
            />
          </label>
          <Show when={error()}>
            <p role="alert" class="text-sm text-destructive">
              {error()}
            </p>
          </Show>
          <DialogFooter>
            <Button
              variant="outline"
              type="button"
              disabled={busy()}
              onClick={props.onClose}
            >
              {t(msg("Cancel"))}
            </Button>
            <Button type="submit" disabled={busy() || !name().trim()}>
              {busy() ? t(msg("Saving…")) : t(msg("Rename"))}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/**
 * Where focus goes once the row is deleted: the menu of the next row, or of
 * the previous one, or the open Library tab once the list is empty.
 */
function focusAfterDelete(
  trigger: HTMLElement | undefined
): () => HTMLElement | null {
  const row = trigger?.closest("[data-layout-key]")
  const neighbor = [row?.nextElementSibling, row?.previousElementSibling].find(
    (sibling) => sibling?.querySelector(".file-row-menu")
  )
  const key = neighbor?.getAttribute("data-layout-key")
  return () =>
    (key &&
      document.querySelector<HTMLElement>(
        `[data-layout-key="${CSS.escape(key)}"] .file-row-menu`
      )) ||
    document.querySelector<HTMLElement>(
      '.library-tabs [role="tab"][aria-selected="true"]'
    )
}

/** Confirms and deletes a file from its row. Mount it to open it. */
export function FileRowDeleteDialog(props: FileRowDialogProps) {
  const t = useT()
  const graph = useActiveGraphState()
  const { user } = useAuth()
  const { file, kg, uid } = untrack(() => ({
    file: { ...props.file },
    kg: graph().kgID,
    uid: user()?.uid,
  }))
  const [error, setError] = createSignal("")
  const [busy, setBusy] = createSignal(false)
  // The row leaves the list at once and takes this dialog with it, so a later
  // failure is a toast, next to the row that comes back.
  const remove = useDeleteAgentArtifact()

  const confirm = async (): Promise<void> => {
    if (busy()) return
    if (
      !uid ||
      user()?.uid !== uid ||
      graph().kgID !== kg ||
      !graph().canWrite
    ) {
      setError(
        t(
          msg(
            "Check your Space access and reopen this file before deleting it."
          )
        )
      )
      return
    }
    setBusy(true)
    const target = focusAfterDelete(props.trigger())
    const removed = remove.mutate({
      agentId: file.agentId,
      artifactId: file.id,
      kg,
      ...(kg ? { retention: { uid, revision: file.revision } } : {}),
    })
    holdFocusWhileDropped(target)
    props.onClose()
    try {
      await removed
    } catch {
      return
    }
    clearFileDraft({
      uid,
      kgID: kg,
      agentId: file.agentId,
      artifactId: file.id,
    })
    track("files", { action: "delete", entry: "file_row_menu" })
  }

  return (
    <FileDeleteDialog
      name={previewTitle(file)}
      inSpace={!!kg}
      pending={busy()}
      error={error()}
      onConfirm={() => void confirm()}
      onClose={props.onClose}
      returnFocusTo={props.trigger}
    />
  )
}
