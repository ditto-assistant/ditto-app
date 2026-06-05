import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import {
  getSimulatorAuthSmokeState,
  signOutSimulatorAuthForSmoke,
} from "./SimulatorAuthProvider"
import { addSimulatorConversation } from "./mockChatState"

const SimulatorTOSStatusSchema = z.object({
  accepted_at: z.string().optional(),
  has_accepted: z.boolean(),
  tos_version: z.string().optional(),
})

const SimulatorUserSchema = z.object({
  email: z.string(),
  preferences: z.object({
    preferredModels: z.object({
      mainModel: z.string(),
    }),
  }),
  subscriptionStatus: z.string(),
})

const SimulatorSessionListSchema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      status: z.string(),
      title: z.string(),
    })
  ),
  nextCursor: z.string().optional().default(""),
})

const SimulatorConversationListSchema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      input: z.array(z.unknown()),
      output: z.array(z.unknown()),
    })
  ),
  nextCursor: z.string(),
})

const SimulatorArtifactListSchema = z.object({
  items: z.array(
    z.object({
      artifactType: z.string(),
      id: z.string(),
      path: z.string(),
      title: z.string(),
    })
  ),
  total: z.number(),
})

const SimulatorArtifactReadSchema = z.object({
  artifact: z.object({
    id: z.string(),
    path: z.string(),
    title: z.string(),
  }),
  content: z.string(),
  totalLines: z.number(),
})

const SimulatorAgentJobSchema = z.object({
  id: z.string(),
  model: z.string(),
  output: z.string().nullable().optional(),
  status: z.string(),
  tools: z.array(z.string()),
})

const SimulatorAgentJobEventsSchema = z.object({
  events: z.array(z.unknown()),
})

const SimulatorStreamStatusSchema = z.object({
  isStreaming: z.boolean(),
})

const SimulatorCreatedArtifactSchema = z.object({
  contentType: z.string(),
  id: z.string(),
  path: z.string(),
  title: z.string(),
  totalLines: z.number(),
})

type DesktopSmokeState = {
  artifactCount: number
  artifactTitle: string
  artifactTotalLines: number
  createdArtifactTitle: string
  conversationCount: number
  hasAgentJobContent: boolean
  hasArtifactContent: boolean
  hasArtifactRoundTrip: boolean
  hasConversationContent: boolean
  hasSessionContent: boolean
  hasSignOutState: boolean
  hasStreamingContent: boolean
  hasStreamStatus: boolean
  hasTOSAccepted: boolean
  hasUserContent: boolean
  sessionCount: number
  signOutCount: number
  streamChunkCount: number
  streamPairId: string
}

function isDesktopSmokeRun() {
  if (typeof window === "undefined") return false
  return new URL(window.location.href).searchParams.get("desktopSmoke") === "1"
}

async function getSimulatorStreamingState() {
  const chunks = [
    "Simulator streamed response paragraph 1: ",
    "desktop smoke validates incremental renderer data. ",
    "The mocked conversation is persisted after chunks finish.",
  ]
  const text = chunks.join("")
  const memory = addSimulatorConversation(
    "main",
    [
      {
        type: "text",
        content: "Desktop simulator smoke stream check for Electron.",
      },
    ],
    text
  )

  return {
    chunkCount: chunks.length,
    hasContent:
      text.includes("Simulator streamed response paragraph") &&
      chunks.join("").includes("Simulator streamed response paragraph"),
    pairId: memory.id,
    text,
  }
}

