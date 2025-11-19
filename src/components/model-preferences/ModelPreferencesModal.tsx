import { useAllServices } from "@/hooks/useAllServices"
import { ModelList } from "./ModelList"
import { ModelFilters } from "./ModelFilters"
import { SelectedModel } from "./SelectedModel"
import { ScrollArea } from "../ui/scroll-area"
import { useMediaQuery } from "@/hooks/useMediaQuery" // Assuming this hook exists or we can implement simple logic
import { cn } from "@/lib/utils"

export const ModelPreferencesModal: React.FC = () => {
  // Get all models data with filtering, grouping, etc.
  const {
    groupedPromptModels,
    filteredPromptModels,
    isLoadingPromptModels,
    promptFilters,
    setPromptFilters,
  } = useAllServices()

  const isDesktop = useMediaQuery("(min-width: 768px)")

  return (
    <div className="bg-background text-foreground w-full h-full flex flex-col overflow-hidden">
      {/* Top Bar (Mobile Only) or Spacer/Search area could go here */}

      <div className="flex-1 flex min-h-0 relative">
        {/* Sidebar (Desktop) */}
        <div
          className={cn("hidden md:flex w-64 flex-col border-r bg-muted/10")}
        >
          <ModelFilters
            activeFilters={promptFilters}
            setActiveFilters={setPromptFilters}
            filterType="prompt"
            groupedModels={groupedPromptModels}
            orientation="vertical"
          />
        </div>

        {/* Main Content Area */}
        <div className="flex-1 flex flex-col min-w-0 bg-background relative">
          {/* Mobile Filters (Horizontal Scroll) */}
          <div className="md:hidden border-b bg-background sticky top-0 z-20">
            <ModelFilters
              activeFilters={promptFilters}
              setActiveFilters={setPromptFilters}
              filterType="prompt"
              groupedModels={groupedPromptModels}
              orientation="horizontal"
            />
          </div>

          {/* Scrollable Grid */}
          <div className="flex-1 min-h-0 relative">
            {isLoadingPromptModels ? (
              <div className="flex items-center justify-center h-full">
                <div
                  className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"
                  role="status"
                />
              </div>
            ) : (
              <ModelList
                models={filteredPromptModels}
                activeTab="main"
                groupedModels={groupedPromptModels}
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
            )}
          </div>
        </div>
      </div>

      {/* Persistent Player Bar */}
      <div className="flex-none border-t bg-background z-30">
        <SelectedModel />
      </div>
    </div>
  )
}

export default ModelPreferencesModal
