import { CircleAlert, LayoutGrid, List, RefreshCw, Search } from "lucide-solid"
import { Component, createMemo, createSignal, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import type { LLMModel } from "@/api/services"
import type { FilterValues } from "@/hooks/useAllServices"
import { useModelsSync } from "@/hooks/useModelsSync"
import { cn } from "@/lib/utils"
import { ModelFilters } from "./ModelFilters"
import { ModelList } from "./ModelList"
import { SelectedModel } from "./SelectedModel"

/** @public - Used by Settings modal Models tab */
export const ModelPreferencesModal: Component = () => {
  const [viewMode, setViewMode] = createSignal<"grid" | "list">("list")

  // Use sync engine for client-side filtering and preloading
  const {
    allModels,
    filteredModels,
    isLoading,
    isSyncing,
    isError,
    error,
    refetch,
    isRefetching,
    filters,
    setFilters,
  } = useModelsSync()

  // Group models by family for the grid view
  const groupedModels = createMemo(() => {
    const models = filteredModels()
    if (models.length === 0) return {}

    return models.reduce<Record<string, (typeof models)[0][]>>((acc, model) => {
      const key = model.modelFamilyDisplayName || model.provider
      if (!acc[key]) {
        acc[key] = []
      }
      acc[key].push(model)
      return acc
    }, {})
  })

  // Extract filter options from all models
  const filterOptions = createMemo(() => {
    const models = allModels()

    // Provider options
    const providers = Array.from(
      new Set(models.map((model) => model.provider))
    ).map((provider) => ({
      id: provider.toLowerCase(),
      label: providerLabel(provider),
      count: models.filter((m) => m.provider === provider).length,
    }))

    // Capability options
    const capabilities = [
      {
        id: "free",
        label: "Free",
        count: models.filter(isFreeModel).length,
      },
      {
        id: "recommended",
        label: "Ditto picks",
        count: models.filter((m) => m.recommended === true).length,
      },
      {
        id: "image",
        label: "Image input",
        count: models.filter((m) => m.attachableImageCount > 0).length,
      },
      {
        id: "audio",
        label: "Audio input",
        count: models.filter((m) => (m.attachableAudioFiles ?? 0) > 0).length,
      },
      {
        id: "reasoning",
        label: "Reasoning",
        count: models.filter((m) => (m.maxReasoningLevel ?? 0) > 0).length,
      },
      {
        id: "zero_data_retention",
        label: "Zero data retention",
        count: models.filter((m) => m.zeroDataRetentionSupported === true)
          .length,
      },
    ].filter((option) => option.count > 0)

    // Input modality options
    const inputModalities = [
      { id: "text", label: "Text", count: models.length },
      {
        id: "image",
        label: "Image",
        count: models.filter((m) => m.attachableImageCount > 0).length,
      },
      {
        id: "audio",
        label: "Audio",
        count: models.filter((m) => (m.attachableAudioFiles ?? 0) > 0).length,
      },
    ].filter((option) => option.count > 0)

    return {
      providers,
      capabilities,
      inputModalities,
    }
  })

  return (
    <div class="bg-background text-foreground w-full h-full flex flex-col overflow-hidden">
      {/* Top Bar (Mobile Only) or Spacer/Search area could go here */}

      <div class="flex-1 flex min-h-0 relative">
        {/* Sidebar (Desktop) */}
        <div
          class={cn(
            "hidden min-h-0 w-64 flex-col border-r bg-muted/10 md:flex"
          )}
        >
          <ModelFilters
            activeFilters={filters()}
            setActiveFilters={setFilters}
            filterType="prompt"
            groupedModels={groupedModels()}
            filterOptions={filterOptions()}
            orientation="vertical"
          />
        </div>

        {/* Main Content Area */}
        <div class="flex-1 flex flex-col min-w-0 bg-background relative">
          <div class="border-b bg-background px-4 py-3 md:px-6">
            <div class="flex flex-col gap-3">
              <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div class="relative w-full max-w-xl">
                  <Search class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={filters().search || ""}
                    onInput={(event) =>
                      setFilters({
                        ...filters(),
                        search: event.currentTarget.value,
                      })
                    }
                    placeholder="Search models"
                    class="pl-9"
                  />
                </div>

                <div
                  class="flex h-9 shrink-0 items-center rounded-md border bg-muted/30 p-0.5"
                  role="group"
                  aria-label="Model view"
                >
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        class={cn(
                          "h-8 w-8 rounded-[6px] text-muted-foreground",
                          viewMode() === "list" &&
                            "bg-background text-foreground shadow-xs"
                        )}
                        aria-label="List view"
                        aria-pressed={viewMode() === "list"}
                        onClick={() => setViewMode("list")}
                      >
                        <List class="h-4 w-4" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>List</TooltipContent>
                  </Tooltip>

                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        class={cn(
                          "h-8 w-8 rounded-[6px] text-muted-foreground",
                          viewMode() === "grid" &&
                            "bg-background text-foreground shadow-xs"
                        )}
                        aria-label="Card view"
                        aria-pressed={viewMode() === "grid"}
                        onClick={() => setViewMode("grid")}
                      >
                        <LayoutGrid class="h-4 w-4" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>Cards</TooltipContent>
                  </Tooltip>
                </div>
              </div>
            </div>
          </div>

          {/* Mobile Filters (Horizontal Scroll) */}
          <div class="md:hidden border-b bg-background sticky top-0 z-20">
            <ModelFilters
              activeFilters={filters()}
              setActiveFilters={setFilters}
              filterType="prompt"
              groupedModels={groupedModels()}
              filterOptions={filterOptions()}
              orientation="horizontal"
            />
          </div>

          {/* Scrollable Grid — filters stay interactive while catalog pages load */}
          <div class="flex-1 min-h-0 relative flex flex-col">
            <Show when={isSyncing() && filteredModels().length > 0}>
              <div
                class="flex items-center gap-2 border-b bg-muted/30 px-4 py-2 text-xs text-muted-foreground md:px-6"
                role="status"
                aria-live="polite"
              >
                <RefreshCw class="h-3.5 w-3.5 animate-spin" />
                <span>Loading more models…</span>
              </div>
            </Show>

            <div class="relative flex-1 min-h-0">
              <Show
                when={!isError()}
                fallback={
                  <div
                    class="flex flex-col items-center justify-center gap-3 h-full px-6 text-center"
                    role="alert"
                  >
                    <CircleAlert class="h-6 w-6 text-muted-foreground" />
                    <p class="text-sm text-muted-foreground">
                      {error()?.message ||
                        "Couldn't load models. Check your connection and try again."}
                    </p>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => refetch()}
                    >
                      <RefreshCw class="h-3.5 w-3.5 mr-1.5" />
                      Retry
                    </Button>
                  </div>
                }
              >
                <ModelList
                  models={filteredModels()}
                  activeTab="main"
                  groupedModels={groupedModels()}
                  viewMode={viewMode()}
                  isCatalogLoading={isLoading()}
                  hasMore={false}
                  isFetchingMore={isRefetching()}
                  onLoadMore={() => {}}
                  onResetFilters={() =>
                    setFilters({
                      search: "",
                      speed: null,
                      pricing: null,
                      imageSupport: false,
                      audioSupport: false,
                      zdrOnly: false,
                      minContextLength: null,
                      inputModality: null,
                      releaseSort: "release_desc",
                      vendor: null,
                      modelFamily: null,
                      capability: null,
                    } satisfies FilterValues)
                  }
                />
              </Show>

              <Show when={isLoading()}>
                <div class="pointer-events-none absolute inset-0 flex items-center justify-center bg-background/60">
                  <div
                    class="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"
                    role="status"
                    aria-label="Loading models"
                  />
                </div>
              </Show>
            </div>
          </div>
        </div>
      </div>

      {/* Persistent Player Bar */}
      <div class="flex-none bg-background z-30">
        <SelectedModel />
      </div>
    </div>
  )
}

function isFreeModel(model: LLMModel) {
  return (
    model.costPerMillionInputTokens === 0 &&
    model.costPerMillionOutputTokens === 0
  )
}

function providerLabel(provider: string) {
  switch (provider.toLowerCase()) {
    case "openai":
      return "OpenAI"
    case "anthropic":
      return "Anthropic"
    case "google":
      return "Google"
    case "xai":
      return "xAI"
    case "mistral":
    case "mistralai":
      return "Mistral"
    case "moonshotai":
      return "Moonshot"
    case "deepseek":
      return "DeepSeek"
    case "qwen":
      return "Qwen"
    case "nvidia":
      return "NVIDIA"
    case "meta":
      return "Meta"
    default:
      return provider
  }
}

/** @public - Used by Settings modal Models tab */
export default ModelPreferencesModal
