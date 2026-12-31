import { AlertCircle, CheckCircle2, ChevronRight, Loader2 } from "lucide-solid"
import { Component, Match, Show, Switch } from "solid-js"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { msg, T, useT } from "@/i18n"
import { isComposingKey } from "@/lib/isComposingKey"
import { cn } from "@/lib/utils"
import {
  SettingsActionRow,
  SettingsRow,
} from "@/components/shell/SettingsPrimitives"
import type { JSX } from "@solidjs/web"

/**
 * How one app reads at a glance.
 *
 * Every integration in Settings → Apps answers the same question first: is this
 * thing working? The five states are the whole vocabulary, so a chat app, a
 * GitHub login, and a Google Workspace account are all comparable in one list
 * instead of each inventing its own way to say "connected".
 */
export type SettingsAppStatus =
  | "connected"
  | "attention"
  | "pending"
  | "available"
  | "coming-soon"

export const SettingsAppStatusPill: Component<{
  status: SettingsAppStatus
  compact?: boolean
  availableLabel?: JSX.Element
  /** Why the app needs attention, said in place of "Needs attention". */
  attentionReason?: string
  class?: string
}> = (props) => {
  const foreground = (): string => {
    switch (props.status) {
      case "attention":
        return "var(--app-danger, var(--status-danger))"
      case "connected":
        return "var(--app-positive, var(--status-positive))"
      default:
        return "var(--app-muted, var(--muted-foreground))"
    }
  }
  return (
    <span
      class={cn(
        "inline-flex max-w-full shrink-0 items-center gap-1 text-[11px] font-medium whitespace-nowrap",
        !props.compact && "rounded-full border px-2 py-0.5",
        props.class
      )}
      style={{
        color: foreground(),
        "border-color": `color-mix(in oklch, ${foreground()} 30%, transparent)`,
        "background-color": props.compact
          ? "transparent"
          : `color-mix(in oklch, ${foreground()} 8%, var(--app-surface, var(--card)))`,
      }}
    >
      <Show when={props.status === "connected"}>
        <CheckCircle2 class="h-3 w-3" aria-hidden="true" />
      </Show>
      <Show when={props.status === "attention"}>
        <AlertCircle class="h-3 w-3 shrink-0" aria-hidden="true" />
      </Show>
      <Show when={props.status === "pending"}>
        <Loader2 class="h-3 w-3 animate-spin" aria-hidden="true" />
      </Show>
      <Switch fallback={props.availableLabel ?? <T>Not connected</T>}>
        <Match when={props.status === "attention"}>
          <Show when={props.attentionReason} fallback={<T>Needs attention</T>}>
            <span class="truncate">{props.attentionReason}</span>
          </Show>
        </Match>
        <Match when={props.status === "pending"}>
          <T>Connecting</T>
        </Match>
        <Match when={props.status === "connected"}>
          <T>Connected</T>
        </Match>
        <Match when={props.status === "coming-soon"}>
          <T>Coming soon</T>
        </Match>
      </Switch>
    </span>
  )
}

/**
 * One app in the Apps list: what it is, whether it's working, and the single
 * action worth taking without opening anything (for example, Reconnect).
 *
 * The shared action row owns the full-row target and keeps `action` as a
 * separate sibling control. Status and chevron remain decorative parts of the
 * primary target instead of becoming dead spots.
 */
