import { ArrowRight, Compass, ExternalLink } from "lucide-solid"
import { type Component, createSignal, For, Show } from "solid-js"
import { z } from "zod"
import { parseCapabilityDeepLink } from "@/capabilities"
import { Button } from "@/components/ui/button"
import {
  normalizeSettingsSurfaceTab,
  requestSettings,
  setSettingsSurfaceTab,
  type SettingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import { track } from "@/lib/analytics"
import { cn } from "@/lib/utils"

const WalkthroughCapabilitySchema = z.object({
  title: z.string(),
  summary: z.string().default(""),
  category: z.string().default(""),
  how_to: z.array(z.string()).default([]),
  deep_link: z.string().default(""),
  example_queries: z.array(z.string()).default([]),
})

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

/** Resolve a capability deep link to a Settings tab the app can open, if any. */
function settingsTabFor(deepLink: string): SettingsSurfaceTab | null {
  const target = parseCapabilityDeepLink(deepLink)
  if (target?.type !== "settings-tab") return null
  return normalizeSettingsSurfaceTab(target.tab)
}

export const WalkthroughCard: Component<{
  walkthrough: CapabilityWalkthrough
}> = (props) => {
  const caps = () => props.walkthrough.capabilities
  const [selected, setSelected] = createSignal(0)
  const current = () => caps()[selected()]

  const openCurrent = () => {
    const cap = current()
    if (!cap) return
    const tab = settingsTabFor(cap.deep_link)
    if (!tab) return
    track("capability_walkthrough", { action: "open", context: tab })
    setSettingsSurfaceTab(tab)
    requestSettings()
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
          <Compass
            size={16}
            class="text-[var(--construction-purple-text)]"
            aria-hidden="true"
          />
          <div class="min-w-0 flex-1 text-left">
            <div class="text-sm font-medium text-[var(--construction-purple-text)]">
              Walkthrough
            </div>
            <div class="truncate text-xs text-muted-foreground">
              Step-by-step inside Ditto
            </div>
          </div>
        </div>

        {/* Selector when several flows match the request. */}
        <Show when={caps().length > 1}>
          <div
            class="flex flex-wrap gap-1.5 px-3 pb-1"
            role="tablist"
            aria-label="Matching features"
          >
            <For each={caps()}>
              {(cap, index) => (
                <button
                  type="button"
                  role="tab"
                  aria-selected={selected() === index()}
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

        <div class="px-3 pb-2 text-left">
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

          <Show when={(current()?.how_to.length ?? 0) > 0}>
            <ol class="mt-2.5 space-y-2">
              <For each={current()?.how_to}>
                {(step, index) => (
                  <li class="flex gap-2.5 text-sm text-foreground">
                    <span
                      class="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--construction-purple-light)] text-[11px] font-semibold text-[var(--construction-purple-text)]"
                      aria-hidden="true"
                    >
                      {index() + 1}
                    </span>
                    <span class="min-w-0">{step}</span>
                  </li>
                )}
              </For>
            </ol>
          </Show>
        </div>

        <Show when={current() && settingsTabFor(current()!.deep_link)}>
          <div class="px-3 pb-3">
            <Button size="sm" onClick={openCurrent}>
              Open {current()?.title}
              <ArrowRight size={14} class="ml-1.5" />
            </Button>
          </div>
        </Show>
        <Show when={current() && !settingsTabFor(current()!.deep_link)}>
          <div class="flex items-center gap-1.5 px-3 pb-3 text-xs text-muted-foreground">
            <ExternalLink size={12} aria-hidden="true" />
            Try it right here in chat
          </div>
        </Show>
      </div>
    </Show>
  )
}
