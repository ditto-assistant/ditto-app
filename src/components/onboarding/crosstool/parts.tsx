import { Check, Copy, Loader2 } from "lucide-solid"
import { createSignal, Show } from "solid-js"
import { Dynamic } from "@solidjs/web"
import { msg, useT } from "@/i18n"
import { copyTextToClipboard } from "@/lib/clipboard"
import { cn } from "@/lib/utils"
import type { JSX } from "@solidjs/web"
import type { Component } from "solid-js"

/** A selectable AI tool: a radio or checkbox card with its own name. */
export function ToolOption(props: {
  name: string
  icon?: Component<{ class?: string }>
  detail?: JSX.Element
  selected: boolean
  disabled?: boolean
  multiple: boolean
  onSelect: () => void
  testId?: string
}) {
  return (
    <button
      type="button"
      role={props.multiple ? "checkbox" : "radio"}
      aria-checked={props.selected ? "true" : "false"}
      disabled={props.disabled}
      data-testid={props.testId}
      class={cn(
        "flex min-h-14 w-full items-start gap-3 rounded-xl border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
        props.selected
          ? "border-foreground bg-muted/40"
          : "border-border hover:bg-muted/25"
      )}
      onClick={() => props.onSelect()}
    >
      <Show when={props.icon}>
        {(icon) => (
          <span class="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-background">
            <Dynamic component={icon()} class="h-4 w-4" />
          </span>
        )}
      </Show>
      <span class="min-w-0 flex-1">
        <span class="block text-sm font-semibold">{props.name}</span>
        <Show when={props.detail}>
          <span class="mt-0.5 block text-xs leading-5 text-muted-foreground">
            {props.detail}
          </span>
        </Show>
      </span>
      <span
        class={cn(
          "mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border",
          props.selected
            ? "border-foreground bg-foreground text-background"
            : "border-muted-foreground/40"
        )}
        aria-hidden="true"
      >
        <Show when={props.selected}>
          <Check class="h-3 w-3" />
        </Show>
      </span>
    </button>
  )
}

/** A value to copy (a URL, a command, a prompt), wrapping on a phone. */
export function CopyField(props: {
  value: string
  label: string
  mono?: boolean
  onCopied?: () => void
}) {
  const t = useT()
  const [copied, setCopied] = createSignal(false)
  const [failed, setFailed] = createSignal(false)
  let copiedTimer: number | undefined
  const copy = async () => {
    const ok = await copyTextToClipboard(props.value)
    setFailed(!ok)
    if (!ok) return
    setCopied(true)
    props.onCopied?.()
    window.clearTimeout(copiedTimer)
    copiedTimer = window.setTimeout(() => setCopied(false), 1800)
  }
  return (
    <div>
      <div class="flex items-stretch overflow-hidden rounded-xl border border-border bg-muted/30">
        <code
          class={cn(
            "min-w-0 flex-1 whitespace-pre-wrap px-3 py-3 text-sm [overflow-wrap:anywhere]",
            props.mono !== false && "font-mono"
          )}
        >
          {props.value}
        </code>
        <button
          type="button"
          class="flex min-w-12 items-center justify-center border-l border-border hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          aria-label={props.label}
          onClick={() => void copy()}
        >
          <Show when={copied()} fallback={<Copy class="h-4 w-4" />}>
            <Check class="h-4 w-4 text-status-positive" />
          </Show>
        </button>
      </div>
      <Show when={failed()}>
        <p role="status" class="mt-2 text-xs text-muted-foreground">
          {t(msg("Copy isn't available here. Select the text and copy it."))}
        </p>
      </Show>
    </div>
  )
}

/** A one-line status: done (check), waiting (spinner) or neutral. */
export function StatusLine(props: {
  state: "done" | "waiting" | "idle"
  children: JSX.Element
  testId?: string
}) {
  return (
    <p
      class={cn(
        "flex items-start gap-2 text-sm",
        props.state === "done" ? "font-medium" : "text-muted-foreground"
      )}
      data-testid={props.testId}
      data-state={props.state}
    >
      <Show
        when={props.state === "done"}
        fallback={
          <Show when={props.state === "waiting"}>
            <Loader2
              class="mt-0.5 h-4 w-4 shrink-0 animate-spin"
              aria-hidden="true"
            />
          </Show>
        }
      >
        <Check
          class="mt-0.5 h-4 w-4 shrink-0 text-status-positive"
          aria-hidden="true"
        />
      </Show>
      <span>{props.children}</span>
    </p>
  )
}

export function formatClock(iso: string | null | undefined): string {
  if (!iso) return ""
  const date = new Date(iso)
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
}