export const SettingsAppRow: Component<{
  icon: JSX.Element
  name: string
  summary: JSX.Element
  status: SettingsAppStatus
  availableLabel?: JSX.Element
  /** Why the app needs attention, said in place of "Needs attention". */
  attentionReason?: string
  /** Keep connection state in the copy column for compact directory rows. */
  statusInSummary?: boolean
  /** Inline control shown before the pill. Must carry `relative z-10`. */
  action?: JSX.Element
  /**
   * A second line under the summary, such as an app's bundled skills. Its
   * controls must carry `relative z-10`, as `action`'s do.
   */
  footer?: JSX.Element
  onOpen?: () => void
  ariaLabel?: string
  ariaHaspopup?: JSX.HTMLAttributes<HTMLElement>["aria-haspopup"]
  disabled?: boolean
}> = (props) => {
  const t = useT()
  return (
    <Show
      when={props.onOpen}
      fallback={
        <SettingsRow
          class="connection-row"
          icon={props.icon}
          iconStyle="bare"
          title={props.name}
          description={props.summary}
          action={
            <SettingsAppStatusPill
              status={props.status}
              availableLabel={props.availableLabel}
              attentionReason={props.attentionReason}
            />
          }
        >
          {props.footer}
        </SettingsRow>
      }
    >
      {(onOpen) => (
        <SettingsActionRow
          class="connection-row"
          icon={props.icon}
          iconStyle="bare"
          title={props.name}
          description={
            props.statusInSummary ? (
              <span class="connection-summary">
                <Show
                  when={props.availableLabel || props.status !== "available"}
                >
                  <SettingsAppStatusPill
                    status={props.status}
                    availableLabel={props.availableLabel}
                    attentionReason={props.attentionReason}
                    compact
                  />
                </Show>
                <span class="connection-summary-copy">{props.summary}</span>
              </span>
            ) : (
              props.summary
            )
          }
          action={props.action}
          trailing={
            !props.statusInSummary ? (
              <>
                <SettingsAppStatusPill
                  status={props.status}
                  availableLabel={props.availableLabel}
                  attentionReason={props.attentionReason}
                />
                <ChevronRight
                  class="h-4 w-4 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
              </>
            ) : undefined
          }
          ariaLabel={
            props.ariaLabel ?? t(msg("Open {{name}}"), { name: props.name })
          }
          ariaHaspopup={props.ariaHaspopup ?? "dialog"}
          disabled={props.disabled}
          onActivateKeyDown={(event: KeyboardEvent) => {
            // Closing connection details can return focus while Enter is held.
            if (event.key === "Enter" && event.repeat && !isComposingKey(event))
              event.preventDefault()
          }}
          onActivate={() => onOpen()()}
        >
          {props.footer}
        </SettingsActionRow>
      )}
    </Show>
  )
}

/**
 * A labelled block inside an app's dialog.
 *
 * Apps do more than one job (keep history current AND host a bot; hold accounts AND
 * expose tools), and those jobs have different controls. Giving each its own
 * heading is what keeps a dialog readable instead of one undifferentiated wall.
 */
export const SettingsAppSection: Component<{
  title: JSX.Element
  description?: JSX.Element
  children: JSX.Element
}> = (props) => (
  <section class="space-y-3 border-t pt-4 first:border-t-0 first:pt-0">
    <div class="space-y-1">
      <h3 class="text-sm font-semibold">{props.title}</h3>
      <Show when={props.description}>
        <p class="text-xs text-muted-foreground">{props.description}</p>
      </Show>
    </div>
    {props.children}
  </section>
)

/** The dialog one app's settings live in: identity and status up top, sections below. */
export const SettingsAppDialog: Component<{
  open: boolean
  onOpenChange: (open: boolean) => void
  icon: JSX.Element
  name: string
  description?: JSX.Element
  status: SettingsAppStatus
  showStatus?: boolean
  children: JSX.Element
}> = (props) => (
  <Dialog open={props.open} onOpenChange={props.onOpenChange}>
    <DialogContent class="max-h-[85vh] gap-0 overflow-y-auto sm:max-w-xl">
      <DialogHeader class="mb-4 flex-row items-center gap-3 space-y-0 pr-8 text-left">
        {props.icon}
        <div class="min-w-0 flex-1">
          <DialogTitle class="flex items-center gap-2">
            {props.name}
            <Show when={props.showStatus !== false}>
              <SettingsAppStatusPill status={props.status} />
            </Show>
          </DialogTitle>
          <Show when={props.description}>
            <DialogDescription class="mt-1">
              {props.description}
            </DialogDescription>
          </Show>
        </div>
      </DialogHeader>
      <div class="min-w-0 space-y-4">{props.children}</div>
    </DialogContent>
  </Dialog>
)
