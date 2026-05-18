import {
  ArrowDownWideNarrow,
  ArrowUpWideNarrow,
  AudioLines,
  BadgeDollarSign,
  Brain,
  ChevronDown,
  Gauge,
  Image,
  ShieldCheck,
  Sparkles,
} from "lucide-solid"
import { Component, createMemo, createSignal, For, JSX, Show } from "solid-js"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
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
  const inputModalityOptions = () => props.filterOptions.inputModalities
  const [filtersExpanded, setFiltersExpanded] = createSignal(false)
  const contextOptions = [
    { id: "32000", label: "32k+" },
    { id: "128000", label: "128k+" },
    { id: "1000000", label: "1M+" },
  ]
  const activeSecondaryFilterCount = createMemo(() => {
    let count = 0
    if (props.activeFilters.vendor) count += 1
    if (props.activeFilters.minContextLength) count += 1
    if (props.activeFilters.capability) count += 1
    return count
  })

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
      case "audio":
        return <AudioLines class="w-4 h-4" />
      case "reasoning":
        return <Brain class="w-4 h-4" />
      case "zero_data_retention":
        return <ShieldCheck class="w-4 h-4" />
      default:
        return <Sparkles class="w-4 h-4" />
    }
  }

  const renderModalityIcon = (id: string) => {
    switch (id) {
      case "image":
        return <Image class="w-4 h-4" />
      case "audio":
        return <AudioLines class="w-4 h-4" />
      default:
        return <Sparkles class="w-4 h-4" />
    }
  }

  const FilterChip: Component<{
    selected: boolean
    onClick: () => void
    children: JSX.Element
  }> = (chipProps) => (
    <button
      type="button"
      onClick={chipProps.onClick}
      data-selected={chipProps.selected ? "" : undefined}
      class={cn(
        "flex h-9 items-center gap-2 whitespace-nowrap rounded-full border px-4 text-sm transition-colors",
        "border-border text-muted-foreground hover:bg-muted/50 hover:text-foreground",
        "data-[selected]:border-primary data-[selected]:bg-primary data-[selected]:text-primary-foreground"
      )}
    >
      {chipProps.children}
    </button>
  )

  return (
    <Show
      when={orientation() === "vertical"}
      fallback={
        // Wrapped Layout (Mobile)
        <div class="space-y-2 px-4 py-2 pb-3">
          <div class="flex flex-wrap items-center gap-2">
            <FilterChip
              selected={props.activeFilters.pricing === "free"}
              onClick={() => toggleFilter("pricing", "free")}
            >
              <BadgeDollarSign class="w-4 h-4" />
              Free
            </FilterChip>
            <FilterChip
              selected={props.activeFilters.pricing === "paid"}
              onClick={() => toggleFilter("pricing", "paid")}
            >
              <BadgeDollarSign class="w-4 h-4" />
              Paid
            </FilterChip>
            <FilterChip
              selected={props.activeFilters.releaseSort === "release_desc"}
              onClick={() =>
                props.setActiveFilters({
                  ...props.activeFilters,
                  releaseSort: "release_desc",
                })
              }
            >
              <ArrowDownWideNarrow class="w-4 h-4" />
              Newest
            </FilterChip>
            <FilterChip
              selected={props.activeFilters.releaseSort === "release_asc"}
              onClick={() =>
                props.setActiveFilters({
                  ...props.activeFilters,
                  releaseSort: "release_asc",
                })
              }
            >
              <ArrowUpWideNarrow class="w-4 h-4" />
              Oldest
            </FilterChip>
            <FilterChip
              selected={props.activeFilters.zdrOnly}
              onClick={() => toggleFilter("zdrOnly", true)}
            >
              <ShieldCheck class="w-4 h-4" />
              ZDR
            </FilterChip>
          </div>

          <Show when={inputModalityOptions().length > 0}>
            <div class="flex flex-wrap items-center gap-2">
              <For each={inputModalityOptions()}>
                {(item) => (
                  <FilterChip
                    selected={props.activeFilters.inputModality === item.id}
                    onClick={() => toggleFilter("inputModality", item.id)}
                  >
                    {renderModalityIcon(item.id)}
                    {item.label}
                    <span class="text-[10px] opacity-70">{item.count}</span>
                  </FilterChip>
                )}
              </For>
            </div>
          </Show>

          <Collapsible
            open={filtersExpanded()}
            onOpenChange={setFiltersExpanded}
          >
            <CollapsibleTrigger asChild>
              <button
                type="button"
                class={cn(
                  "flex h-8 items-center gap-1.5 rounded-full px-1.5 text-xs font-medium",
                  "text-muted-foreground transition-colors hover:text-foreground"
                )}
                aria-label={
                  filtersExpanded()
                    ? "Hide model filters"
                    : "Show more model filters"
                }
              >
                <ChevronDown
                  class={cn(
                    "h-3.5 w-3.5 transition-transform",
                    filtersExpanded() && "rotate-180"
                  )}
                />
                <span>
                  {filtersExpanded() ? "Fewer filters" : "More filters"}
                </span>
                <Show when={activeSecondaryFilterCount() > 0}>
                  <span class="rounded-full bg-primary px-1.5 py-0.5 text-[10px] leading-none text-primary-foreground">
                    {activeSecondaryFilterCount()}
                  </span>
                </Show>
              </button>
            </CollapsibleTrigger>
            <CollapsibleContent>
              <div class="max-h-48 space-y-2 overflow-y-auto overscroll-contain pt-1 pb-1">
                <Show when={providerOptions().length > 0}>
                  <div class="flex flex-wrap items-center gap-2">
                    <For each={providerOptions()}>
                      {(provider) => (
                        <button
                          type="button"
                          onClick={() => toggleFilter("vendor", provider.id)}
                          data-selected={
                            props.activeFilters.vendor === provider.id
                              ? ""
                              : undefined
                          }
                          class={cn(
                            "flex h-9 items-center gap-2 rounded-full border px-4 text-sm transition-colors",
                            "whitespace-nowrap text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                            "data-[selected]:border-primary data-[selected]:bg-primary data-[selected]:text-primary-foreground"
                          )}
                        >
                          {renderProviderIcon(provider)}
                          {provider.label}
                          <span class="text-[10px] opacity-70">
                            {provider.count}
                          </span>
                        </button>
                      )}
                    </For>
                  </div>
                </Show>

                <div class="flex flex-wrap items-center gap-2">
                  <For each={contextOptions}>
                    {(item) => (
                      <FilterChip
                        selected={
                          props.activeFilters.minContextLength === item.id
                        }
                        onClick={() =>
                          toggleFilter("minContextLength", item.id)
                        }
                      >
                        <Gauge class="w-4 h-4" />
                        {item.label}
                      </FilterChip>
                    )}
                  </For>
                </div>

                <Show when={capabilityOptions().length > 0}>
                  <div class="flex flex-wrap items-center gap-2">
                    <For each={capabilityOptions()}>
                      {(item) => (
                        <button
                          type="button"
                          class={cn(
                            "flex h-9 items-center gap-2 rounded-full border px-4 text-sm transition-colors",
                            "whitespace-nowrap text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                            "data-[selected]:border-primary data-[selected]:bg-primary data-[selected]:text-primary-foreground"
                          )}
                          data-selected={
                            props.activeFilters.capability === item.id
                              ? ""
                              : undefined
                          }
                          onClick={() => toggleFilter("capability", item.id)}
                        >
                          {renderCapabilityIcon(item.id)}
                          {item.label}
                          <span class="text-[10px] opacity-70">
                            {item.count}
                          </span>
                        </button>
                      )}
                    </For>
                  </div>
                </Show>
              </div>
            </CollapsibleContent>
          </Collapsible>
        </div>
      }
    >
      <div class="flex h-full min-h-0 flex-col gap-6 overflow-y-auto overscroll-contain py-4 pr-2 pb-8">
        <div class="space-y-2 px-4">
          <h3 class="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
            Pricing
          </h3>
          <div class="grid grid-cols-2 gap-2">
            <button
              type="button"
              data-selected={
                props.activeFilters.pricing === "free" ? "" : undefined
              }
              onClick={() => toggleFilter("pricing", "free")}
              class={cn(
                "flex items-center justify-center gap-2 rounded-md border px-3 py-2 text-sm transition-colors",
                "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                "data-[selected]:border-primary data-[selected]:bg-muted data-[selected]:text-foreground"
              )}
            >
              <BadgeDollarSign class="h-4 w-4" />
              Free
            </button>
            <button
              type="button"
              data-selected={
                props.activeFilters.pricing === "paid" ? "" : undefined
              }
              onClick={() => toggleFilter("pricing", "paid")}
              class={cn(
                "flex items-center justify-center gap-2 rounded-md border px-3 py-2 text-sm transition-colors",
                "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                "data-[selected]:border-primary data-[selected]:bg-muted data-[selected]:text-foreground"
              )}
            >
              <BadgeDollarSign class="h-4 w-4" />
              Paid
            </button>
          </div>
        </div>

        <div class="space-y-2 px-4">
          <h3 class="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
            Release
          </h3>
          <div class="grid grid-cols-2 gap-2">
            <button
              type="button"
              data-selected={
                props.activeFilters.releaseSort === "release_desc"
                  ? ""
                  : undefined
              }
              onClick={() =>
                props.setActiveFilters({
                  ...props.activeFilters,
                  releaseSort: "release_desc",
                })
              }
              class={cn(
                "flex items-center justify-center gap-2 rounded-md border px-3 py-2 text-sm transition-colors",
                "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                "data-[selected]:border-primary data-[selected]:bg-muted data-[selected]:text-foreground"
              )}
            >
              <ArrowDownWideNarrow class="h-4 w-4" />
              Newest
            </button>
            <button
              type="button"
              data-selected={
                props.activeFilters.releaseSort === "release_asc"
                  ? ""
                  : undefined
              }
              onClick={() =>
                props.setActiveFilters({
                  ...props.activeFilters,
                  releaseSort: "release_asc",
                })
              }
              class={cn(
                "flex items-center justify-center gap-2 rounded-md border px-3 py-2 text-sm transition-colors",
                "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                "data-[selected]:border-primary data-[selected]:bg-muted data-[selected]:text-foreground"
              )}
            >
              <ArrowUpWideNarrow class="h-4 w-4" />
              Oldest
            </button>
          </div>
        </div>

        <Show when={inputModalityOptions().length > 0}>
          <div class="space-y-1">
            <h3 class="px-4 text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">
              Input
            </h3>
            <For each={inputModalityOptions()}>
              {(option) => (
                <button
                  type="button"
                  onClick={() => toggleFilter("inputModality", option.id)}
                  data-selected={
                    props.activeFilters.inputModality === option.id
                      ? ""
                      : undefined
                  }
                  class={cn(
                    "w-full flex items-center gap-3 px-4 py-2 text-sm font-medium transition-colors rounded-md",
                    "text-muted-foreground hover:text-foreground hover:bg-muted/50",
                    "data-[selected]:bg-muted data-[selected]:text-foreground"
                  )}
                >
                  {renderModalityIcon(option.id)}
                  <span class="min-w-0 flex-1 text-left">{option.label}</span>
                  <span class="text-xs font-normal text-muted-foreground">
                    {option.count}
                  </span>
                </button>
              )}
            </For>
          </div>
        </Show>

        <div class="space-y-1">
          <h3 class="px-4 text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">
            Context
          </h3>
          <For each={contextOptions}>
            {(option) => (
              <button
                type="button"
                onClick={() => toggleFilter("minContextLength", option.id)}
                data-selected={
                  props.activeFilters.minContextLength === option.id
                    ? ""
                    : undefined
                }
                class={cn(
                  "w-full flex items-center gap-3 px-4 py-2 text-sm font-medium transition-colors rounded-md",
                  "text-muted-foreground hover:text-foreground hover:bg-muted/50",
                  "data-[selected]:bg-muted data-[selected]:text-foreground"
                )}
              >
                <Gauge class="h-4 w-4" />
                <span class="min-w-0 flex-1 text-left">{option.label}</span>
              </button>
            )}
          </For>
        </div>

        <div class="space-y-1">
          <h3 class="px-4 text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">
            Privacy
          </h3>
          <button
            type="button"
            onClick={() => toggleFilter("zdrOnly", true)}
            data-selected={props.activeFilters.zdrOnly ? "" : undefined}
            class={cn(
              "w-full flex items-center gap-3 px-4 py-2 text-sm font-medium transition-colors rounded-md",
              "text-muted-foreground hover:text-foreground hover:bg-muted/50",
              "data-[selected]:bg-muted data-[selected]:text-foreground"
            )}
          >
            <ShieldCheck class="h-4 w-4" />
            <span class="min-w-0 flex-1 text-left">ZDR only</span>
          </button>
        </div>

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
