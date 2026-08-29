import { ArrowRight, Compass, ExternalLink, Info, Lock } from "lucide-solid"
import { type Component, createSignal, For, Show } from "solid-js"
import { Dynamic } from "solid-js/web"
import { z } from "zod"
import { parseCapabilityDeepLink } from "@/capabilities"
import { Button } from "@/components/ui/button"
import { useComposeContext } from "@/contexts/ComposeContext"
import {
  normalizeSettingsSurfaceTab,
  requestSettings,
  setSettingsSurfaceTab,
  type SettingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import { msg, T, useT, Var } from "@/i18n"
import { track } from "@/lib/analytics"
import { cn } from "@/lib/utils"
import { consoleSurfaceForSettingsTab, openConsole } from "@/lib/consoleLinks"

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
  "github-connected": msg("GitHub connected"),
  "gmail-connected": msg("Gmail connected"),
  "calendar-connected": msg("Google Calendar connected"),
  "docs-connected": msg("Google Docs connected"),
  "sheets-connected": msg("Google Sheets connected"),
  "dev-mode": msg("Developer mode"),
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

/** Resolve a capability deep link to a Settings tab the app can open, if any. */
function settingsTabFor(deepLink: string): SettingsSurfaceTab | null {
  const target = parseCapabilityDeepLink(deepLink)
  if (target?.type !== "settings-tab") return null
  return normalizeSettingsSurfaceTab(target.tab)
}

export const WalkthroughCard: Component<{
  walkthrough: CapabilityWalkthrough
}> = (props) => {
  const t = useT()
  const compose = useComposeContext()
  const caps = () => props.walkthrough.capabilities
  const [selected, setSelected] = createSignal(0)
  const current = () => caps()[selected()]
  // Concept entries explain "how Ditto works" — render them as an explainer
  // (plain points, no numbered steps, no "try it in chat" footer) rather than a
  // procedural walkthrough.
  const isConcept = () => current()?.kind === "concept"

  const openCurrent = () => {
    const cap = current()
    if (!cap) return
    const tab = settingsTabFor(cap.deep_link)
    if (!tab) return
    track("capability_walkthrough", { action: "open", context: tab })
    const consoleSurface = consoleSurfaceForSettingsTab(tab)
    if (consoleSurface) {
      void openConsole(consoleSurface)
      return
    }
    setSettingsSurfaceTab(tab)
    requestSettings()
  }

  // For in-chat capabilities (image gen, web search…) the walkthrough has no
  // settings tab to open, so the CTA prefills an example query and focuses the
  // composer — same affordance Quick Search gives. Only prefills an empty draft
  // so we never clobber what the user is typing.
  const tryInChat = () => {
    const cap = current()
    if (!cap) return
    track("capability_walkthrough", {
      action: "try_in_chat",
      context: cap.title,
    })
    const example = cap.example_queries[0]
    if (example && !compose.message().trim()) compose.setMessage(example)
    compose.focusMainInput()
  }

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
          <T>
            I couldn't match that to a specific Ditto feature. Tell me what
            you're trying to do and I'll point you to the right place.
          </T>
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
              {isConcept() ? <T>How Ditto works</T> : <T>Walkthrough</T>}
            </div>
            <div class="truncate text-xs text-muted-foreground">
              {isConcept() ? (
                <T>A look under the hood</T>
              ) : (
                <T>Step-by-step inside Ditto</T>
              )}
            </div>
          </div>
        </div>

        {/* Selector when several flows match the request. */}
        <Show when={caps().length > 1}>
          <div
            class="flex flex-wrap gap-1.5 px-3 pb-1"
            role="tablist"
            aria-label={t(msg("Matching features"))}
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
              <T>Requires</T>{" "}
              {current()
                ?.requires.map((r) => t(requiresLabel(r)))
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
        </div>

        <Show when={current() && settingsTabFor(current()!.deep_link)}>
          <div class="px-3 pb-3">
            <Button size="sm" onClick={openCurrent}>
              <T>
                Open <Var>{current()?.title}</Var>
              </T>
              <ArrowRight size={14} class="ml-1.5" />
            </Button>
          </div>
        </Show>
        <Show
          when={
            current() && !isConcept() && !settingsTabFor(current()!.deep_link)
          }
        >
          <div class="px-3 pb-3">
            <button
              type="button"
              onClick={tryInChat}
              class="flex items-center gap-1.5 text-xs text-[var(--construction-purple-text)] hover:underline"
            >
              <ExternalLink size={12} aria-hidden="true" />
              {current() && current()!.example_queries.length > 0 ? (
                <T>Try it right here in chat</T>
              ) : (
                <T>Ask me to do it right here in chat</T>
              )}
            </button>
          </div>
        </Show>
        <Show when={isConcept()}>
          <div class="px-3 pb-3 text-xs text-muted-foreground">
            <T>Ask a follow-up and I'll go deeper.</T>
          </div>
        </Show>
      </div>
    </Show>
  )
}
