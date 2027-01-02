import { useQueryClient } from "@tanstack/solid-query"
import {
  createEffect,
  createSignal,
  For,
  onCleanup,
  onSettled,
  Show,
  untrack,
} from "solid-js"
import {
  changeRetainedFile,
  type FileVersion,
  listRetainedFiles,
  type RetainedFile,
} from "@/api/spaceRetention"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, useT } from "@/i18n"
import { formatTimestamp } from "@/lib/time"
import { toast } from "@/lib/toast"
import { hasErrorStatus } from "@/types/errors"

export default function SpaceRecovery(props: {
  file?: FileVersion & { path: string }
  onClose: () => void
}) {
  const t = useT()
  const { user } = useAuth()
  const active = useActiveGraphState()
  const client = useQueryClient()
  const scope = untrack(() => ({ kg: active().kgID, uid: user()?.uid ?? "" }))
  const file = untrack(() =>
    props.file
      ? {
          id: props.file.id,
          agentId: props.file.agentId,
          revision: props.file.revision,
          path: props.file.path,
        }
      : undefined
  )
  const [items, setItems] = createSignal<RetainedFile[]>([])
  const [more, setMore] = createSignal(false)
  const [admin, setAdmin] = createSignal(false)
  const [loading, setLoading] = createSignal(false)
  const [saving, setSaving] = createSignal(false)
  const [failure, setFailure] = createSignal("")
  const [confirm, setConfirm] = createSignal<{
    row: RetainedFile
    action: "purge" | "restore"
  }>()
  let disposed = false
  let offset = 0
  onCleanup(() => {
    disposed = true
  })
  const current = () =>
    !disposed &&
    !!scope.kg &&
    !!scope.uid &&
    active().ready &&
    active().canWrite &&
    active().kgID === scope.kg &&
    user()?.uid === scope.uid &&
    (!file || file.id === props.file?.id)
  createEffect(current, (valid) => {
    if (!valid) {
      setConfirm(undefined)
      props.onClose()
    }
  })
  const canPurge = () => !file && admin() && active().canAdminister === true
  async function load(reset: boolean) {
    if (!current() || loading() || saving()) return
    setLoading(true)
    setFailure("")
    try {
      const result = await listRetainedFiles(scope, file, reset ? 0 : offset)
      if (!current()) return
      if (
        file &&
        result.items.some(
          (item) => item.id !== file.id || item.agentId !== file.agentId
        )
      )
        throw new Error("Unexpected file")
      offset = (reset ? 0 : offset) + result.items.length
      const next = new Map<string, RetainedFile>()
      for (const item of [...(reset ? [] : items()), ...result.items])
        next.set(item.id + "-" + item.revision, item)
      setItems(Array.from(next.values()))
      setMore(result.hasMore && result.items.length > 0)
      setAdmin(result.canPurge)
    } catch {
      if (current())
        setFailure(
          t(msg("Could not load files. Check your access and try again."))
        )
    } finally {
      if (!disposed) setLoading(false)
    }
  }
  onSettled(() => {
    void load(true)
  })
  async function apply() {
    const choice = confirm()
    if (
      !current() ||
      !choice ||
      saving() ||
      loading() ||
      (choice.action === "purge" && !canPurge())
    )
      return
    setSaving(true)
    setFailure("")
    try {
      await changeRetainedFile(
        scope,
        file ?? choice.row,
        choice.action,
        file ? choice.row.revision : undefined
      )
      if (user()?.uid !== scope.uid) return
      void client.invalidateQueries({ queryKey: ["agent-artifacts"] })
      void client.invalidateQueries({
        queryKey: ["agent-artifact", choice.row.agentId, choice.row.id],
      })
      if (!current()) return
      toast.success(
        choice.action === "purge"
          ? t(msg("Permanently deleted"))
          : t(msg("File restored"))
      )
      setConfirm(undefined)
      if (file) {
        props.onClose()
        return
      }
      setSaving(false)
      setItems([])
      await load(true)
    } catch (e) {
      if (current()) {
        setConfirm(undefined)
        setFailure(
          hasErrorStatus(e, 409)
            ? t(
                msg(
                  "The file changed or a file already uses that path. Refresh the Library and try again."
                )
              )
            : t(
                msg(
                  "Could not confirm this change. Refresh before trying again."
                )
              )
        )
      }
    } finally {
      if (!disposed) {
        setSaving(false)
        setConfirm(undefined)
      }
    }
  }
  return (
    <Dialog
      open={current()}
      onOpenChange={(open) => {
        if (!open && !saving()) props.onClose()
      }}
    >
      <DialogContent class="max-h-[90dvh] overflow-y-auto overscroll-contain sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {file ? t(msg("Version history")) : t(msg("Space Trash"))}
          </DialogTitle>
          <DialogDescription class="[overflow-wrap:anywhere]">
            {active().label} ·{" "}
            {file
              ? file.path + " · v" + file.revision
              : t(msg("Deleted files are kept for 30 days."))}
          </DialogDescription>
        </DialogHeader>
        <Show when={failure()}>
          <p role="alert" class="text-destructive">
            {failure()}
          </p>
          <Button
            class="justify-self-start"
            variant="outline"
            onClick={() => void load(true)}
          >
            <T>Refresh</T>
          </Button>
        </Show>
        <Show
          when={confirm()}
          keyed
          fallback={
            <>
              <Show when={!failure() && !loading() && !items().length}>
                <p role="status">
                  {file
                    ? t(msg("No earlier versions from the last 30 days."))
                    : t(msg("Trash is empty."))}
                </p>
              </Show>
              <ul class="min-w-0 divide-y">
                <For each={items()}>
                  {(row) => (
                    <li class="flex flex-wrap items-center gap-3 py-3">
                      <div class="min-w-0 flex-1 basis-48 text-sm [overflow-wrap:anywhere]">
                        <p class="font-medium">
                          {row.path} · v{row.revision}
                        </p>
                        <p>{formatTimestamp(row.updatedAt)}</p>
                        <p class="text-muted-foreground">
                          {t(msg("Expires {{date}}"), {
                            date: formatTimestamp(row.expiresAt),
                          })}
                        </p>
                      </div>
                      <div class="flex flex-wrap gap-2">
                        <Button
                          disabled={loading() || !!failure()}
                          variant="outline"
                          onClick={() => setConfirm({ row, action: "restore" })}
                        >
                          <T>Restore</T>
                        </Button>
                        <Show when={canPurge()}>
                          <Button
                            disabled={loading() || !!failure()}
                            variant="destructive"
                            onClick={() => setConfirm({ row, action: "purge" })}
                          >
                            <T>Delete forever</T>
                          </Button>
                        </Show>
                      </div>
                    </li>
                  )}
                </For>
              </ul>
              <Show when={loading()}>
                <p role="status">
                  <T>Loading…</T>
                </p>
              </Show>
              <Show when={more() && !loading() && !failure()}>
                <Button
                  class="justify-self-start"
                  variant="outline"
                  onClick={() => void load(false)}
                >
                  <T>Load more</T>
                </Button>
              </Show>
            </>
          }
        >
          {(choice) => (
            <>
              <strong class="[overflow-wrap:anywhere]">
                {choice.row.path} · v{choice.row.revision}
              </strong>
              <p>
                {choice.action === "purge"
                  ? t(
                      msg(
                        "Permanently delete this file and its versions for everyone? This cannot be undone."
                      )
                    )
                  : file
                    ? t(
                        msg(
                          "Make this version current for everyone in the Space?"
                        )
                      )
                    : t(
                        msg(
                          "Restore this file to its original folder in this Space?"
                        )
                      )}
              </p>
              <DialogFooter>
                <Button
                  variant="outline"
                  disabled={saving()}
                  onClick={() => setConfirm(undefined)}
                >
                  <T>Cancel</T>
                </Button>
                <Button
                  disabled={saving()}
                  variant={
                    choice.action === "purge" ? "destructive" : "default"
                  }
                  onClick={() => void apply()}
                >
                  {saving()
                    ? t(msg("Saving…"))
                    : choice.action === "purge"
                      ? t(msg("Permanently delete"))
                      : t(msg("Confirm restore"))}
                </Button>
              </DialogFooter>
            </>
          )}
        </Show>
      </DialogContent>
    </Dialog>
  )
}
