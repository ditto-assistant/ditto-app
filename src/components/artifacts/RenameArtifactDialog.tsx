import { Component, createEffect, createSignal, Show } from "solid-js"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { msg, T, useT } from "@/i18n"

export type RenameTarget = {
  kind: "file" | "folder" | "project"
  /** The current name shown/pre-filled in the input. */
  currentName: string
  /** Optional helper line under the title. */
  hint?: string
}

const titleFor = (kind: RenameTarget["kind"]) =>
  kind === "folder"
    ? msg("Rename folder")
    : kind === "project"
      ? msg("Rename project")
      : msg("Rename file")

/**
 * Controlled rename dialog. The parent owns the target and the mutation; this
 * component only collects a new name and calls onConfirm with a trimmed,
 * changed, non-empty value.
 */
export const RenameArtifactDialog: Component<{
  target: RenameTarget | null
  pending?: boolean
  onCancel: () => void
  onConfirm: (newName: string) => void
}> = (props) => {
  const t = useT()
  const [value, setValue] = createSignal("")

  // Re-seed the input each time a new target opens.
  createEffect(
    () => [props.target, props.target?.currentName] as const,
    ([target, name]) => {
      if (target && name !== undefined) setValue(name)
    }
  )

  const trimmed = () => value().trim()
  const canSubmit = () =>
    !props.pending &&
    trimmed().length > 0 &&
    trimmed() !== props.target?.currentName.trim()

  const submit = () => {
    if (!canSubmit()) return
    props.onConfirm(trimmed())
  }

  return (
    <Dialog
      open={props.target !== null}
      onOpenChange={(open) => {
        if (!open) props.onCancel()
      }}
    >
      <DialogContent class="max-w-sm">
        <DialogHeader>
          <DialogTitle>{t(titleFor(props.target?.kind ?? "file"))}</DialogTitle>
          <Show when={props.target?.hint}>
            <DialogDescription>{props.target?.hint}</DialogDescription>
          </Show>
        </DialogHeader>
        <Input
          value={value()}
          autofocus
          disabled={props.pending}
          aria-label={t(msg("New name"))}
          onInput={(e) => setValue(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault()
              submit()
            }
          }}
        />
        <DialogFooter class="flex gap-2">
          <Button
            variant="outline"
            disabled={props.pending}
            onClick={() => props.onCancel()}
          >
            <T>Cancel</T>
          </Button>
          <Button disabled={!canSubmit()} onClick={submit}>
            {props.pending ? <T>Renaming…</T> : <T>Rename</T>}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
