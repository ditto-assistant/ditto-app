import {
  BadgeDollarSign,
  Brain,
  Image,
  ShieldCheck,
  Sparkles,
} from "lucide-solid"
import { Component, For, Show } from "solid-js"
import {
  FilterValues,
  ModelFilterOption,
  ModelFilterOptions,
} from "@/hooks/useAllServices"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { cn } from "@/lib/utils"
import { getModelIcon } from "@/lib/vendor-utils"
import { Vendor } from "@/types/llm"

interface ModelFiltersProps {
  activeFilters: FilterValues
  setActiveFilters: (filters: FilterValues) => void
  filterType: "prompt"
  groupedModels: Record<string, unknown>
  filterOptions: ModelFilterOptions
  orientation?: "vertical" | "horizontal"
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

  const orientation = () => props.orientation ?? "vertical"
  const providerOptions = () => props.filterOptions.providers
  const capabilityOptions = () => props.filterOptions.capabilities

  const renderProviderIcon = (provider: ModelFilterOption) =>
    getModelIcon(provider.id, provider.id as Vendor, "w-4 h-4") ?? (
      <Sparkles class="w-4 h-4" />
    )

  const renderCapabilityIcon = (id: string) => {
    switch (id) {
      case "free":
        return <BadgeDollarSign class="w-4 h-4" />
      case "recommended":
        return <Sparkles class="w-4 h-4" />
      case "image":
        return <Image class="w-4 h-4" />
      case "reasoning":
        return <Brain class="w-4 h-4" />
      case "zero_data_retention":
        return <ShieldCheck class="w-4 h-4" />
      default:
        return <Sparkles class="w-4 h-4" />
    }
  }

  return (
    <Show
      when={orientation() === "vertical"}
      fallback={
        // Horizontal Layout (Mobile)
        <div class="flex items-center gap-2 overflow-x-auto no-scrollbar px-4 py-2 pb-4 mask-linear-x">
          <For each={providerOptions()}>
            {(provider) => (
              <button
                onClick={() => toggleFilter("vendor", provider.id)}
                data-selected={
                  props.activeFilters.vendor === provider.id ? "" : undefined
                }
                class={cn(
                  "flex items-center gap-2 h-9 px-4 whitespace-nowrap cursor-pointer rounded-full border transition-colors",
                  "text-muted-foreground hover:text-foreground hover:bg-muted/50 border-border",
                  "data-[selected]:bg-primary data-[selected]:text-primary-foreground data-[selected]:border-primary"
                )}
              >
                {renderProviderIcon(provider)}
                {provider.label}
                <span class="text-[10px] opacity-70">{provider.count}</span>
              </button>
            )}
          </For>

          <Show when={capabilityOptions().length > 0}>
            <div class="w-px h-6 bg-border mx-1 shrink-0" />

            <For each={capabilityOptions()}>
              {(item) => (
                <button
                  type="button"
                  class={cn(
                    "flex items-center gap-2 h-9 px-4 whitespace-nowrap cursor-pointer rounded-full border transition-colors",
                    "text-muted-foreground hover:text-foreground hover:bg-muted/50 border-border",
                    "data-[selected]:bg-primary data-[selected]:text-primary-foreground data-[selected]:border-primary"
                  )}
                  data-selected={
                    props.activeFilters.capability === item.id ? "" : undefined
                  }
                  onClick={() => toggleFilter("capability", item.id)}
                >
                  {renderCapabilityIcon(item.id)}
                  {item.label}
                  <span class="text-[10px] opacity-70">{item.count}</span>
                </button>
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
          <For each={providerOptions()}>
            {(provider) => (
              <button
                onClick={() => toggleFilter("vendor", provider.id)}
                data-selected={
                  props.activeFilters.vendor === provider.id ? "" : undefined
                }
                class={cn(
                  "w-full flex items-center gap-3 px-4 py-2 text-sm font-medium transition-colors rounded-md",
                  "text-muted-foreground hover:text-foreground hover:bg-muted/50",
                  "data-[selected]:bg-muted data-[selected]:text-foreground"
                )}
              >
                {renderProviderIcon(provider)}
                <span class="min-w-0 flex-1 text-left">{provider.label}</span>
                <span class="text-xs font-normal text-muted-foreground">
                  {provider.count}
                </span>
              </button>
            )}
          </For>
        </div>

        <Show when={capabilityOptions().length > 0}>
          <div class="space-y-1">
            <h3 class="px-4 text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">
              Capabilities
            </h3>
            <For each={capabilityOptions()}>
              {(option) => (
                <button
                  type="button"
                  onClick={() => toggleFilter("capability", option.id)}
                  data-selected={
                    props.activeFilters.capability === option.id
                      ? ""
                      : undefined
                  }
                  class={cn(
                    "w-full flex items-center gap-3 px-4 py-2 text-sm font-medium transition-colors rounded-md",
                    "text-muted-foreground hover:text-foreground hover:bg-muted/50",
                    "data-[selected]:bg-muted data-[selected]:text-foreground"
                  )}
                >
                  {renderCapabilityIcon(option.id)}
                  <span class="min-w-0 flex-1 text-left">{option.label}</span>
                  <span class="text-xs font-normal text-muted-foreground">
                    {option.count}
                  </span>
                </button>
              )}
            </For>
          </div>
        </Show>
      </div>
    </Show>
  )
}

/** @public - Used by ModelPreferencesModal */
export default ModelFilters
