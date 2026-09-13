import { Loader2, Paperclip, Square, X } from "lucide-solid"
import { createMemo, createSignal, For, Show } from "solid-js"
import { toast } from "sonner-solid"
import {
  isRemoteControlTierError,
  placementLabel,
  REMOTE_CONTROL_TIER,
  type SessionControl,
} from "@/api/sessionControl"
import { inferenceHarnessLabel, type Session } from "@/api/sessions"
import { continueSessionInCloud } from "@/api/sessionControl"
import { uploadFile } from "@/api/userContent"
import { requestSettings, setSettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { usePlanTierName } from "@/hooks/usePlanTierName"
import {
  useInterruptSessionTurn,
  useSubmitSessionTurn,
} from "@/hooks/useSessionControl"
import { useThreads } from "@/hooks/useThreads"
import { msg, T, useT } from "@/i18n"

type PendingAttachment = {
  key: string
  file: File
}

export type RemoteControlComposerProps = {
  threadId: string
  session: Session | undefined
  control: SessionControl
}

/**
 * The thread input for a Router session that runs somewhere the app can drive.
 * Text plus attachments of any type become a *turn* delivered to the harness
 * (Claude Code / Codex) on a linked device or in a Ditto Code sandbox; the
 * harness records the conversation into this same thread via the gateway, so
 * nothing here writes chat messages.
 */
export default function RemoteControlComposer(
  props: RemoteControlComposerProps
) {
  const t = useT()
  const threads = useThreads()
  const [text, setText] = createSignal("")
  const [attachments, setAttachments] = createSignal<PendingAttachment[]>([])
  const [uploading, setUploading] = createSignal(false)
  const [tierLocked, setTierLocked] = createSignal(false)
  const [hostOffline, setHostOffline] = createSignal(false)
  const [continuing, setContinuing] = createSignal(false)
  const tierName = usePlanTierName(REMOTE_CONTROL_TIER)
  const submit = useSubmitSessionTurn(() => props.threadId)
  const interrupt = useInterruptSessionTurn(() => props.threadId)
  let fileInput: HTMLInputElement | undefined

  const harness = createMemo(
    () =>
      inferenceHarnessLabel(
        props.control.harness ?? props.session?.metadata?.inference?.harness
      ) || t(msg("harness"))
  )
  const isLocal = () => props.control.placement.kind === "local"
  const online = () => (isLocal() ? props.control.host?.online === true : true)
  const turnRunning = () =>
    props.control.lastTurn?.status === "running" ||
    props.control.lastTurn?.status === "delivered" ||
    submit.isPending
  const capsuleId = () =>
    props.session?.metadata?.inference?.teleport?.capsuleId
  const canSend = () =>
    !uploading() &&
    !submit.isPending &&
    (text().trim().length > 0 || attachments().length > 0)

  const addFiles = (files: Iterable<File>) => {
    const next = Array.from(files).map((file) => ({
      key: `${file.name}-${file.size}-${file.lastModified}-${Math.random()}`,
      file,
    }))
    if (next.length) setAttachments((prev) => [...prev, ...next])
  }
  const removeAttachment = (key: string) =>
    setAttachments((prev) => prev.filter((a) => a.key !== key))

  const uploadAll = async (): Promise<string[] | null> => {
    const pending = attachments()
    if (!pending.length) return []
    setUploading(true)
    try {
      const results = await Promise.all(
        pending.map((a) => uploadFile(a.file, "remote-control"))
      )
      const ids: string[] = []
      const failed: string[] = []
      results.forEach((r, i) => {
        if (r instanceof Error) failed.push(pending[i].file.name)
        else ids.push(r.fileID)
      })
      if (failed.length === pending.length) {
        toast.error(t(msg("Attachments failed to upload")))
        return null
      }
      if (failed.length)
        toast.warning(
          t(msg("Some attachments failed: {{names}}"), {
            names: failed.join(", "),
          })
        )
      return ids
    } finally {
      setUploading(false)
    }
  }

  const send = async () => {
    if (!canSend()) return
    setTierLocked(false)
    setHostOffline(false)
    const attachmentIds = await uploadAll()
    if (attachmentIds === null) return
    const body = text().trim()
    try {
      const res = await submit.mutateAsync({ text: body, attachmentIds })
      if (res.status === "host_offline") {
        setHostOffline(true)
        return
      }
      setText("")
      setAttachments([])
      threads.touchSession(props.threadId)
      if (res.status === "queued")
        toast.message(t(msg("Queued — it runs when the host is free")))
    } catch (error) {
      if (isRemoteControlTierError(error)) {
        setTierLocked(true)
        return
      }
      toast.error(
        error instanceof Error ? error.message : t(msg("Could not send turn"))
      )
    }
  }

  const stop = async () => {
    try {
      await interrupt.mutateAsync()
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t(msg("Could not interrupt"))
      )
    }
  }

  const continueInCloud = async () => {
    const capsule = capsuleId()
    if (!capsule) return
    setContinuing(true)
    try {
      const attachmentIds = await uploadAll()
      if (attachmentIds === null) return
      const res = await continueSessionInCloud(capsule, {
        prompt:
          text().trim() || t(msg("Continue where the local session left off.")),
        harness:
          props.control.harness ?? props.session?.metadata?.inference?.harness,
      })
      setText("")
      setAttachments([])
      setHostOffline(false)
      toast.success(t(msg("Continuing in the cloud")))
      if (res.threadId) threads.setActiveThreadId(res.threadId)
    } catch (error) {
      if (isRemoteControlTierError(error)) {
        setTierLocked(true)
        return
      }
      toast.error(
        error instanceof Error
          ? error.message
          : t(msg("Could not start the cloud session"))
      )
    } finally {
      setContinuing(false)
    }
  }

  const openUpgrade = () => {
    setSettingsSurfaceTab("usage")
    requestSettings()
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault()
      void send()
    }
  }
  const onDrop = (event: DragEvent) => {
    event.preventDefault()
    if (event.dataTransfer?.files?.length) addFiles(event.dataTransfer.files)
  }
  const onPaste = (event: ClipboardEvent) => {
    const files = event.clipboardData?.files
    if (files?.length) {
      event.preventDefault()
      addFiles(files)
    }
  }

  return (
    <div
      class="border-t border-border bg-background px-3 py-2"
      data-testid="remote-control-composer"
      onDragOver={(e) => e.preventDefault()}
      onDrop={onDrop}
    >
      <div
        class="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground"
        data-testid="remote-control-strip"
      >
        <span
          class="inline-block h-2 w-2 rounded-full"
          classList={{
            "bg-emerald-500": online(),
            "bg-zinc-400": !online(),
          }}
          aria-hidden="true"
        />
        <span class="font-medium text-foreground">
          <Show when={isLocal()} fallback={<T>Controlling Ditto Code</T>}>
            {t(msg("Controlling {{host}}"), {
              host: placementLabel(props.control),
            })}
          </Show>
        </span>
        <span aria-hidden="true">·</span>
        <span>{harness()}</span>
        <Show when={props.control.mode}>
          <span aria-hidden="true">·</span>
          <span>{props.control.mode === "headless" ? "headless" : "TUI"}</span>
        </Show>
        <span aria-hidden="true">·</span>
        <span>{online() ? t(msg("online")) : t(msg("offline"))}</span>
        <Show when={turnRunning()}>
          <span aria-hidden="true">·</span>
          <span class="inline-flex items-center gap-1">
            <Loader2 class="h-3 w-3 animate-spin" />
            <T>running</T>
          </span>
        </Show>
      </div>

      <Show when={tierLocked()}>
        <div
          class="mb-2 flex flex-wrap items-center gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm"
          data-testid="remote-control-tier-lock"
        >
          <span class="rounded-full bg-amber-500/20 px-2 py-0.5 text-xs font-semibold text-amber-700 dark:text-amber-300">
            {tierName()}
          </span>
          <span>
            {t(msg("Remote Control is part of the {{tier}} plan."), {
              tier: tierName(),
            })}
          </span>
          <button
            type="button"
            class="ml-auto text-sm font-medium underline"
            onClick={openUpgrade}
          >
            <T>Upgrade</T>
          </button>
        </div>
      </Show>

      <Show when={hostOffline() || (isLocal() && !online())}>
        <div
          class="mb-2 flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm"
          data-testid="remote-control-host-offline"
        >
          <span>
            {t(msg("{{host}} is offline."), {
              host: placementLabel(props.control),
            })}
          </span>
          <Show
            when={capsuleId()}
            fallback={
              <span class="text-muted-foreground">
                <T>
                  Teleport this session from the device first to continue it in
                  the cloud.
                </T>
              </span>
            }
          >
            <button
              type="button"
              class="ml-auto rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground disabled:opacity-50"
              disabled={continuing()}
              onClick={() => void continueInCloud()}
              data-testid="remote-control-continue-cloud"
            >
              <Show when={!continuing()} fallback={<T>Starting…</T>}>
                <T>Continue in the cloud</T>
              </Show>
            </button>
          </Show>
        </div>
      </Show>

      <Show when={attachments().length > 0}>
        <ul class="mb-2 flex flex-wrap gap-1.5" aria-label="Attachments">
          <For each={attachments()}>
            {(a) => (
              <li class="inline-flex max-w-full items-center gap-1 rounded-full border border-border bg-muted/40 px-2 py-0.5 text-xs">
                <span class="truncate">{a.file.name}</span>
                <button
                  type="button"
                  class="rounded-full p-0.5 hover:bg-muted"
                  aria-label={t(msg("Remove {{name}}"), { name: a.file.name })}
                  onClick={() => removeAttachment(a.key)}
                >
                  <X class="h-3 w-3" />
                </button>
              </li>
            )}
          </For>
        </ul>
      </Show>

      <div class="flex items-end gap-2">
        <input
          ref={(el) => {
            fileInput = el
          }}
          id="remote-control-file-input"
          type="file"
          multiple
          class="hidden"
          onChange={(e) => {
            if (e.currentTarget.files) addFiles(e.currentTarget.files)
            e.currentTarget.value = ""
          }}
        />
        <button
          type="button"
          class="rounded-md p-2 text-muted-foreground hover:bg-muted"
          aria-label={t(msg("Attach files"))}
          onClick={() => fileInput?.click()}
        >
          <Paperclip class="h-4 w-4" />
        </button>
        <textarea
          id="remote-control-input"
          class="max-h-40 min-h-[40px] flex-1 resize-none rounded-md border border-border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
          rows={1}
          placeholder={t(msg("Tell {{harness}} what to do next…"), {
            harness: harness(),
          })}
          value={text()}
          onInput={(e) => setText(e.currentTarget.value)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
        />
        <Show
          when={turnRunning() && !submit.isPending}
          fallback={
            <button
              type="button"
              class="rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
              disabled={!canSend()}
              onClick={() => void send()}
              data-testid="remote-control-send"
            >
              <Show
                when={!uploading() && !submit.isPending}
                fallback={<Loader2 class="h-4 w-4 animate-spin" />}
              >
                <T>Send</T>
              </Show>
            </button>
          }
        >
          <button
            type="button"
            class="inline-flex items-center gap-1 rounded-md border border-border px-3 py-2 text-sm font-medium hover:bg-muted disabled:opacity-50"
            disabled={interrupt.isPending}
            onClick={() => void stop()}
            data-testid="remote-control-interrupt"
          >
            <Square class="h-3.5 w-3.5" />
            <T>Interrupt</T>
          </button>
        </Show>
      </div>
    </div>
  )
}
