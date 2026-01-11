import { Component, For, JSX, Show } from "solid-js"
import { FilterValues } from "@/hooks/useAllServices"
import { SiAnthropic, SiGoogle, SiOpenai, SiX } from "@/lib/brand-icons"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { cn } from "@/lib/utils"
import { Badge } from "../ui/badge"

interface ModelFiltersProps {
  activeFilters: FilterValues
  setActiveFilters: (filters: FilterValues) => void
  filterType: "prompt" | "image"
  groupedModels: Record<string, unknown>
  orientation?: "vertical" | "horizontal"
}

interface NavItem {
  id: string
  label: string
  icon: JSX.Element
  isActive: boolean
  onClick: () => void
}

export const ModelFilters: Component<ModelFiltersProps> = (props) => {
  // Toggle filter values
  const toggleFilter = (
    filterKey: keyof FilterValues,
    value: string | boolean | null
  ) => {
    triggerHaptic(HapticPattern.Light)

    // Handle boolean toggles (like imageSupport)
    if (typeof value === "boolean") {
      props.setActiveFilters({
        ...props.activeFilters,
        [filterKey]: !props.activeFilters[filterKey as keyof FilterValues], // toggle boolean
      })
      return
    }

    // Handle string toggles
    props.setActiveFilters({
      ...props.activeFilters,
      [filterKey]:
        props.activeFilters[filterKey as keyof FilterValues] === value
          ? null
          : value,
    })
  }

  // Define navigation items ("Playlists")
  const navItems: NavItem[] = []

  const providers = [
    { id: "openai", label: "OpenAI", icon: <SiOpenai class="w-4 h-4" /> },
    {
      id: "anthropic",
      label: "Anthropic",
      icon: <SiAnthropic class="w-4 h-4" />,
    },
    { id: "google", label: "Google", icon: <SiGoogle class="w-4 h-4" /> },
    { id: "xai", label: "xAI", icon: <SiX class="w-4 h-4" /> },
  ]

  const orientation = () => props.orientation ?? "vertical"

  return (
    <Show
      when={orientation() === "vertical"}
      fallback={
        // Horizontal Layout (Mobile)
        <div class="flex items-center gap-2 overflow-x-auto no-scrollbar px-4 py-2 pb-4 mask-linear-x">
          <For each={providers}>
            {(provider) => {
              const isSelected = () =>
                props.activeFilters.vendor === provider.id ||
                props.activeFilters.provider === provider.id
              return (
                <button
                  onClick={() =>
                    toggleFilter(
                      props.filterType === "image" ? "provider" : "vendor",
                      provider.id
                    )
                  }
                  data-selected={isSelected() ? "" : undefined}
                  class={cn(
                    "flex items-center gap-2 h-9 px-4 whitespace-nowrap cursor-pointer rounded-full border transition-colors",
                    "text-muted-foreground hover:text-foreground hover:bg-muted/50 border-border",
                    "data-[selected]:bg-primary data-[selected]:text-primary-foreground data-[selected]:border-primary"
                  )}
                >
                  {provider.icon}
                  {provider.label}
                </button>
              )
            }}
          </For>

          <Show when={navItems.length > 0}>
            <div class="w-px h-6 bg-border mx-1 shrink-0" />

            <For each={navItems}>
              {(item) => (
                <Badge
                  variant={item.isActive ? "default" : "secondary"}
                  class={cn(
                    "flex items-center gap-2 h-9 px-4 whitespace-nowrap transition-all cursor-pointer",
                    !item.isActive &&
                      "bg-muted hover:bg-muted/80 font-normal text-muted-foreground"
                  )}
                  onClick={item.onClick}
                >
                  {item.icon}
                  {item.label}
                </Badge>
              )}
            </For>
          </Show>
        </div>
      }
    >
      <div class="flex flex-col gap-6 py-4 pr-2 h-full">
        {/* Providers */}
        <div class="space-y-1">
          <h3 class="px-4 text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">
            Providers
          </h3>
          <For each={providers}>
            {(provider) => {
              const isSelected = () =>
                props.activeFilters.vendor === provider.id ||
                props.activeFilters.provider === provider.id
              return (
                <button
                  onClick={() =>
                    toggleFilter(
                      props.filterType === "image" ? "provider" : "vendor",
                      provider.id
                    )
                  }
                  data-selected={isSelected() ? "" : undefined}
                  class={cn(
                    "w-full flex items-center gap-3 px-4 py-2 text-sm font-medium transition-colors rounded-md",
                    "text-muted-foreground hover:text-foreground hover:bg-muted/50",
                    "data-[selected]:bg-muted data-[selected]:text-foreground"
                  )}
                >
                  {provider.icon}
                  {provider.label}
                </button>
              )
            }}
          </For>
        </div>
      </div>
    </Show>
  )
}

/** @public - Used by ModelPreferencesModal */
export default ModelFilters
