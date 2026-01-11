import { Component, Show } from "solid-js"
import { useAllServices } from "@/hooks/useAllServices"
import { cn } from "@/lib/utils"
import { ModelFilters } from "./ModelFilters"
import { ModelList } from "./ModelList"
import { SelectedModel } from "./SelectedModel"

/** @public - Used by Settings modal Models tab */
export const ModelPreferencesModal: Component = () => {
  // Get all models data with filtering, grouping, etc.
  const {
    groupedPromptModels,
    filteredPromptModels,
    isLoadingPromptModels,
    promptFilters,
    setPromptFilters,
  } = useAllServices()

  return (
    <div class="bg-background text-foreground w-full h-full flex flex-col overflow-hidden">
      {/* Top Bar (Mobile Only) or Spacer/Search area could go here */}

      <div class="flex-1 flex min-h-0 relative">
        {/* Sidebar (Desktop) */}
        <div class={cn("hidden md:flex w-64 flex-col border-r bg-muted/10")}>
          <ModelFilters
            activeFilters={promptFilters()}
            setActiveFilters={setPromptFilters}
            filterType="prompt"
            groupedModels={groupedPromptModels()}
            orientation="vertical"
          />
        </div>

        {/* Main Content Area */}
        <div class="flex-1 flex flex-col min-w-0 bg-background relative">
          {/* Mobile Filters (Horizontal Scroll) */}
          <div class="md:hidden border-b bg-background sticky top-0 z-20">
            <ModelFilters
              activeFilters={promptFilters()}
              setActiveFilters={setPromptFilters}
              filterType="prompt"
              groupedModels={groupedPromptModels()}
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
              <ModelList
                models={filteredPromptModels()}
                activeTab="main"
                groupedModels={groupedPromptModels()}
                viewMode="grid"
                onResetFilters={() =>
                  setPromptFilters({
                    speed: null,
                    pricing: null,
                    imageSupport: false,
                    vendor: null,
                    modelFamily: null,
                    provider: null,
                    dimensions: null,
                    quality: null,
                  })
                }
              />
            </Show>
          </div>
        </div>
      </div>

      {/* Persistent Player Bar */}
      <div class="flex-none border-t bg-background z-30">
        <SelectedModel />
      </div>
    </div>
  )
}

/** @public - Used by Settings modal Models tab */
export default ModelPreferencesModal
