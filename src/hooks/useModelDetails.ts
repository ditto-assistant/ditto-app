import { useQuery } from "@tanstack/solid-query"
import { Accessor } from "solid-js"
import { getImageModel, getLLMModel } from "@/api/modelServices"
import { useAuth } from "@/hooks/useAuth"
import { Model } from "@/types/llm"

/**
 * Hook for fetching a specific LLM model by ID
 * Accepts an accessor for SolidJS reactivity
 */
export function useLLMModelDetails(modelId: Accessor<Model | undefined>) {
  const { user } = useAuth()

  return useQuery(() => ({
    queryKey: ["llmModel", modelId(), user()?.uid],
    queryFn: async () => {
      const id = modelId()
      if (!id) {
        throw new Error("Model ID is required")
      }
      const result = await getLLMModel(id)
      if (result.err) {
        throw new Error(result.err)
      }
      return result.ok
    },
    enabled: !!modelId() && !!user(),
  }))
}

/**
 * Hook for fetching a specific image model by ID
 * Accepts an accessor for SolidJS reactivity
 */
export function useImageModelDetails(modelId: Accessor<Model | undefined>) {
  const { user } = useAuth()

  return useQuery(() => ({
    queryKey: ["imageModel", modelId(), user()?.uid],
    queryFn: async () => {
      const id = modelId()
      if (!id) {
        throw new Error("Model ID is required")
      }
      const result = await getImageModel(id)
      if (result.err) {
        throw new Error(result.err)
      }
      return result.ok
    },
    enabled: !!modelId() && !!user(),
  }))
}

/**
 * Hook that selects the appropriate model details hook based on the model type
 */
export function useModelDetails(
  modelId: Accessor<Model | undefined>,
  isImageModel: boolean
) {
  const llmQuery = useLLMModelDetails(() =>
    isImageModel ? undefined : modelId()
  )
  const imageQuery = useImageModelDetails(() =>
    isImageModel ? modelId() : undefined
  )

  return isImageModel ? imageQuery : llmQuery
}
