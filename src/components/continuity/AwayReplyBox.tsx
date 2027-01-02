import { removesListItem } from "@/lib/doubleClick"
import { ArrowUp, Loader2, X } from "lucide-solid"
import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import type { JSX } from "@solidjs/web"
import { composerAgentActionColors } from "@/components/composer/composerShape"
import { resolvePixelLookForThread } from "@/components/live/livePixelLook"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAutoResizeTextarea } from "@/hooks/useAutoResizeTextarea"
import { useThreads } from "@/hooks/useThreads"
import { msg, useT } from "@/i18n"
import { busyControlAttrs } from "@/lib/busyControlAttrs"
import { connectorPastedFileName } from "@/lib/connectorChat"
import { cn } from "@/lib/utils"

/** Images on the clipboard: a screenshot, or one copied from a page. */
function clipboardImages(data: DataTransfer | null): File[] {
  const direct = [...(data?.files ?? [])]
  const files =
    direct.length > 0
      ? direct
      : [...(data?.items ?? [])].flatMap((item) => item.getAsFile() ?? [])
  return files
    .filter((file) => file.type.startsWith("image/"))
    .map(
      (file) =>
        new File([file], connectorPastedFileName(file), { type: file.type })
    )
}

function PastedImage(props: {
  file: File
  busy: boolean
  onRemove: () => void
}) {
  const t = useT()
  const [src, setSrc] = createSignal<string>()
  createEffect(
    () => props.file,
    (file) => {
      const url = URL.createObjectURL(file)
      setSrc(url)
      return () => URL.revokeObjectURL(url)
    }
  )
  return (
    <li class="relative m-0! size-[72px] shrink-0 p-0!">
      <Show when={src()}>
        {(url) => (
          <img
            src={url()}
            alt={props.file.name}
            class="not-prose m-0! size-full rounded-2xl border border-border object-cover"
          />
        )}
      </Show>
      <button
        ref={removesListItem}
        type="button"
        class="absolute -top-1.5 -right-1.5 inline-flex size-6 items-center justify-center rounded-full border border-border bg-background text-foreground! after:absolute after:-inset-2.5 hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring aria-disabled:opacity-50"
        aria-label={t(msg("Remove {{name}}"), { name: props.file.name })}
        {...busyControlAttrs(props.busy)}
        onClick={() => {
          if (!props.busy) props.onRemove()
        }}
      >
        <X class="size-3.5" aria-hidden="true" />
      </button>
    </li>
  )
}

