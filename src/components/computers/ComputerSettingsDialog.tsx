import { CheckCircle2, Laptop, ShieldAlert, Trash2 } from "lucide-solid"
import { createEffect, createSignal, For, Show } from "solid-js"
import type { Computer } from "@/api/computers"
import {
  computerPresenceMeta,
  formatComputerTimestamp,
  keyAlgorithmLabel,
  shortKeyFingerprint,
} from "@/components/computers/computerStatus"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import {
  useRevokeLocalComputer,
  useUpdateLocalComputer,
} from "@/hooks/useComputers"
import { msg, T, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"
import { toast } from "@/lib/toast"

export interface ComputerSettingsDialogProps {
  /** Selected local computer (or undefined when closed). */
  computer: Computer | undefined
  open: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * Per-computer settings sheet opened from the phone/web computer picker
 * (DITTO-3256): rename, enable/disable, read-only macOS permission summary,
 * device-key identity, and online/offline revoke. Reuses P0 `/api/v5/hosts`
 * mutation endpoints.
 */
export function ComputerSettingsDialog(props: ComputerSettingsDialogProps) {
  const t = useT()
  const confirm = useConfirmationDialog()
  const updateMutation = useUpdateLocalComputer()
  const revokeMutation = useRevokeLocalComputer()

  // Store only primitive draft text (never a live query proxy).
  const [nameDraft, setNameDraft] = createSignal("")
  const [seededHostId, setSeededHostId] = createSignal<string | null>(null)

  createEffect(
    () => ({
      open: props.open,
      hostId: props.computer?.hostId ?? null,
      displayName: props.computer?.displayName ?? props.computer?.name ?? "",
    }),
    ({ open, hostId, displayName }) => {
      if (!open) {
        setSeededHostId(null)
        return
      }
      if (hostId && seededHostId() !== hostId) {
        setSeededHostId(hostId)
        setNameDraft(displayName)
      }
    }
  )

  const busy = () => updateMutation.isPending || revokeMutation.isPending

  const currentName = () =>
    props.computer?.displayName || props.computer?.name || ""

  const canSaveName = () => {
    const trimmed = nameDraft().trim()
    return (
      !busy() &&
      !!props.computer?.hostId &&
      trimmed.length > 0 &&
      trimmed !== currentName()
    )
  }

  const handleRename = async (event: Event) => {
    event.preventDefault()
    const hostId = props.computer?.hostId
    const nextName = nameDraft().trim()
    if (!hostId || !nextName || nextName === currentName() || busy()) return
    try {
      await updateMutation.mutate({ hostId, displayName: nextName })
      toast.success(t(msg("Computer renamed.")))
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't rename this computer")),
        where: "Computers › Settings",
      })
    }
  }

  const handleToggleEnabled = async (nextEnabled: boolean) => {
    const hostId = props.computer?.hostId
    if (!hostId || busy()) return
    try {
      await updateMutation.mutate({
        hostId,
        computerEnabled: nextEnabled,
      })
      toast.success(
        nextEnabled ? t(msg("Computer enabled.")) : t(msg("Computer paused."))
      )
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't update computer settings")),
        where: "Computers › Settings",
      })
    }
  }

  const handleRevoke = async () => {
    const comp = props.computer
    if (!comp?.hostId || busy()) return
    const hostId = comp.hostId
    const label = comp.displayName || comp.name
    const ok = await confirm.requestConfirmation({
      title: t(msg("Revoke {{name}}?"), { name: label }),
      content: (
        <T>
          This computer is disconnected immediately if online, refused if
          offline, and its device key is permanently invalidated. You will need
          to enroll it again from Ditto Desktop to reconnect.
        </T>
      ),
      confirmLabel: t(msg("Revoke computer")),
      variant: "destructive",
    })
    if (!ok) return
    try {
      await revokeMutation.mutate({
        hostId,
        reason: "Revoked from computer picker",
      })
      toast.success(t(msg("Computer revoked.")))
      props.onOpenChange(false)
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't revoke this computer")),
        where: "Computers › Settings",
      })
    }
  }

  return (
    <Dialog
      open={props.open && !!props.computer}
      onOpenChange={props.onOpenChange}
    >
      <DialogContent
        class="z-[100] mx-auto sm:max-w-md"
        data-testid="computer-settings-dialog"
      >
        <Show when={props.computer}>
          {(computer) => {
            const meta = () => computerPresenceMeta(computer(), t)
            const perms = () => computer().capabilities.permissions
            const apps = () => computer().capabilities.apps ?? []
            const harnesses = () => computer().capabilities.harnesses ?? []

            return (
              <>
                <DialogHeader>
                  <DialogTitle class="flex items-center gap-2">
                    <Laptop size={18} class="shrink-0 text-muted-foreground" />
                    <span class="truncate">{currentName()}</span>
                  </DialogTitle>
                  <DialogDescription class="flex items-center gap-2">
                    <span
                      class="computer-picker__dot"
                      data-tone={meta().tone}
                      aria-hidden="true"
                    />
                    <span>{meta().label}</span>
                  </DialogDescription>
                </DialogHeader>

                <div class="grid gap-5">
                  <form class="grid gap-2" onSubmit={handleRename}>
                    <label
                      for="computer-settings-name"
                      class="text-xs font-medium text-muted-foreground"
                    >
                      <T>Display name</T>
                    </label>
                    <div class="flex items-center gap-2">
                      <Input
                        id="computer-settings-name"
                        value={nameDraft()}
                        onInput={(e) => setNameDraft(e.currentTarget.value)}
                        maxlength={80}
                        placeholder={t(msg("Computer name"))}
                        disabled={busy()}
                      />
                      <Button type="submit" size="sm" disabled={!canSaveName()}>
                        <T>Save</T>
                      </Button>
                    </div>
                  </form>

                  <div class="flex items-center justify-between gap-4 rounded-xl border border-border/70 bg-muted/30 px-3.5 py-3">
                    <div class="grid gap-0.5">
                      <span class="text-sm font-medium text-foreground">
                        <T>Allow Ditto on this Mac</T>
                      </span>
                      <span class="text-xs text-muted-foreground">
                        <T>
                          Pause access without unpairing or losing this Mac’s
                          identity.
                        </T>
                      </span>
                    </div>
                    <Switch
                      checked={computer().enabled}
                      onChange={handleToggleEnabled}
                      disabled={busy()}
                      aria-label={t(msg("Allow Ditto on this Mac"))}
                    />
                  </div>

                  <div class="grid gap-2">
                    <span class="text-xs font-medium text-muted-foreground">
                      <T>macOS permissions</T>
                    </span>
                    <div class="grid gap-1.5 rounded-xl border border-border/70 px-3.5 py-2.5 text-xs">
                      <div class="flex items-center justify-between gap-2">
                        <span class="text-foreground">
                          <T>Screen Recording</T>
                        </span>
                        <span class="inline-flex items-center gap-1 font-medium">
                          <Show
                            when={perms()?.screenRecording}
                            fallback={
                              <>
                                <ShieldAlert
                                  size={13}
                                  class="text-amber-500"
                                  aria-hidden="true"
                                />
                                <span class="text-muted-foreground">
                                  {perms() ? t(msg("Off")) : t(msg("Unknown"))}
                                </span>
                              </>
                            }
                          >
                            <CheckCircle2
                              size={13}
                              class="text-emerald-500"
                              aria-hidden="true"
                            />
                            <span class="text-foreground">
                              <T>Granted</T>
                            </span>
                          </Show>
                        </span>
                      </div>
                      <div class="flex items-center justify-between gap-2">
                        <span class="text-foreground">
                          <T>Accessibility</T>
                        </span>
                        <span class="inline-flex items-center gap-1 font-medium">
                          <Show
                            when={perms()?.accessibility}
                            fallback={
                              <>
                                <ShieldAlert
                                  size={13}
                                  class="text-amber-500"
                                  aria-hidden="true"
                                />
                                <span class="text-muted-foreground">
                                  {perms() ? t(msg("Off")) : t(msg("Unknown"))}
                                </span>
                              </>
                            }
                          >
                            <CheckCircle2
                              size={13}
                              class="text-emerald-500"
                              aria-hidden="true"
                            />
                            <span class="text-foreground">
                              <T>Granted</T>
                            </span>
                          </Show>
                        </span>
                      </div>
                      <p class="mt-1 text-[11px] text-muted-foreground">
                        <T>
                          Permissions are granted directly in System Settings on
                          this Mac.
                        </T>
                      </p>
                    </div>
                  </div>

                  <Show when={apps().length > 0 || harnesses().length > 0}>
                    <div class="grid gap-1.5">
                      <span class="text-xs font-medium text-muted-foreground">
                        <T>Available on this Mac</T>
                      </span>
                      <div class="flex flex-wrap gap-1.5">
                        <For each={[...apps(), ...harnesses()]}>
                          {(item) => (
                            <span class="rounded-md border border-border/70 bg-muted/40 px-2 py-0.5 text-[11px] text-foreground">
                              {item}
                            </span>
                          )}
                        </For>
                      </div>
                    </div>
                  </Show>

                  <dl class="grid gap-1 text-xs text-muted-foreground">
                    <Show when={computer().keyAlg || computer().keyFingerprint}>
                      <div class="flex items-center justify-between gap-2">
                        <dt>
                          <T>Device key</T>
                        </dt>
                        <dd class="font-mono text-[11px] text-foreground/85">
                          {keyAlgorithmLabel(computer().keyAlg, t)}
                          <Show when={computer().keyFingerprint}>
                            {" · "}
                            {shortKeyFingerprint(computer().keyFingerprint)}
                          </Show>
                        </dd>
                      </div>
                    </Show>
                    <Show when={computer().lastSeenAt}>
                      <div class="flex items-center justify-between gap-2">
                        <dt>
                          <T>Last seen</T>
                        </dt>
                        <dd>
                          {formatComputerTimestamp(computer().lastSeenAt)}
                        </dd>
                      </div>
                    </Show>
                    <Show when={computer().enrolledAt}>
                      <div class="flex items-center justify-between gap-2">
                        <dt>
                          <T>Enrolled</T>
                        </dt>
                        <dd>
                          {formatComputerTimestamp(computer().enrolledAt)}
                        </dd>
                      </div>
                    </Show>
                  </dl>

                  <div class="flex items-center justify-between gap-2 border-t border-border/70 pt-3">
                    <Button
                      type="button"
                      variant="destructive"
                      size="sm"
                      disabled={busy()}
                      onClick={handleRevoke}
                      data-testid="computer-settings-revoke"
                    >
                      <Trash2 size={14} />
                      <T>Revoke computer</T>
                    </Button>
                  </div>
                </div>
              </>
            )
          }}
        </Show>
      </DialogContent>
    </Dialog>
  )
}
