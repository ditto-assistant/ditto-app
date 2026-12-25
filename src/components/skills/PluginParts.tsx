import { ChevronRight, TriangleAlert } from "lucide-solid"
import { Show } from "solid-js"
import type { JSX } from "@solidjs/web"
import type { PluginLicense, PluginSource } from "@/api/plugins"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { T, useT } from "@/i18n"
import type { UserFacingError } from "@/lib/errors"
import { sourceLabel, sourceUrl } from "@/lib/pluginSkills"
import { cn } from "@/lib/utils"
import { licenseBadgeVariant, licenseStatusLabel } from "./pluginLabels"

/** "owner/repo@abc1234", linked to the GitHub tree at that commit. */
export function SourceLink(props: { source: PluginSource; class?: string }) {
  return (
    <Show
      when={sourceUrl(props.source)}
      fallback={
        <span class={cn("break-all font-mono text-xs", props.class)}>
          {sourceLabel(props.source)}
        </span>
      }
    >
      {(href) => (
        <a
          href={href()}
          target="_blank"
          rel="noreferrer noopener"
          class={cn(
            "break-all font-mono text-xs underline underline-offset-2 hover:decoration-2",
            props.class
          )}
        >
          {sourceLabel(props.source)}
        </a>
      )}
    </Show>
  )
}

export function LicenseBadge(props: { status: string }) {
  const t = useT()
  return (
    <Badge variant={licenseBadgeVariant(props.status)}>
      {licenseStatusLabel(props.status, t)}
    </Badge>
  )
}

/** SPDX id, its status, and why, with where it was read. */
export function LicenseLine(props: { license: PluginLicense }) {
  return (
    <span class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      <span class="font-mono text-xs">
        {props.license.spdx || <T>None declared</T>}
      </span>
      <LicenseBadge status={props.license.status} />
      <Show when={props.license.reason}>
        <span class="text-xs text-muted-foreground">
          {props.license.reason}
        </span>
      </Show>
    </span>
  )
}

/** Third-party text, shown as text: never rendered as Markdown or HTML. */
export function CodeBlock(props: {
  text: string
  /** Keep lines whole (diffs) and scroll inside the block instead. */
  noWrap?: boolean
  class?: string
}) {
  return (
    <pre
      class={cn(
        "max-h-96 max-w-full overflow-auto rounded-md border border-border bg-muted/30 p-3 font-mono text-xs leading-5",
        props.noWrap ? "whitespace-pre" : "whitespace-pre-wrap break-words",
        props.class
      )}
    >
      {props.text}
    </pre>
  )
}

/** A native disclosure: keyboard and screen-reader support come with it. */
export function Disclosure(props: {
  summary: JSX.Element
  /** Its accessible name, when the same summary repeats for several items. */
  label?: string
  children: JSX.Element
  class?: string
}) {
  return (
    <details class={cn("group min-w-0", props.class)}>
      <summary
        aria-label={props.label}
        class="flex min-h-11 cursor-pointer list-none items-center gap-1.5 rounded-sm text-sm font-medium underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:min-h-8 [&::-webkit-details-marker]:hidden"
      >
        <ChevronRight
          class="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90 motion-reduce:transition-none"
          aria-hidden="true"
        />
        {props.summary}
      </summary>
      <div class="mt-2 grid min-w-0 gap-2">{props.children}</div>
    </details>
  )
}

/** A refusal or failure, in the words toUserFacingError chose. */
export function InlineError(props: {
  error: UserFacingError
  onRetry?: () => void
}) {
  return (
    <div
      role="alert"
      class="flex flex-wrap items-start gap-3 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm"
    >
      <TriangleAlert
        class="mt-0.5 size-4 shrink-0 text-destructive"
        aria-hidden="true"
      />
      <div class="min-w-0 flex-1">
        <p class="font-medium">{props.error.title}</p>
        <p class="text-muted-foreground">{props.error.message}</p>
        <Show when={props.error.referenceId}>
          <p class="mt-1 break-all text-xs text-muted-foreground">
            <T>Reference</T>: {props.error.referenceId}
          </p>
        </Show>
      </div>
      <Show when={props.onRetry && props.error.retryable}>
        <Button
          type="button"
          variant="outline"
          size="sm"
          class="min-h-11 md:min-h-8"
          onClick={() => props.onRetry?.()}
        >
          <T>Try again</T>
        </Button>
      </Show>
    </div>
  )
}
