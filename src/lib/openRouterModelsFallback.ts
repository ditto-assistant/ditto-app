import type { OpenRouterModelsResponse } from "@/api/openRouterModels"
import { getAPIBaseURL } from "@/firebaseConfig"

const LOCAL_DEV_HOSTNAMES = new Set(["localhost", "127.0.0.1", "::1"])

export function isLocalDevAgainstProductionAPI() {
  if (typeof window === "undefined") return false
  try {
    const apiHostname = new URL(getAPIBaseURL()).hostname
    return (
      LOCAL_DEV_HOSTNAMES.has(window.location.hostname) &&
      apiHostname === "api.heyditto.ai"
    )
  } catch {
    return false
  }
}

export function createEmptyOpenRouterModelsPage(
  page: number,
  pageSize: number
): OpenRouterModelsResponse {
  return {
    models: [],
    recommendedModelIds: [],
    filterOptions: {
      providers: [],
      inputModalities: [],
      supportedParameters: [],
      flags: [],
    },
    page,
    nextPage: 0,
    pageSize,
  }
}
