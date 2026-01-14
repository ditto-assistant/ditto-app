import { createContext, useContext } from "solid-js"
import { getImageModels, getPromptModels } from "@/api/services"
import { useAuth } from "@/hooks/useAuth"
import { createPaginatedQuery } from "@/hooks/utils/queryHelpers"

// Extract query hooks for proper type inference
function usePromptModelsQuery(userId: () => string | undefined) {
  return createPaginatedQuery("promptModels", getPromptModels, userId)
}

function useImageModelsQuery(userId: () => string | undefined) {
  return createPaginatedQuery("imageModels", getImageModels, userId)
}

// Define hook function types using ReturnType for proper inference
type PromptModelsQuery = ReturnType<typeof usePromptModelsQuery>
type ImageModelsQuery = ReturnType<typeof useImageModelsQuery>

type ServicesContextType = {
  promptModels: PromptModelsQuery
  imageModels: ImageModelsQuery
}

const ServicesContext = createContext<ServicesContextType | null>(null)

export function ServicesProvider(props: {
  children: import("solid-js").JSX.Element
}) {
  const { user } = useAuth()

  const promptQuery = usePromptModelsQuery(() => user()?.uid)
  const imageQuery = useImageModelsQuery(() => user()?.uid)

  const value: ServicesContextType = {
    promptModels: promptQuery,
    imageModels: imageQuery,
  }

  return (
    <ServicesContext.Provider value={value}>
      {props.children}
    </ServicesContext.Provider>
  )
}

/**
 * Hook to access prompt and image model services with pagination support
 */
export function useServices() {
  const context = useContext(ServicesContext)
  if (!context) {
    throw new Error("useServices must be used within a ServicesProvider")
  }
  return context
}
