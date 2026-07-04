import { ArrowRight, Compass, Info, Lock } from "lucide-solid"
import { type Component, createMemo, createSignal, For, Show } from "solid-js"
import { Dynamic } from "solid-js/web"
import { z } from "zod"
import { parseCapabilityDeepLink } from "@/capabilities"
import { SettingsInlineTabContent } from "@/components/modals/Settings/Settings"
import { Button } from "@/components/ui/button"
import { useAppActionExecutor } from "@/hooks/useAppActionExecutor"
import { normalizeSettingsSurfaceTab } from "@/hooks/useHomeScreen"
import type { OpenSettingsTabAction } from "@/lib/appActions"
import { cn } from "@/lib/utils"

const WalkthroughCapabilitySchema = z.object({
  title: z.string(),
  summary: z.string().default(""),
  category: z.string().default(""),
  kind: z.string().default(""),
  how_to: z.array(z.string()).default([]),
  deep_link: z.string().default(""),
  example_queries: z.array(z.string()).default([]),
  // Gating prerequisites (e.g. "github-connected", "dev-mode") so the card can
  // tell the user when a feature needs something connected first.
  requires: z.array(z.string()).default([]),
})

/** Human labels for the `requires` gating codes the manifest emits. */
const REQUIRES_LABELS: Record<string, string> = {
  "github-connected": "GitHub connected",
  "gmail-connected": "Gmail connected",
  "calendar-connected": "Google Calendar connected",
  "docs-connected": "Google Docs connected",
  "sheets-connected": "Google Sheets connected",
  "dev-mode": "Developer mode",
}

function requiresLabel(code: string): string {
  return REQUIRES_LABELS[code] ?? code.replace(/-/g, " ")
}

/**
 * CapabilityWalkthroughSchema mirrors the backend discover_capabilities tool
 * result (pkg/api/v2/chatv2-tools.go). The tool returns matching features; this
 * card renders them inline in the chat as an interactive walkthrough — numbered
 * steps plus an "Open" button that deep-links to the relevant surface — instead
 * of a toast.
 */
export const CapabilityWalkthroughSchema = z.object({
  kind: z.literal("capability_walkthrough"),
  query: z.string().default(""),
  capabilities: z.array(WalkthroughCapabilitySchema).default([]),
})

export type CapabilityWalkthrough = z.infer<typeof CapabilityWalkthroughSchema>

export function parseCapabilityWalkthrough(
  value: unknown
): CapabilityWalkthrough | null {
  const result = CapabilityWalkthroughSchema.safeParse(value)
  return result.success ? result.data : null
}

