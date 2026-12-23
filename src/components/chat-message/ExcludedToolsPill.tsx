import { ChevronDown, ShieldCheck } from "@/components/shell/AppIcons"
import { createMemo, createSignal, createUniqueId, For, Show } from "solid-js"

import { msg, type TranslateFn, useT } from "@/i18n"
import { cn } from "@/lib/utils"

interface ExcludedToolsPillProps {
  excludedToolGroups?: readonly string[]
  revokedTools?: readonly string[]
  class?: string
}

const MAX_INLINE_LABELS = 2

function titleCaseSlug(slug: string): string {
  const words = slug
    .trim()
    .replaceAll("__", " ")
    .replaceAll("_", " ")
    .replaceAll("-", " ")
    .split(/\s+/)
    .filter(Boolean)
  if (words.length === 0) return ""
  return words
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(" ")
}

export function formatExcludedToolGroupLabel(
  group: string,
  t: TranslateFn
): string {
  const normalized = group.trim().toLowerCase()
  switch (normalized) {
    case "web_search":
      return t(msg("Web search"))
    case "outbound_messaging":
      return t(msg("Sending messages"))
    case "all_tools":
      return t(msg("All tools"))
    case "memory_only":
      return t(msg("External & web tools"))
    case "external_apps":
      return t(msg("Connected apps"))
    case "code_execution":
      return t(msg("Code execution"))
    case "memory":
      return t(msg("Memory search"))
    case "calendar":
      return t(msg("Calendar"))
    case "gmail":
      return t(msg("Gmail"))
    case "email":
      return t(msg("Email"))
    case "slack":
      return t(msg("Slack"))
    case "x":
      return t(msg("X"))
    case "google_messages":
      return t(msg("Google Messages"))
    case "email_outbound":
    case "gmail_outbound":
      return t(msg("Sending email"))
    case "slack_outbound":
      return t(msg("Sending Slack messages"))
    case "x_outbound":
      return t(msg("Posting to X"))
    default:
      if (normalized.endsWith("_outbound")) {
        const appLabel = titleCaseSlug(normalized.slice(0, -"_outbound".length))
        if (appLabel) {
          return t(msg("Sending via {{app}}"), { app: appLabel })
        }
      }
      return titleCaseSlug(normalized) || group.trim()
  }
}

/**
 * Clean, understated pill surfaced in the chat tool-activity / inspector
 * surface whenever a user paused or excluded specific tool categories for the
 * turn (e.g. "Skipped for this turn: Web search"). Renders nothing when absent.
 */
export function ExcludedToolsPill(props: ExcludedToolsPillProps) {
  const t = useT()
  const [expanded, setExpanded] = createSignal(false)
  const panelId = `excluded-tools-${createUniqueId()}`

  const normalizedGroups = createMemo(() =>
    (props.excludedToolGroups ?? []).map((item) => item.trim()).filter(Boolean)
  )

  const normalizedTools = createMemo(() =>
    (props.revokedTools ?? []).map((item) => item.trim()).filter(Boolean)
  )

  const displayLabels = createMemo(() => {
    const labels: string[] = []
    const seen = new Set<string>()
    for (const group of normalizedGroups()) {
      const label = formatExcludedToolGroupLabel(group, t)
      const key = label.toLowerCase()
      if (label && !seen.has(key)) {
        seen.add(key)
        labels.push(label)
      }
    }
    if (labels.length === 0) {
      for (const tool of normalizedTools()) {
        const label = titleCaseSlug(tool) || tool
        const key = label.toLowerCase()
        if (label && !seen.has(key)) {
          seen.add(key)
          labels.push(label)
        }
      }
    }
    return labels
  })

  const visibleSummary = createMemo(() => {
    const labels = displayLabels()
    if (labels.length === 0) return ""
    const shown = labels.slice(0, MAX_INLINE_LABELS).join(", ")
    const extra = labels.length - MAX_INLINE_LABELS
    return extra > 0
      ? t(msg("Skipped for this turn: {{items}} +{{count}}"), {
          items: shown,
          count: extra,
        })
      : t(msg("Skipped for this turn: {{items}}"), { items: shown })
  })

  const hasDetails = createMemo(
    () => displayLabels().length > 0 || normalizedTools().length > 0
  )

  return (
    <Show when={visibleSummary()}>
      <div
        class={cn("not-prose inline-flex max-w-full flex-col", props.class)}
        data-testid="excluded-tools-pill"
        data-expanded={expanded() ? "true" : "false"}
      >
        <button
          type="button"
          class="inline-flex min-h-8 max-w-full items-center gap-1.5 self-start rounded-full border border-border/70 bg-muted/45 px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/75 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          aria-expanded={expanded() ? "true" : "false"}
          aria-controls={expanded() && hasDetails() ? panelId : undefined}
          data-testid="excluded-tools-trigger"
          onClick={() => setExpanded((v) => !v)}
        >
          <ShieldCheck
            class="h-3.5 w-3.5 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
          <span class="truncate">{visibleSummary()}</span>
          <Show when={hasDetails()}>
            <ChevronDown
              class={cn(
                "h-3 w-3 shrink-0 transition-transform",
                expanded() && "rotate-180"
              )}
              aria-hidden="true"
            />
          </Show>
        </button>

        <Show when={expanded() && hasDetails()}>
          <div
            id={panelId}
            class="mt-1.5 max-w-md rounded-md border border-border/60 bg-muted/30 px-3 py-2 text-xs text-muted-foreground dark:bg-muted/20"
            data-testid="excluded-tools-details"
          >
            <p class="font-medium text-foreground">
              {t(msg("Excluded from this turn per your instruction"))}
            </p>
            <Show when={displayLabels().length > 0}>
              <div class="mt-1.5 flex flex-wrap gap-1">
                <For each={displayLabels()}>
                  {(label) => (
                    <span class="inline-flex items-center rounded-full border border-border/60 bg-background/70 px-2 py-0.5 text-[11px] text-foreground">
                      {label}
                    </span>
                  )}
                </For>
              </div>
            </Show>
            <Show when={normalizedTools().length > 0}>
              <p class="mt-1.5 text-[11px] leading-relaxed text-muted-foreground/85 break-words">
                {t(msg("Removed tools ({{count}}): {{tools}}"), {
                  count: normalizedTools().length,
                  tools: normalizedTools().join(", "),
                })}
              </p>
            </Show>
          </div>
        </Show>
      </div>
    </Show>
  )
}