/** Where an answer is written and sent, in the row it belongs to. */
export function AwayReplyBox(props: {
  id: string
  open: boolean
  value: string
  /** What Ditto put in the box, or is about to. Empty once they typed. */
  hint: string
  sending: boolean
  failure: string
  onInput: (value: string) => void
  onSend: (text: string) => void
  /** Pasted images that go with the words, where the app can carry them. */
  images?: readonly File[]
  onPasteImages?: (files: File[]) => void
  onRemoveImage?: (file: File) => void
  /** The quiet buttons below the box. */
  children?: JSX.Element
}) {
  const t = useT()
  const { sessions, sidebarAgents } = useThreads()
  const kgID = useActiveGraphKgID()
  // Send wears Main Ditto's color, as it does in the message bar below.
  const palette = createMemo(() =>
    composerAgentActionColors(
      resolvePixelLookForThread(null, sessions(), sidebarAgents(), kgID()).color
    )
  )
  let box: HTMLTextAreaElement | undefined
  // What is in the box, even if it was typed in this same moment.
  const send = () => props.onSend((box?.value ?? props.value).trim())
  const images = () => props.images ?? []
  const canSend = () =>
    !props.sending && (!!props.value.trim() || images().length > 0)
  function onPaste(event: ClipboardEvent) {
    if (!props.onPasteImages) return
    const pasted = clipboardImages(event.clipboardData)
    if (!pasted.length) return
    // A copied image often brings a scrap of markup with it. Keep that out.
    event.preventDefault()
    props.onPasteImages(pasted)
  }
  // The whole draft shows, since it is read before it is sent. CSS sizes the
  // box where it can; elsewhere this does, and max-h still caps it.
  useAutoResizeTextarea(() => box ?? null, {
    value: () => (props.open ? props.value : ""),
    maxHeight: Infinity,
    debounceMs: 0,
  })

  return (
    <div class="flex flex-col gap-2">
      <label for={props.id} class="min-h-5 text-[13px] text-muted-foreground">
        <span class={cn(props.hint && "sr-only")}>{t(msg("Your reply"))}</span>
        <Show when={props.hint}>
          <span role="status">{props.hint}</span>
        </Show>
      </label>
      {/* The message bar's own size, edge and round button. */}
      <div class="rounded-[26px] border border-[var(--app-bar-border,var(--app-line))] bg-[var(--app-header-surface,var(--app-surface))] px-1 py-[3px] focus-within:border-[color-mix(in_oklch,var(--app-ink)_28%,var(--app-line))]">
        <Show when={images().length > 0}>
          <ul class="m-0! flex list-none flex-wrap gap-3 p-0! px-2! pt-2!">
            <For each={images()}>
              {(file) => (
                <PastedImage
                  file={file}
                  busy={props.sending}
                  onRemove={() => {
                    props.onRemoveImage?.(file)
                    box?.focus()
                  }}
                />
              )}
            </For>
          </ul>
        </Show>
        <div class="flex items-end gap-1.5">
          <textarea
            id={props.id}
            ref={(element) => {
              box = element
              queueMicrotask(() => {
                // A tap on a phone opens the row, not the keyboard.
                if (window.matchMedia?.("(pointer: fine)").matches)
                  element.focus({ preventScroll: true })
              })
            }}
            rows={1}
            value={props.value}
            readonly={props.sending}
            onPaste={onPaste}
            class="field-sizing-content max-h-[60vh] min-h-11 min-w-0 flex-1 resize-none overflow-y-auto bg-transparent py-[11px]! pr-0! pl-3! text-base/[22px]! [box-shadow:none]! outline-none!"
            onInput={(event) => props.onInput(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (
                event.key === "Enter" &&
                (event.metaKey || event.ctrlKey) &&
                !event.isComposing
              ) {
                event.preventDefault()
                send()
              }
            }}
          />
          <button
            type="button"
            class="inline-flex size-11 shrink-0 items-center justify-center rounded-full border-4 border-transparent bg-(--away-send) bg-clip-padding p-0 text-(--away-send-ink)! transition-[background-color,transform] duration-150 not-aria-disabled:hover:bg-(--away-send-hover) focus-visible:outline-2 focus-visible:outline-ring not-aria-disabled:active:scale-[0.94] aria-disabled:bg-[color-mix(in_oklch,var(--app-ink)_11%,var(--app-surface))] aria-disabled:text-muted-foreground!"
            style={{
              "--away-send": palette().bg,
              "--away-send-hover": palette().hoverBg,
              "--away-send-ink": palette().ink,
            }}
            aria-label={props.sending ? t(msg("Sending…")) : t(msg("Send"))}
            aria-disabled={canSend() ? undefined : "true"}
            aria-busy={props.sending ? "true" : undefined}
            onClick={() => send()}
          >
            <Show
              when={!props.sending}
              fallback={
                <Loader2 class="size-[18px] animate-spin" aria-hidden="true" />
              }
            >
              <ArrowUp
                class="size-[18px]"
                stroke-width={2.2}
                aria-hidden="true"
              />
            </Show>
          </button>
        </div>
      </div>
      <Show when={props.failure}>
        <p role="alert" class="text-sm text-destructive">
          {props.failure}
        </p>
      </Show>
      <div class="-ml-3 flex flex-wrap">{props.children}</div>
    </div>
  )
}
