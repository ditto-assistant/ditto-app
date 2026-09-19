import { Check, Loader2, RotateCcw, Search, Star } from "lucide-solid"
import {
  Component,
  createMemo,
  createSignal,
  For,
  Match,
  Show,
  Switch,
} from "solid-js"
import type { LLMModel } from "@/api/services"
import { Button } from "@/components/ui/button"
import ErrorState from "@/components/ui/ErrorState"
import { Input } from "@/components/ui/input"
import { useModelsSync } from "@/hooks/useModelsSync"
import { msg, T, useT } from "@/i18n"
import { cn } from "@/lib/utils"

/**
 * priceLabel renders a model's per-million-token cost (shared with the Ditto
 * Code model picker).
 */
export function priceLabel(model: LLMModel): string {
  const inCost = model.costPerMillionInputTokens
  const outCost = model.costPerMillionOutputTokens
  if (inCost === 0 && outCost === 0) return "Free"
  const fmt = (n: number) =>
    n === 0 ? "$0" : n < 0.01 ? "<$0.01" : `$${n.toFixed(n >= 10 ? 0 : 2)}`
  return `${fmt(inCost)}/M in · ${fmt(outCost)}/M out`
}

const ModelPickRow: Component<{
  model: LLMModel
  selected: boolean
  onSelect: () => void
}> = (props) => (
  <button
    type="button"
    onClick={props.onSelect}
    class={cn(
      "flex w-full items-center justify-between gap-3 rounded-md border px-3 py-2 text-left transition-colors",
      props.selected
        ? "border-primary bg-primary/5 ring-1 ring-primary"
        : "border-border hover:bg-muted/50"
    )}
  >
    <div class="min-w-0 flex-1">
      <div class="flex items-center gap-2">
        <span
          class="min-w-0 break-words text-sm font-medium text-foreground"
          title={props.model.displayName}
        >
          {props.model.displayName}
        </span>
        <Show when={props.model.recommended}>
          <span class="inline-flex shrink-0 items-center gap-1 rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-primary">
            <Star class="h-2.5 w-2.5" />
            <T>Recommended</T>
          </span>
        </Show>
        <Show when={props.selected}>
          <Check class="h-3.5 w-3.5 shrink-0 text-primary" />
        </Show>
      </div>
      <div
        class="mt-0.5 break-all font-mono text-xs text-muted-foreground"
        title={props.model.name}
      >
        {props.model.name}
      </div>
    </div>
    <span class="shrink-0 text-xs text-muted-foreground">
      {priceLabel(props.model)}
    </span>
  </button>
)

/**
 * ModelPicker is a searchable, price-labeled model selector reused from the
 * Ditto Code picker pattern. `value` is the selected model `name` ("" = default);
 * `onSelect("")` clears back to the default.
 */
export const ModelPicker: Component<{
  value: string
  onSelect: (name: string) => void
  toolsOnly?: boolean
  defaultLabel?: string
  // Hide the "Selected model" summary box (when the caller already shows the
  // current selection above the picker). A compact reset-to-default control is
  // still offered when a model is pinned.
  hideSelectedSummary?: boolean
}> = (props) => {
  const t = useT()
  const models = useModelsSync()
  const [search, setSearch] = createSignal("")

  const ranked = createMemo(() => {
    let list = models.allModels()
    if (props.toolsOnly) list = list.filter((m) => m.supportsTools)
    return list
      .map((model, index) => ({
        model,
        index,
        rank: model.recommended ? 0 : 1,
      }))
      .sort((a, b) => a.rank - b.rank || a.index - b.index)
      .map((e) => e.model)
  })

  const visible = createMemo(() => {
    const q = search().trim().toLowerCase()
    const list = ranked()
    if (!q) return list.slice(0, 60)
    return list
      .filter(
        (m) =>
          m.displayName.toLowerCase().includes(q) ||
          m.name.toLowerCase().includes(q) ||
          m.provider.toLowerCase().includes(q)
      )
      .slice(0, 60)
  })

  const selectedModel = createMemo(() =>
    models.allModels().find((m) => m.name === props.value)
  )

  return (
    <div class="flex flex-col gap-2">
      <Show
        when={!props.hideSelectedSummary}
        fallback={
          <Show when={props.value}>
            <button
              type="button"
              class="flex w-fit items-center gap-1.5 text-xs font-medium text-primary hover:underline"
              onClick={() => props.onSelect("")}
            >
              <RotateCcw class="h-3.5 w-3.5" /> <T>Reset to default</T>
            </button>
          </Show>
        }
      >
        <div class="flex items-center justify-between gap-2 rounded-md border bg-background/60 px-3 py-2">
          <div class="min-w-0">
            <div class="text-xs text-muted-foreground">
              <T>Selected model</T>
            </div>
            <div
              class="break-all font-mono text-sm text-foreground"
              title={props.value || props.defaultLabel || t(msg("Default"))}
            >
              {props.value || props.defaultLabel || t(msg("Default"))}
            </div>
            <Show when={selectedModel()}>
              <div class="text-xs text-muted-foreground">
                {priceLabel(selectedModel() as LLMModel)}
              </div>
            </Show>
          </div>
          <Show when={props.value}>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => props.onSelect("")}
            >
              <RotateCcw class="mr-1.5 h-3.5 w-3.5" />
              <T>Default</T>
            </Button>
          </Show>
        </div>
      </Show>

      <div class="relative">
        <Search class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={search()}
          onInput={(e) => setSearch(e.currentTarget.value)}
          placeholder={t(msg("Search models…"))}
          class="pl-9"
        />
      </div>

      <Switch>
        <Match when={models.isError() && models.allModels().length === 0}>
          <ErrorState
            title={t(msg("Failed to load models"))}
            message={t(
              msg(
                "Could not load the model catalog. Check your connection and try again."
              )
            )}
            onRetry={() => models.refetch()}
            class="py-4"
          />
        </Match>
        <Match when={models.isLoading()}>
          <div class="flex items-center gap-2 px-1 py-4 text-sm text-muted-foreground">
            <Loader2 class="h-4 w-4 animate-spin" />
            <T>Loading models…</T>
          </div>
        </Match>
        <Match when={true}>
          <div class="flex max-h-72 flex-col gap-1.5 overflow-auto pr-1">
            <For each={visible()}>
              {(model) => (
                <ModelPickRow
                  model={model}
                  selected={props.value === model.name}
                  onSelect={() => props.onSelect(model.name)}
                />
              )}
            </For>
          </div>
        </Match>
      </Switch>
    </div>
  )
}
