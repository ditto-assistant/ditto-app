import type { ChatAgent } from "@/api/chatAgents"
import type { Session } from "@/api/sessions"
import type { ContinuityScope } from "@/lib/continuity"
import { isContinuityDemoEnabled } from "@/lib/continuity"
import type { Memory } from "@/types/memory"
import { createContinuityFixture } from "./continuityFixtures"
import { SIMULATOR_USER_ID } from "./simulatorConfig"
import { isNewUserScenario } from "./simulatorScenario"

export const CONTINUITY_CHAT_THREAD_ID = "sim-continuity-release-note"
export const continuityChatScope: ContinuityScope = {
  userId: SIMULATOR_USER_ID,
  kgId: "",
  threadId: CONTINUITY_CHAT_THREAD_ID,
}

/** Explicit opt-in only; preserve empty-account and new-user scenarios. */
export function continuityChatDemoEnabled(): boolean {
  return (
    import.meta.env.VITE_SIMULATOR === "true" &&
    typeof window !== "undefined" &&
    !isNewUserScenario() &&
    isContinuityDemoEnabled({
      search: window.location.search,
      isDevelopment: false,
      isSimulator: true,
      isStaging: false,
    })
  )
}

/** Transcript and recap share the same synthetic source text and IDs. */
export function createContinuityChatFixture(): {
  session: Session
  agent: ChatAgent
  messages: Memory[]
} {
  const recap = createContinuityFixture(continuityChatScope)
  const messages: Memory[] = recap.sources.map((source) => ({
    id: source.id,
    score: 1,
    timestamp: new Date(source.occurredAt),
    vector_distance: 1,
    depth: 0,
    input: [
      {
        type: "text",
        content:
          source.id === "sim-continuity-request"
            ? source.excerpt
            : source.kind === "run"
              ? "Export a preview for review. Do not publish it."
              : "Revise the opening so it leads with the user benefit.",
      },
    ],
    output: [
      {
        type: "text",
        content:
          source.id === "sim-continuity-request"
            ? "I’ll prepare a draft for you to review."
            : source.excerpt,
      },
    ],
  }))
  const title = "Release note · sample"
  return {
    session: {
      id: CONTINUITY_CHAT_THREAD_ID,
      type: "chat",
      title,
      status: "active",
      pinned: false,
      metadata: null,
      agentId: CONTINUITY_CHAT_THREAD_ID,
      threadKind: "main",
      createdAt: recap.sources[0]!.occurredAt,
      updatedAt: recap.sourceCutoffAt,
    },
    agent: {
      id: CONTINUITY_CHAT_THREAD_ID,
      kind: "chat",
      name: title,
      mainThreadId: CONTINUITY_CHAT_THREAD_ID,
      kgId: "",
      status: "active",
      pinned: false,
      threadCount: 1,
      lastActivityAt: new Date(recap.sourceCutoffAt),
      metadata: {},
      connections: [],
    },
    // The conversation endpoint returns newest first.
    messages: messages.reverse(),
  }
}
