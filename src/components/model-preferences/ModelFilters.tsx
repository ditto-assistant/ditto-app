import {
  ArrowDownWideNarrow,
  ArrowUpWideNarrow,
  AudioLines,
  BadgeDollarSign,
  Brain,
  ChevronDown,
  FileText,
  Gauge,
  Image,
  ShieldCheck,
  Sparkles,
  Type,
  Video,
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
import { msg, T, useT } from "@/i18n"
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
  orientation?: "vertical" | "horizontal" | "panel" | "quick"
}

export const ModelFilters: Component<ModelFiltersProps> = (props) => {
  const t = useT()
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
      case "text":
        return <Type class="w-4 h-4" />
      case "image":
        return <Image class="w-4 h-4" />
      case "video":
        return <Video class="w-4 h-4" />
      case "audio":
        return <AudioLines class="w-4 h-4" />
      case "file":
        return <FileText class="w-4 h-4" />
      default:
        return <Sparkles class="w-4 h-4" />
    }
  }

  const compactModalityLabel = (id: string, label: string) => {
    switch (id) {
      case "image":
        return t(msg("Img"))
      case "video":
        return t(msg("Vid"))
      case "audio":
        return t(msg("Aud"))
      case "file":
        return t(msg("File"))
      case "text":
        return t(msg("Text"))
      default:
        return label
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
      aria-pressed={!!chipProps.selected}
      data-selected={chipProps.selected ? "" : undefined}
      class={cn(
        "flex h-11 items-center gap-2 whitespace-nowrap rounded-full border px-4 text-sm transition-colors",
        "border-border text-muted-foreground hover:bg-muted/50 hover:text-foreground",
        "data-[selected]:border-primary data-[selected]:bg-primary data-[selected]:text-primary-foreground"
      )}
    >
      {chipProps.children}
    </button>
  )

  const CompactFilterGroup: Component<{
    label: string
    children: JSX.Element
  }> = (groupProps) => (
    <div
      role="group"
      aria-label={groupProps.label}
      class="inline-flex shrink-0 items-center rounded-full border border-border bg-background p-0.5"
    >
      {groupProps.children}
    </div>
  )

  const CompactSegment: Component<{
    selected: boolean
    onClick: () => void
    children: JSX.Element
    ariaLabel: string
  }> = (segmentProps) => (
    <button
      type="button"
      aria-label={segmentProps.ariaLabel}
      aria-pressed={segmentProps.selected}
      onClick={segmentProps.onClick}
      data-selected={segmentProps.selected ? "" : undefined}
      class={cn(
        "flex h-11 min-w-11 items-center justify-center gap-1 rounded-full px-2 text-xs font-medium transition-colors",
        "text-muted-foreground hover:bg-accent hover:text-foreground",
        "data-[selected]:bg-accent data-[selected]:text-foreground"
      )}
    >
      {segmentProps.children}
    </button>
  )

  return (
    <Show
      when={orientation() !== "horizontal" && orientation() !== "quick"}
      fallback={
        // Single-row quick filters (Mobile)
        <div class="min-w-0 max-w-full px-3 py-2">
          <Collapsible
            open={filtersExpanded()}
            onOpenChange={setFiltersExpanded}
          >
            <div class="space-y-2">
              <div
                class={cn(
                  "flex min-w-0 max-w-full items-center gap-1.5 pb-0.5",
                  orientation() === "quick"
                    ? "flex-wrap"
                    : "overflow-x-auto overscroll-x-contain"
                )}
                data-model-quick-filters="true"
                aria-label={t(msg("Quick model filters"))}
                style={{ "-webkit-overflow-scrolling": "touch" }}
              >
                <CompactFilterGroup label={t(msg("Pricing"))}>
                  <CompactSegment
                    selected={props.activeFilters.pricing === "free"}
                    onClick={() => toggleFilter("pricing", "free")}
                    ariaLabel={t(msg("Show free models"))}
                  >
                    <T>Free</T>
                  </CompactSegment>
                  <CompactSegment
                    selected={props.activeFilters.pricing === "paid"}
                    onClick={() => toggleFilter("pricing", "paid")}
                    ariaLabel={t(msg("Show paid models"))}
                  >
                    <T>Paid</T>
                  </CompactSegment>
                </CompactFilterGroup>

                <CompactFilterGroup label={t(msg("Release order"))}>
                  <CompactSegment
                    selected={
                      props.activeFilters.releaseSort === "release_desc"
                    }
                    onClick={() =>
                      props.setActiveFilters({
                        ...props.activeFilters,
                        releaseSort: "release_desc",
                      })
                    }
                    ariaLabel={t(msg("Sort by newest models"))}
                  >
                    <Show when={orientation() !== "quick"}>
                      <ArrowDownWideNarrow class="h-3.5 w-3.5" />
                    </Show>
                    <Show
                      when={orientation() === "quick"}
                      fallback={<T>New</T>}
                    >
                      <T>Newest</T>
                    </Show>
                  </CompactSegment>
                  <Show when={orientation() !== "quick"}>
                    <CompactSegment
                      selected={
                        props.activeFilters.releaseSort === "release_asc"
                      }
                      onClick={() =>
                        props.setActiveFilters({
                          ...props.activeFilters,
                          releaseSort: "release_asc",
                        })
                      }
                      ariaLabel={t(msg("Sort by oldest models"))}
                    >
                      <ArrowUpWideNarrow class="h-3.5 w-3.5" />
                      <T>Old</T>
                    </CompactSegment>
                  </Show>
                </CompactFilterGroup>

                <CompactFilterGroup label={t(msg("Privacy"))}>
                  <Show when={orientation() !== "quick"}>
                    <CompactSegment
                      selected={!props.activeFilters.zdrOnly}
                      onClick={() =>
                        props.setActiveFilters({
                          ...props.activeFilters,
                          zdrOnly: false,
                        })
                      }
                      ariaLabel={t(msg("Show all data retention policies"))}
                    >
                      <T>All</T>
                    </CompactSegment>
                  </Show>
                  <CompactSegment
                    selected={props.activeFilters.zdrOnly}
                    onClick={() =>
                      props.setActiveFilters({
                        ...props.activeFilters,
                        zdrOnly:
                          orientation() === "quick"
                            ? !props.activeFilters.zdrOnly
                            : true,
                      })
                    }
                    ariaLabel={t(msg("Show zero data retention models"))}
                  >
                    <ShieldCheck class="h-3.5 w-3.5" />
                    ZDR
                  </CompactSegment>
                </CompactFilterGroup>

                <Show
                  when={
                    orientation() !== "quick" &&
                    inputModalityOptions().length > 0
                  }
                >
                  <CompactFilterGroup label={t(msg("Input type"))}>
                    <For each={inputModalityOptions()}>
                      {(item) => (
                        <CompactSegment
                          selected={
                            props.activeFilters.inputModality === item.id
                          }
                          onClick={() => toggleFilter("inputModality", item.id)}
                          ariaLabel={t(msg("Show {{label}} input models"), {
                            label: item.label,
                          })}
                        >
                          {compactModalityLabel(item.id, item.label)}
                        </CompactSegment>
                      )}
                    </For>
                  </CompactFilterGroup>
                </Show>

                <Show when={orientation() !== "quick"}>
                  <CollapsibleTrigger
                    type="button"
                    class={cn(
                      "flex h-11 shrink-0 items-center gap-1.5 rounded-lg border border-border px-3 text-xs font-medium",
                      "text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground"
                    )}
                    aria-label={
                      filtersExpanded()
                        ? t(msg("Hide model filters"))
                        : t(msg("Show more model filters"))
                    }
                  >
                    <ChevronDown
                      class={cn(
                        "h-3.5 w-3.5 transition-transform",
                        filtersExpanded() && "rotate-180"
                      )}
                    />
                    <span>{filtersExpanded() ? <T>Less</T> : <T>More</T>}</span>
                    <Show when={activeSecondaryFilterCount() > 0}>
                      <span class="rounded-full bg-primary px-1.5 py-0.5 text-[10px] leading-none text-primary-foreground">
                        {activeSecondaryFilterCount()}
                      </span>
                    </Show>
                  </CollapsibleTrigger>
                </Show>
              </div>

              <CollapsibleContent>
                <div class="max-h-48 space-y-2 overflow-y-auto overscroll-contain pt-1 pb-1">
                  <Show when={providerOptions().length > 0}>
                    <div class="flex flex-wrap items-center gap-2">
                      <For each={providerOptions()}>
                        {(provider) => (
                          <button
                            type="button"
                            onClick={() => toggleFilter("vendor", provider.id)}
                            aria-pressed={
                              !!(props.activeFilters.vendor === provider.id)
                            }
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
                            aria-pressed={
                              !!(props.activeFilters.capability === item.id)
                            }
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
            </div>
          </Collapsible>
        </div>
      }
    >
      <div
        class={
          orientation() === "panel"
            ? "grid grid-cols-1 gap-x-6 gap-y-6 px-2 py-4 sm:grid-cols-2 xl:grid-cols-3"
            : "flex h-full min-h-0 flex-col gap-6 overflow-y-auto overscroll-contain py-4 pr-2 pb-8"
        }
      >
        <div class="space-y-2 px-4">
          <h3 class="text-sm font-semibold text-foreground">
            <T>Pricing</T>
          </h3>
          <div class="grid grid-cols-2 gap-2">
            <button
              type="button"
              aria-pressed={!!(props.activeFilters.pricing === "free")}
              data-selected={
                props.activeFilters.pricing === "free" ? "" : undefined
              }
              onClick={() => toggleFilter("pricing", "free")}
              class={cn(
                "flex items-center justify-center gap-2 min-h-11 rounded-full border px-3 py-2 text-sm transition-colors",
                "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                "data-[selected]:border-primary data-[selected]:bg-muted data-[selected]:text-foreground"
              )}
            >
              <BadgeDollarSign class="h-4 w-4" />
              <T>Free</T>
            </button>
            <button
              type="button"
              aria-pressed={!!(props.activeFilters.pricing === "paid")}
              data-selected={
                props.activeFilters.pricing === "paid" ? "" : undefined
              }
              onClick={() => toggleFilter("pricing", "paid")}
              class={cn(
                "flex items-center justify-center gap-2 min-h-11 rounded-full border px-3 py-2 text-sm transition-colors",
                "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                "data-[selected]:border-primary data-[selected]:bg-muted data-[selected]:text-foreground"
              )}
            >
              <BadgeDollarSign class="h-4 w-4" />
              <T>Paid</T>
            </button>
          </div>
        </div>

        <div class="space-y-2 px-4">
          <h3 class="text-sm font-semibold text-foreground">
            <T>Release</T>
          </h3>
          <div class="grid grid-cols-2 gap-2">
            <button
              type="button"
              aria-pressed={
                !!(props.activeFilters.releaseSort === "release_desc")
              }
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
                "flex items-center justify-center gap-2 min-h-11 rounded-full border px-3 py-2 text-sm transition-colors",
                "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                "data-[selected]:border-primary data-[selected]:bg-muted data-[selected]:text-foreground"
              )}
            >
              <ArrowDownWideNarrow class="h-4 w-4" />
              <T>Newest</T>
            </button>
            <button
              type="button"
              aria-pressed={
                !!(props.activeFilters.releaseSort === "release_asc")
              }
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
                "flex items-center justify-center gap-2 min-h-11 rounded-full border px-3 py-2 text-sm transition-colors",
                "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                "data-[selected]:border-primary data-[selected]:bg-muted data-[selected]:text-foreground"
              )}
            >
              <ArrowUpWideNarrow class="h-4 w-4" />
              <T>Oldest</T>
            </button>
          </div>
        </div>

        <Show when={inputModalityOptions().length > 0}>
          <div class="space-y-1">
            <h3 class="px-4 text-sm font-semibold text-foreground mb-2">
              <T>Input</T>
            </h3>
            <For each={inputModalityOptions()}>
              {(option) => (
                <button
                  type="button"
                  onClick={() => toggleFilter("inputModality", option.id)}
                  aria-pressed={
                    !!(props.activeFilters.inputModality === option.id)
                  }
                  data-selected={
                    props.activeFilters.inputModality === option.id
                      ? ""
                      : undefined
                  }
                  class={cn(
                    "w-full flex min-h-11 items-center gap-3 px-4 py-2 text-sm font-medium transition-colors rounded-xl",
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
          <h3 class="px-4 text-sm font-semibold text-foreground mb-2">
            <T>Context</T>
          </h3>
          <For each={contextOptions}>
            {(option) => (
              <button
                type="button"
                onClick={() => toggleFilter("minContextLength", option.id)}
                aria-pressed={
                  !!(props.activeFilters.minContextLength === option.id)
                }
                data-selected={
                  props.activeFilters.minContextLength === option.id
                    ? ""
                    : undefined
                }
                class={cn(
                  "w-full flex min-h-11 items-center gap-3 px-4 py-2 text-sm font-medium transition-colors rounded-xl",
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
          <h3 class="px-4 text-sm font-semibold text-foreground mb-2">
            <T>Privacy</T>
          </h3>
          <button
            type="button"
            onClick={() => toggleFilter("zdrOnly", true)}
            aria-pressed={!!props.activeFilters.zdrOnly}
            data-selected={props.activeFilters.zdrOnly ? "" : undefined}
            class={cn(
              "w-full flex min-h-11 items-center gap-3 px-4 py-2 text-sm font-medium transition-colors rounded-xl",
              "text-muted-foreground hover:text-foreground hover:bg-muted/50",
              "data-[selected]:bg-muted data-[selected]:text-foreground"
            )}
          >
            <ShieldCheck class="h-4 w-4" />
            <span class="min-w-0 flex-1 text-left">
              <T>ZDR only</T>
            </span>
          </button>
        </div>

        {/* Providers */}
        <div class="space-y-1">
          <h3 class="px-4 text-sm font-semibold text-foreground mb-2">
            <T>Providers</T>
          </h3>
          <For each={providerOptions()}>
            {(provider) => (
              <button
                onClick={() => toggleFilter("vendor", provider.id)}
                aria-pressed={!!(props.activeFilters.vendor === provider.id)}
                data-selected={
                  props.activeFilters.vendor === provider.id ? "" : undefined
                }
                class={cn(
                  "w-full flex min-h-11 items-center gap-3 px-4 py-2 text-sm font-medium transition-colors rounded-xl",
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
            <h3 class="px-4 text-sm font-semibold text-foreground mb-2">
              <T>Capabilities</T>
            </h3>
            <For each={capabilityOptions()}>
              {(option) => (
                <button
                  type="button"
                  onClick={() => toggleFilter("capability", option.id)}
                  aria-pressed={
                    !!(props.activeFilters.capability === option.id)
                  }
                  data-selected={
                    props.activeFilters.capability === option.id
                      ? ""
                      : undefined
                  }
                  class={cn(
                    "w-full flex min-h-11 items-center gap-3 px-4 py-2 text-sm font-medium transition-colors rounded-xl",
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
