import { ChevronRight } from "lucide-solid"
import { Component, type JSX, Match, Show, Switch } from "solid-js"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { msg, T, useT } from "@/i18n"
import { cn } from "@/lib/utils"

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
  class?: string
}> = (props) => {
  const tone = (): string => {
    switch (props.status) {
      case "attention":
        return "border-destructive/30 bg-destructive/10 text-destructive"
      case "connected":
        return "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
      default:
        return "border-border bg-muted text-muted-foreground"
    }
  }
  return (
    <span
      class={cn(
        "shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap",
        tone(),
        props.class
      )}
    >
      <Switch fallback={<T>Not connected</T>}>
        <Match when={props.status === "attention"}>
          <T>Needs attention</T>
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
 * The open target is a real, empty button laid over the row rather than a
 * ::after on the name. Generated content is returned by elementFromPoint but
 * does not receive the click, so a stretched link left everything except the
 * name text dead, which is most of the row on a phone. Only `action` lifts
 * above it; raising the whole cluster would turn the status pill and chevron
 * into dead spots when clicking them should open the app like the rest.
 */
export const SettingsAppRow: Component<{
  icon: JSX.Element
  name: string
  summary: JSX.Element
  status: SettingsAppStatus
  /** Inline control shown before the pill. Must carry `relative z-10`. */
  action?: JSX.Element
  onOpen: () => void
}> = (props) => {
  const t = useT()
  return (
    <div class="v2-settings-row v2-app-row">
      {props.icon}
      <span class="v2-settings-row-copy">
        <span class="v2-settings-row-title">{props.name}</span>
        <span class="v2-settings-row-description">{props.summary}</span>
      </span>
      <button
        type="button"
        class="v2-app-row-open"
        aria-haspopup="dialog"
        aria-label={t(msg("Open {{name}}"), { name: props.name })}
        onClick={props.onOpen}
      />
      <span class="v2-settings-row-action">
        {props.action}
        <SettingsAppStatusPill status={props.status} />
        <ChevronRight
          class="h-4 w-4 shrink-0 text-muted-foreground"
          aria-hidden="true"
        />
      </span>
    </div>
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
  children: JSX.Element
}> = (props) => (
  <Dialog open={props.open} onOpenChange={props.onOpenChange}>
    <DialogContent class="max-h-[85vh] gap-0 overflow-y-auto sm:max-w-xl">
      <DialogHeader class="mb-4 flex-row items-center gap-3 space-y-0 pr-8 text-left">
        {props.icon}
        <div class="min-w-0 flex-1">
          <DialogTitle class="flex items-center gap-2">
            {props.name}
            <SettingsAppStatusPill status={props.status} />
          </DialogTitle>
          <Show when={props.description}>
            <DialogDescription class="mt-1">
              {props.description}
            </DialogDescription>
          </Show>
        </div>
      </DialogHeader>
      <div class="space-y-4">{props.children}</div>
    </DialogContent>
  </Dialog>
)
