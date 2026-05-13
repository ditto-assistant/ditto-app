/** TypeScript types for scenario JSON files. Shapes match the Zod schemas in ditto-app. */

export interface ScenarioMeta {
  id: string
  name: string
  description: string
}

export interface ScenarioUser {
  balance: number
  email: string
  firstName: string
  lastName: string
  username?: string
  subscriptionStatus: "free" | "active" | "canceled"
  cancelAtPeriodEnd: boolean
  planTier: number
  stripeCustomerID?: string
  currentPeriodEnd?: string
  preferences: {
    preferredModels: {
      mainModel: string
      programmerModel: string
      imageModel: string
      imageModelSize: string
    }
    theme: "light" | "dark" | "system"
    tools: {
      imageGeneration: boolean
      googleSearch: boolean
      readLinks: boolean
    }
    memory: {
      shortTermMemoryCount: number
      longTermMemoryChain?: number[]
    }
    reasoningEffort?: string
  }
}

export interface Content {
  type: string
  content: string
}

export interface Memory {
  id: string
  score: number
  timestamp: string
  depth: number
  input: Content[]
  output: Content[]
  seedMemories?: any[]
  hasImages?: boolean
  imageUrls?: string[]
}

export interface PairDetail {
  id: string
  firestorePairId?: string
  title: string | null
  description: string | null
  timestamp: string | null
  subjects: Array<{
    id: string
    subjectText: string
    description?: string
    pairCount: number
    isKeySubject: boolean
  }>
}

export interface Subject {
  id: string
  subjectText: string
  description?: string
  pairCount: number
  frequency?: number
}

export interface Session {
  id: string
  title: string
  status: string
  metadata?: any
  createdAt: string
  updatedAt: string
}

export interface CannedResponse {
  match: string[]
  response: string
  seedMemories?: any[]
}

export interface Scenario {
  meta: ScenarioMeta
  user: ScenarioUser
  topMemorySubjects: {
    memories: Memory[]
    details: Record<string, PairDetail>
    subjects: Array<{
      id: string
      title: string
      pairCount: number
      description?: string
    }>
    externalMemories: any[]
  }
  memories: Record<string, Memory[]>
  subjects: {
    results: Subject[]
    metadata: { limit: number; offset: number; totalCount: number }
  }
  sessions: {
    items: Session[]
    nextCursor: string
  }
  conversations: Memory[]
  cannedResponses: {
    default: string
    triggers: CannedResponse[]
  }
}
