import { Check, KeyRound, Loader2, Search } from "lucide-solid"
import { Component, createMemo, createSignal, For, Show } from "solid-js"
import { toast } from "sonner-solid"
import type { OpenRouterModel } from "@/api/openRouterModels"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { setSettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { useModelPreferences } from "@/hooks/useModelPreferences"
import { useOpenRouterModels } from "@/hooks/useOpenRouterModels"
import { useUser } from "@/hooks/useUser"
import { cn } from "@/lib/utils"

type ModelFilter = "recommended" | "free" | "all"

function parsePrice(raw?: string) {
  const value = Number.parseFloat(raw || "0")
  return Number.isFinite(value) ? value : 0
}

function formatMillionTokenPrice(raw?: string) {
  const perMillion = parsePrice(raw) * 1_000_000
  if (perMillion === 0) return "$0"
  if (perMillion < 0.01) return "<$0.01"
  return `$${perMillion.toFixed(perMillion >= 10 ? 0 : 2)}`
}

function modelPriceLabel(model: OpenRouterModel) {
  if (model.free) return "Free"
  return `${formatMillionTokenPrice(model.pricing.prompt)}/M in, ${formatMillionTokenPrice(model.pricing.completion)}/M out`
}

const OpenRouterModelButton: Component<{
  model: OpenRouterModel
  selected: boolean
  pending: boolean
  onSelect: () => void
}> = (props) => (
  <button
    type="button"
    onClick={props.onSelect}
    disabled={props.pending}
    class={cn(
      "flex min-h-24 flex-col justify-between rounded-md border p-3 text-left transition-colors",
      props.selected
        ? "border-primary/60 bg-accent text-foreground"
        : "border-border bg-card/70 hover:bg-muted/60",
      props.pending && "opacity-70"
    )}
  >
    <div class="min-w-0">
      <div class="flex items-center justify-between gap-2">
        <span class="truncate text-sm font-semibold">{props.model.name}</span>
        <Show
          when={!props.pending}
          fallback={<Loader2 class="h-4 w-4 animate-spin text-primary" />}
        >
          <Show when={props.selected}>
            <Check class="h-4 w-4 text-primary" />
          </Show>
        </Show>
      </div>
      <div class="mt-1 truncate font-mono text-[11px] text-muted-foreground">
        {props.model.id}
      </div>
    </div>
    <div class="mt-3 flex flex-wrap items-center gap-1.5">
      <span class="rounded-full border bg-background px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
        {modelPriceLabel(props.model)}
      </span>
      <Show when={props.model.recommended}>
        <span class="rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
          Ditto pick
        </span>
      </Show>
      <Show when={props.model.contextLength}>
        {(contextLength) => (
          <span class="rounded-full border bg-background px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
            {new Intl.NumberFormat("en-US", {
              notation: "compact",
              maximumFractionDigits: 0,
            }).format(contextLength())}{" "}
            ctx
          </span>
        )}
      </Show>
    </div>
  </button>
)

export const OpenRouterModelPicker: Component = () => {
  const userQuery = useUser()
  const modelPrefs = useModelPreferences()
  const modelsQuery = useOpenRouterModels()
  const [search, setSearch] = createSignal("")
  const [filter, setFilter] = createSignal<ModelFilter>("recommended")
  const hasOpenRouterKey = () => !!userQuery.data?.openRouterKey?.enabled
  const currentModel = () => modelPrefs.preferences?.mainModel

  const visibleModels = createMemo(() => {
    const needle = search().trim().toLowerCase()
    return (modelsQuery.data?.models ?? [])
      .filter((model) => {
        if (filter() === "recommended" && !model.recommended) return false
        if (filter() === "free" && !model.free) return false
        if (!needle) return true
        return (
          model.id.toLowerCase().includes(needle) ||
          model.name.toLowerCase().includes(needle) ||
          (model.description || "").toLowerCase().includes(needle)
        )
      })
      .slice(0, 12)
  })

  const selectModel = (model: OpenRouterModel) => {
    if (!hasOpenRouterKey()) {
      setSettingsSurfaceTab("api-keys")
      return
    }
    if (currentModel() === model.id) return
    modelPrefs.updatePreferences({ mainModel: model.id })
    toast.success(`${model.name} selected`)
  }

  return (
    <div class="border-b bg-muted/15 p-4 md:p-5">
      <div class="flex flex-col gap-4">
        <div class="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div class="min-w-0">
            <h2 class="flex items-center gap-2 text-base font-semibold tracking-tight">
              <KeyRound class="h-4 w-4 text-primary" />
              OpenRouter BYOK
            </h2>
            <p class="mt-1 max-w-2xl text-sm text-muted-foreground">
              Pick any OpenRouter chat model that supports tool calling.
            </p>
          </div>
          <Show
            when={hasOpenRouterKey()}
            fallback={
              <Button
                type="button"
                size="sm"
                onClick={() => setSettingsSurfaceTab("api-keys")}
              >
                <KeyRound class="h-4 w-4" />
                Add OpenRouter Key
              </Button>
            }
          >
            <div class="flex rounded-md border bg-background p-1">
              <For
                each={
                  [
                    ["recommended", "Ditto Picks"],
                    ["free", "Free"],
                    ["all", "All"],
                  ] as const
                }
              >
                {([id, label]) => (
                  <button
                    type="button"
                    onClick={() => setFilter(id)}
                    class={cn(
                      "rounded px-3 py-1.5 text-sm font-medium transition-colors",
                      filter() === id
                        ? "bg-muted text-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {label}
                  </button>
                )}
              </For>
            </div>
          </Show>
        </div>

        <Show when={hasOpenRouterKey()}>
          <div class="relative max-w-xl">
            <Search class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search()}
              onInput={(event) => setSearch(event.currentTarget.value)}
              placeholder="Search OpenRouter models"
              class="pl-9"
            />
          </div>

          <Show
            when={!modelsQuery.isLoading}
            fallback={
              <div class="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 class="h-4 w-4 animate-spin" />
                Loading OpenRouter models
              </div>
            }
          >
            <Show
              when={!modelsQuery.isError}
              fallback={
                <div class="rounded-md border bg-background/70 p-3 text-sm text-muted-foreground">
                  Couldn't load OpenRouter models.
                </div>
              }
            >
              <Show
                when={visibleModels().length > 0}
                fallback={
                  <div class="rounded-md border bg-background/70 p-3 text-sm text-muted-foreground">
                    No matching OpenRouter models.
                  </div>
                }
              >
                <div class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  <For each={visibleModels()}>
                    {(model) => (
                      <OpenRouterModelButton
                        model={model}
                        selected={currentModel() === model.id}
                        pending={
                          modelPrefs.isPending &&
                          modelPrefs.pendingModel === model.id
                        }
                        onSelect={() => selectModel(model)}
                      />
                    )}
                  </For>
                </div>
              </Show>
            </Show>
          </Show>
        </Show>
      </div>
    </div>
  )
}

export default OpenRouterModelPicker