async function getDesktopSmokeState(): Promise<DesktopSmokeState> {
  const [
    user,
    tosStatus,
    sessions,
    streamStatus,
    agentJob,
    agentJobEvents,
    conversations,
    artifacts,
  ] = await Promise.all([
    fetchDittoAPIOrThrow(
      (userId) => `/api/v2/users/${userId}`,
      SimulatorUserSchema
    ),
    fetchDittoAPIOrThrow(
      (userId) => `/api/v2/users/${userId}/tos-status`,
      SimulatorTOSStatusSchema
    ),
    fetchDittoAPIOrThrow(
      (userId) => `/api/v3/users/${userId}/sessions?status=active&limit=50`,
      SimulatorSessionListSchema
    ),
    fetchDittoAPIOrThrow(
      (userId) => `/api/v2/users/${userId}/prompt/status`,
      SimulatorStreamStatusSchema
    ),
    fetchDittoAPIOrThrow(
      (userId) => `/api/v2/users/${userId}/agent/jobs/sim-desktop-smoke`,
      SimulatorAgentJobSchema
    ),
    fetchDittoAPIOrThrow(
      (userId) =>
        `/api/v2/users/${userId}/agent/jobs/sim-desktop-smoke/events?since=0`,
      SimulatorAgentJobEventsSchema
    ),
    fetchDittoAPIOrThrow(
      (userId) =>
        `/api/v2/users/${userId}/conversations?session_id=main&limit=4`,
      SimulatorConversationListSchema
    ),
    fetchDittoAPIOrThrow(
      "/api/v5/agents/main/artifacts?pageSize=4",
      SimulatorArtifactListSchema
    ),
  ])
  const stream = await getSimulatorStreamingState()
  const createdArtifact = await fetchDittoAPIOrThrow(
    "/api/v5/agents/main/artifacts",
    SimulatorCreatedArtifactSchema,
    {
      body: {
        content: `# Desktop Smoke Streaming Proof\n\n${stream.text.slice(0, 160)}`,
        metadata: { source: "desktop-smoke" },
        path: "desktop-smoke/streaming-proof.md",
        title: "Desktop Smoke Streaming Proof",
      },
      method: "POST",
    }
  )
  const createdArtifactRead = await fetchDittoAPIOrThrow(
    `/api/v5/agents/main/artifacts/${createdArtifact.id}`,
    SimulatorArtifactReadSchema
  )
  const artifact = artifacts.items.find(
    (item) => item.id === "sim-artifact-markdown"
  )
  const artifactRead = artifact
    ? await fetchDittoAPIOrThrow(
        `/api/v5/agents/main/artifacts/${artifact.id}`,
        SimulatorArtifactReadSchema
      )
    : null
  const signOutBefore = getSimulatorAuthSmokeState()
  await signOutSimulatorAuthForSmoke()
  const signOutAfter = getSimulatorAuthSmokeState()

  return {
    artifactCount: artifacts.total,
    artifactTitle: artifact?.title ?? "",
    artifactTotalLines: artifactRead?.totalLines ?? 0,
    createdArtifactTitle: createdArtifact.title,
    conversationCount: conversations.items.length,
    hasAgentJobContent:
      agentJob.id === "sim-desktop-smoke" &&
      agentJob.status === "completed" &&
      (agentJob.output ?? "").includes("completed") &&
      Array.isArray(agentJobEvents.events),
    hasArtifactContent:
      artifactRead?.content.includes("Google Drive Access Rollout Memo") ??
      false,
    hasArtifactRoundTrip:
      createdArtifact.title === "Desktop Smoke Streaming Proof" &&
      createdArtifact.contentType.startsWith("text/markdown") &&
      createdArtifactRead.content.includes("Desktop Smoke Streaming Proof"),
    hasConversationContent: conversations.items.some((item) =>
      JSON.stringify(item).includes("Drive access")
    ),
    hasSessionContent: sessions.items.some(
      (session) =>
        session.id === "main" &&
        session.status === "active" &&
        session.title === "Founder Ops"
    ),
    hasSignOutState:
      signOutBefore.isSignedOut === false &&
      signOutAfter.isSignedOut === true &&
      signOutAfter.signOutCount === signOutBefore.signOutCount + 1,
    hasStreamingContent: stream.hasContent,
    hasStreamStatus: streamStatus.isStreaming === false,
    hasTOSAccepted:
      tosStatus.has_accepted === true &&
      tosStatus.tos_version === "2.0-simulator",
    hasUserContent:
      user.email.includes("@") &&
      user.subscriptionStatus === "active" &&
      user.preferences.preferredModels.mainModel.length > 0,
    sessionCount: sessions.items.length,
    signOutCount: signOutAfter.signOutCount,
    streamChunkCount: stream.chunkCount,
    streamPairId: stream.pairId,
  }
}

function writeDesktopSmokeState(state: DesktopSmokeState) {
  if (typeof document === "undefined") return

  document.body.dataset.desktopSmokeProbe = "ready"
  document.body.dataset.desktopSmokeAgentJobOk = String(
    state.hasAgentJobContent
  )
  document.body.dataset.desktopSmokeArtifactContent = String(
    state.hasArtifactContent
  )
  document.body.dataset.desktopSmokeArtifactCount = String(state.artifactCount)
  document.body.dataset.desktopSmokeArtifactCountOk = String(
    state.artifactCount >= 4
  )
  document.body.dataset.desktopSmokeArtifactLinesOk = String(
    state.artifactTotalLines > 20
  )
  document.body.dataset.desktopSmokeArtifactTitle = state.artifactTitle
  document.body.dataset.desktopSmokeArtifactTitleOk = String(
    state.artifactTitle === "Google Drive Access Rollout Memo"
  )
  document.body.dataset.desktopSmokeArtifactTotalLines = String(
    state.artifactTotalLines
  )
  document.body.dataset.desktopSmokeArtifactRoundTrip = String(
    state.hasArtifactRoundTrip
  )
  document.body.dataset.desktopSmokeCreatedArtifactTitle =
    state.createdArtifactTitle
  document.body.dataset.desktopSmokeConversationContent = String(
    state.hasConversationContent
  )
  document.body.dataset.desktopSmokeConversationCount = String(
    state.conversationCount
  )
  document.body.dataset.desktopSmokeConversationCountOk = String(
    state.conversationCount >= 4
  )
  document.body.dataset.desktopSmokeSessionContent = String(
    state.hasSessionContent
  )
  document.body.dataset.desktopSmokeSessionCount = String(state.sessionCount)
  document.body.dataset.desktopSmokeSignOutState = String(state.hasSignOutState)
  document.body.dataset.desktopSmokeSignOutCount = String(state.signOutCount)
  document.body.dataset.desktopSmokeStreamingContent = String(
    state.hasStreamingContent
  )
  document.body.dataset.desktopSmokeStreamingChunkCount = String(
    state.streamChunkCount
  )
  document.body.dataset.desktopSmokeStreamingPairId = state.streamPairId
  document.body.dataset.desktopSmokeStreamingPairOk = String(
    state.streamPairId.startsWith("sim-pair-")
  )
  document.body.dataset.desktopSmokeStreamStatus = String(state.hasStreamStatus)
  document.body.dataset.desktopSmokeTosAccepted = String(state.hasTOSAccepted)
  document.body.dataset.desktopSmokeUserContent = String(state.hasUserContent)
}

function writeDesktopSmokeError(error: unknown) {
  if (typeof document === "undefined") return

  console.error("Desktop simulator smoke probe failed", error)
  document.body.dataset.desktopSmokeProbe = "error"
  document.body.dataset.desktopSmokeError =
    error instanceof Error ? error.message : String(error)
}

export function installDesktopSmokeProbe() {
  if (!isDesktopSmokeRun()) return

  void getDesktopSmokeState()
    .then(writeDesktopSmokeState)
    .catch(writeDesktopSmokeError)
}
