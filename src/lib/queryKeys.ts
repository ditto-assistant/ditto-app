// src/lib/queryKeys.ts

export { personalityKeys } from "@/components/modals/PersonalityAssessments/hooks/usePersonalityAssessments"
export { conversationKeys } from "@/hooks/useConversationHistory"
export { memoriesKeys } from "@/hooks/useMemoriesSearch"
// Re-export existing factories for backwards compatibility
export { subjectGraphKeys } from "@/hooks/useSubjectGraph"

// Centralized query keys for hooks that don't have factories yet
export const queryKeys = {
  // User-related
  user: {
    all: ["user"] as const,
    detail: (uid: string) => [...queryKeys.user.all, uid] as const,
    avatar: (photoURL: string) => ["avatar", photoURL] as const,
  },

  // Model preferences
  modelPreferences: {
    all: ["modelPreferences"] as const,
    byUser: (uid: string) => [...queryKeys.modelPreferences.all, uid] as const,
  },

  // Memory count
  memoryCount: {
    all: ["memory-count"] as const,
    byUser: (uid: string) => [...queryKeys.memoryCount.all, uid] as const,
  },

  // Prompt storage
  promptStorage: {
    all: ["promptStorage"] as const,
    byUser: (uid: string) => [...queryKeys.promptStorage.all, uid] as const,
  },

  // Top subjects
  topSubjects: {
    all: ["top-subjects"] as const,
    byUser: (uid: string) => [...queryKeys.topSubjects.all, uid] as const,
  },

  // Personality sync
  personalitySync: {
    all: ["personality-sync"] as const,
    jobStatus: (uid: string) =>
      [...queryKeys.personalitySync.all, "job", uid] as const,
    lastSync: (uid: string) =>
      [...queryKeys.personalitySync.all, "lastSync", uid] as const,
  },

  // LLM Models
  llmModels: {
    all: ["llmModel"] as const,
    detail: (modelId: string, uid: string) =>
      [...queryKeys.llmModels.all, modelId, uid] as const,
  },

  // Services
  services: {
    all: ["services"] as const,
    promptModels: (uid: string) =>
      [...queryKeys.services.all, "prompt", uid] as const,
  },

  // Subscription
  subscription: {
    all: ["subscription"] as const,
    tiers: () => [...queryKeys.subscription.all, "tiers"] as const,
  },

  // Terms of Service
  termsOfService: {
    all: ["termsOfService"] as const,
    document: (version: string) =>
      [...queryKeys.termsOfService.all, version] as const,
    status: (uid: string) =>
      [...queryKeys.termsOfService.all, "status", uid] as const,
  },

  // What's New
  whatsNew: {
    all: ["whatsNew"] as const,
    dismissedVersions: (uid: string) =>
      [...queryKeys.whatsNew.all, "dismissed", uid] as const,
  },

  // Memory Network
  memoryNetwork: {
    all: ["memoryNetwork"] as const,
    memories: (memoryId: string) =>
      [...queryKeys.memoryNetwork.all, "memories", memoryId] as const,
    pairDetails: (pairIds: string[]) =>
      [
        ...queryKeys.memoryNetwork.all,
        "pairDetails",
        ...pairIds.sort(),
      ] as const,
  },
} as const
