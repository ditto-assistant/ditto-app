import { Component, For, Show } from "solid-js"
import { msg, T, useT } from "@/i18n"
import type { ProviderCatalogID } from "@/lib/provider-catalogs"
import { cn } from "@/lib/utils"
import { getModelIcon } from "@/lib/vendor-utils"

export interface ProviderCatalogTabOption {
  id: ProviderCatalogID
  label: string
  count?: number
}

interface ProviderCatalogTabsProps {
  options: ProviderCatalogTabOption[]
  activeCatalog: ProviderCatalogID
  onSelect: (catalog: ProviderCatalogID) => void
  defaultCatalog?: ProviderCatalogID
  mobileScrollable?: boolean
  class?: string
}

export const ProviderCatalogTabs: Component<ProviderCatalogTabsProps> = (
  props
) => {
  const t = useT()
  return (
    <div
      data-provider-catalog-scroll={props.mobileScrollable ? "true" : undefined}
      class={cn(
        "flex min-w-0 max-w-full items-center gap-2",
        props.mobileScrollable
          ? "flex-nowrap overflow-x-auto overscroll-x-contain pb-0.5 md:flex-wrap md:overflow-visible md:pb-0"
          : "flex-wrap",
        props.class
      )}
      role="group"
      aria-label={t(msg("Model catalogs"))}
    >
      <For each={props.options}>
        {(catalog) => (
          <button
            type="button"
            onClick={() => props.onSelect(catalog.id)}
            aria-pressed={props.activeCatalog === catalog.id ? "true" : "false"}
            data-selected={props.activeCatalog === catalog.id ? "" : undefined}
            class={cn(
              "flex shrink-0 items-center gap-2 rounded-md border px-3 text-sm font-medium transition-colors",
              props.mobileScrollable ? "h-11 md:h-9" : "h-9",
              "border-border bg-card/70 text-muted-foreground hover:bg-muted/60 hover:text-foreground",
              "data-[selected]:border-primary/70 data-[selected]:bg-accent data-[selected]:text-foreground"
            )}
          >
            <span class="flex h-5 w-5 items-center justify-center text-current">
              {getModelIcon(catalog.id, catalog.id)}
            </span>
            <span>{catalog.label}</span>
            <Show when={catalog.count !== undefined}>
              <span class="text-[11px]">{catalog.count}</span>
            </Show>
            <Show when={catalog.id === props.defaultCatalog}>
              <span class="rounded-full border border-primary/25 bg-background/80 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-primary">
                <T>Default</T>
              </span>
            </Show>
          </button>
        )}
      </For>
    </div>
  )
}
