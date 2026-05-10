import { useQuery } from "@tanstack/solid-query"
import { Accessor } from "solid-js"
import { getLLMModel } from "@/api/modelServices"
import { getBundledLLMModelDetails } from "@/lib/default-model"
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
      return await getLLMModel(id)
    },
    placeholderData: () => getBundledLLMModelDetails(modelId()),
    enabled: !!modelId() && !!user(),
  }))
}
