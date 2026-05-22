import { CircleAlert, LayoutGrid, List, RefreshCw, Search } from "lucide-solid"
import { Component, createSignal, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { useAllServices } from "@/hooks/useAllServices"
import { cn } from "@/lib/utils"
import { ModelFilters } from "./ModelFilters"
import { ModelList } from "./ModelList"
import { SelectedModel } from "./SelectedModel"

/** @public - Used by Settings modal Models tab */
export const ModelPreferencesModal: Component = () => {
  const [viewMode, setViewMode] = createSignal<"grid" | "list">("list")

  // Get all models data with filtering, grouping, etc.
  const {
    groupedPromptModels,
    filteredPromptModels,
    isLoadingPromptModels,
    isErrorPromptModels,
    refetchPromptModels,
    hasNextPromptModels,
    isFetchingNextPromptModels,
    fetchNextPromptModels,
    legacyModelsVisible,
    showLegacyModels,
    promptFilters,
    setPromptFilters,
    filterOptions,
    releaseWindowMonths,
  } = useAllServices({ openRouterOnly: true })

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
            activeFilters={promptFilters()}
            setActiveFilters={setPromptFilters}
            filterType="prompt"
            groupedModels={groupedPromptModels()}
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
                    value={promptFilters().search}
                    onInput={(event) =>
                      setPromptFilters({
                        ...promptFilters(),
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

              <Show when={!legacyModelsVisible()}>
                <div class="text-xs text-muted-foreground">
                  Showing models from the last {releaseWindowMonths()} months.
                </div>
              </Show>
            </div>
          </div>

          {/* Mobile Filters (Horizontal Scroll) */}
          <div class="md:hidden border-b bg-background sticky top-0 z-20">
            <ModelFilters
              activeFilters={promptFilters()}
              setActiveFilters={setPromptFilters}
              filterType="prompt"
              groupedModels={groupedPromptModels()}
              filterOptions={filterOptions()}
              orientation="horizontal"
            />
          </div>

          {/* Scrollable Grid */}
          <div class="flex-1 min-h-0 relative">
            <Show
              when={!isLoadingPromptModels()}
              fallback={
                <div class="flex items-center justify-center h-full">
                  <div
                    class="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"
                    role="status"
                  />
                </div>
              }
            >
              <Show
                when={!isErrorPromptModels()}
                fallback={
                  <div
                    class="flex flex-col items-center justify-center gap-3 h-full px-6 text-center"
                    role="alert"
                  >
                    <CircleAlert class="h-6 w-6 text-muted-foreground" />
                    <p class="text-sm text-muted-foreground">
                      Couldn't load models. Check your connection and try again.
                    </p>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => refetchPromptModels()}
                    >
                      <RefreshCw class="h-3.5 w-3.5 mr-1.5" />
                      Retry
                    </Button>
                  </div>
                }
              >
                <ModelList
                  models={filteredPromptModels()}
                  activeTab="main"
                  groupedModels={groupedPromptModels()}
                  viewMode={viewMode()}
                  hasMore={hasNextPromptModels()}
                  isFetchingMore={isFetchingNextPromptModels()}
                  onLoadMore={fetchNextPromptModels}
                  legacyModelsVisible={legacyModelsVisible()}
                  onShowLegacyModels={showLegacyModels}
                  onResetFilters={() =>
                    setPromptFilters({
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
                    })
                  }
                />
              </Show>
            </Show>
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

/** @public - Used by Settings modal Models tab */
export default ModelPreferencesModal
