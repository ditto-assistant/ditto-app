import { ChevronDown, ShieldCheck } from "@/components/shell/AppIcons"
import { createMemo, createSignal, createUniqueId, For, Show } from "solid-js"

import type { BlockedSideEffect } from "@/api/LLM"
import { msg, type TranslateFn, useT } from "@/i18n"
import { cn } from "@/lib/utils"

interface BlockedSideEffectsPillProps {
  blockedSideEffects?: readonly BlockedSideEffect[]
  class?: string
}

export interface BlockedSideEffectToolResult {
  toolName: string
  reason: string
  note?: string
}

const READ_ONLY_GUARD_NAME = "read_only_side_effect_guard"
const MAX_INLINE_TOOLS = 2

function humanizeReasonSlug(reason: string): string {
  const words = reason
    .trim()
    .replaceAll("__", " ")
    .replaceAll("_", " ")
    .replaceAll("-", " ")
    .split(/\s+/)
    .filter(Boolean)
  return words.join(" ").toLowerCase()
}

export function formatBlockedSideEffectReason(
  reason: string,
  t: TranslateFn
): string {
  const normalized = reason.trim().toLowerCase()
  switch (normalized) {
    case "read_only_question":
      return t(msg("read-only question"))
    default:
      return humanizeReasonSlug(normalized) || t(msg("read-only question"))
  }
}

/**
 * Detects structured tool-result envelopes emitted by the backend read-only
 * side-effect guard (`{ blocked: true, guard: "read_only_side_effect_guard", ... }`),
 * unwrapping single-key `{"result": ...}` wrappers when present.
 */
export function parseBlockedSideEffectToolResult(
  raw: unknown
): BlockedSideEffectToolResult | undefined {
  if (raw == null) return undefined

  let obj: Record<string, unknown> | undefined
  if (typeof raw === "string") {
    const trimmed = raw.trim()
    if (!trimmed.startsWith("{")) return undefined
    try {
      const parsed: unknown = JSON.parse(trimmed)
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        obj = parsed as Record<string, unknown>
      }
    } catch {
      return undefined
    }
  } else if (typeof raw === "object" && !Array.isArray(raw)) {
    obj = raw as Record<string, unknown>
  }

  if (!obj) return undefined

  if (
    "result" in obj &&
    Object.keys(obj).length === 1 &&
    obj.result !== undefined
  ) {
    return parseBlockedSideEffectToolResult(obj.result)
  }

  if (obj.blocked !== true || obj.guard !== READ_ONLY_GUARD_NAME) {
    return undefined
  }

  const rawToolName =
    typeof obj.tool_name === "string"
      ? obj.tool_name
      : typeof obj.toolName === "string"
        ? obj.toolName
        : ""
  const toolName = rawToolName.trim()
  const reason =
    typeof obj.reason === "string" && obj.reason.trim()
      ? obj.reason.trim()
      : "read_only_question"
  const note =
    typeof obj.note === "string" && obj.note.trim()
      ? obj.note.trim()
      : undefined

  return {
    toolName,
    reason,
    note,
  }
}

/**
 * Subtle, non-alarming security notice rendered in chat tool-activity and turn
 * inspector surfaces when the backend read-only guard blocked an unrequested
 * side-effect tool call during a read-only question. Renders nothing on normal
 * turns so there is zero visual noise.
 */
export function BlockedSideEffectsPill(props: BlockedSideEffectsPillProps) {
  const t = useT()
  const [expanded, setExpanded] = createSignal(false)
  const panelId = `blocked-side-effects-${createUniqueId()}`

  const normalizedItems = createMemo(() => {
    const out: BlockedSideEffect[] = []
    const seen = new Set<string>()
    for (const item of props.blockedSideEffects ?? []) {
      const toolName = item.toolName.trim()
      const reason = item.reason.trim() || "read_only_question"
      if (!toolName) continue
      const key = `${toolName}\0${reason}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push({ toolName, reason })
    }
    return out
  })

  const visibleSummary = createMemo(() => {
    const items = normalizedItems()
    if (items.length === 0) return ""
    const reasonLabel = formatBlockedSideEffectReason(items[0]!.reason, t)
    const shown = items
      .slice(0, MAX_INLINE_TOOLS)
      .map((item) => item.toolName)
      .join(", ")
    const extra = items.length - MAX_INLINE_TOOLS
    if (items.length === 1) {
      return t(msg("Blocked unrequested action: {{tool}} ({{reason}})"), {
        tool: shown,
        reason: reasonLabel,
      })
    }
    if (extra > 0) {
      return t(
        msg("Blocked unrequested actions: {{tools}} +{{count}} ({{reason}})"),
        {
          tools: shown,
          count: extra,
          reason: reasonLabel,
        }
      )
    }
    return t(msg("Blocked unrequested actions: {{tools}} ({{reason}})"), {
      tools: shown,
      reason: reasonLabel,
    })
  })

  return (
    <Show when={visibleSummary()}>
      <div
        class={cn("not-prose inline-flex max-w-full flex-col", props.class)}
        data-testid="blocked-side-effects-pill"
        data-expanded={expanded() ? "true" : "false"}
      >
        <button
          type="button"
          class="inline-flex min-h-8 max-w-full items-center gap-1.5 self-start rounded-full border border-border/70 bg-muted/45 px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/75 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          aria-expanded={expanded() ? "true" : "false"}
          aria-controls={expanded() ? panelId : undefined}
          data-testid="blocked-side-effects-trigger"
          onClick={() => setExpanded((v) => !v)}
        >
          <ShieldCheck
            class="h-3.5 w-3.5 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
          <span class="truncate">{visibleSummary()}</span>
          <ChevronDown
            class={cn(
              "h-3 w-3 shrink-0 transition-transform",
              expanded() && "rotate-180"
            )}
            aria-hidden="true"
          />
        </button>

        <Show when={expanded()}>
          <div
            id={panelId}
            class="mt-1.5 max-w-md rounded-md border border-border/60 bg-muted/30 px-3 py-2 text-xs text-muted-foreground dark:bg-muted/20"
            data-testid="blocked-side-effects-details"
          >
            <p class="font-medium text-foreground">
              {t(
                msg(
                  "Prevented unrequested write actions while answering your read-only question"
                )
              )}
            </p>
            <ul class="mt-1.5 space-y-1 text-[11px] leading-relaxed">
              <For each={normalizedItems()}>
                {(item) => (
                  <li class="flex flex-wrap items-baseline gap-1.5 break-words">
                    <code class="rounded border border-border/60 bg-background/70 px-1.5 py-0.5 font-mono text-[11px] text-foreground">
                      {item.toolName}
                    </code>
                    <span class="text-muted-foreground/85">
                      ({formatBlockedSideEffectReason(item.reason, t)})
                    </span>
                  </li>
                )}
              </For>
            </ul>
          </div>
        </Show>
      </div>
    </Show>
  )
}