export const WalkthroughCard: Component<{
  walkthrough: CapabilityWalkthrough
}> = (props) => {
  const { executeAppAction } = useAppActionExecutor()
  const caps = () => props.walkthrough.capabilities
  const [selected, setSelected] = createSignal(0)
  const current = () => caps()[selected()]
  // Concept entries explain "how Ditto works" — render them as an explainer
  // (plain points, no numbered steps, no "try it in chat" footer) rather than a
  // procedural walkthrough.
  const isConcept = () => current()?.kind === "concept"
  const currentSettingsAction = createMemo<OpenSettingsTabAction | null>(() => {
    const cap = current()
    const target = parseCapabilityDeepLink(cap?.deep_link)
    if (target?.type !== "settings-tab") return null
    const tab = normalizeSettingsSurfaceTab(target.tab)
    if (!tab) return null

    return {
      id: `capability-${cap.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
      kind: "open_settings_tab",
      tab,
      title: cap.title,
      description: cap.summary || "Open this setting in Ditto.",
      cta: "Open full settings",
      source: "chat",
    }
  })

  // Arrow-key navigation across the matching-feature tabs (a11y).
  const onTabKeyDown = (e: KeyboardEvent) => {
    const count = caps().length
    if (count <= 1) return
    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      e.preventDefault()
      setSelected((selected() + 1) % count)
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      e.preventDefault()
      setSelected((selected() - 1 + count) % count)
    }
  }

  return (
    <Show
      when={caps().length > 0}
      fallback={
        <div class="rounded-md border border-border bg-muted/30 p-3 text-sm text-muted-foreground">
          I couldn't match that to a specific Ditto feature. Tell me what you're
          trying to do and I'll point you to the right place.
        </div>
      }
    >
      <div class="rounded-md border border-[var(--construction-purple)]/25 bg-[var(--construction-purple-light)]/40">
        <div class="flex items-center gap-2 p-3">
          <Show
            when={isConcept()}
            fallback={
              <Compass
                size={16}
                class="text-[var(--construction-purple-text)]"
                aria-hidden="true"
              />
            }
          >
            <Info
              size={16}
              class="text-[var(--construction-purple-text)]"
              aria-hidden="true"
            />
          </Show>
          <div class="min-w-0 flex-1 text-left">
            <div class="text-sm font-medium text-[var(--construction-purple-text)]">
              {isConcept() ? "How Ditto works" : "Walkthrough"}
            </div>
            <div class="truncate text-xs text-muted-foreground">
              {isConcept()
                ? "A look under the hood"
                : "Step-by-step inside Ditto"}
            </div>
          </div>
        </div>

        {/* Selector when several flows match the request. */}
        <Show when={caps().length > 1}>
          <div
            class="flex flex-wrap gap-1.5 px-3 pb-1"
            role="tablist"
            aria-label="Matching features"
            onKeyDown={onTabKeyDown}
          >
            <For each={caps()}>
              {(cap, index) => (
                <button
                  type="button"
                  role="tab"
                  id={`walkthrough-tab-${index()}`}
                  aria-selected={selected() === index()}
                  aria-controls="walkthrough-panel"
                  tabindex={selected() === index() ? 0 : -1}
                  onClick={() => setSelected(index())}
                  class={cn(
                    "rounded-full border px-2.5 py-1 text-xs transition-colors",
                    selected() === index()
                      ? "border-[var(--construction-purple)]/40 bg-[var(--construction-purple-light)] font-medium text-[var(--construction-purple-text)]"
                      : "border-border bg-card text-muted-foreground hover:bg-muted"
                  )}
                >
                  {cap.title}
                </button>
              )}
            </For>
          </div>
        </Show>

        <div
          class="px-3 pb-2 text-left"
          id="walkthrough-panel"
          role={caps().length > 1 ? "tabpanel" : undefined}
          aria-labelledby={
            caps().length > 1 ? `walkthrough-tab-${selected()}` : undefined
          }
        >
          <Show when={caps().length <= 1}>
            <div class="text-sm font-semibold text-foreground">
              {current()?.title}
            </div>
          </Show>
          <Show when={current()?.summary}>
            <p class="mt-0.5 text-xs text-muted-foreground">
              {current()?.summary}
            </p>
          </Show>

          {/* Gating hint so the user knows a prerequisite is needed first. */}
          <Show when={(current()?.requires.length ?? 0) > 0}>
            <div class="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground">
              <Lock size={12} aria-hidden="true" />
              Requires{" "}
              {current()
                ?.requires.map((r) => requiresLabel(r))
                .join(", ")}
            </div>
          </Show>

          {/* Procedural walkthroughs are ordered (numbered) steps; concept
              explainers are unordered points. Use the semantically correct
              element for screen readers, not just CSS. */}
          <Show when={(current()?.how_to.length ?? 0) > 0}>
            <Dynamic
              component={isConcept() ? "ul" : "ol"}
              class="mt-2.5 list-none space-y-2 p-0"
            >
              <For each={current()?.how_to}>
                {(step, index) => (
                  <li class="flex gap-2.5 text-sm text-foreground">
                    <Show
                      when={isConcept()}
                      fallback={
                        <span
                          class="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--construction-purple-light)] text-[11px] font-semibold text-[var(--construction-purple-text)]"
                          aria-hidden="true"
                        >
                          {index() + 1}
                        </span>
                      }
                    >
                      <span
                        class="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--construction-purple-text)]"
                        aria-hidden="true"
                      />
                    </Show>
                    <span class="min-w-0">{step}</span>
                  </li>
                )}
              </For>
            </Dynamic>
          </Show>

          <Show when={currentSettingsAction()}>
            {(action) => (
              <div class="mt-3 overflow-hidden rounded-md border border-border/70 bg-background/65">
                <SettingsInlineTabContent tab={action().tab} />
              </div>
            )}
          </Show>
        </div>

        <Show when={isConcept()}>
          <div class="px-3 pb-3 text-xs text-muted-foreground">
            Ask a follow-up and I'll go deeper.
          </div>
        </Show>
        <Show when={!isConcept() && currentSettingsAction()}>
          {(action) => (
            <div class="flex justify-end border-t border-border/60 px-3 py-2">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                class="h-8 gap-1.5 text-xs"
                onClick={() => executeAppAction(action())}
              >
                {action().cta}
                <ArrowRight class="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            </div>
          )}
        </Show>
      </div>
    </Show>
  )
}
