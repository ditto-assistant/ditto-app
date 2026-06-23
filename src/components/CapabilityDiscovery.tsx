import {
  Calendar,
  Globe,
  type LucideProps,
  Luggage,
  Mic,
  Network,
  Paperclip,
  Sparkles,
  Terminal,
} from "lucide-solid"
import { type Component, For, Show } from "solid-js"
import { useComposeContext } from "@/contexts/ComposeContext"
import {
  normalizeSettingsSurfaceTab,
  requestSettings,
  setSettingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import {
  type Capability,
  getCapability,
  parseCapabilityDeepLink,
} from "@/capabilities"
import { track } from "@/lib/analytics"
import { cn } from "@/lib/utils"

/**
 * "What can Ditto do?" — a compact, curated set of marquee capabilities shown on
 * the new-chat empty state. Clicking a chip either jumps to the relevant
 * Settings tab (for settings-backed features) or prefills an example prompt so
 * the user can try it with one tap. The full catalog is searchable via ⌘K.
 */
const HIGHLIGHTS: { id: string; icon: Component<LucideProps> }[] = [
  { id: "agent.image-generation", icon: Sparkles },
  { id: "agent.web-search", icon: Globe },
  { id: "agent.code-jobs", icon: Terminal },
  { id: "action.attach-files", icon: Paperclip },
  { id: "memory.atlas", icon: Network },
  { id: "action.voice-input", icon: Mic },
  { id: "integration.calendar", icon: Calendar },
  { id: "settings.passport", icon: Luggage },
]

const CapabilityDiscovery: Component = () => {
  const { focusMainInput, message, setMessage } = useComposeContext()

  const highlights = HIGHLIGHTS.map((h) => {
    const capability = getCapability(h.id)
    return capability ? { capability, icon: h.icon } : null
  }).filter(
    (h): h is { capability: Capability; icon: Component<LucideProps> } =>
      Boolean(h)
  )

  const activate = (capability: Capability) => {
    track("new_chat", { action: "capability_click", context: capability.id })

    // Settings-backed capability → open its tab directly.
    const target = parseCapabilityDeepLink(capability.deepLink)
    if (target?.type === "settings-tab") {
      const tab = normalizeSettingsSurfaceTab(target.tab)
      if (tab) {
        setSettingsSurfaceTab(tab)
        requestSettings()
        return
      }
    }

    // Otherwise prefill an example prompt and focus the composer so the user
    // can send it as-is or tweak it — but never overwrite an in-progress draft.
    const example = capability.exampleQueries[0]
    if (example && !message().trim()) setMessage(example)
    focusMainInput()
  }

  return (
    <Show when={highlights.length > 0}>
      <div class="new-chat-capabilities flex flex-col items-center gap-2">
        <p class="text-xs font-medium text-muted-foreground">
          What can Ditto do?
        </p>
        {/* Single non-wrapping, horizontally scrollable row — keeps a constant
            one-row height so the chips always clear the floating composer
            instead of wrapping down behind it. Scrollbar hidden; snap for feel. */}
        <ul
          class={cn(
            "m-0 flex w-full list-none snap-x gap-2 overflow-x-auto p-0",
            "flex-nowrap justify-start px-1 sm:justify-center",
            "[scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          )}
          aria-label="Things you can do with Ditto"
        >
          <For each={highlights}>
            {(item) => {
              const Icon = item.icon
              return (
                <li class="shrink-0 snap-start">
                  <button
                    type="button"
                    onClick={() => activate(item.capability)}
                    title={item.capability.summary}
                    aria-label={`${item.capability.title} — ${item.capability.summary}`}
                    class={cn(
                      "inline-flex items-center gap-1.5 rounded-full border border-border bg-card",
                      "px-3 py-1.5 text-xs font-medium text-foreground shadow-paper transition-colors",
                      "hover:bg-muted focus:outline-none focus:ring-2 focus:ring-primary/40"
                    )}
                  >
                    <Icon class="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                    <span class="whitespace-nowrap">
                      {item.capability.title}
                    </span>
                  </button>
                </li>
              )
            }}
          </For>
        </ul>
      </div>
    </Show>
  )
}

export default CapabilityDiscovery
