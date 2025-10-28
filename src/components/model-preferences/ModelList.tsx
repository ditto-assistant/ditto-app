import { useUser } from "@/hooks/useUser"
import { LLMModel, ImageModel } from "@/api/services"
import ModelGroup from "./ModelGroup"
import { useModal } from "@/hooks/useModal"

interface ModelListProps {
  models: (LLMModel | ImageModel)[]
  activeTab: "main"
  groupedModels: Record<string, unknown>
}

export const ModelList = ({
  models,
  activeTab,
  groupedModels,
}: ModelListProps) => {
  const { data: user } = useUser()
  const { createOpenHandler } = useModal()
  if (!user) return null

  if (models.length === 0) {
    return (
      <div className="flex justify-center items-center h-32 text-muted-foreground">
        No models match your filter criteria
      </div>
    )
  }

  // Open Settings modal with initial tab "general" (Subscription)
  const openSettingsGeneral = createOpenHandler("settings", "general")
  const redirectToGeneralTab = () => {
    openSettingsGeneral()
  }

  return (
    <div className="p-4 w-full h-full overflow-auto">
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-2 gap-4 px-2 sm:px-4">
        {Object.entries(groupedModels).map(([family, familyModels]) => {
          // Skip empty families or those filtered out
          const filteredModels = (familyModels as LLMModel[]).filter((model) =>
            models.some((m) => m.name === model.name)
          )

          if (filteredModels.length === 0) return null

          return (
            <ModelGroup
              key={family}
              title={family}
              models={filteredModels}
              userTier={user?.planTier || 0}
              activeTab={activeTab}
              redirectToSubscription={redirectToGeneralTab}
            />
          )
        })}
      </div>
    </div>
  )
}

export default ModelList
