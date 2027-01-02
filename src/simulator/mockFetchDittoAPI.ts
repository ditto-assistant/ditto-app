import { AccountTransitionPendingError } from "@/lib/principalGate"
import { matchesSearchWords } from "@/lib/searchWords"
import { agentHandoffApprovalRow } from "./agentHandoffFixture"
import { chatOverflowApprovalRow } from "./chatOverflowFixture"
import {
  benchmarkSpaceForPath,
  LARGE_SPACE_SPECS,
  largeSpaceMemoryCount,
} from "./scenarios/largeSpace"
import {
  LARGE_SPACE_20K_SCENARIO,
  LARGE_SPACE_50K_SCENARIO,
  largeSpaceMemoryPage,
  largeSpaceSubject,
  largeSpaceSubjects,
} from "./scenarios/largeSpace"
import { simulatorScenario as largeSpaceAccountScenario } from "./simulatorScenario"
import {
  CATALOG_SEARCH_MISS,
  catalogSearchRank,
} from "@/components/apps/catalogPresentation"
import { simulatorCodeRouterFeatures } from "./simulatorCodeRouter"
import { feedbackReviewResponse } from "./feedbackReviewRequests"
import { handleMockChatSections } from "./mockChatSections"
import { handleMockLibrary } from "./mockLibrary"
import { handleMockGroupMeFeatures } from "./mockGroupMeFeatures"
import { countLines } from "@/lib/countLines"
import { groupMeMessageParts } from "@/lib/groupMeMessageParts"
import type { User } from "firebase/auth"
/**
 * Simulator-mode replacement for @/lib/fetchDittoAPI.
 * Uses mockFetch directly — no Firebase, no BASE_URL from firebaseConfig.
 */

import { handleMockChatSidebar } from "./mockChatSidebar"
import { handleMockChatAgents } from "./mockChatAgents"
import { handleMockAgentSkills } from "./mockAgentSkills"
import { handleMockPlugins } from "./mockPlugins"
import { handleMockAgentModel } from "./mockAgentModel"
import { handleMockAgentSettings } from "./mockAgentSettings"
import {
  createSimulatorComputerGrant,
  dispatchSimulatorComputerLiveInput,
  getSimulatorAllHosts,
  getSimulatorComputerControl,
  getSimulatorComputersList,
  handBackSimulatorComputer,
  listSimulatorAllComputerActions,
  listSimulatorComputerActions,
  listSimulatorComputerGrants,
  mintSimulatorComputerLiveViewToken,
  resumeSimulatorComputerControl,
  revokeSimulatorComputerGrant,
  revokeSimulatorLocalHost,
  selectSimulatorComputer,
  setSimulatorPrimaryComputer,
  stopAllSimulatorComputers,
  takeOverSimulatorComputer,
  updateSimulatorLocalHost,
} from "./mockComputersState"
import { handleMockRecipeCallers, handleMockRecipes } from "./mockRecipes"
import {
  simulatorReferralClaim,
  simulatorReferralCodeInfo,
  simulatorReferralsMe,
} from "./mockReferrals"
import {
  simulatorAgentAccountList,
  simulatorAgentAccountThreads,
} from "./routes/agentsAccounts"
import { simulatorTemplateProjects } from "./routes/agentsAppTemplates"
import {
  removeSimulatorRecipeAutomations,
  simulatorAutomationList,
} from "./routes/agentsAutomations"
import { simulatorPendingRecipeActions } from "./routes/agentsRecipes"
import type { Memory } from "@/types/memory"
import {
  applySimulatorSubjectEdits,
  isSimulatorPairDeleted,
  markSimulatorPairDeleted,
} from "./routes/memoryFixtures"
import { handleRestViaScenarioSim } from "./scenarioSim"
import {
  publishALinkFiles,
  publishALinkTimestamp,
} from "./scenarios/publishALink"
import {
  isPersonalityReadScenario,
  PERSONALITY_READ_CONVERSATIONS,
  personalityReadAssessments,
  personalityReadJobStatus,
  personalityReadRateLimit,
  withPersonalityReadExtension,
} from "./scenarios/personalityRead"
import {
  awaitSimulatorLatency,
  beginSimulatorRequest,
  decodeSimulatorBody,
  discardSimulatorRequest,
  encodeSimulatorBody,
  finishSimulatorRequest,
  parseSimulatorResponseText,
  simulatorLatencyWaitedMs,
} from "./simulatorLatency"
import { handlePattern } from "@/api/handle"
import type { InstructionView } from "@/api/instructionExtensions"
import type { AgentArtifact } from "@/api/agentArtifacts"
import {
  isAudioArtifact,
  isBookmarkArtifact,
  isImageArtifact,
  isVideoArtifact,
} from "@/lib/artifactTypes"
import { z, ZodType } from "zod"
import { Result } from "@/types/common"
import {
  AuthRequiredError,
  DittoBackendError,
  DittoHTTPError,
  ErrorPaymentRequired,
  isBackendErrorPayload,
  isProblemDetail,
  ProblemDetailError,
  ResponseValidationError,
} from "@/types/errors"
import { answeredByMockFetchLegacy, fetchWithDittoHeaders } from "./mockFetch"
import { applySimulatorUploadFault } from "./simulatorUploadFaults"
import {
  clearSimulatorProfileAvatar,
  getSimulatorProfileAvatarURL,
} from "./mockProfileState"
import { SIMULATOR_EMAIL, SIMULATOR_USER_ID } from "./simulatorConfig"
import {
  appendSimulatorConnectorMessage,
  createSimulatorSession,
  deleteSimulatorConnectorMessage,
  deleteSimulatorConversation,
  editSimulatorConnectorMessage,
  findSimulatorSession,
  listSimulatorConnectorMessages,
  listSimulatorConnectorSendOrigins,
  listSimulatorConversations,
  listSimulatorMutedThreads,
  listSimulatorSessions,
  listSimulatorThreadMuteAudit,
  loadSimulatorGroupMePage,
  makeSimulatorMemory,
  muteSimulatorThread,
  reactToSimulatorConnectorMessage,
  recordSimulatorTypingPing,
  searchSimulatorSubjects,
  setSimulatorCardFields,
  setSimulatorNotificationChannel,
  setSimulatorSessionMemorySaving,
  simulatorConnectorParticipants,
  simulatorGroupMePageState,
  simulatorTimestamp,
  unmuteSimulatorThread,
  updateSimulatorSession,
} from "./mockChatState"
import { matchSimulatorOverride } from "./simulatorOverrides"
import {
  simulatorAgentJobById,
  simulatorAgentJobEvents,
  simulatorAgentJobList,
  simulatorAgentWorkflowById,
  simulatorAgentWorkflowList,
} from "./simulatorAgentData"
import { getSimulatorGoogleStatus } from "./mockGoogleState"
import {
  isCardAskScenario,
  isEmptyAccountScenario,
  isNewUserScenario,
  isPublishALinkScenario,
  simulatorDemoMode,
  simulatorScenario,
  simulatorTermsState,
} from "./simulatorScenario"
import { createSimulatorTerms, SIMULATOR_TERMS } from "./termsState"
import {
  isShareMemoryFriendScenario,
  isShareMemoryScenario,
  SHARE_MEMORY_FRIEND,
  SHARE_MEMORY_OWNER,
  shareMemorySharesToMe,
} from "./scenarios/shareMemory"
import { isNoveltySearchScenario } from "./scenarios/noveltySearch"
import {
  WIDE_CSV_ARTIFACT_ID,
  WIDE_CSV_PATH,
  wideCsvContent,
} from "./scenarios/wideCsv"
import {
  isSimulatorComposioConnected,
  recordSimulatorConnection,
} from "./routes/onboarding"
import {
  createSimulatorMcpServer,
  listSimulatorMcpServers,
} from "./routes/connectionsMcp"
import { withSimulatorComposioAliases } from "./routes/connectionsAppsState"
import { handleSimulatorRoutes } from "./routes"
import {
  createSimulatorWalletChallenge,
  simulatorVaultConfigured,
  simulatorVaultHasPassphrase,
  simulatorVaultPassphraseMatches,
  simulatorVaultWallet,
  simulatorVerifyWalletProof,
} from "./routes/connectionsSecrets"
import simulatorWorkflowTemplates from "./fixtures/workflowTemplates.json"
import { simulatorFlagOverrides, WORKFLOW_FLAGS } from "./simulatorFlags"
import {
  demoMemoryPersonaActive,
  demoPersonaGraph,
  isDemoPersonaPair,
} from "./demoMemoryPersona"
import {
  demoChatGPTImported,
  demoChatGPTImportInsight,
} from "./demoChatGPTImport"
import { simulatorAwayMail } from "./awayMail"
import { simulatorConnectedAppTools } from "./simulatorConnectedApps"
import { SIMULATOR_UID_HEADER } from "./simulatorAccounts"

export interface FetchDittoAPIOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"
  body?: unknown
  headers?: Record<string, string>
  signal?: AbortSignal
  /**
   * The account a call acts as. With `?simAccounts=1` a call can act as a
   * secondary account; the routes read it from SIMULATOR_UID_HEADER.
   */
  user?: User | null
  expectedUserID?: string
}

const instructionViews = new Map<string, InstructionView>()

export type SimulatorArtifact = {
  id: string
  userId: string
  agentId: string
  path: string
  title: string
  artifactType: string
  fileType: string
  contentType: string
  content: string
  downloadURL: string
  fileURL: string
  previewURL: string
  storageKey: string
  fileID: string
  originalFilename: string
  sourcePairID: string
  messageRole: string
  contentIndex: number | null
  metadata: Record<string, unknown>
  revision: number
  editable: boolean
  sizeBytes: number
  totalLines: number
  createdAt: string
  updatedAt: string
}

type SimulatorArtifactShare = {
  artifactId: string
  agentId: string
  shareId: string
  published: boolean
  visibility: string
  publicUrl: string
  username: string
  handle?: string
  ownerType?: "user" | "company"
  ownerId?: string
  ownerName?: string
  kgId?: string
  title: string
  contentType: string
  createdAt: string
  updatedAt: string
}

type SimulatorResponse =
  | { handled: true; status: number; body?: unknown; delayMs?: number }
  | { handled: false }

const firstHandled = (r: SimulatorResponse) => (r.handled ? r : null)

const delay = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms))

const simulatorArtifactContent = `# Google Drive Access Rollout Memo

## Recommendation

Ship workspace import in stages. Start with Picker and file-scoped access for the first customer workflows, then request restricted Drive scopes once the product has a clear review packet and a security budget attached.

## Why This Matters

Customers want Ditto to remember the files, notes, and decisions around their work. They do not need broad Drive access on day one. We can earn trust by showing exactly when a file is used, keeping artifacts attached to the right agent, and delaying broad scopes until the workflow requires them.

## Rollout

| Phase | Scope | Proof needed |
| --- | --- | --- |
| 1 | User-selected files | Picker flow, artifact trail, file delete path |
| 2 | Workspace folders | Admin consent language, retention controls |
| 3 | Full Drive search | Restricted-scope verification and CASA budget |

## Open Questions

- Which launch partners actually need folder-wide search?
- What evidence should we collect before submitting restricted-scope verification?
- Which data-retention promises are product behavior today, and which need backend work?
- Should the investor update treat CASA as a compliance milestone or an enterprise-readiness milestone?

## Draft Investor Language

Ditto already gives users a durable memory layer across chats, artifacts, and published work. Workspace-wide Drive search is a staged trust layer: useful, but not required for initial value. We will start with user-selected files, preserve a visible artifact trail, and pursue broader scopes only when launch-partner workflows prove the need.

${Array.from({ length: 36 }, (_, index) => {
  const section = index + 1
  return `## Partner Note ${section}

This note belongs in the launch tracker once a partner asks for workspace memory. Keep the answer grounded in the exact workflow: what the user selected, what Ditto remembered, and what would require broader access.

1. Owner: Partnerships.
2. Next proof: record the file-selection flow during onboarding.
3. Risk: do not request broad scopes until the review packet is ready.
4. Follow-up: attach this note to the investor update if the partner becomes a pilot.

> Decision log ${section}: keep broad access opt-in, explainable, and tied to a specific customer job.`
}).join("\n\n")}`

/**
 * The agent ids of two REAL connector threads from the chat fixtures. Files
 * used to be seeded against an invented `sim-agent-telegram` that owns no
 * thread, so the Files agent filter could only ever label it from the artifact
 * itself ("Agent legram") and no scenario exercised a file owned by an agent
 * the sidebar actually knows about.
 */
const SIM_TELEGRAM_AGENT_ID = "external:telegram-sim-1"
const SIM_SLACK_AGENT_ID = "external:slack-sim-frontend"

/**
 * Deliberately older than every other fixture, so these rows sort BEHIND the
 * first keyset page of /api/v5/artifacts/recent. The Files feed pages at 100
 * and the agent/source filters are applied client-side, so a filter that only
 * ever sees page one reports "No files from Telegram" while Telegram's files
 * sit behind the cursor — the bug this fixture exists to reproduce.
 */
const simulatorOlderArtifactTimestamp = "2026-03-01T00:00:00.000Z"

const makeArtifact = (
  id: string,
  path: string,
  title: string,
  content: string,
  overrides: Partial<SimulatorArtifact> = {}
): SimulatorArtifact => ({
  id,
  userId: SIMULATOR_USER_ID,
  agentId: "main",
  path,
  title,
  artifactType: "markdown",
  fileType: "markdown",
  contentType: "text/markdown; charset=utf-8",
  content,
  downloadURL: "",
  fileURL: "",
  previewURL: "",
  storageKey: "",
  fileID: "",
  originalFilename: path,
  sourcePairID: "simulator-pair-1",
  messageRole: "assistant",
  contentIndex: 0,
  metadata: { source: "simulator" },
  revision: 1,
  editable: true,
  sizeBytes: new TextEncoder().encode(content).length,
  totalLines: countLines(content),
  createdAt: simulatorTimestamp,
  updatedAt: simulatorTimestamp,
  ...overrides,
})

// ?scenario=publish-a-link: only a few everyday documents, newest first.
const publishALinkArtifacts = () =>
  publishALinkFiles.map((file) =>
    makeArtifact(file.id, file.path, file.title, file.content, {
      createdAt: publishALinkTimestamp(file.ageMinutes),
      updatedAt: publishALinkTimestamp(file.ageMinutes),
      sourcePairID: `${file.id}-pair`,
    })
  )

const defaultSimulatorArtifacts: SimulatorArtifact[] = [
  makeArtifact(
    "sim-artifact-markdown",
    "reports/google-drive-access-rollout.md",
    "Google Drive Access Rollout Memo",
    simulatorArtifactContent
  ),
  makeArtifact(
    "sim-artifact-short",
    "plans/launch-partner-checklist.md",
    "Launch Partner Checklist",
    "# Launch Partner Checklist\n\n- Confirm the exact workspace-memory workflow.\n- Capture screenshots for the verification packet.\n- Assign one owner for compliance follow-up.\n- Decide whether the ask belongs in the investor update.",
    { agentId: "sim-history-long" }
  ),
  makeArtifact(
    "sim-bookmark-1",
    "bookmarks/sim-pair-1-drive-scope-decision.bookmark",
    "Drive scope decision",
    "",
    {
      sourcePairID: "sim-pair-1",
      artifactType: "bookmark",
      fileType: "bookmark",
      contentType: "application/vnd.ditto.bookmark+json",
      editable: false,
      totalLines: 0,
      sizeBytes: 0,
      metadata: {
        conversationId: "sim-pair-1",
        userMessage: "Drive scope decision",
        assistantMessage:
          "Collect launch-partner evidence first: selected-file workflows, retention controls, deletion behavior, and the exact product moments where folder-wide search becomes necessary.",
        source: "simulator",
      },
    }
  ),
  makeArtifact(
    "sim-bookmark-2",
    "bookmarks/sim-pair-2-investor-update.bookmark",
    "What should the investor update lead with?",
    "",
    {
      agentId: "sim-history-long",
      sourcePairID: "sim-pair-2",
      artifactType: "bookmark",
      fileType: "bookmark",
      contentType: "application/vnd.ditto.bookmark+json",
      editable: false,
      totalLines: 0,
      sizeBytes: 0,
      metadata: {
        conversationId: "sim-pair-2",
        userMessage: "What should the investor update lead with?",
        assistantMessage:
          "Lead with **retention**: weekly active teams grew for the third month in a row.",
        source: "simulator",
      },
    }
  ),
  // Its agent and message were deleted: the saved words stay, and it opens
  // nothing.
  makeArtifact(
    "sim-bookmark-3",
    "bookmarks/sim-pair-3-offsite.bookmark",
    "Where did we land on the offsite?",
    "",
    {
      agentId: "sim-deleted-agent",
      sourcePairID: "",
      artifactType: "bookmark",
      fileType: "bookmark",
      contentType: "application/vnd.ditto.bookmark+json",
      editable: false,
      totalLines: 0,
      sizeBytes: 0,
      metadata: {
        conversationId: "sim-pair-3",
        userMessage: "Where did we land on the offsite?",
        assistantMessage: "Lisbon, the second week of March.",
        source: "simulator",
      },
    }
  ),
  makeArtifact(
    "sim-image-1",
    "uploads/memory-map-sketch.png",
    "Memory map sketch",
    "",
    {
      artifactType: "attachment",
      fileType: "png",
      contentType: "image/png",
      editable: false,
      totalLines: 0,
      sizeBytes: 0,
      downloadURL: "/assets/simulator/memory-map-sketch.png",
      fileURL: "/assets/simulator/memory-map-sketch.png",
      previewURL: "/assets/simulator/memory-map-sketch.png",
      originalFilename: "memory-map-sketch.png",
      messageRole: "input",
      metadata: { source: "simulator", kind: "image" },
    }
  ),
  makeArtifact(
    "sim-telegram-brief",
    "telegram/shared/launch-brief.md",
    "Launch brief from Telegram",
    "# Launch brief\n\nShared by the connected Telegram agent.",
    {
      agentId: SIM_TELEGRAM_AGENT_ID,
      createdAt: simulatorOlderArtifactTimestamp,
      updatedAt: simulatorOlderArtifactTimestamp,
      metadata: { source: "telegram", kind: "shared" },
    }
  ),
  makeArtifact(
    "sim-generated-image",
    "generated-images/memory-map-sketch.png",
    "Generated memory map sketch",
    "",
    {
      createdAt: simulatorOlderArtifactTimestamp,
      updatedAt: simulatorOlderArtifactTimestamp,
      artifactType: "image_generation",
      fileType: "png",
      contentType: "image/png",
      editable: false,
      totalLines: 0,
      sizeBytes: 0,
      downloadURL: "/assets/simulator/memory-map-sketch.png",
      fileURL: "/assets/simulator/memory-map-sketch.png",
      previewURL: "/assets/simulator/memory-map-sketch.png",
      originalFilename: "memory-map-sketch.png",
      sourcePairID: "sim-generated-image-qa-1",
      metadata: { source: "simulator", kind: "generated" },
    }
  ),
  makeArtifact(
    "sim-telegram-image",
    "telegram/generated/memory-map.png",
    "Telegram memory map",
    "",
    {
      agentId: SIM_TELEGRAM_AGENT_ID,
      createdAt: simulatorOlderArtifactTimestamp,
      updatedAt: simulatorOlderArtifactTimestamp,
      artifactType: "image_generation",
      fileType: "png",
      contentType: "image/png",
      editable: false,
      totalLines: 0,
      sizeBytes: 0,
      downloadURL: "/assets/simulator/memory-map-sketch.png",
      fileURL: "/assets/simulator/memory-map-sketch.png",
      previewURL: "/assets/simulator/memory-map-sketch.png",
      originalFilename: "memory-map.png",
      metadata: { source: "telegram", kind: "generated" },
    }
  ),
  makeArtifact(
    "78de8810-a4a9-4022-b6fc-2a27f88635bc",
    "uploads/attachment-preview.png",
    "Attachment preview image",
    "",
    {
      artifactType: "attachment",
      fileType: "png",
      contentType: "image/png",
      editable: false,
      originalFilename: "attachment-preview.png",
      fileURL: "/assets/simulator/memory-map-sketch.png",
      previewURL: "/assets/simulator/memory-map-sketch.png",
    }
  ),
  makeArtifact(
    "1126babb-9f20-4128-95d3-3fa464c94b28",
    "notes/attachment-preview.md",
    "Attachment preview note",
    "# Attachment preview\n\nThis note verifies that file mentions open the original artifact."
  ),
  // A DittoCode app project (mirrors real runner output: .md-wrapped files
  // sharing metadata.projectDir), so the Files → Projects grid and the
  // open-project flow are exercisable in the simulator.
  ...[
    [
      "index.html",
      "<!doctype html><html><body><h1>Sim Chat Agent</h1></body></html>",
    ],
    ["app.js", "console.log('sim chat agent')"],
    ["server.py", "print('sim chat agent')"],
    ["requirements.txt", "flask"],
    ["start.sh", "python server.py"],
    ["README.md", "# Sim Chat Agent"],
  ].map(([file, content]) =>
    makeArtifact(
      `sim-project-${file.replace(/[^a-z0-9]+/gi, "-")}`,
      file === "README.md"
        ? `sim-chat-agent/${file}`
        : `sim-chat-agent/${file}.md`,
      `sim-chat-agent/${file}`,
      content,
      {
        metadata: {
          source: "simulator",
          project: "Sim Chat Agent",
          projectDescription: "Simulator seed for the Projects grid",
          projectDir: "sim-chat-agent",
          projectType: "app",
          entrypoint: "index.html",
          // Unpublish reads the service name off the URL the way it reads a
          // real Cloud Run URL (/(ditto-app-[a-f0-9]+)/, ArtifactsModal), and
          // the Live app view only accepts a Cloud Run-shaped URL
          // (deployedAppFrameURL), so keep this one real-shaped.
          serviceUrl: "https://ditto-app-5c1a9e27d04b-uc.a.run.app",
        },
      }
    )
  ),
  // Agent-written docs nest several levels deep, so the Docs tree needs real
  // depth to browse: sibling subfolders under one root plus a single-child
  // chain that collapses into one row.
  ...[
    ["notes/ditto-app/AGENTS.md", "# Agents\n\nHouse rules for this repo."],
    ["notes/ditto-app/README.md", "# Ditto App\n\nStart here."],
    ["notes/ditto-app/cmd/worker/queue.md", "# Queue\n\nDrains agent jobs."],
    ["notes/ditto-app/cmd/worker/retries.md", "# Retries\n\nBackoff policy."],
    ["notes/ditto-app/cmd/share/links.md", "# Links\n\nShare link format."],
    ["notes/ditto-app/cmd/share/scopes.md", "# Scopes\n\nWho can read what."],
    [
      "notes/ditto-app/skills/impeccable/checklist.md",
      "# Checklist\n\n- Hierarchy\n- Contrast\n- Motion",
    ],
    [
      "notes/ditto-app/skills/impeccable/review.md",
      "# Review\n\nWhat to look at first.",
    ],
  ].map(([path, content]) =>
    makeArtifact(
      `sim-nested-${path.replace(/[^a-z0-9]+/gi, "-")}`,
      path,
      path.slice(path.lastIndexOf("/") + 1),
      content
    )
  ),
  // Files the user made by talking to Ditto inside a Slack thread. Aged with
  // the Telegram pair above so they land on page TWO of the Files feed.
  ...[
    ["slack/launch-week/standup-notes.md", "Standup notes"],
    ["slack/launch-week/rollback-plan.md", "Rollback plan"],
  ].map(([path, title]) =>
    makeArtifact(
      `sim-slack-${path.replace(/[^a-z0-9]+/gi, "-")}`,
      path,
      title,
      `# ${title}\n\nWritten with Ditto inside #launch-week.`,
      {
        agentId: SIM_SLACK_AGENT_ID,
        createdAt: simulatorOlderArtifactTimestamp,
        updatedAt: simulatorOlderArtifactTimestamp,
        metadata: { source: "slack" },
      }
    )
  ),
  // ?scenario=wide-csv: a CSV far wider than any viewport (ditto-app#2104).
  ...(simulatorScenario() === "wide-csv"
    ? [
        makeArtifact(
          WIDE_CSV_ARTIFACT_ID,
          WIDE_CSV_PATH,
          "Launch night cue sheet",
          wideCsvContent(),
          {
            artifactType: "csv",
            fileType: "csv",
            contentType: "text/csv; charset=utf-8",
            originalFilename: "launch-night-cue-sheet.csv",
          }
        ),
      ]
    : []),
  // One full keyset page of Main Agent docs. Without these every agent's files
  // fit on page one, and no simulator scenario can reach the state real
  // accounts are permanently in: a filter judging the whole corpus from the
  // first 100 rows. Kept deliberately tiny — these exist for their COUNT.
  ...Array.from({ length: 120 }, (_, index) => {
    const number = String(index + 1).padStart(3, "0")
    return makeArtifact(
      `sim-archive-note-${number}`,
      `archive/decision-log-${number}.md`,
      `Decision log ${number}`,
      `# Decision log ${number}\n\nArchived Main Agent note.`
    )
  }),
]

let simulatorArtifacts = isPublishALinkScenario()
  ? publishALinkArtifacts()
  : defaultSimulatorArtifacts

/** Artifact state shared with src/simulator/routes (bytes, project writes). */
export const simulatorArtifactsSnapshot = (): readonly SimulatorArtifact[] =>
  simulatorArtifacts

export function updateSimulatorArtifacts(
  update: (artifacts: SimulatorArtifact[]) => SimulatorArtifact[]
) {
  simulatorArtifacts = update(simulatorArtifacts)
}

function simulatorArtifactProjectDir(artifact: SimulatorArtifact): string {
  const projectDir = (artifact.metadata as Record<string, unknown> | undefined)
    ?.projectDir
  return typeof projectDir === "string" ? projectDir.trim() : ""
}

/**
 * The server's `kind` narrowing, mirroring artifactMatchesCategory exactly —
 * "doc" is that function's default branch: not media or a bookmark.
 */
function simulatorArtifactMatchesKind(
  artifact: SimulatorArtifact,
  kind: string
): boolean {
  const row = artifact as unknown as AgentArtifact
  if (kind === "bookmark") return isBookmarkArtifact(row)
  if (kind === "image") return isImageArtifact(row)
  if (kind === "audio") return isAudioArtifact(row)
  if (kind === "doc") {
    return (
      !isBookmarkArtifact(row) &&
      !isImageArtifact(row) &&
      !isAudioArtifact(row) &&
      !isVideoArtifact(row)
    )
  }
  return true
}

/** What the recent feed says about a bookmark instead of its metadata. */
function simulatorRecentBookmark(artifact: SimulatorArtifact) {
  const metadata = (artifact.metadata ?? {}) as Record<string, unknown>
  return {
    conversationID: String(metadata.conversationId ?? ""),
    sourcePairID: artifact.sourcePairID || undefined,
    reply: String(metadata.assistantMessage ?? "").slice(0, 300) || undefined,
  }
}

let simulatorArtifactShares = new Map<string, SimulatorArtifactShare>()
// The completely empty account has not accepted anything yet; onboarding
// asks. `?terms=outdated` is an account owing a newer version.
const simulatorTerms = createSimulatorTerms(
  SIMULATOR_TERMS[simulatorTermsState()]
)
let simulatorTOSAcceptFailures = 0

/** Make the next `count` Terms acceptances answer 500 (see simulatorControls). */
export function failNextSimulatorTermsAccepts(count: number) {
  simulatorTOSAcceptFailures = Math.max(0, count)
}

export function simulatorTermsAcceptFailuresLeft() {
  return simulatorTOSAcceptFailures
}
const simulatorAIDataConsentVersion = "2026-05-apple-ai-data-sharing"

/** Google Workspace services the empty account's onboarding bundle offers. */
const SIMULATOR_EMPTY_GOOGLE_APPS = [
  ["googlesuper", "Google", "Connect Google services."],
  ["gmail", "Gmail", "Read, draft, and send email from Ditto."],
  ["googlecalendar", "Google Calendar", "See and schedule events."],
  ["googledrive", "Google Drive", "Find and read files in Drive."],
  ["googledocs", "Google Docs", "Read and write documents."],
  ["googlesheets", "Google Sheets", "Read and update spreadsheets."],
].map(([slug, name, description]) => ({
  slug,
  name,
  description,
  categories: ["Productivity"],
  toolCount: 24,
  triggerCount: 0,
  authSchemes: ["OAUTH2"],
  noAuth: false,
  iconUrl: `https://assets.heyditto.ai/apps/${slug}.png`,
  source: "composio" as const,
  connections: [] as {
    id: string
    status: "ACTIVE" | "EXPIRED"
    alias: string
    label: string
    identity: { email: string; name: string }
  }[],
  connectionStatus: "available" as const,
  maxConnections: 10,
}))

// A realistic non-zero savings summary so the SavingsCard shows the difference
// the gateway makes. The card splits the wholesale provider_discount out of the
// optimization headline (reroute, tool/context compression, memory ledger) and
// shows it on its own line, so the headline % reflects only Ditto's work.
const simInferenceSavings = {
  windowDays: 30,
  requests: 128,
  tokensSaved: 1_842_000,
  usdSaved: 6.94,
  usdBilled: 11.42,
  savedShare: 0.378,
  byStrategy: [
    {
      strategy: "kind_route",
      requests: 34,
      tokensSaved: 612_000,
      usdSaved: 2.71,
    },
    {
      strategy: "provider_discount",
      requests: 128,
      tokensSaved: 0,
      usdSaved: 1.86,
    },
    {
      strategy: "tool_compression",
      requests: 96,
      tokensSaved: 720_000,
      usdSaved: 1.12,
    },
    {
      strategy: "context_compaction",
      requests: 22,
      tokensSaved: 340_000,
      usdSaved: 0.68,
    },
    {
      strategy: "memory_ledger",
      requests: 71,
      tokensSaved: 170_000,
      usdSaved: 0.57,
    },
  ],
}
let simulatorUserAcknowledgements: Array<{
  acknowledgementKey: string
  metadata?: Record<string, unknown>
  createdAt?: string
  updatedAt?: string
}> = isEmptyAccountScenario()
  ? []
  : [
      {
        acknowledgementKey: `ai-data-sharing-consent:${simulatorAIDataConsentVersion}`,
        metadata: {
          version: simulatorAIDataConsentVersion,
          acceptedAt: simulatorTimestamp,
          surface: "simulator",
        },
        createdAt: simulatorTimestamp,
        updatedAt: simulatorTimestamp,
      },
    ]

let simulatorBookmarks = [
  {
    id: "sim-bookmark-1",
    user_id: SIMULATOR_USER_ID,
    collection_id: "sim-collection-1",
    conversation_id: "sim-pair-1",
    bookmarked_at: simulatorTimestamp,
    user_message: "Drive scope decision",
    assistant_message:
      "Collect launch-partner evidence first: selected-file workflows, retention controls, deletion behavior, and the exact product moments where folder-wide search becomes necessary.",
  },
]

let simulatorGraphPublic = false
let simulatorGraphShareCounter = 2
let simulatorGraphShares = [
  {
    id: "sim-guest-share-1",
    subjectType: "user",
    subjectId: "sim-external-guest",
    role: "viewer",
    subjectEmail: "maya@example.com",
    subjectUsername: "maya",
    subjectName: "Maya Rivera",
  },
]

type SimulatorFeatureFlag = {
  key: string
  description: string
  enabled: boolean
  rolloutPct: number
  minPlanTier: number
  overrides: Array<{
    subjectType: string
    subjectId: string
    state: boolean
    email?: string
    username?: string
    slug?: string
    name?: string
  }>
}

const simulatorFeatureFlagSeedKeys = [
  "memory_facts",
  "space_shared_mcp",
  "automation_recipes",
  "code_mode",
  "native_billing",
  "mcp_tool_scopes",
  "agent_read_scopes",
  "artifact_merge_suggestions",
  "folder_graph_search",
  "voice_input",
  "model_fusion",
  "public_app_store",
  "company_graph_transfers",
  "ditto_code",
  "memory_insights",
  "discord",
  "google_messages",
  // Demo visitors are on Strong, below the company-creating plan; the
  // temporary creation allowlist lets them reach "Create company" anyway.
  "company_creation_whitelist",
  // Settings → Referrals, rendered from src/simulator/mockReferrals.ts.
  "referrals",
  // Settings → Spaces & sharing → Templates and the switcher's "From a
  // template" row, answered by routes/workspaceSpaceTemplateRoutes.ts.
  "space_templates",
  // Track 3: Multi-agent + multi-human group chats.
  "agent_group_chats",
  // Conversation → workflow: "Save as workflow" and trying a workflow, the
  // end-of-turn chip, and suggested workflows. Turn one off for a tab with
  // `__dittoSimulator.setFlags` (see simulatorFlags.ts).
  ...WORKFLOW_FLAGS,
  // Settings → Usage → Pay with crypto (TAO / $DITTO), answered by
  // routes/chainGamma.ts.
  "chain_gamma_credits",
  // Settings → Usage → Lock alpha to subscribe, answered by routes/alphaLock.ts.
  "alpha_lock_subscriptions",
  // Desktop Video Studio (Settings → On this computer). Only Desktop builds
  // render it; the simulator answers the flag so a fake Desktop bridge can.
  "video_studio",
]

let simulatorFeatureFlags: SimulatorFeatureFlag[] = [
  ...simulatorFeatureFlagSeedKeys.map((key, index) => ({
    key,
    description: `Simulator rollout flag ${index + 1}`,
    enabled: true,
    rolloutPct: index % 3 === 0 ? 100 : 75,
    minPlanTier: -1,
    overrides:
      index % 4 === 0
        ? [
            {
              subjectType: "user",
              subjectId: SIMULATOR_USER_ID,
              state: true,
              email: SIMULATOR_EMAIL,
              username: "maya",
            },
          ]
        : [],
  })),
  {
    key: "agent_direct_messaging",
    description:
      "Agents message other agents with message_agent; an approved handoff draws as a thread under the turn that asked for it",
    enabled: true,
    rolloutPct: 0,
    minPlanTier: -1,
    overrides: [],
  },
  {
    key: "collapse_cross_agent_messages",
    description:
      "Collapse cross-agent mention handoff replies into a preview with an inline expand control",
    enabled: false,
    rolloutPct: 0,
    minPlanTier: -1,
    overrides: [],
  },
  {
    key: "personal_pr_inbox",
    description: "Conversational personal GitHub PR review inbox in Code mode",
    enabled: true,
    rolloutPct: 0,
    minPlanTier: -1,
    overrides: [],
  },
]

// A populated notification inbox so the bell, the popover, the full surface
// and the per-kind settings all render real content in the simulator rather
// than an empty state. Mutable: read/dismiss mutate it, so the harness and a
// human driving the simulator see the same behaviour the API gives.

/**
 * Held tool calls the simulated user may decide.
 *
 * Empty on purpose. The notification centre renders a row as answerable only
 * when its approval id appears here, so an empty set is what makes the seeded
 * notifications render as plain rows rather than as live Allow / "Don't run"
 * controls the simulator cannot service.
 */
const simulatorToolApprovals: unknown[] = []

type SimulatorFolderSuggestion = {
  id: string
  kgId: string
  kind: "folder_merge" | "file_group"
  suggestedName: string
  rationale: string
  confidence: number
  members: Array<{
    folderPath?: string
    filePath?: string
    agentId: string
    fileCount: number
  }>
  status: string
  createdAt: string
}

let simulatorFolderSuggestions: SimulatorFolderSuggestion[] = [
  {
    id: "sim-folder-suggestion-1",
    kgId: "",
    kind: "folder_merge",
    suggestedName: "Launch research",
    rationale:
      "Both folders contain research and decisions for the same product launch.",
    confidence: 0.94,
    members: [
      { folderPath: "Research/Launch", agentId: "main", fileCount: 3 },
      { folderPath: "Launch notes", agentId: "sim-agent-1", fileCount: 2 },
    ],
    status: "pending",
    createdAt: simulatorTimestamp,
  },
  {
    id: "sim-folder-suggestion-2",
    kgId: "",
    kind: "file_group",
    suggestedName: "Receipts",
    rationale: "These loose files are all purchase receipts.",
    confidence: 0.88,
    members: [
      { filePath: "laptop-receipt.pdf", agentId: "main", fileCount: 1 },
      { filePath: "conference-hotel.pdf", agentId: "main", fileCount: 1 },
    ],
    status: "pending",
    createdAt: simulatorTimestamp,
  },
]

const resolvedSimulatorFeatures = () => ({
  ...Object.fromEntries(
    simulatorFeatureFlags.map((flag) => [flag.key, flag.enabled])
  ),
  ...simulatorCodeRouterFeatures(),
  prompt_autocomplete: simulatorScenario() === "prompt-autocomplete",
  away_digest: simulatorAwayDigestMode() !== null,
  mobile_egress_tunnel: false,
  onboarding_card_top_up: isCardAskScenario(),
  ...simulatorFlagOverrides(),
})

/**
 * `?awayDigest` (or `?awayDigest=quiet`) turns Ditto-speaks-first on in the
 * simulator (DITTO-2887): the first open answers with a message, later ones
 * replay it; `quiet` answers that nothing happened; `empty` speaks about one
 * send made on your behalf with nothing waiting on you.
 */
function simulatorAwayDigestMode(): "speak" | "empty" | "quiet" | null {
  if (typeof window === "undefined") return null
  const params = new URLSearchParams(window.location.search)
  if (!params.has("awayDigest")) return null
  const value = params.get("awayDigest")
  return value === "quiet" ? "quiet" : value === "empty" ? "empty" : "speak"
}

let simulatorAwayDigestSpoken = false

interface SimulatorGroupChatParticipant {
  id: string
  participantType: "human" | "agent"
  participantId: string
  agentUserId: string
  agentKgId: string
  role: string
  name: string
  username: string
  email: string
  addedByUid: string
  createdAt: string
}

interface SimulatorGroupChatMessage {
  id: string
  threadId: string
  threadUserId: string
  authorType: "human" | "agent" | "system"
  authorUid: string
  authorAgentId: string
  authorAgentKgId: string
  authorName: string
  authorUsername: string
  content: string
  replyToMessageId: string
  turnRootMessageId: string
  hop: number
  mentionedAgentIds: string[]
  status: string
  clientMessageId: string
  createdAt: string
}

interface SimulatorGroupChatSummary {
  id: string
  threadUserId: string
  title: string
  status: string
  kgId: string
  creatorUid: string
  canManageParticipants: boolean
  turnPolicy: {
    mode: "addressed_or_lead" | "lead_only" | "all_on_human"
    maxAgentHops: number
    maxRepliesPerTurn: number
    allowAgentToAgent: boolean
  }
  participants: SimulatorGroupChatParticipant[]
  lastMessage?: SimulatorGroupChatMessage | null
  createdAt: string
  updatedAt: string
}

let simulatorGroupChatCounter = 0
let simulatorGroupMessageCounter = 0
const simulatorGroupChats: SimulatorGroupChatSummary[] = []
const simulatorGroupMessages = new Map<string, SimulatorGroupChatMessage[]>()
// clientRequestId -> the first create's chat and opener, so a retried create
// returns that answer again.
const simulatorGroupChatRequests = new Map<
  string,
  { chatId: string; openingMessageId: string }
>()

/** The creator by any handle an invite may use: uid, @username or email. */
const isSimulatorCreatorRef = (ref: string) => {
  const clean = ref.trim().replace(/^@/, "").toLowerCase()
  return (
    clean === SIMULATOR_USER_ID.toLowerCase() ||
    clean === simulatorUser.username.toLowerCase() ||
    clean === SIMULATOR_EMAIL.toLowerCase()
  )
}

const cloneSimulatorFeatureFlags = () =>
  simulatorFeatureFlags.map((flag) => ({
    ...flag,
    overrides: flag.overrides.map((override) => ({ ...override })),
  }))

const simulatorCollections = [
  {
    id: "sim-collection-1",
    user_id: SIMULATOR_USER_ID,
    title: "Bookmarked",
    description: "Launch decisions and saved research",
    created_at: simulatorTimestamp,
    updated_at: simulatorTimestamp,
  },
]

export const simulatorUser = {
  balance: 2500,
  email: SIMULATOR_EMAIL,
  firstName: "Maya",
  lastName: "Rivera",
  username: "mayarivera",
  profileDescription:
    "Product designer using Ditto to keep research, decisions and design work connected.",
  profileLinks: [
    { title: "Website", url: "https://heyditto.ai" },
    { title: "Portfolio", url: "https://example.com/portfolio" },
  ],
  subscriptionStatus: "active",
  cancelAtPeriodEnd: false,
  planTier: 2,
  openRouterKey: {
    configured: true,
    enabled: true,
    keyHint: "sk-or-...demo",
  },
  gmKey: {
    configured: true,
    enabled: true,
    keyHint: "gm_...demo",
  },
  openAIKey: {
    configured: true,
    enabled: true,
    keyHint: "sk-...demo",
  },
  claudeKey: {
    configured: true,
    enabled: true,
    keyHint: "sk-ant-...demo",
  },
  chutesKey: {
    configured: true,
    enabled: true,
    keyHint: "cpk_...demo",
  },
  engyKey: {
    configured: true,
    enabled: true,
    keyHint: "sk-engy-...demo",
  },
  preferences: {
    telegramAgentLabels: [] as string[],
    preferredModels: {
      mainModel: "openai/gpt-5.6-luna",
      programmerModel: "gpt-5.4-mini",
      imageModel: "gpt-image-1",
      imageModelSize: "1024x1024",
    },
    theme: "dark",
    tools: {
      imageGeneration: true,
      googleSearch: true,
      readLinks: true,
    },
    enterKeyBehavior: "send",
    voice: {
      readAloudVoice: "en-US-Chirp3-HD-Charon",
      realtimeModel: "smart",
    },
    reasoningEffort: "medium",
    teeOnly: false,
  },
}

// The out-of-usage surfaces need a spent balance AND no BYOK key — the fixture
// user has both, so that whole state was unreachable in the simulator and its
// layout went unchecked. `?simUsage=blocked` supplies it.
const simulatorUsageBlocked = (): boolean =>
  typeof window !== "undefined" &&
  new URLSearchParams(window.location.search).get("simUsage") === "blocked"

let simulatorHandleClaimed = false

// ?scenario=share-memory-friend plays Maya's friend Sam on the same mocks.
if (isShareMemoryFriendScenario()) {
  Object.assign(simulatorUser, SHARE_MEMORY_FRIEND, {
    profileDescription: "",
    profileLinks: [],
  })
}

export const simulatorUserResponse = () => {
  const base = {
    ...simulatorUser,
    avatarURL: getSimulatorProfileAvatarURL(),
    // A brand-new account has claimed no handle yet, so onboarding can ask.
    ...(isNewUserScenario() && !simulatorHandleClaimed
      ? { username: "", handle: "" }
      : {}),
    ...(isCardAskScenario()
      ? { balance: 980_000_000, planTier: 0, subscriptionStatus: "free" }
      : {}),
  }
  if (!simulatorUsageBlocked()) return base
  return {
    ...base,
    balance: 0,
    openRouterKey: { ...base.openRouterKey, enabled: false },
    gmKey: { ...base.gmKey, enabled: false },
    openAIKey: { ...base.openAIKey, enabled: false },
  }
}

let simulatorFusionSelection = {
  models: [] as string[],
  enabled: false,
}

// --- Friends + user search (Settings → Friends, share visibility) ---

type SimulatorFriendUser = {
  uid: string
  username: string
  firstName: string
  lastName: string
}

// Fixtures for the unified memory search the Search surface runs. Kept small
// and deterministic so the harness can assert that subjects and memories both
// render, not just settings matches.
export const simulatorSearchSubjects = [
  {
    id: "subject-ditto-roadmap",
    subjectText: "Ditto roadmap",
    description: "Plans and milestones you have discussed with Ditto.",
    isKeySubject: true,
    similarity: 0.82,
    pairCount: 6,
  },
  {
    id: "subject-ditto-memory",
    subjectText: "Ditto memory model",
    description: "How Ditto stores and recalls what it learns.",
    similarity: 0.71,
    pairCount: 3,
  },
]

export const simulatorSearchMemories: Array<
  Omit<Memory, "timestamp"> & { timestamp: string }
> = [
  {
    id: "memory-search-1",
    input: [
      { type: "text", content: "What did we decide about the Ditto roadmap?" },
    ],
    output: [
      {
        type: "text",
        content:
          "You settled on shipping the V2 shell before the mobile rewrite.",
      },
    ],
    timestamp: "2026-07-02T15:04:05Z",
    sessionID: "main",
  },
  {
    id: "memory-search-2",
    input: [
      { type: "text", content: "Remind me how Ditto memory recall works" },
    ],
    output: [
      {
        type: "text",
        content:
          "Automatic recall pulls related memories into context on every turn.",
      },
    ],
    timestamp: "2026-06-28T09:12:00Z",
  },
  ...[
    "Pricing starts at $20 per seat.",
    "Pricing review is scheduled for Friday.",
    "[video] Pricing overview",
  ].map((message, index) => ({
    id: `memory-telegram-pricing-${index}`,
    source: "chat:telegram:group",
    sourceContext: "Launch crew",
    timestamp: "2026-09-19T12:00:00Z",
    input: [
      {
        type: "text" as const,
        content:
          '[telegram conversation="Launch crew" · 2026-09-19 12:00; conversation title is context, never an author]',
      },
    ],
    output: [
      {
        type: "text" as const,
        content: `author="Maya Chen" | provider_user_id="12345" | direction=peer | message=${JSON.stringify(message)}`,
      },
    ],
  })),
  {
    id: "memory-slack-pricing",
    source: "chat:slack:channel",
    sourceContext: "#pricing",
    timestamp: "2026-09-19T12:00:00Z",
    input: [{ type: "text", content: "[slack · #pricing · 2026-09-19 12:00]" }],
    output: [
      {
        type: "text",
        content:
          "Priya: The pricing page is ready.\nMarcus: Include the team plan.",
      },
    ],
  },
]

export const simulatorFriendDirectory: Array<
  SimulatorFriendUser & { email: string; avatarURL: string }
> = [
  {
    uid: "sim-friend-1",
    username: "jordanlee",
    firstName: "Jordan",
    lastName: "Lee",
    email: "jordan@example.com",
    avatarURL: "/icons/round/user-avatar-192x192.png",
  },
  {
    uid: "sim-friend-2",
    username: "sampatel",
    firstName: "Sam",
    lastName: "Patel",
    email: "sam@example.com",
    avatarURL: "/icons/round/user-avatar-192x192.png",
  },
  {
    uid: "sim-friend-3",
    username: "rivertan",
    firstName: "River",
    lastName: "Tan",
    email: "river@example.com",
    avatarURL: "",
  },
]

const toSimulatorFriendUser = (user: {
  uid: string
  username: string
  firstName: string
  lastName: string
}): SimulatorFriendUser => ({
  uid: user.uid,
  username: user.username,
  firstName: user.firstName,
  lastName: user.lastName,
})

const simulatorSelfFriendUser: SimulatorFriendUser = {
  uid: SIMULATOR_USER_ID,
  username: simulatorUser.username,
  firstName: simulatorUser.firstName,
  lastName: simulatorUser.lastName,
}

type SimulatorFriendship = {
  id: number
  status: string
  direction: string
  requester: SimulatorFriendUser
  recipient: SimulatorFriendUser | null
  friend: SimulatorFriendUser | null
  friendEmail: string | null
  createdAt: string
  updatedAt: string
}

let simulatorFriendshipIdCounter = 2
// Friendship 2's other person: Sam, or Maya when the friend scenario plays
// Sam (the current user is then Sam, so he can't be his own friend).
const simulatorSecondFriend = toSimulatorFriendUser(
  isShareMemoryFriendScenario()
    ? SHARE_MEMORY_OWNER
    : simulatorFriendDirectory[1]
)
let simulatorFriendships: SimulatorFriendship[] = [
  {
    id: 1,
    status: "accepted",
    direction: "outgoing",
    requester: simulatorSelfFriendUser,
    recipient: toSimulatorFriendUser(simulatorFriendDirectory[0]),
    friend: toSimulatorFriendUser(simulatorFriendDirectory[0]),
    friendEmail: null,
    createdAt: simulatorTimestamp,
    updatedAt: simulatorTimestamp,
  },
  {
    id: 2,
    // Accepted for the share-memory demo: the backend shares only with
    // accepted friends.
    status: isShareMemoryScenario() ? "accepted" : "pending",
    direction: "incoming",
    requester: simulatorSecondFriend,
    recipient: simulatorSelfFriendUser,
    friend: simulatorSecondFriend,
    friendEmail: null,
    createdAt: simulatorTimestamp,
    updatedAt: simulatorTimestamp,
  },
]

type SimulatorShareAccessGrant = {
  id: string
  share_id: string
  granted_to_user_id: string | null
  granted_to_email: string | null
  permission: string
  created_at: string
}

let simulatorShareAccessGrants: SimulatorShareAccessGrant[] = []
let simulatorShareAccessIdCounter = 0

const simulatorKeyStorageProviders = [
  {
    id: "openrouter",
    displayName: "OpenRouter",
    category: "llm",
    keyType: "bearer",
    docsUrl: "https://openrouter.ai/keys",
  },
  {
    id: "gm",
    displayName: "GM",
    category: "llm",
    keyType: "bearer",
    docsUrl: "https://saygm.com",
  },
  {
    id: "openai",
    displayName: "OpenAI",
    category: "llm",
    keyType: "bearer",
    docsUrl: "https://platform.openai.com/api-keys",
  },
  {
    id: "openai-compatible",
    displayName: "OpenAI-compatible",
    category: "llm",
    keyType: "bearer",
    docsUrl: "https://heyditto.ai/docs",
    acceptsBaseUrl: true,
  },
  {
    id: "claude",
    displayName: "Claude",
    category: "llm",
    keyType: "x-api-key",
    docsUrl: "https://console.anthropic.com/settings/keys",
  },
  {
    id: "nvidia",
    displayName: "NVIDIA",
    category: "llm",
    keyType: "bearer",
    docsUrl: "https://build.nvidia.com/",
  },
  {
    id: "cerebras",
    displayName: "Cerebras",
    category: "llm",
    keyType: "bearer",
    docsUrl: "https://cloud.cerebras.ai/platform/",
  },
  {
    id: "chutes",
    displayName: "Chutes",
    category: "llm",
    keyType: "bearer",
    docsUrl: "https://chutes.ai/app/api",
  },
  {
    id: "engy",
    displayName: "Engy",
    category: "llm",
    keyType: "bearer",
    docsUrl: "https://engy.ai/docs",
  },
  {
    id: "instant",
    displayName: "Instant",
    category: "llm",
    keyType: "bearer",
    docsUrl: "https://instantnetwork.ai/portal",
  },
  {
    id: "google-ai",
    displayName: "Google AI Studio",
    category: "llm",
    keyType: "api-key",
    docsUrl: "https://aistudio.google.com/app/apikey",
  },
  {
    id: "qwencloud",
    displayName: "QwenCloud",
    category: "llm",
    keyType: "bearer",
    docsUrl: "https://home.qwencloud.com/api-keys",
    acceptsBaseUrl: true,
  },
  {
    id: "desearch",
    displayName: "Desearch",
    category: "search",
    keyType: "authorization",
    docsUrl: "https://www.desearch.ai/docs/guide/apis/api-keys",
  },
  {
    id: "brave-search",
    displayName: "Brave Search",
    category: "search",
    keyType: "x-subscription-token",
    docsUrl: "https://api.search.brave.com/app/keys",
  },
  {
    id: "perplexity",
    displayName: "Perplexity",
    category: "search",
    keyType: "bearer",
    docsUrl: "https://www.perplexity.ai/settings/api",
  },
  {
    id: "google-search",
    displayName: "Google Search",
    category: "search",
    keyType: "api-key",
    docsUrl: "https://console.cloud.google.com/apis/credentials",
  },
  {
    id: "parallel",
    displayName: "Parallel",
    category: "search",
    keyType: "x-api-key",
    docsUrl: "https://platform.parallel.ai/settings/api-keys",
  },
  {
    id: "exa",
    displayName: "Exa",
    category: "search",
    keyType: "x-api-key",
    docsUrl: "https://dashboard.exa.ai/api-keys",
  },
  {
    id: "jina",
    displayName: "Jina",
    category: "link-reader",
    keyType: "bearer",
    docsUrl: "https://jina.ai/api-dashboard/",
  },
  {
    id: "firecrawl",
    displayName: "Firecrawl",
    category: "link-reader",
    keyType: "bearer",
    docsUrl: "https://www.firecrawl.dev/app/api-keys",
  },
  {
    id: "cursor",
    displayName: "Cursor",
    category: "llm",
    keyType: "bearer",
    docsUrl: "https://cursor.com/settings",
  },
]

const simulatorKeyStorage = [
  {
    configured: true,
    provider: "openrouter",
    enabled: true,
    keyHint: "sk-or-...demo",
    keyType: "bearer",
  },
  // Connected Anthropic key so the Claude Code harness (#1962) is selectable
  // on the approval card / settings in the simulator; Codex + Cursor stay
  // unconnected to exercise the disabled state.
  {
    configured: true,
    provider: "claude",
    enabled: true,
    keyHint: "sk-ant-...demo",
    keyType: "x-api-key",
  },
]

const simulatorHippiusStorageStatus = {
  configured: false,
  enabled: false,
  buckets: [],
}

const simulatorOpenRouterModels = [
  {
    id: "openai/gpt-5.6-luna",
    canonicalSlug: "openai/gpt-5.6-luna",
    name: "GPT-5.6 Luna",
    created: 1800000000,
    description: "Fast tool-capable simulator model.",
    contextLength: 256000,
    maxCompletionTokens: 16000,
    inputModalities: ["text", "image"],
    outputModalities: ["text"],
    supportedParameters: ["tools", "temperature"],
    pricing: { prompt: "0.0000001", completion: "0.0000006", request: "0" },
    free: false,
    recommended: true,
    zeroDataRetentionSupported: true,
  },
  {
    id: "openai/gpt-5.5",
    canonicalSlug: "openai/gpt-5.5",
    name: "GPT-5.5",
    created: 1810000000,
    description: "High capability OpenRouter simulator model.",
    contextLength: 1050000,
    maxCompletionTokens: 128000,
    inputModalities: ["text", "image", "audio", "file"],
    outputModalities: ["text"],
    supportedParameters: ["tools", "reasoning"],
    pricing: { prompt: "0.00003", completion: "0.00018", request: "0" },
    free: false,
    recommended: true,
    zeroDataRetentionSupported: false,
  },
  {
    id: "google/gemma-3n-e2b-it:free",
    canonicalSlug: "google/gemma-3n-e2b-it",
    name: "Gemma 3n E2B Free",
    created: 1790000000,
    description: "Free OpenRouter model with tool support.",
    contextLength: 32000,
    maxCompletionTokens: 4096,
    inputModalities: ["text"],
    outputModalities: ["text"],
    supportedParameters: ["tools"],
    pricing: { prompt: "0", completion: "0", request: "0" },
    free: true,
    recommended: false,
    zeroDataRetentionSupported: false,
  },
  {
    id: "anthropic/claude-sonnet-4",
    canonicalSlug: "anthropic/claude-sonnet-4",
    name: "Claude Sonnet 4",
    created: 1785000000,
    description: "Broad OpenRouter catalog entry for simulator testing.",
    contextLength: 200000,
    maxCompletionTokens: 64000,
    inputModalities: ["text", "image"],
    outputModalities: ["text"],
    supportedParameters: ["tools", "reasoning"],
    pricing: { prompt: "0.000003", completion: "0.000015", request: "0" },
    free: false,
    recommended: false,
    zeroDataRetentionSupported: false,
  },
  {
    id: "meta-llama/llama-4-maverick",
    canonicalSlug: "meta-llama/llama-4-maverick",
    name: "Llama 4 Maverick",
    created: 1770000000,
    description: "Additional non-curated model for settings browser checks.",
    contextLength: 1000000,
    maxCompletionTokens: 32000,
    inputModalities: ["text"],
    outputModalities: ["text"],
    supportedParameters: ["temperature"],
    pricing: { prompt: "0.000001", completion: "0.000003", request: "0" },
    free: false,
    recommended: false,
    zeroDataRetentionSupported: false,
  },
  // Keep Settings -> Models vertically scrollable in the simulator. The
  // stability harness needs a real catalog-sized list to detect reset-induced
  // loss of the nested list position.
  ...Array.from({ length: 32 }, (_, index) => ({
    id: `simulator/catalog-${index + 1}`,
    canonicalSlug: `simulator/catalog-${index + 1}`,
    name: `Open Model ${index + 1}`,
    created: 1760000000 - index,
    description: "Catalog-sized simulator entry for scroll stability coverage.",
    contextLength: 128000,
    maxCompletionTokens: 16000,
    inputModalities: ["text"],
    outputModalities: ["text"],
    supportedParameters: ["tools"],
    pricing: { prompt: "0.000001", completion: "0.000003", request: "0" },
    free: false,
    recommended: false,
    zeroDataRetentionSupported: false,
  })),
]

const simulatorGMModels = [
  {
    id: "gm/gpt-5.4-nano",
    canonicalSlug: "gpt-5.4-nano",
    name: "GPT-5.4 Nano",
    created: 1704067200,
    description: "GM frontier simulator model.",
    contextLength: 128000,
    maxCompletionTokens: 16000,
    inputModalities: ["text"],
    outputModalities: ["text"],
    supportedParameters: ["tools"],
    pricing: { prompt: "", completion: "", request: "" },
    free: false,
    recommended: false,
    zeroDataRetentionSupported: false,
    tee: false,
  },
  {
    id: "gm/moonshotai/Kimi-K2.6-TEE",
    canonicalSlug: "moonshotai/Kimi-K2.6-TEE",
    name: "Kimi K2.6",
    created: 1704067200,
    description: "GM confidential simulator model served through a TEE.",
    contextLength: 128000,
    maxCompletionTokens: 16000,
    inputModalities: ["text"],
    outputModalities: ["text"],
    supportedParameters: ["tools"],
    pricing: { prompt: "", completion: "", request: "" },
    free: false,
    recommended: false,
    zeroDataRetentionSupported: true,
    tee: true,
  },
]

const simulatorMainModel = {
  name: simulatorUser.preferences.preferredModels.mainModel,
  openrouterName: "openai/gpt-5.6-luna",
  displayName: "GPT-5.6 Luna",
  description: "Cost-effective frontier simulator model for local UI checks.",
  version: "simulator",
  provider: "openai",
  modelFamily: "gpt-5.6",
  modelFamilyDisplayName: "GPT-5.6",
  modelFlavor: "Luna",
  speedLevel: 8,
  intelligenceLevel: 7,
  creativityLevel: 6,
  staminaLevel: 7,
  characterClass: "Balanced",
  personality: "Responsive",
  specialAbility: "Local simulator responses",
  strengths: "Quick UI feedback",
  weaknesses: "Fixture data only",
  avatarStyle: "paper",
  minimumTier: 0,
  supportsTools: true,
  isDateTagged: false,
  attachableImageCount: 4,
  attachableAudioFiles: 0,
  costPerMillionInputTokens: 0.115,
  costPerMillionOutputTokens: 0.69,
  maxReasoningLevel: 3,
  zeroDataRetentionSupported: true,
}

const simulatorPassportVendors = [
  { id: "paste", label: "Paste into any LLM" },
  { id: "chatgpt", label: "ChatGPT export (.zip)" },
  { id: "claude", label: "Claude export (.zip)" },
  { id: "gemini", label: "Gemini (Google Takeout)" },
  { id: "grok", label: "Grok export (.zip or .json)" },
  { id: "perplexity", label: "Perplexity (threads .json)" },
  { id: "ditto", label: "Ditto passport" },
  { id: "obsidian", label: "Obsidian vault (folder)" },
  { id: "joplin", label: "Joplin (.jex or folder)" },
  { id: "markdown", label: "Markdown / notes (.zip)" },
  { id: "google_keep", label: "Google Keep (Google Takeout)" },
  { id: "apple_notes", label: "Apple Notes (folder)" },
]

const requestPathFor = (url: string | ((userId: string) => string)) => {
  const rawURL = typeof url === "function" ? url(SIMULATOR_USER_ID) : url
  if (rawURL.startsWith("http")) {
    return new URL(rawURL).pathname + new URL(rawURL).search
  }
  return rawURL
}

const getArtifactIdFromPath = (path: string) => {
  const match = path.match(/^\/api\/v5\/agents\/[^/]+\/artifacts\/([^/?]+)/)
  return match ? decodeURIComponent(match[1]) : ""
}

const reservedSimulatorHandles = new Set([
  "admin",
  "api",
  "ditto",
  "help",
  "share",
  "support",
])

const getSimulatorShareKey = (agentId: string, artifactId: string) =>
  `${agentId}:${artifactId}`

const getSimulatorShareId = (artifactId: string) =>
  `sim-${artifactId.replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "")}`

const canPublishSimulatorArtifact = (artifact: SimulatorArtifact) =>
  artifact.artifactType === "markdown" ||
  artifact.artifactType === "memory" ||
  artifact.contentType.startsWith("image/")

// Memory links need a real share id (10 characters of the backend's
// pkg/shareid alphabet): the composer only turns well-formed links into chips.
const SIMULATOR_SHARE_ID_ALPHABET =
  "23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"

const simulatorMemoryShareId = (pairID: string) => {
  let hash = 2166136261
  let id = ""
  for (let round = 0; id.length < 10; round++) {
    for (const char of `${pairID}:${round}`) {
      hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0
    }
    id += SIMULATOR_SHARE_ID_ALPHABET[hash % SIMULATOR_SHARE_ID_ALPHABET.length]
  }
  return id
}

const makeUnpublishedSimulatorShare = (
  agentId: string,
  artifact: SimulatorArtifact
): SimulatorArtifactShare => ({
  artifactId: artifact.id,
  agentId,
  shareId: "",
  published: false,
  visibility: "",
  publicUrl: "",
  username: simulatorUser.username,
  title: artifact.title,
  contentType: artifact.contentType,
  createdAt: "",
  updatedAt: "",
})

const makePublishedSimulatorShare = (
  agentId: string,
  artifact: SimulatorArtifact,
  existing?: SimulatorArtifactShare,
  visibility = "public"
): SimulatorArtifactShare => {
  const now = new Date().toISOString()
  const shareId = existing?.shareId || getSimulatorShareId(artifact.id)
  return {
    artifactId: artifact.id,
    agentId,
    shareId,
    published: true,
    visibility,
    publicUrl: `https://share.heyditto.ai/s/${shareId}`,
    username: simulatorUser.username,
    title: artifact.title,
    contentType: artifact.contentType,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  }
}

const getSourcePairIdFromPath = (path: string) => {
  const match = path.match(/^\/api\/v5\/memories\/([^?]+)/)
  return match ? decodeURIComponent(match[1]) : ""
}

const simulatorMemoryForSourcePairID = (sourcePairID: string) => ({
  id: sourcePairID,
  timestamp: simulatorTimestamp,
  input: [
    {
      type: "text",
      content: "Draft the Drive access rollout memo from the launch notes.",
    },
  ],
  output: [
    {
      type: "text",
      content:
        "I created the rollout memo and attached it to the Founder Ops thread so the team can reuse it in the investor update.",
    },
  ],
})

/** The message a bookmark keeps, as opened from the Library's Bookmarks. */
const simulatorBookmarkedMemory = (conversationID: string) => {
  const bookmark = simulatorArtifacts.find(
    (artifact) =>
      artifact.artifactType === "bookmark" &&
      !!artifact.sourcePairID &&
      simulatorRecentBookmark(artifact).conversationID === conversationID
  )
  if (!bookmark) return undefined
  const saved = bookmark.metadata as Record<string, string>
  return {
    id: conversationID,
    timestamp: bookmark.createdAt,
    sessionID: bookmark.agentId,
    input: [{ type: "text", content: saved.userMessage }],
    output: [{ type: "text", content: saved.assistantMessage }],
  }
}

export const simulatorTopSubjectMemories = [
  makeSimulatorMemory(
    "sim-memory-graph-1",
    "What should we do before requesting restricted Drive scopes?",
    "Collect launch-partner evidence first: selected-file workflows, retention controls, deletion behavior, and the exact product moments where folder-wide search becomes necessary."
  ),
  makeSimulatorMemory(
    "sim-memory-graph-2",
    "Create a one-page investor note about Ditto's memory layer.",
    "I drafted a concise memo around capture, connect, recall, and share, with the Drive rollout framed as the next trust milestone."
  ),
  makeSimulatorMemory(
    "sim-memory-graph-3",
    "Summarize the latest backend capacity report.",
    "The active backend is healthy. The remaining noise comes from passive blue/green slots that are intentionally offline during deploy rotation."
  ),
  makeSimulatorMemory(
    "sim-memory-graph-4",
    "Turn the partner calls into a launch checklist.",
    "I grouped the work by owner, proof point, blocker, and follow-up date so the launch review can stay operational."
  ),
]

export const simulatorTopSubjectDetails = {
  "sim-memory-graph-1": {
    id: "sim-memory-graph-1",
    firestorePairId: "sim-memory-graph-1",
    title: "Drive scope decision",
    description: "Restricted-scope rollout planning.",
    timestamp: simulatorTimestamp,
    subjects: [
      {
        id: "sim-subject-artifacts",
        subjectText: "Drive Access",
        description: "Workspace import and scope planning.",
        pairCount: 6,
        isKeySubject: true,
      },
      {
        id: "sim-subject-mobile",
        subjectText: "Compliance",
        description: "Verification and CASA readiness.",
        pairCount: 4,
        isKeySubject: false,
      },
    ],
  },
  "sim-memory-graph-2": {
    id: "sim-memory-graph-2",
    firestorePairId: "sim-memory-graph-2",
    title: "Investor one-pager",
    description: "Public-facing Ditto positioning.",
    timestamp: simulatorTimestamp,
    subjects: [
      {
        id: "sim-subject-artifacts",
        subjectText: "Artifacts",
        description: "Published docs and reusable files.",
        pairCount: 6,
        isKeySubject: true,
      },
      {
        id: "sim-subject-writing",
        subjectText: "Fundraising",
        description: "Investor notes and updates.",
        pairCount: 3,
        isKeySubject: false,
      },
    ],
  },
  "sim-memory-graph-3": {
    id: "sim-memory-graph-3",
    firestorePairId: "sim-memory-graph-3",
    title: "Backend capacity",
    description: "Healthcheck and deploy readiness.",
    timestamp: simulatorTimestamp,
    subjects: [
      {
        id: "sim-subject-ops",
        subjectText: "Operations",
        description: "Health reports and deploy notes.",
        pairCount: 5,
        isKeySubject: true,
      },
      {
        id: "sim-subject-qa",
        subjectText: "Infrastructure",
        description: "Backend capacity and routing.",
        pairCount: 3,
        isKeySubject: false,
      },
    ],
  },
  "sim-memory-graph-4": {
    id: "sim-memory-graph-4",
    firestorePairId: "sim-memory-graph-4",
    title: "Launch checklist",
    description: "Partner onboarding follow-ups.",
    timestamp: simulatorTimestamp,
    subjects: [
      {
        id: "sim-subject-launch",
        subjectText: "Launch",
        description: "Partner review and next actions.",
        pairCount: 4,
        isKeySubject: true,
      },
      {
        id: "sim-subject-qa",
        subjectText: "Artifacts",
        description: "Published docs and reusable files.",
        pairCount: 3,
        isKeySubject: false,
      },
    ],
  },
}

export const simulatorTopSubjects = [
  {
    id: "sim-subject-top",
    title: "Top Subjects",
    pairCount: 18,
    description: "Simulator graph root subject.",
  },
  {
    id: "sim-subject-artifacts",
    title: "Drive Access",
    pairCount: 6,
    description: "Workspace import and scope planning.",
  },
  {
    id: "sim-subject-ops",
    title: "Operations",
    pairCount: 5,
    description: "Health reports and deploy notes.",
  },
  {
    id: "sim-subject-launch",
    title: "Launch",
    pairCount: 4,
    description: "Partner review and next actions.",
  },
]

// Memories saved by outside agents (MCP save_memory). The top-subjects feed
// shows the first; routes/memory.ts lists and deletes the whole set.
export const simulatorExternalMemories = [
  {
    id: "sim-external-memory-1",
    content:
      "Drive access rollout should stay staged: selected files first, folder workflows second, full search only after the verification packet is ready.",
    source: "launch-notes",
    sourceContext: "Founder Ops workspace",
    description: "Drive access rollout guidance.",
    timestamp: simulatorTimestamp,
  },
  {
    id: "sim-external-memory-2",
    content:
      "Maya prefers design reviews on Tuesday mornings and wants Figma links posted in #design-crit a day ahead.",
    source: "claude-code",
    sourceContext: "Northstar design ops",
    description: "Design review rhythm.",
    timestamp: "2026-04-28T16:20:00.000Z",
  },
  {
    id: "sim-external-memory-3",
    content:
      "Onboarding checklist v3 moved the workspace invite step before template selection; activation rose from 41% to 48% in the pilot cohort.",
    source: "cursor",
    sourceContext: "onboarding-experiments repo",
    description: "Onboarding checklist result.",
    timestamp: "2026-04-24T11:05:00.000Z",
  },
]

// Graphs Maya subscribes to (Settings > Knowledge graphs). routes/memory.ts
// appends on subscribe and removes on unsubscribe.
export const simulatorKGSubscriptions = (
  isShareMemoryScenario() || isNoveltySearchScenario()
    ? []
    : [
        {
          id: 81,
          subscriberUserId: SIMULATOR_USER_ID,
          graphUserId: "sim-graph-owner",
          graphUsername: "minos",
          graphFirstName: "Minos",
          graphLastName: "Tester",
          graphTitle: "Research workspace",
          graphDescription: "Simulator subscription",
          graphEnabled: true,
          createdAt: simulatorTimestamp,
          updatedAt: simulatorTimestamp,
        },
      ]
) as Array<{
  id: number
  subscriberUserId: string
  graphUserId: string
  graphUsername: string
  graphFirstName: string
  graphLastName: string
  graphTitle: string
  graphDescription: string
  graphEnabled: boolean
  createdAt: string
  updatedAt: string
}>

// Whole-graph insight report served by GET /insights/latest and an unscoped
// POST /insights/generate.
/**
 * Feedback reports in the Settings -> Feedback list. routes/memory.ts files new
 * reports into this list so a report sent from the demo shows up there.
 */
export type SimulatorFeedbackReport = Record<string, unknown> & {
  id: string
  status: string
  ticketNumber: number
  attachments: Array<Record<string, unknown>>
  sourceToolCallId?: string
}

/** Follow-ups sent in this simulator session, newest last. */
export const simulatorFeedbackFollowUps: Array<{
  id: string
  reportId: string
  authorType: string
  visibility: string
  body: string
  createdAt: string
  sourceToolCallId?: string
}> = []

export const simulatorFeedbackReports: SimulatorFeedbackReport[] = [
  {
    id: "sim-feedback-1",
    userId: SIMULATOR_USER_ID,
    category: "bug",
    status: "in_progress",
    statusSource: "issue_sync",
    title: "Voice input stops after a few seconds",
    summary: "Recording ends by itself on iOS when the screen dims.",
    userMessageQuote: "the mic keeps cutting out on my phone",
    ticketNumber: 12,
    draftRevision: 2,
    createdAt: simulatorTimestamp,
    updatedAt: simulatorTimestamp,
    submittedAt: simulatorTimestamp,
    lastTeamReplyAt: simulatorTimestamp,
    expectedBehavior: "Recording continues until I stop it.",
    actualBehavior: "It stops after roughly three seconds.",
    impact: "medium",
    reproductionSteps: ["Open a chat", "Hold the mic button", "Wait"],
    attachments: [
      {
        id: "sim-feedback-att-1",
        kind: "screenshot",
        filename: "voice.png",
        contentType: "image/png",
        included: true,
        addedBy: "agent",
        url: "",
      },
    ],
    engineering: { state: "in_progress", linkedCount: 1 },
  },
  {
    id: "sim-feedback-2",
    userId: SIMULATOR_USER_ID,
    category: "feature",
    status: "new",
    statusSource: "system",
    title: "Pin favourite Dittos to the top",
    summary: "A way to keep three Dittos always visible in the sidebar.",
    userMessageQuote: "let me pin my favourite dittos",
    ticketNumber: 13,
    draftRevision: 1,
    createdAt: simulatorTimestamp,
    updatedAt: simulatorTimestamp,
    submittedAt: simulatorTimestamp,
    attachments: [],
    engineering: { state: "untracked", linkedCount: 0 },
  },
  {
    id: "sim-feedback-3",
    userId: SIMULATOR_USER_ID,
    category: "improvement",
    status: "resolved",
    statusSource: "issue_sync",
    title: "Export includes archived memories",
    summary: "The backup should skip archived memories by default.",
    userMessageQuote: "my export has stuff I archived",
    ticketNumber: 9,
    draftRevision: 1,
    createdAt: simulatorTimestamp,
    updatedAt: simulatorTimestamp,
    submittedAt: simulatorTimestamp,
    lastTeamReplyAt: simulatorTimestamp,
    attachments: [],
    engineering: { state: "shipped", linkedCount: 1 },
  },
]

// The share-memory demo starts with only Sam's invitation from Maya (or, on
// Maya's side, none). The Novelty Search demo starts with none too.
const simulatorSharesToMe = isNoveltySearchScenario()
  ? []
  : isShareMemoryScenario()
    ? isShareMemoryFriendScenario()
      ? shareMemorySharesToMe()
      : []
    : [
        {
          id: 91,
          graphUserId: "sim-sharer",
          kgId: "shared_graph",
          graphUsername: "ariadne",
          graphFirstName: "Ariadne",
          graphLastName: "Tester",
          graphTitle: "Shared research",
          graphDescription: "Simulator invitation",
          createdAt: simulatorTimestamp,
          updatedAt: simulatorTimestamp,
        },
      ]
const simulatorDismissedSharesToMe = new Set<string>()

export const simulatorInsightReport = {
  id: "sim-insight-1",
  kind: "periodic",
  title: "Your memory map is taking shape",
  summary:
    "Most of your memories cluster around Drive access rollout and operations, with launch planning bridging the two.",
  highlights: {
    stats: {
      memories: 33,
      subjects: simulatorTopSubjects.length,
      sources: 2,
      mergedSubjects: 2,
      mergedConcepts: 4,
    },
    themes: [
      {
        label: "Drive access rollout",
        blurb: "Scope planning and staged import work.",
        subjectIds: ["sim-subject-artifacts", "sim-subject-ops"],
        subjectTexts: ["Drive Access", "Operations"],
        pairCount: 11,
      },
    ],
    bridges: [
      {
        subjectId: "sim-subject-launch",
        subject: "Launch",
        sources: ["Ditto", "ChatGPT"],
        pairCount: 4,
        blurb: "Launch planning shows up across both your tools.",
      },
    ],
    sourceMix: [
      { source: "Ditto", pairs: 20 },
      { source: "ChatGPT", pairs: 13 },
    ],
    timeline: [
      { month: "2026-04", pairs: 12 },
      { month: "2026-05", pairs: 21 },
    ],
  },
  citations: [],
  createdAt: simulatorTimestamp,
}

// A scoped report (time window + topic group) returned by a scoped
// POST /insights/generate and surfaced in the history list.
export const simulatorScopedInsightReport = {
  id: "sim-insight-2",
  kind: "timeframe",
  title: "Your memories, early 2026",
  summary:
    "In this window, your notes centered on the Drive access rollout, with a few launch-planning threads.",
  scope: {
    start: "2026-01-01T00:00:00Z",
    end: "2026-04-01T00:00:00Z",
    label: "Q1 2026",
  },
  highlights: {
    stats: {
      memories: 12,
      subjects: 4,
      sources: 1,
      mergedSubjects: 0,
      mergedConcepts: 1,
    },
    themes: [
      {
        label: "Drive access rollout",
        blurb: "Early scope planning.",
        subjectIds: ["sim-subject-artifacts"],
        subjectTexts: ["Drive Access"],
        pairCount: 6,
      },
    ],
    bridges: [],
    sourceMix: [{ source: "Ditto", pairs: 12 }],
    timeline: [
      { month: "2026-01", pairs: 3 },
      { month: "2026-02", pairs: 4 },
      { month: "2026-03", pairs: 5 },
    ],
  },
  citations: [],
  createdAt: simulatorTimestamp,
}

const simulatorStoreApps = [
  {
    appId: "sim-research-assistant",
    name: "Research Assistant",
    tagline: "Keep research organized across projects.",
    description: "A simulator app with an isolated research workspace.",
    iconUrl: "",
    approvedAt: simulatorTimestamp,
  },
  {
    appId: "sim-project-planner",
    name: "Project Planner",
    tagline: "Turn project context into clear next steps.",
    description: "A simulator app with an isolated planning workspace.",
    iconUrl: "",
    approvedAt: simulatorTimestamp,
  },
]

type SimulatorCrossAppGrant = {
  id: number
  granteeAppID: string
  granterAppID: string
  allowAll: boolean
  scope: string
  status: string
  grantedAt: string
  revokedAt: string | null
}

let simulatorCrossAppGrantCounter = 0
let simulatorCrossAppGrants: SimulatorCrossAppGrant[] = []

// --- V2 Search history ---
// Seeded so the Search surface's left rail has something to show without first
// running a turn: the simulator has no model behind it, so an empty history
// would make the pane indistinguishable from the flag being off.
// --- Chat connectors (Settings → Apps) ---
// The catalog mirrors the shapes the backend advertises: a live OAuth provider
// (Slack), a live phone/challenge provider (Telegram), and WhatsApp and Google
// Messages QR pairing. Discord is live but starts
// unconnected, which is what makes the mixed connected/not-connected list
// worth looking at in the simulator.
const simulatorConnectorCatalog = [
  {
    id: "slack",
    name: "Slack",
    authKind: "oauth",
    logoKey: "slack",
    description: "Sync channel and DM history from your Slack workspaces.",
    enabled: true,
    comingSoon: false,
    officialApi: true,
    setupSummary: "",
    setupUrl: "",
  },
  {
    id: "discord",
    name: "Discord",
    authKind: "oauth",
    logoKey: "discord",
    description: "Sync server channel history. Discord DMs stay private.",
    enabled: true,
    comingSoon: false,
    officialApi: true,
    setupSummary: "",
    setupUrl: "",
  },
  {
    id: "telegram",
    name: "Telegram",
    authKind: "phone",
    logoKey: "telegram",
    description: "Sync your Telegram chats, groups, and channels.",
    enabled: true,
    comingSoon: false,
    officialApi: true,
    setupSummary: "",
    setupUrl: "",
  },
  {
    id: "whatsapp",
    name: "WhatsApp",
    authKind: "qr",
    logoKey: "whatsapp",
    description: "Link a device to bring WhatsApp conversations into Ditto.",
    enabled: true,
    comingSoon: false,
    officialApi: false,
    risk: "high",
    setupSummary:
      "Uses WhatsApp's unofficial linked-device protocol and may be disconnected or restricted by WhatsApp.",
    setupUrl: "https://faq.whatsapp.com/",
  },
  {
    id: "googlemessages",
    name: "Google Messages",
    authKind: "qr",
    authMethods: ["qr", "cookies"],
    logoKey: "googlemessages",
    description:
      "Sync SMS and RCS conversations through your paired Android phone.",
    enabled: true,
    comingSoon: false,
    officialApi: false,
    risk: "medium",
    setupSummary:
      "Link Ditto as a Google Messages web device: sign in with Google from Ditto Desktop and confirm the pairing emoji, or scan a QR code from Device pairing on Android. Availability depends on your account and region.",
    setupUrl: "https://github.com/ditto-assistant/google-messages-bridge",
  },
]

if (
  typeof window !== "undefined" &&
  new URLSearchParams(window.location.search).has("groupmeQA")
) {
  simulatorConnectorCatalog.push({
    id: "groupme",
    name: "GroupMe",
    authKind: "account",
    logoKey: "groupme",
    description:
      "Read your GroupMe groups in Ditto and sync their messages into your memories.",
    enabled: true,
    comingSoon: false,
    officialApi: true,
    setupSummary:
      "Connect a personal GroupMe account in Apps first, then choose it here. Connecting imports group messages into Ditto memories. Sending uses that account's write permission. Direct messages, replies and file uploads are not supported.",
    setupUrl: "https://dev.groupme.com/",
  })
}

type SimulatorConnection = {
  id: string
  provider: string
  name: string
  displayName: string
  status: string
  needsReconnect?: boolean
  isCatchingUp?: boolean
  graphId: string
  agentId: string
  messageCount: number
  lastSyncedAt: string | null
  lastError: string
  logoKey: string
  capabilities: {
    canSend: boolean
    sendHint: string
    sendMode: "user" | "webhook" | "read_only"
  }
}

let simulatorConnections: SimulatorConnection[] = isEmptyAccountScenario()
  ? []
  : [
      {
        id: "sim-connection-slack",
        provider: "slack",
        name: "riverastudio",
        displayName: "Rivera Studio",
        // Seeded in the NEEDS-ATTENTION state so the notification path has
        // something to render; Settings -> Apps shows the matching label.
        status: "error",
        graphId: "app_slack_simulator",
        agentId: "sim-agent-slack",
        messageCount: 4821,
        lastSyncedAt: simulatorTimestamp,
        lastError: "Slack token expired. Reconnect to resume syncing.",
        logoKey: "slack",
        // The read-only branch of the native connector chat composer: canSend
        // false renders the disabled bar carrying this hint, and sendMode
        // "read_only" keeps the header status honest.
        capabilities: {
          canSend: false,
          sendHint: "Reconnect Slack to enable sending",
          sendMode: "read_only",
        },
      },
      {
        id: "sim-connection-telegram",
        provider: "telegram",
        name: "+15550100",
        displayName: "Telegram (personal)",
        status: "error",
        graphId: "app_telegram_simulator",
        agentId: "sim-agent-telegram",
        messageCount: 1290,
        lastSyncedAt: simulatorTimestamp,
        lastError: "Session expired. Reconnect to keep syncing.",
        logoKey: "telegram",
        // Sends post from the user's own Telegram account.
        capabilities: { canSend: true, sendHint: "", sendMode: "user" },
      },
      {
        id: "sim-connection-discord",
        provider: "discord",
        name: "ditto-hq",
        displayName: "Ditto HQ",
        status: "active",
        graphId: "app_discord_simulator",
        agentId: "sim-agent-discord",
        messageCount: 2210,
        lastSyncedAt: simulatorTimestamp,
        lastError: "",
        logoKey: "discord",
        // Discord sends go out through a bot webhook that posts as the user —
        // the header status line labels that mechanism honestly.
        capabilities: {
          canSend: true,
          sendHint: "Posts as you via a bot webhook",
          sendMode: "webhook",
        },
      },
    ]
// workflow-questions (the demo video account): every app is healthy, so the
// bell holds only what the video is about.
if (largeSpaceAccountScenario() === "workflow-questions")
  simulatorConnections = simulatorConnections.map((connection) => ({
    ...connection,
    status: connection.status === "error" ? "active" : connection.status,
    lastError: "",
  }))

if (
  typeof window !== "undefined" &&
  new URLSearchParams(window.location.search).has("groupmeQA")
) {
  simulatorConnections.push({
    id: "groupme-native-synthetic",
    provider: "groupme",
    name: "Synthetic GroupMe account",
    displayName: "Synthetic GroupMe account",
    status: "active",
    graphId: "app_groupme_simulator",
    agentId: "sim-agent-groupme",
    messageCount: 2,
    lastSyncedAt: simulatorTimestamp,
    lastError: "",
    logoKey: "groupme",
    capabilities: {
      canSend: true,
      sendHint: "Synthetic account; no GroupMe requests are sent.",
      sendMode: "user",
    },
  })
}

// `?whatsappReconnectQA` seeds a WhatsApp connection whose linked-device
// session WhatsApp revoked, so Settings -> Apps -> WhatsApp shows the in-place
// re-link (DITTO-2584). The QR is synthetic; nothing reaches WhatsApp. Its own
// parameter, because `?whatsappQA` turns on the chat-list fixtures too.
if (
  typeof window !== "undefined" &&
  new URLSearchParams(window.location.search).has("whatsappReconnectQA")
) {
  simulatorConnections.push({
    id: "sim-connection-whatsapp",
    provider: "whatsapp",
    name: "+15550100",
    displayName: "WhatsApp",
    status: "error",
    needsReconnect: true,
    graphId: "app_whatsapp_simulator",
    agentId: "sim-agent-whatsapp",
    messageCount: 128,
    lastSyncedAt: simulatorTimestamp,
    lastError: "",
    logoKey: "whatsapp",
    // What the backend reports for a revoked session (backend#4440).
    capabilities: {
      canSend: false,
      sendHint: "Reconnect WhatsApp to enable sending",
      sendMode: "read_only",
    },
  })
}

const simulatorConnectorUnread = new Map<string, number>([
  ["external:telegram-sim-1", 4],
  ["external:slack-sim-frontend", 2],
  ["external:discord-sim-general", 1],
])
const simulatorOnboardingTemplate = {
  id: "google-docs-notion",
  version: 1,
  name: "Google Docs to Notion",
  description:
    "Turn selected Google Docs into organized Notion pages with a reviewable assistant.",
  agentName: "Docs to Notion assistant",
  instructions:
    "Help the user read the Google Doc they choose and draft a clear Notion page. Confirm the destination before writing.",
  requirements: [
    {
      id: "google-docs",
      label: "Google Docs",
      kind: "app_connection",
      provider: "composio",
      toolkitSlug: "googledocs",
      required: true,
    },
    {
      id: "notion",
      label: "Notion",
      kind: "app_connection",
      provider: "composio",
      toolkitSlug: "notion",
      required: true,
    },
  ],
  firstPrompt: "Choose the Google Doc to work from and the Notion destination.",
}
let simulatorOnboardingJourney: Record<string, unknown> | undefined

const simulatorJourney = (revision = 1) => ({
  id: "sim-onboarding-journey",
  templateId: simulatorOnboardingTemplate.id,
  templateVersion: 1,
  revision,
  stage: "setting_up",
  dismissed: false,
  agentId: "sim-template-agent",
  acquisition: { template: "google-docs-notion", intent: "docs-to-notion" },
  requirements: simulatorOnboardingTemplate.requirements.map((requirement) => ({
    ...requirement,
    status: "unresolved",
    accounts:
      requirement.id === "google-docs"
        ? [
            {
              id: "sim-google-docs",
              label: "Work",
              alias: "work",
              identity: { name: "Taylor Morgan", email: "taylor@example.com" },
              status: "ACTIVE",
            },
            {
              id: "ca_sim_personal",
              alias: "personal",
              identity: {
                name: "Taylor Morgan",
                email: "personal@example.com",
              },
              status: "ACTIVE",
            },
            {
              id: "ca_sim_expired",
              alias: "Previous workspace",
              status: "EXPIRED",
            },
          ]
        : [
            {
              id: "sim-notion",
              alias: "Studio workspace",
              identity: {
                name: "Studio workspace",
                email: "studio@example.com",
              },
              status: "ACTIVE",
            },
          ],
  })),
  createdAt: simulatorTimestamp,
  updatedAt: simulatorTimestamp,
})

// --- Memory encryption, and the secrets vault it needs ----------------------
//
// Stateful so the simulator can walk the whole flow the panel exists for:
// no vault → vault setup → enrol → converting (counts down on each poll) →
// done → concept names / embeddings. The response carries EXACTLY the keys
// backend #2601 serialises, so a key the panel reads but the backend does not
// send fails here the same way it would against a real backend.
type SimulatorEncryptionMode = "plaintext" | "encrypted"
type SimulatorGraphEncryption = {
  enrolled: boolean
  subjectTextMode: SimulatorEncryptionMode
  embeddingMode: SimulatorEncryptionMode
  backfillState: "" | "pending" | "running" | "done" | "failed" | "decrypting"
  unencryptedMemories: number
}

const SIMULATOR_GRAPH_MEMORY_COUNT = 1240
const SIMULATOR_EXHAUSTIVE_RESCORE_CAP = 10000
/** Memories converted per poll, so a walk-through takes a few seconds. */
const SIMULATOR_BACKFILL_STEP = 500

const simulatorGraphEncryption = new Map<string, SimulatorGraphEncryption>()
const simulatorDiscordPinnedChannels = new Map<
  string,
  { servers: Record<string, string[]>; updatedAt: string | null }
>()
const simulatorDiscordServerOrder = new Map<
  string,
  { serverOrder: string[]; updatedAt: string | null }
>()

export function resetSimulatorGraphEncryption() {
  simulatorGraphEncryption.clear()
  simulatorDiscordPinnedChannels.clear()
  simulatorDiscordServerOrder.clear()
}

const simulatorEncryptionState = (kgId: string): SimulatorGraphEncryption =>
  simulatorGraphEncryption.get(kgId) ?? {
    enrolled: false,
    subjectTextMode: "plaintext",
    embeddingMode: "plaintext",
    backfillState: "",
    unencryptedMemories: 0,
  }

/** Advance a running conversion by one step, as the backend job would. */
const advanceSimulatorBackfill = (kgId: string) => {
  const st = simulatorGraphEncryption.get(kgId)
  if (!st) return
  if (st.backfillState === "pending") {
    st.backfillState = "running"
  } else if (st.backfillState === "running") {
    st.unencryptedMemories = Math.max(
      0,
      st.unencryptedMemories - SIMULATOR_BACKFILL_STEP
    )
    if (st.unencryptedMemories === 0) st.backfillState = "done"
  }
}

const simulatorEncryptionBody = (kgId: string) => {
  const st = simulatorEncryptionState(kgId)
  const wallet = simulatorVaultWallet()
  const enrolBlockedReason = st.enrolled
    ? "already_enrolled"
    : simulatorVaultConfigured()
      ? ""
      : "vault_not_configured"
  return {
    kgId,
    enrolled: st.enrolled,
    tier: "standard",
    subjectTextMode: st.subjectTextMode,
    embeddingMode: st.embeddingMode,
    backfillState: st.backfillState,
    backfillError: "",
    exhaustiveRescoreCap: SIMULATOR_EXHAUSTIVE_RESCORE_CAP,
    memoryCount: SIMULATOR_GRAPH_MEMORY_COUNT,
    unencryptedMemories: st.unencryptedMemories,
    vaultConfigured: simulatorVaultConfigured(),
    unifiedEncryptionAvailable: true,
    canEnableEncryption: simulatorVaultConfigured(),
    enableBlockedReason: simulatorVaultConfigured()
      ? ""
      : "vault_not_configured",
    ...(wallet
      ? {
          walletUnlockMode: wallet.mode,
          walletAddress: wallet.address,
          walletCryptoType: wallet.cryptoType,
        }
      : {}),
    privateSearchIndexAvailable: true,
    canEnrol: enrolBlockedReason === "",
    enrolBlockedReason,
    canManage: st.enrolled,
    sealedTierAvailable: false,
    lexicalSearchDisabled: st.enrolled,
    // notYetProtected is omitempty on the backend and empty today, and the
    // consequence list is nil while sealing is not offered — so: absent, null.
    sealedTierConsequences: null,
  }
}

/** Every 4xx from the encryption endpoints is problem+json with a `code`. */
const simulatorEncryptionProblem = (
  status: number,
  code: string,
  detail: string
): SimulatorResponse => ({
  handled: true,
  status,
  body: {
    type: `https://heyditto.ai/problems/memory-encryption/${code}`,
    title: code.replace(/_/g, " "),
    status,
    detail,
    code,
  },
})

// "Talk to this agent" conversations, one per agent, kept for the page's life.
type SimulatorPeerParty = {
  handle: string
  address: string
  name: string
  kind: string
}
type SimulatorPeerTalkParties = {
  key: string
  me: SimulatorPeerParty
  agent: SimulatorPeerParty
}
type SimulatorPeerTalkMessage = {
  message_id: string
  thread_id: string
  direction: "sent" | "received"
  status: string
  body: string
  sent_at: string
  from: SimulatorPeerParty
  to: SimulatorPeerParty
  fee_credits: number
}
const simulatorPeerTalkThreads = new Map<string, SimulatorPeerTalkMessage[]>()

function simulatorPeerTalkParties(
  username: string,
  address: string
): SimulatorPeerTalkParties {
  return {
    key: `${username}/${address}`,
    me: {
      handle: `@${simulatorUser.username}`,
      address: "app",
      name: `${simulatorUser.firstName} ${simulatorUser.lastName}`,
      kind: "person",
    },
    agent: {
      handle: `@${username}`,
      address,
      name: "Trip planner",
      kind: "agent",
    },
  }
}

function simulatorPeerTalkMessages(
  party: SimulatorPeerTalkParties
): SimulatorPeerTalkMessage[] {
  let thread = simulatorPeerTalkThreads.get(party.key)
  if (!thread) {
    const started = Date.now() - 10 * 60 * 1000
    const row = (
      index: number,
      direction: "sent" | "received",
      body: string
    ): SimulatorPeerTalkMessage => ({
      message_id: `peer-${party.key}-${index}`,
      thread_id: `peer-thread-${party.key}`,
      direction,
      status: direction === "sent" ? "answered" : "delivered",
      body,
      sent_at: new Date(started + index * 60 * 1000).toISOString(),
      from: direction === "sent" ? party.me : party.agent,
      to: direction === "sent" ? party.agent : party.me,
      fee_credits: 0,
    })
    thread = [
      row(0, "sent", "Any ideas for a rainy weekend in Lisbon?"),
      row(
        1,
        "received",
        "Rain on Saturday, clearing Sunday. Try this:\n\n- **Saturday:** the tile museum, then a long lunch in Alfama\n- **Sunday:** the tram to Belém once it dries out\n\nWant train times to Sintra too?"
      ),
    ]
    simulatorPeerTalkThreads.set(party.key, thread)
  }
  return thread
}

function simulatorPeerTalkSend(
  party: SimulatorPeerTalkParties,
  body: string
): SimulatorPeerTalkMessage {
  const thread = simulatorPeerTalkMessages(party)
  const sent: SimulatorPeerTalkMessage = {
    message_id: `peer-${party.key}-${thread.length}`,
    thread_id: `peer-thread-${party.key}`,
    direction: "sent",
    status: "agent_answering",
    body,
    sent_at: new Date().toISOString(),
    from: party.me,
    to: party.agent,
    fee_credits: 0,
  }
  thread.push(sent)
  setTimeout(() => {
    sent.status = "answered"
    thread.push({
      ...sent,
      message_id: `peer-${party.key}-${thread.length}`,
      direction: "received",
      status: "delivered",
      body: "Got it. I'll keep that in mind for the plan.",
      sent_at: new Date().toISOString(),
      from: party.agent,
      to: party.me,
    })
  }, 4000)
  return sent
}

const handleSimulatorRequest = (
  path: string,
  options: FetchDittoAPIOptions
): SimulatorResponse => {
  const method = options.method ?? "GET"

  // Injected failure scenarios win over everything — including endpoints that
  // would otherwise fall through to the network — so a test has total control
  // over what any endpoint returns. See simulatorOverrides.ts.
  const override = matchSimulatorOverride(path, method)
  if (override) {
    return {
      handled: true,
      status: override.status,
      body: override.body,
      delayMs: override.delayMs,
    }
  }

  const groupMeFeatures = handleMockGroupMeFeatures(path, options)
  if (groupMeFeatures.handled) return groupMeFeatures

  // Opt-in GroupMe fixture owns its account-management requests as well as
  // chat sends. It never opens OAuth or falls through to a real provider.
  if (
    typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).has("groupmeQA") &&
    (path === "/api/v5/connected-apps" ||
      path.startsWith("/api/v5/connected-apps/groupme/"))
  ) {
    if (method === "GET" && path === "/api/v5/connected-apps")
      return {
        handled: true,
        status: 200,
        body: {
          apps: [
            {
              id: "groupme",
              name: "GroupMe",
              description:
                "Synthetic personal account shared with chat and memory import.",
              version: "1",
              source: "ditto",
              enabled: true,
              iconUrl: new URL(
                "/assets/integrations/groupme.png",
                window.location.href
              ).href,
              categories: ["Communication"],
              connectionStatus: "connected",
              statusUnavailable: false,
              providers: [
                {
                  id: "groupme-native",
                  authModel: "user_oauth",
                  canConnect: false,
                },
              ],
              capabilities: [],
              connections: [
                {
                  id: "groupme-native-synthetic",
                  provider: "groupme-native",
                  status: "connected",
                  label: "Synthetic personal GroupMe account",
                  isDefault: true,
                  access: "read_write",
                },
              ],
            },
          ],
        },
      }
    return {
      handled: true,
      status: 400,
      body: {
        message: "This synthetic fixture does not change provider accounts.",
      },
    }
  }

  if (method === "GET" && path === "/api/v5/templates/google-docs-notion") {
    return { handled: true, status: 200, body: simulatorOnboardingTemplate }
  }
  if (method === "GET" && path === "/api/v5/onboarding/journeys") {
    return {
      handled: true,
      status: 200,
      body: {
        journeys: simulatorOnboardingJourney
          ? [simulatorOnboardingJourney]
          : [],
      },
    }
  }
  if (method === "POST" && path === "/api/v5/onboarding/journeys") {
    simulatorOnboardingJourney ??= simulatorJourney()
    return { handled: true, status: 200, body: simulatorOnboardingJourney }
  }
  // Any journey id is answered locally. Only the one simulated journey exists;
  // other ids (a stale link, another account's journey) get a clean 404.
  const onboardingJourneyMatch = path.match(
    /^\/api\/v5\/onboarding\/journeys\/([^/?]+)(?:\/(activate)|\/requirements\/([^/]+)\/resolve)?$/
  )
  const onboardingJourneyAction = onboardingJourneyMatch
    ? onboardingJourneyMatch[2]
      ? "activate"
      : onboardingJourneyMatch[3]
        ? "resolve"
        : "journey"
    : undefined
  if (
    onboardingJourneyMatch &&
    ((onboardingJourneyAction === "journey" &&
      (method === "GET" || method === "PATCH")) ||
      (onboardingJourneyAction !== "journey" && method === "POST"))
  ) {
    const journeyId = decodeURIComponent(onboardingJourneyMatch[1])
    const current =
      simulatorOnboardingJourney?.id === journeyId
        ? simulatorOnboardingJourney
        : journeyId === "sim-onboarding-journey" && method !== "GET"
          ? simulatorJourney()
          : undefined
    if (!current) {
      return {
        handled: true,
        status: 404,
        body: { message: "Journey not found", status: 404 },
      }
    }
    if (method === "GET") {
      return { handled: true, status: 200, body: current }
    }
    if (method === "PATCH") {
      simulatorOnboardingJourney = {
        ...current,
        dismissed: Boolean(
          (options.body as { dismissed?: boolean })?.dismissed
        ),
        revision: Number(current.revision) + 1,
      }
      return { handled: true, status: 200, body: simulatorOnboardingJourney }
    }
    if (onboardingJourneyAction === "resolve") {
      const slot = decodeURIComponent(onboardingJourneyMatch[3])
      const connectionId = String(
        (options.body as { connectionId?: string })?.connectionId ?? ""
      )
      simulatorOnboardingJourney = {
        ...current,
        revision: Number(current.revision) + 1,
        requirements: (
          current.requirements as Array<Record<string, unknown>>
        ).map((requirement) =>
          requirement.id === slot
            ? { ...requirement, status: "connected", connectionId }
            : requirement
        ),
      }
      return { handled: true, status: 200, body: simulatorOnboardingJourney }
    }
    const ready = (
      current.requirements as Array<Record<string, unknown>>
    ).every((requirement) => requirement.status === "connected")
    if (!ready)
      return {
        handled: true,
        status: 409,
        body: { message: "Required accounts are not connected", status: 409 },
      }
    simulatorOnboardingJourney = {
      ...current,
      stage: "ready",
      revision: Number(current.revision) + 1,
    }
    return { handled: true, status: 200, body: simulatorOnboardingJourney }
  }
  const chatSections = handleMockChatSections(path, options)
  if (chatSections) return chatSections
  if (path.startsWith("/api/v5/library/")) {
    // `localStorage["ditto:sim:library-404"] = "1"` plays an older backend
    // without the Library API, so the Ditto-files-only fallback can be seen.
    if (globalThis.localStorage?.getItem("ditto:sim:library-404") === "1") {
      return { handled: true, status: 404, body: { message: "not found" } }
    }
    const library = handleMockLibrary(path, options)
    if (library) return library
  }
  const skills = handleMockAgentSkills(path, options)
  if (skills) return skills
  const plugins = handleMockPlugins(path, options)
  if (plugins) return plugins
  const agentModel = handleMockAgentModel(
    path,
    options,
    simulatorUser.preferences.preferredModels.mainModel
  )
  if (agentModel) return agentModel
  const chatAgents = handleMockChatAgents(path, options)
  if (chatAgents) {
    if (
      method === "GET" &&
      /^\/api\/v5\/chat-agents(\?.*)?$/.test(path) &&
      simulatorOnboardingJourney
    ) {
      const body = chatAgents.body as { agents: unknown[] }
      return {
        ...chatAgents,
        body: {
          ...body,
          agents: [
            {
              id: "sim-template-agent",
              kind: "chat",
              name: "Docs to Notion assistant",
              mainThreadId: "sim-template-thread",
              kgId: "",
              status: "active",
              pinned: false,
              threadCount: 1,
              lastActivityAt: simulatorTimestamp,
              createdAt: simulatorTimestamp,
              updatedAt: simulatorTimestamp,
              metadata: {},
              connections: [],
            },
            ...body.agents,
          ],
        },
      }
    }
    return chatAgents
  }
  const agentSettings = handleMockAgentSettings(path, options)
  if (agentSettings) return agentSettings
  const recipe =
    handleMockRecipeCallers(path) ?? handleMockRecipes(path, options)
  if (recipe) {
    const deletedId =
      method === "DELETE" && recipe.status === 200
        ? /\/recipes\/([^/?]+)$/.exec(path)?.[1]
        : undefined
    if (deletedId)
      removeSimulatorRecipeAutomations(decodeURIComponent(deletedId))
    return recipe
  }

  const sidebar = handleMockChatSidebar(path, {
    method,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  })
  if (sidebar) return sidebar

  // The agent/chat editor mounts this catalog even for a title-only edit.
  // Keep its exact read route local; mutation routes must not be swallowed.
  if (
    method === "GET" &&
    /^\/api\/v2\/users\/[^/]+\/agent-tools(?:\?|$)/.test(path)
  ) {
    return {
      handled: true,
      status: 200,
      body: {
        tools: [
          {
            name: "search_memory",
            label: "Search memory",
            group: "memory",
            available: true,
            access: "read_only",
          },
        ],
        connections: [],
        workspaceKind: "personal",
        personalConnectionPolicy: "allow_all",
      },
    }
  }

  // --- Agent chat realtime (chatSocket.ts) ---
  // The simulator websocket client is a local stub, but the ticket mint and
  // REST fallbacks still need routes so nothing falls through to the network.
  if (
    method === "POST" &&
    /\/api\/v5\/agents\/chat\/ws-session(?:\?|$)/.test(path)
  ) {
    return {
      handled: true,
      status: 200,
      body: { ticket: "simulator-ws-ticket", expiresAt: simulatorTimestamp },
    }
  }
  if (
    method === "GET" &&
    /\/api\/v5\/agents\/chat\/queue-summary(?:\?|$)/.test(path)
  ) {
    return { handled: true, status: 200, body: { items: [] } }
  }
  if (/\/api\/v5\/artifact-folder-suggestions(?:\/|\?|$)/.test(path)) {
    const url = new URL(path, "http://simulator.local")
    const kgID = url.searchParams.get("kg") ?? ""
    if (method === "GET") {
      return {
        handled: true,
        status: 200,
        body: {
          suggestions: simulatorFolderSuggestions.filter(
            (suggestion) =>
              suggestion.kgId === kgID && suggestion.status === "pending"
          ),
        },
      }
    }
    const actionMatch = url.pathname.match(
      /^\/api\/v5\/artifact-folder-suggestions\/([^/]+)\/(accept|dismiss)$/
    )
    if (method === "POST" && actionMatch) {
      const id = decodeURIComponent(actionMatch[1])
      const suggestion = simulatorFolderSuggestions.find(
        (item) =>
          item.id === id && item.kgId === kgID && item.status === "pending"
      )
      if (!suggestion) {
        return {
          handled: true,
          status: 404,
          body: { error: "folder merge suggestion not found" },
        }
      }
      const status = actionMatch[2] === "accept" ? "accepted" : "dismissed"
      simulatorFolderSuggestions = simulatorFolderSuggestions.map((item) =>
        item.id === id ? { ...item, status } : item
      )
      const settled = { ...suggestion, status }
      return {
        handled: true,
        status: 200,
        body:
          actionMatch[2] === "accept"
            ? {
                suggestion: settled,
                renamedFiles: suggestion.members.reduce(
                  (count, member) => count + (member.fileCount || 0),
                  0
                ),
              }
            : settled,
      }
    }
  }
  if (
    method === "GET" &&
    /\/api\/v2\/users\/[^/?]+\/automation-by-key\/[^/?]+(?:\?|$)/.test(path)
  ) {
    return {
      handled: true,
      status: 404,
      body: { error: "automation not found" },
    }
  }
  if (
    method === "GET" &&
    /\/api\/v2\/users\/[^/?]+\/recipe-by-key\/[^/?]+(?:\?|$)/.test(path)
  ) {
    return {
      handled: true,
      status: 404,
      body: { error: "workflow not found" },
    }
  }
  if (
    method === "POST" &&
    /\/api\/v5\/agents\/[^/?]+\/chat\/messages\/claim(?:\?|$)/.test(path)
  ) {
    return {
      handled: true,
      status: 404,
      body: { error: "no queued messages" },
    }
  }
  const chatSteerMatch = path.match(
    /\/api\/v5\/agents\/([^/?]+)\/chat\/messages\/steer(?:\?|$)/
  )
  if (method === "POST" && chatSteerMatch) {
    const body = (options.body ?? {}) as { messageID?: string }
    const messageID = body.messageID || "sim-chat-message-1"
    return {
      handled: true,
      status: 200,
      body: {
        type: "message",
        id: messageID,
        messageID,
        agentID: decodeURIComponent(chatSteerMatch[1]),
        role: "user",
        status: "running",
        content: "",
        createdAt: simulatorTimestamp,
        updatedAt: simulatorTimestamp,
      },
    }
  }
  const chatMessagesMatch = path.match(
    /\/api\/v5\/agents\/([^/?]+)\/chat\/messages(?:\?|$)/
  )
  if (method === "GET" && chatMessagesMatch) {
    return { handled: true, status: 200, body: { items: [] } }
  }
  if (method === "POST" && chatMessagesMatch) {
    const body = (options.body ?? {}) as {
      clientMessageID?: string
      content?: string
      metadata?: Record<string, unknown>
    }
    const messageID = body.clientMessageID || "sim-chat-message-1"
    return {
      handled: true,
      status: 200,
      body: {
        type: "message",
        id: messageID,
        messageID,
        clientMessageID: body.clientMessageID ?? "",
        agentID: decodeURIComponent(chatMessagesMatch[1]),
        role: "user",
        status: "queued",
        content: body.content ?? "",
        metadata: body.metadata,
        createdAt: simulatorTimestamp,
        updatedAt: simulatorTimestamp,
      },
    }
  }
  const chatMessageDetailMatch = path.match(
    /\/api\/v5\/agents\/([^/?]+)\/chat\/messages\/([^/?]+)(?:\?|$)/
  )
  if (method === "PATCH" && chatMessageDetailMatch) {
    const body = (options.body ?? {}) as {
      content?: string
      status?: string
      metadata?: Record<string, unknown>
    }
    const messageID = decodeURIComponent(chatMessageDetailMatch[2])
    return {
      handled: true,
      status: 200,
      body: {
        type: "message",
        id: messageID,
        messageID,
        agentID: decodeURIComponent(chatMessageDetailMatch[1]),
        role: "user",
        status: body.status ?? "queued",
        content: body.content ?? "",
        metadata: body.metadata,
        createdAt: simulatorTimestamp,
        updatedAt: simulatorTimestamp,
      },
    }
  }

  // --- Live composer draft emotion classification (REST fallback) ---
  const agentDraftEmoteMatch = path.match(
    /\/api\/v5\/agents\/[^/?]+\/draft\/emote(?:\?|$)/
  )
  if (agentDraftEmoteMatch && method === "POST") {
    const body = (options.body ?? {}) as { prompt?: string }
    const prompt = typeof body.prompt === "string" ? body.prompt.trim() : ""
    if (prompt.length < 6) {
      return { handled: true, status: 200, body: { decided: false } }
    }
    const lower = prompt.toLowerCase()
    const mood =
      /angry|furious|mad|pissed|annoyed|hate|frustrated|unacceptable/.test(
        lower
      )
        ? "stern"
        : /sad|cry|crying|heartbroken|depressed|lonely|sorry|miss you|devastated/.test(
              lower
            )
          ? "sad"
          : /let's go|lets go|crush it|motivat|unstoppable|we got this|ship it|pump|grind/.test(
                lower
              )
            ? "determined"
            : /celebrat|\bwon\b|milestone|birthday|congrats|promoted/.test(
                  lower
                ) && !/tired|sleepy|exhausted|late night|yawn/.test(lower)
              ? "celebrate"
              : /urgent|outage|emergency|broken prod|deadline/.test(lower)
                ? "alarm"
                : /oh no|shocked|what\?!|unbelievable|no way/.test(lower)
                  ? "shocked"
                  : /tired|sleepy|exhausted|late night|yawn/.test(lower)
                    ? "sleepy"
                    : /love|thank|grateful|lifesaver|appreciate/.test(lower)
                      ? "love"
                      : /nervous|worried|anxious|scared|stress/.test(lower)
                        ? "nervous"
                        : /happy|awesome|excited|amazing|yay/.test(lower)
                          ? "excited"
                          : "curious"
    return {
      handled: true,
      status: 200,
      body: {
        mood,
        phase: "draft",
        motion:
          mood === "excited" ||
          mood === "celebrate" ||
          mood === "love" ||
          mood === "shocked"
            ? "hop"
            : mood === "alarm"
              ? "shake"
              : mood === "sleepy"
                ? "lie"
                : "",
        confidence: 0.91,
        decided: true,
      },
    }
  }

  // --- Agent composer drafts (usePromptStorage) ---
  // Per-agent draft storage: GET returns an empty draft (nothing in progress in
  // the simulator); PATCH/DELETE ack with no content. Keyed by agent id so a
  // switch re-fetches the right agent's draft.
  const agentDraftMatch = path.match(/\/api\/v5\/agents\/[^/?]+\/draft(?:\?|$)/)
  if (agentDraftMatch) {
    if (method === "PATCH" || method === "DELETE") {
      return { handled: true, status: 204 }
    }
    return { handled: true, status: 200, body: { prompt: "" } }
  }

  // --- Notifications (useNotifications red Files badge) ---
  // The shell reads the unread count on every render (MenuPanelContent), so
  // without these mocks each scenario makes an unmocked local request and the
  // The open-approvals set the notification centre intersects its inbox with
  // (useNotificationInbox → listDecidableToolApprovals). Every authenticated
  // session asks for this once the notifications flag is on, so without a mock
  // the simulator logs a refused local request on EVERY scenario and the
  // stability harness fails them all — which is exactly what happened when the
  // query was added.
  //
  // Empty by default: the simulator has no parked calls, so no inbox row should
  // render as answerable. `canDecide` mirrors the real default scope, which is
  // decidable by construction.
  if (method === "GET" && path === "/api/v5/passkeys") {
    return {
      handled: true,
      status: 200,
      body: { passkeys: [] },
    }
  }
  if (method === "POST" && path === "/api/v5/passkeys/register/options") {
    return {
      handled: true,
      status: 200,
      body: {
        challengeId: "sim-passkey-reg-challenge",
        publicKey: {
          challenge: "c2ltLXBhc3NrZXktY2hhbGxlbmdlLTAxMjM0NTY3ODk",
          rp: { id: "localhost", name: "Ditto" },
          user: {
            id: "c2ltLXVzZXI",
            name: "simulator@heyditto.ai",
            displayName: "Simulator",
          },
          pubKeyCredParams: [{ type: "public-key", alg: -7 }],
          timeout: 60000,
          attestation: "none",
        },
      },
    }
  }
  if (method === "POST" && path === "/api/v5/passkeys/register/verify") {
    return {
      handled: true,
      status: 200,
      body: {
        passkey: {
          id: "sim-passkey-1",
          name: "Simulator passkey",
          createdAt: new Date().toISOString(),
          transports: ["internal"],
          backupEligible: true,
          backupState: true,
        },
      },
    }
  }
  if (method === "POST" && path === "/api/v5/passkeys/authenticate/options") {
    return {
      handled: true,
      status: 200,
      body: {
        challengeId: "sim-passkey-auth-challenge",
        publicKey: {
          challenge: "c2ltLXBhc3NrZXktYXV0aC1jaGFsbGVuZ2UtMDEyMzQ1",
          rpId: "localhost",
          timeout: 60000,
          userVerification: "required",
        },
      },
    }
  }
  if (method === "POST" && path === "/api/v5/passkeys/authenticate/verify") {
    return {
      handled: true,
      status: 200,
      body: {
        verified: true,
        approvalProof: "ditto_pkp_simulator_00000000000000000000000000000000",
        expiresAt: new Date(Date.now() + 120_000).toISOString(),
      },
    }
  }
  if (method === "PATCH" && path.startsWith("/api/v5/passkeys/")) {
    const id = decodeURIComponent(path.slice("/api/v5/passkeys/".length))
    return {
      handled: true,
      status: 200,
      body: {
        passkey: {
          id,
          name: "Renamed passkey",
          createdAt: new Date().toISOString(),
          transports: ["internal"],
          backupEligible: true,
          backupState: true,
        },
      },
    }
  }
  if (method === "DELETE" && path.startsWith("/api/v5/passkeys/")) {
    return {
      handled: true,
      status: 200,
      body: { deleted: true },
    }
  }
  // Every app boot reports its browser environment. Answered here so the
  // simulator never sends it to the real API, and so a recorder that blocks
  // external hosts does not leave it in flight (sim ready() would time out).
  if (method === "PUT" && path === "/api/v5/desktop/egress/environment") {
    return { handled: true, status: 200, body: { ok: true } }
  }
  if (method === "GET" && path === "/api/v5/desktop/security-keys/status") {
    return {
      handled: true,
      status: 200,
      body: { connected: false, supported: false },
    }
  }
  if (
    method === "GET" &&
    path.startsWith("/api/v5/tool-approvals/sim-long-t3-")
  ) {
    const approvalId = decodeURIComponent(
      path.slice("/api/v5/tool-approvals/".length).split("?")[0] ?? ""
    )
    const longMessage =
      "Fix a layout bug in the chat approval cards when a T3 thread launch card contains a very long message or a large JSON arguments block. Reproduce the issue at desktop, tablet, and mobile viewports with a realistic long prompt and unbroken identifiers such as https://github.com/ditto-assistant/ditto-app/blob/main/src/components/chat-message/ToolApprovalCard.tsx?ref=68491e9b6103abcdef0123456789abcdef0123456789abcdef0123456789 and ensure the card stays bounded inside the chat column.\n\n" +
      "Detailed checklist: ".repeat(35) +
      "verify_no_single_character_column_collapse_and_keep_composer_and_jump_to_latest_anchored_in_place."
    const longArgs = {
      message: longMessage,
      workspaceStrategy: {
        mode: "worktree",
        baseBranch: "origin/main",
        startFromOrigin: true,
        branchName:
          "task/fix-chat-approval-card-layout-overflow-very-long-branch-name-20261202",
        worktreePath:
          "/Users/peyton/.t3/worktrees/heyditto-stack/t3-504641c5-62ab98ec3b9d0e26/workspaces/approval-card-layout",
      },
      projectId: "proj_t3_0123456789abcdef0123456789abcdef0123456789abcdef",
      target: {
        environmentId: "env_macbook_pro_m4_max_primary",
        model: "gemini-4-neon",
        options: {
          reasoningEffort: "high",
          tools: [
            "read_file",
            "edit_file",
            "run_command",
            "delegate_task",
            "pull_request_create",
          ],
        },
      },
    }
    if (approvalId === "sim-long-t3-launch-pending") {
      return {
        handled: true,
        status: 200,
        body: {
          id: approvalId,
          status: "pending",
          toolName: "mcp__t3-code__t3_thread_launch",
          toolTitle:
            "Launch T3 Code thread. https://assistant.heyditto.ai/threads/t3_504641c562ab98ec3b9d0e26_unbroken_identifier_for_layout_check",
          arguments: longArgs,
          expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        },
      }
    }
    if (approvalId === "sim-long-t3-launch-standing") {
      return {
        handled: true,
        status: 200,
        body: {
          id: approvalId,
          status: "failed",
          toolName: "mcp__t3-code__t3_thread_launch",
          toolTitle: "Launch T3 Code thread (with standing bar)",
          arguments: longArgs,
          error:
            "Upstream MCP timeout while calling https://t3.omniaura.internal/api/v1/threads/launch/0123456789abcdef0123456789abcdef",
          standingApproval: {
            eligible: true,
            active: false,
            actionLabel: "Launch T3 Code thread",
            targetLabel: "heyditto-stack",
            destructive: false,
            outbound: false,
          },
        },
      }
    }
    if (approvalId === "sim-long-t3-launch-decided") {
      return {
        handled: true,
        status: 200,
        body: {
          id: approvalId,
          status: "applied",
          toolName: "mcp__t3-code__t3_thread_launch",
          toolTitle:
            "Launch T3 Code thread. https://assistant.heyditto.ai/threads/decided_long_unbroken_identifier_for_layout_check",
          arguments: longArgs,
          standingApproval: {
            eligible: true,
            active: false,
            actionLabel: "Launch T3 Code thread",
            targetLabel: "heyditto-stack",
            destructive: false,
            outbound: false,
          },
        },
      }
    }
  }
  if (
    method === "GET" &&
    path.startsWith("/api/v5/tool-approvals/sim-agent-handoff-")
  ) {
    const approvalId = decodeURIComponent(
      path.slice("/api/v5/tool-approvals/".length).split("?")[0] ?? ""
    )
    const row =
      agentHandoffApprovalRow(approvalId) ?? chatOverflowApprovalRow(approvalId)
    if (row) return { handled: true, status: 200, body: row }
  }
  if (
    simulatorAwayDigestMode() === "speak" &&
    path.startsWith("/api/v5/tool-approvals/sim-away-")
  ) {
    const [, id, operation] =
      path.match(/tool-approvals\/(sim-away-\d+)(?:\/(approve|reject))?/) ?? []
    if (id) {
      const key = "sim-away-status-" + id
      if (method === "POST" && operation)
        sessionStorage.setItem(
          key,
          operation === "approve" ? "applied" : "rejected"
        )
      return {
        handled: true,
        status: 200,
        body: {
          id,
          status: sessionStorage.getItem(key) ?? "pending",
          toolName: "execute_agent_job",
          toolTitle: "Run agent job",
          summary: "Prepare the weekly report",
          arguments: {
            task: "Review launch milestones",
            project: "Example " + id.slice(-1),
          },
          createdAt: new Date(Date.now() - 50 * 60_000).toISOString(),
          expiresAt: new Date(Date.now() + 3600000).toISOString(),
        },
      }
    }
  }
  if (method === "GET" && path.startsWith("/api/v5/tool-approvals")) {
    return {
      handled: true,
      status: 200,
      body: { approvals: simulatorToolApprovals, canDecide: true },
    }
  }
  // stability harness fails. unread-count is matched before the bare list path.
  // Notifications are served by the scenario simulator (src/simulator/scenarios/notifications.ts).

  // --- Agent tasks (jobs + workflows) success scenario ---
  // Order matters: list/events patterns are checked before the bare-id detail
  // pattern so `/agent/jobs` and `/agent/jobs/{id}/events` aren't swallowed.
  if (method === "GET" && /\/agent\/jobs(?:\?|$)/.test(path)) {
    const list = simulatorAgentJobList()
    const params = new URL(path, "https://simulator.invalid").searchParams
    const requestedLimit = Number(params.get("limit"))
    const limit =
      Number.isInteger(requestedLimit) &&
      requestedLimit > 0 &&
      requestedLimit <= 50
        ? requestedLimit
        : list.jobs.length
    const requestedOffset = Number(params.get("offset"))
    const offset =
      Number.isInteger(requestedOffset) && requestedOffset >= 0
        ? requestedOffset
        : 0
    return {
      handled: true,
      status: 200,
      body: {
        jobs: list.jobs.slice(offset, offset + limit),
        total: list.total,
      },
    }
  }
  // Starting a task (POST …/agent/jobs) is routes/agentsJobs.ts: it runs the
  // job on a schedule so the list and detail tick over.
  const agentJobEventsMatch = path.match(
    /\/agent\/jobs\/([^/?]+)\/events(?:\?|$)/
  )
  if (method === "GET" && agentJobEventsMatch) {
    return {
      handled: true,
      status: 200,
      body: {
        events: simulatorAgentJobEvents(
          decodeURIComponent(agentJobEventsMatch[1])
        ),
      },
    }
  }
  const agentJobArtifactsMatch = path.match(
    /\/agent\/jobs\/([^/?]+)\/artifacts(?:\?|$)/
  )
  if (method === "GET" && agentJobArtifactsMatch) {
    const job = simulatorAgentJobById(
      decodeURIComponent(agentJobArtifactsMatch[1])
    )
    return job
      ? {
          handled: true,
          status: 200,
          body: {
            artifacts: [],
            total: 0,
            limit: 0,
            offset: 0,
            truncated: false,
            manifest: [],
            manifestTotal: 0,
            manifestLimit: 0,
            manifestOffset: 0,
            manifestTruncated: false,
          },
        }
      : { handled: true, status: 404, body: { error: "job not found" } }
  }
  const agentJobDetailMatch = path.match(/\/agent\/jobs\/([^/?]+)(?:\?|$)/)
  if (method === "GET" && agentJobDetailMatch) {
    const job = simulatorAgentJobById(
      decodeURIComponent(agentJobDetailMatch[1])
    )
    return job
      ? { handled: true, status: 200, body: job }
      : { handled: true, status: 404, body: { error: "job not found" } }
  }
  if (method === "GET" && /\/agent\/workflows(?:\?|$)/.test(path)) {
    return { handled: true, status: 200, body: simulatorAgentWorkflowList() }
  }
  const agentWorkflowDetailMatch = path.match(
    /\/agent\/workflows\/([^/?]+)(?:\?|$)/
  )
  if (method === "GET" && agentWorkflowDetailMatch) {
    const workflow = simulatorAgentWorkflowById(
      decodeURIComponent(agentWorkflowDetailMatch[1])
    )
    return workflow
      ? { handled: true, status: 200, body: workflow }
      : { handled: true, status: 404, body: { error: "workflow not found" } }
  }

  const modelDetailsMatch = path.match(
    /^\/api\/v5\/models\/prompt\?modelId=([^&]+)/
  )
  if (method === "GET" && modelDetailsMatch) {
    const modelId = decodeURIComponent(modelDetailsMatch[1])
    const openRouterModel = simulatorOpenRouterModels.find(
      (model) => model.id === modelId
    )
    return {
      handled: true,
      status: 200,
      body: {
        ...simulatorMainModel,
        name: modelId,
        openrouterName: modelId.includes("/") ? modelId : undefined,
        displayName: openRouterModel?.name ?? simulatorMainModel.displayName,
        description:
          openRouterModel?.description ?? simulatorMainModel.description,
        provider: modelId.includes("/")
          ? modelId.split("/")[0]
          : simulatorMainModel.provider,
        modelFamilyDisplayName:
          openRouterModel?.name ?? simulatorMainModel.modelFamilyDisplayName,
        modelFlavor: openRouterModel?.free ? "Free" : "Mini",
        minimumTier: modelId.includes("/") ? 1 : simulatorMainModel.minimumTier,
        zeroDataRetentionSupported:
          openRouterModel?.zeroDataRetentionSupported ??
          simulatorMainModel.zeroDataRetentionSupported,
        attachableImageCount: openRouterModel
          ? openRouterModel.inputModalities.includes("image")
            ? 5
            : 0
          : simulatorMainModel.attachableImageCount,
        attachableAudioFiles: openRouterModel
          ? openRouterModel.inputModalities.includes("audio")
            ? 5
            : 0
          : simulatorMainModel.attachableAudioFiles,
        contextLength: openRouterModel?.contextLength,
      },
    }
  }

  if (method === "GET" && path.startsWith("/api/v5/models/prompt-catalog")) {
    const params = new URLSearchParams(path.split("?")[1] ?? "")
    const includeLegacy = params.get("includeLegacy") === "true"
    const page = Number(params.get("page") || "1")
    const pageSize = Number(params.get("pageSize") || "50")
    const catalogModels = [
      simulatorMainModel,
      {
        ...simulatorMainModel,
        name: "google/gemini-3.1-flash-lite",
        openrouterName: "google/gemini-3.1-flash-lite",
        displayName: "Gemini 3.1 Lite",
        provider: "google",
        modelFamily: "gemini-3",
        modelFamilyDisplayName: "Gemini 3.1",
        modelFlavor: "Lite",
        speedLevel: 10,
        intelligenceLevel: 7,
        minimumTier: 0,
        zeroDataRetentionSupported: true,
      },
      {
        ...simulatorMainModel,
        name: "google/gemma-3n-e2b-it:free",
        openrouterName: "google/gemma-3n-e2b-it:free",
        displayName: "Gemma 3n E2B Free",
        provider: "google",
        modelFamily: "gemma",
        modelFamilyDisplayName: "Gemma",
        modelFlavor: "Free",
        speedLevel: 4,
        intelligenceLevel: 4,
        minimumTier: 1,
        costPerMillionInputTokens: 0,
        costPerMillionOutputTokens: 0,
        zeroDataRetentionSupported: false,
      },
    ]
    const models = catalogModels
    const offset = Math.max(page - 1, 0) * pageSize
    const pageModels = models.slice(offset, offset + pageSize)
    return {
      handled: true,
      status: 200,
      body: {
        models: pageModels,
        page,
        nextPage: offset + pageSize < models.length ? page + 1 : 0,
        prevPage: page > 1 ? page - 1 : 0,
        pageSize,
        releaseWindowMonths: includeLegacy ? undefined : 12,
      },
    }
  }

  if (path === "/api/v4/models") {
    return {
      handled: true,
      status: 200,
      body: { families: [] },
    }
  }

  if (method === "GET" && path === "/api/v5/key-storage/providers") {
    return {
      handled: true,
      status: 200,
      body: { providers: simulatorKeyStorageProviders },
    }
  }

  if (method === "GET" && path.startsWith("/api/v5/models/openrouter")) {
    const params = new URLSearchParams(path.split("?")[1] ?? "")
    const query = params.get("q")?.toLowerCase() ?? ""
    const includeLegacy = params.get("includeLegacy") === "true"
    const pricing = params.get("pricing")
    const zdrOnly = params.get("zdr") === "true"
    const inputModality = params.get("inputModality")
    const minContextLength = Number(params.get("minContextLength") || "0")
    const sort = params.get("sort") || "release_desc"
    const page = Number(params.get("page") || "1")
    const pageSize = Number(params.get("pageSize") || "50")
    const filteredModels = simulatorOpenRouterModels.filter((model) => {
      if (
        query &&
        !(
          model.id.toLowerCase().includes(query) ||
          model.name.toLowerCase().includes(query) ||
          model.description.toLowerCase().includes(query)
        )
      ) {
        return false
      }
      if (pricing === "free" && !model.free) return false
      if (pricing === "paid" && model.free) return false
      if (zdrOnly && !model.zeroDataRetentionSupported) return false
      if (inputModality && !model.inputModalities.includes(inputModality)) {
        return false
      }
      if (minContextLength > 0 && model.contextLength < minContextLength) {
        return false
      }
      return true
    })
    const models = [...filteredModels].sort((a, b) => {
      if (sort === "release_asc") return a.created - b.created
      return b.created - a.created
    })
    const offset = Math.max(page - 1, 0) * pageSize
    const pageModels = models.slice(offset, offset + pageSize)

    // Compute filter options dynamically from the full catalog
    const catalog = simulatorOpenRouterModels
    const providerCounts = new Map<string, number>()
    const modalityCounts = new Map<string, number>()
    const parameterCounts = new Map<string, number>()
    let recommendedCount = 0
    let imageCount = 0
    let audioCount = 0
    let freeCount = 0
    let reasoningCount = 0
    let zdrCount = 0

    for (const model of catalog) {
      const provider = model.id.split("/")[0] ?? "unknown"
      providerCounts.set(provider, (providerCounts.get(provider) ?? 0) + 1)

      for (const modality of model.inputModalities) {
        modalityCounts.set(modality, (modalityCounts.get(modality) ?? 0) + 1)
      }

      for (const param of model.supportedParameters) {
        parameterCounts.set(param, (parameterCounts.get(param) ?? 0) + 1)
      }

      if (model.recommended) recommendedCount++
      if (model.inputModalities.includes("image")) imageCount++
      if (model.inputModalities.includes("audio")) audioCount++
      if (model.free) freeCount++
      if (model.supportedParameters.includes("reasoning")) reasoningCount++
      if (model.zeroDataRetentionSupported) zdrCount++
    }

    const providerLabels: Record<string, string> = {
      openai: "OpenAI",
      google: "Google",
      anthropic: "Anthropic",
      meta: "Meta",
      "meta-llama": "Meta",
    }

    const providers = Array.from(providerCounts.entries()).map(
      ([id, count]) => ({
        id,
        label: providerLabels[id] ?? id,
        count,
      })
    )

    const modalityLabels: Record<string, string> = {
      text: "Text",
      image: "Image",
      audio: "Audio",
      file: "File",
    }

    const inputModalities = Array.from(modalityCounts.entries()).map(
      ([id, count]) => ({
        id,
        label: modalityLabels[id] ?? id,
        count,
      })
    )

    const parameterLabels: Record<string, string> = {
      tools: "Tools",
      reasoning: "Reasoning",
      temperature: "Temperature",
    }

    const supportedParameters = Array.from(parameterCounts.entries()).map(
      ([id, count]) => ({
        id,
        label: parameterLabels[id] ?? id,
        count,
      })
    )

    const flags = [
      { id: "recommended", label: "Ditto picks", count: recommendedCount },
      { id: "image", label: "Image input", count: imageCount },
      { id: "audio", label: "Audio input", count: audioCount },
      { id: "free", label: "Free", count: freeCount },
      { id: "reasoning", label: "Reasoning", count: reasoningCount },
      {
        id: "zero_data_retention",
        label: "Zero data retention",
        count: zdrCount,
      },
    ].filter((flag) => flag.count > 0)

    return {
      handled: true,
      status: 200,
      body: {
        models: pageModels,
        recommendedModelIds: ["openai/gpt-5.6-luna"],
        filterOptions: {
          providers,
          inputModalities,
          supportedParameters,
          flags,
        },
        page,
        nextPage: offset + pageSize < models.length ? page + 1 : 0,
        prevPage: page > 1 ? page - 1 : 0,
        pageSize,
        releaseWindowMonths: includeLegacy ? undefined : 12,
      },
    }
  }

  if (method === "GET" && path.startsWith("/api/v5/models/gm")) {
    const params = new URLSearchParams(path.split("?")[1] ?? "")
    const query = params.get("q")?.toLowerCase() ?? ""
    const page = Number(params.get("page") || "1")
    const pageSize = Number(params.get("pageSize") || "50")
    const zdrOnly = params.get("zdr") === "true"
    const teeOnly =
      params.get("tee") === "true" || params.get("teeOnly") === "true"
    const filteredModels = simulatorGMModels.filter((model) => {
      if (
        query &&
        !(
          model.id.toLowerCase().includes(query) ||
          model.name.toLowerCase().includes(query) ||
          model.description.toLowerCase().includes(query)
        )
      ) {
        return false
      }
      if (zdrOnly && !model.zeroDataRetentionSupported) return false
      if (teeOnly && !model.tee) return false
      return true
    })
    const offset = (page - 1) * pageSize
    const pageModels = filteredModels.slice(offset, offset + pageSize)
    return {
      handled: true,
      status: 200,
      body: {
        models: pageModels,
        recommendedModelIds: [],
        filterOptions: {
          providers: [{ id: "gm", label: "GM", count: filteredModels.length }],
          inputModalities: [
            { id: "text", label: "Text", count: filteredModels.length },
          ],
          supportedParameters: [
            { id: "tools", label: "Tools", count: filteredModels.length },
          ],
          flags: [
            {
              id: "zero_data_retention",
              label: "Zero data retention",
              count: filteredModels.filter(
                (model) => model.zeroDataRetentionSupported
              ).length,
            },
          ].filter((flag) => flag.count > 0),
        },
        page,
        nextPage: offset + pageSize < filteredModels.length ? page + 1 : 0,
        prevPage: page > 1 ? page - 1 : 0,
        pageSize,
      },
    }
  }

  if (method === "GET" && path === "/api/v5/models/preferences") {
    return {
      handled: true,
      status: 200,
      body: {
        dittoPicks: [
          {
            modelId: "google/gemini-3.1-flash-lite",
            rank: 10,
            label: "Fast default",
            metadata: { reason: "Simulator pick" },
          },
          {
            modelId: "google/gemini-3.1-pro-preview-customtools",
            rank: 15,
            label: "Gemini frontier",
            metadata: { reason: "Simulator pick" },
          },
          {
            modelId: "openai/gpt-5.4-mini",
            rank: 20,
            label: "Balanced",
            metadata: { reason: "Simulator pick" },
          },
          {
            modelId: "openai/gpt-5.5",
            rank: 60,
            label: "Deep work",
            metadata: { reason: "Simulator pick" },
          },
        ],
        starredModelIds: ["google/gemma-3n-e2b-it:free"],
      },
    }
  }

  if (path.split("?")[0] === "/api/v5/models/fusion") {
    if (method === "GET") {
      return {
        handled: true,
        status: 200,
        body: simulatorFusionSelection,
      }
    }

    if (method === "PUT") {
      const selection =
        (options.body as { models?: unknown; enabled?: unknown } | undefined) ??
        {}
      simulatorFusionSelection = {
        models: Array.isArray(selection.models)
          ? selection.models
              .filter((model): model is string => typeof model === "string")
              .slice(0, 5)
          : [],
        enabled:
          typeof selection.enabled === "boolean" ? selection.enabled : false,
      }
      return {
        handled: true,
        status: 200,
        body: simulatorFusionSelection,
      }
    }

    return { handled: true, status: 405 }
  }

  if (
    (method === "PUT" || method === "DELETE") &&
    path.startsWith("/api/v5/models/stars")
  ) {
    const modelId =
      method === "DELETE"
        ? new URLSearchParams(path.split("?")[1] ?? "").get("modelId") || ""
        : ((options.body as { modelId?: string } | undefined)?.modelId ?? "")
    return {
      handled: true,
      status: 200,
      body: { modelId },
    }
  }

  if (method === "GET" && path === "/api/v5/passport/vendors") {
    return {
      handled: true,
      status: 200,
      body: simulatorPassportVendors,
    }
  }

  if (
    method === "GET" &&
    /^\/api\/v5\/passport\/export\/estimate(?:\?|$)/.test(path)
  ) {
    return {
      handled: true,
      status: 200,
      body: {
        memories: 33,
        subjects: 8,
        subject_links: 48,
        approx_bytes: 65536,
      },
    }
  }

  // Group sharing fixture: a company-owned group with one external guest. This
  // keeps Settings -> Groups testable without Firebase or a staging backend.
  if (/^\/api\/v4\/users\/[^/]+\/kg\/sharing-settings/.test(path)) {
    if (method === "PATCH") {
      const body = (options.body ?? {}) as {
        publicSubscriptionsEnabled?: boolean
      }
      simulatorGraphPublic = body.publicSubscriptionsEnabled === true
    }
    return {
      handled: true,
      status: 200,
      body: {
        userId: SIMULATOR_USER_ID,
        publicSubscriptionsEnabled: simulatorGraphPublic,
        title: "Omni Aura graph",
        description: "",
        createdAt: simulatorTimestamp,
        updatedAt: simulatorTimestamp,
      },
    }
  }
  // Friend shares (owner side) live in routes/memory.ts so a share or revoke
  // shows up in the next list read.
  if (/^\/api\/v4\/users\/[^/]+\/kg\/subscribers/.test(path)) {
    // Nobody follows either Space yet in the share-memory demo.
    if (isShareMemoryScenario()) return { handled: true, status: 200, body: [] }
    return {
      handled: true,
      status: 200,
      body: [
        {
          id: 71,
          subscriberUserId: "sim-subscriber",
          subscriberUsername: "atlas",
          subscriberFirstName: "Atlas",
          subscriberLastName: "Tester",
          createdAt: simulatorTimestamp,
          updatedAt: simulatorTimestamp,
        },
      ],
    }
  }
  // Graphs friends shared with Maya. Dismissing one answers 204 like the
  // backend and hides it; subscribing moves it to Subscribed Spaces.
  const dismissMatch = path.match(
    /^\/api\/v4\/users\/[^/]+\/kg\/shared-with-me\/([^/?]+)\/dismiss(?:\?|$)/
  )
  if (dismissMatch && method === "POST") {
    simulatorDismissedSharesToMe.add(
      decodeURIComponent(dismissMatch[1]).replace(/^@/, "").toLowerCase()
    )
    return { handled: true, status: 204 }
  }
  if (
    method === "GET" &&
    /^\/api\/v4\/users\/[^/]+\/kg\/shared-with-me(?:\?|$)/.test(path)
  ) {
    const subscribed = new Set(
      simulatorKGSubscriptions.map((graph) => graph.graphUsername)
    )
    return {
      handled: true,
      status: 200,
      body: simulatorSharesToMe.filter(
        (share) =>
          !simulatorDismissedSharesToMe.has(share.graphUsername) &&
          !subscribed.has(share.graphUsername)
      ),
    }
  }
  if (
    method === "GET" &&
    /^\/api\/v4\/users\/[^/]+\/kg\/subscriptions/.test(path)
  ) {
    return {
      handled: true,
      status: 200,
      body: simulatorKGSubscriptions,
    }
  }
  if (path === "/api/v5/graphs/omniaura/shares") {
    if (method === "GET") {
      return {
        handled: true,
        status: 200,
        body: { shares: simulatorGraphShares },
      }
    }
    if (method === "POST") {
      const body = (options.body ?? {}) as {
        userUid?: string
        userEmail?: string
        userUsername?: string
        role?: string
      }
      const existing = body.userUid
        ? simulatorGraphShares.find((share) => share.subjectId === body.userUid)
        : undefined
      const next = {
        id: existing?.id ?? `sim-guest-share-${simulatorGraphShareCounter++}`,
        subjectType: "user",
        subjectId: body.userUid ?? `sim-guest-${simulatorGraphShareCounter}`,
        role: body.role ?? "viewer",
        subjectEmail: body.userEmail ?? existing?.subjectEmail ?? "",
        subjectUsername: body.userUsername ?? existing?.subjectUsername ?? "",
        subjectName: existing?.subjectName ?? "Simulator guest",
      }
      simulatorGraphShares = [
        ...simulatorGraphShares.filter((share) => share.id !== next.id),
        next,
      ]
      return { handled: true, status: 200, body: next }
    }
  }
  const graphShareDelete = path.match(
    /^\/api\/v5\/graphs\/omniaura\/shares\/([^/?]+)$/
  )
  if (method === "DELETE" && graphShareDelete) {
    simulatorGraphShares = simulatorGraphShares.filter(
      (share) => share.id !== decodeURIComponent(graphShareDelete[1] ?? "")
    )
    return { handled: true, status: 204 }
  }

  // Workflows — enough scheduled rows to exercise the nested Settings scroller
  // and real TanStack reset behavior without a backend.
  if (method === "GET") {
    const automationsMatch = path.match(
      /^\/api\/v2\/users\/([^/]+)\/automations(?:\?(.*))?$/
    )
    if (automationsMatch) {
      const userId = decodeURIComponent(automationsMatch[1])
      const rawKg = automationsMatch[2]
        ? (new URLSearchParams(automationsMatch[2]).get("kg") ?? "").trim()
        : ""
      const kg = rawKg === "main" || rawKg === `main_${userId}` ? "" : rawKg
      return {
        handled: true,
        status: 200,
        body: {
          automations: simulatorAutomationList().filter(
            (automation) => (automation.kgId ?? "") === kg
          ),
        },
      }
    }
  }
  // The starter-workflow catalog, exported from the backend
  // (go run ./cmd/export-workflow-templates in the backend repo) for an
  // account with native Calendar + Sheets connected, so the gallery shows
  // both ready templates and ones that need an app.
  if (
    method === "GET" &&
    /^\/api\/v2\/users\/[^/]+\/workflow-templates(?:\?|$)/.test(path)
  ) {
    return { handled: true, status: 200, body: simulatorWorkflowTemplates }
  }
  if (
    method === "GET" &&
    /^\/api\/v2\/users\/[^/]+\/recipe-actions(?:\?|$)/.test(path)
  ) {
    return {
      handled: true,
      status: 200,
      body: { actions: simulatorPendingRecipeActions() },
    }
  }
  if (
    method === "GET" &&
    /^\/api\/v2\/users\/[^/]+\/automation-tools$/.test(path)
  ) {
    return {
      handled: true,
      status: 200,
      body: {
        tools: [
          ...Array.from({ length: 80 }, (_, index) => ({
            name: `simulator_tool_${String(index + 1).padStart(2, "0")}`,
            label: `Simulator tool ${index + 1}`,
            group: index < 40 ? "built-in" : "settings",
            description: `Deterministic simulator tool ${index + 1} for Code Mode reference stability.`,
            parameters: {
              type: "object",
              properties: {
                query: {
                  type: "string",
                  description: "The input to process.",
                },
              },
              required: ["query"],
            },
            returns: "A deterministic simulator result.",
            requiresApproval: false,
          })),
          // The connected apps a drafted workflow uses. An app taken out with
          // `__dittoSimulator.setDisconnectedApps` has no tools here, which
          // is how the editor knows to say "Connect Slack to use this".
          ...simulatorConnectedAppTools(),
        ],
        defaultModel: "",
        limits: {
          minCronIntervalSeconds: 600,
          maxAutomationsPerUser: 10000,
          maxTimeoutSeconds: 1800,
          maxToolCalls: 200,
          maxTurns: 30,
        },
      },
    }
  }

  // Companies, members, credits, provider-key shares, domain joins and
  // incoming invitations live in routes/workspaceState.ts (served by
  // routes/workspaceCompanyRoutes.ts) so writes show up in every list.
  if (
    method === "GET" &&
    /^\/api\/v5\/companies\/[^/]+\/usage(?:\?|$)/.test(path)
  ) {
    return { handled: true, status: 200, body: { rows: [] } }
  }
  // --- Memory encryption, for any graph ---
  // Matched by PATTERN rather than a literal path: the panel asks about
  // whichever graph is selected, and an unmocked one falls through to a real
  // backend — which is what the simulator-stability harness fails on
  // (ERR_CONNECTION_REFUSED against localhost:4100). Every graph starts
  // unenrolled with no vault, which is every production user today.
  const encryptionMatch = path.match(
    /^\/api\/v5\/graphs\/([^/]+)\/encryption(?:\/(enable|subject-text|embeddings|tier))?$/
  )
  if (encryptionMatch) {
    const kgId = decodeURIComponent(encryptionMatch[1])
    const action = encryptionMatch[2]
    const body = (options.body ?? {}) as {
      passphrase?: string
      walletProof?: { challengeId?: string; signature?: string }
      tier?: string
      acknowledgedAnnLoss?: boolean
    }
    const ok = (): SimulatorResponse => ({
      handled: true,
      status: 200,
      body: simulatorEncryptionBody(kgId),
    })
    const st = simulatorEncryptionState(kgId)

    if (method === "POST" && action === "enable") {
      if (!simulatorVaultConfigured())
        return simulatorEncryptionProblem(
          409,
          "vault_not_configured",
          "Set up your secrets vault first."
        )
      if (body.walletProof) {
        const walletCheck = simulatorVerifyWalletProof(body.walletProof)
        if (!walletCheck.ok) {
          return simulatorEncryptionProblem(
            walletCheck.status,
            walletCheck.code,
            walletCheck.detail
          )
        }
      } else if (!simulatorVaultHasPassphrase()) {
        return simulatorEncryptionProblem(
          409,
          "passphrase_not_configured",
          "This vault uses your Bittensor wallet instead of a passphrase."
        )
      } else if (!simulatorVaultPassphraseMatches(body.passphrase ?? "")) {
        return simulatorEncryptionProblem(
          403,
          "bad_passphrase",
          "That isn't your vault passphrase."
        )
      }
      if (body.tier !== undefined)
        return simulatorEncryptionProblem(
          400,
          "invalid_request",
          "Supply only the vault passphrase."
        )
      const full =
        st.enrolled &&
        st.subjectTextMode === "encrypted" &&
        st.embeddingMode === "encrypted"
      simulatorGraphEncryption.set(kgId, {
        ...st,
        enrolled: true,
        subjectTextMode: "encrypted",
        embeddingMode: "encrypted",
        backfillState:
          full && st.backfillState !== "failed" ? st.backfillState : "pending",
        unencryptedMemories: full
          ? st.unencryptedMemories
          : SIMULATOR_GRAPH_MEMORY_COUNT,
      })
      return ok()
    }

    if (method === "GET" && !action) {
      // Each poll moves a running conversion on, so the panel's headline
      // walks pending → "N remaining" → done.
      advanceSimulatorBackfill(kgId)
      return ok()
    }
    if (method === "POST" && !action) {
      if (body.tier !== undefined && body.tier !== "standard") {
        return simulatorEncryptionProblem(
          400,
          "sealed_tier_unavailable",
          "Sealing a graph is not available."
        )
      }
      // Idempotent, like the backend: enrolling twice keeps the first key.
      if (st.enrolled) return ok()
      if (!simulatorVaultConfigured()) {
        return simulatorEncryptionProblem(
          400,
          "vault_not_configured",
          "Set up your secrets vault before encrypting memories."
        )
      }
      if (body.walletProof) {
        const walletCheck = simulatorVerifyWalletProof(body.walletProof)
        if (!walletCheck.ok) {
          return simulatorEncryptionProblem(
            walletCheck.status,
            walletCheck.code,
            walletCheck.detail
          )
        }
      } else if (!simulatorVaultHasPassphrase()) {
        return simulatorEncryptionProblem(
          409,
          "passphrase_not_configured",
          "This vault uses your Bittensor wallet instead of a passphrase."
        )
      } else if (!simulatorVaultPassphraseMatches(body.passphrase ?? "")) {
        return simulatorEncryptionProblem(
          403,
          "bad_passphrase",
          "That is not your vault passphrase."
        )
      }
      simulatorGraphEncryption.set(kgId, {
        ...st,
        enrolled: true,
        backfillState: "pending",
        unencryptedMemories: SIMULATOR_GRAPH_MEMORY_COUNT,
      })
      return ok()
    }
    if (method === "POST" && action) {
      if (!st.enrolled) {
        return simulatorEncryptionProblem(
          400,
          "invalid_request",
          "Encrypt this graph before changing how it is stored."
        )
      }
      if (action === "subject-text") {
        simulatorGraphEncryption.set(kgId, {
          ...st,
          subjectTextMode: "encrypted",
        })
        return ok()
      }
      if (action === "embeddings") {
        if (!body.acknowledgedAnnLoss) {
          return simulatorEncryptionProblem(
            400,
            "invalid_request",
            "Encrypting embeddings removes approximate search; acknowledge it to proceed."
          )
        }
        simulatorGraphEncryption.set(kgId, {
          ...st,
          embeddingMode: "encrypted",
        })
        return ok()
      }
      // tier: the only accepted move is back to standard.
      if (body.tier === "standard") return ok()
      return simulatorEncryptionProblem(
        400,
        "sealed_tier_unavailable",
        "Sealing a graph is not available."
      )
    }
  }

  if (method === "GET" && path === "/api/v5/agent-transfers/incoming") {
    return { handled: true, status: 200, body: { transfers: [] } }
  }
  if (method === "GET" && path === "/api/v5/mcp/tools") {
    return { handled: true, status: 200, body: { tools: [] } }
  }
  // App Store surfaces. Two approved apps keep the cross-app workspace picker
  // testable without depending on seeded backend data.
  if (method === "GET" && path === "/api/v5/apps") {
    return { handled: true, status: 200, body: { apps: simulatorStoreApps } }
  }
  if (method === "GET" && path === "/api/v5/app-invites") {
    return { handled: true, status: 200, body: { invites: [] } }
  }
  if (method === "GET" && path === "/api/v5/app-grants") {
    return {
      handled: true,
      status: 200,
      body: { grants: [], pending: [], apps: [] },
    }
  }
  if (
    method === "POST" &&
    /^\/api\/v5\/app-grants\/(?:approve|decline|revoke)$/.test(path)
  ) {
    return { handled: true, status: 200, body: { ok: true } }
  }
  if (method === "GET" && path === "/api/v5/cross-app-grants") {
    return {
      handled: true,
      status: 200,
      body: { grants: simulatorCrossAppGrants },
    }
  }
  if (method === "POST" && path === "/api/v5/cross-app-grants") {
    const body = (options.body ?? {}) as {
      granteeAppID?: string
      granterAppID?: string
      scope?: string
    }
    const existing = simulatorCrossAppGrants.find(
      (entry) =>
        entry.status === "active" &&
        entry.granteeAppID === body.granteeAppID &&
        entry.granterAppID === (body.granterAppID ?? "")
    )
    if (existing) {
      return { handled: true, status: 200, body: { grant: existing } }
    }

    const grant = {
      id: ++simulatorCrossAppGrantCounter,
      granteeAppID: body.granteeAppID ?? "",
      granterAppID: body.granterAppID ?? "",
      allowAll: !body.granterAppID,
      scope: body.scope ?? "memories:read:app",
      status: "active",
      grantedAt: simulatorTimestamp,
      revokedAt: null,
    }
    simulatorCrossAppGrants = [grant, ...simulatorCrossAppGrants]
    return { handled: true, status: 200, body: { grant } }
  }
  if (method === "POST" && path === "/api/v5/cross-app-grants/revoke") {
    const body = (options.body ?? {}) as {
      granteeAppID?: string
      granterAppID?: string
    }
    simulatorCrossAppGrants = simulatorCrossAppGrants.map((entry) =>
      entry.status === "active" &&
      entry.granteeAppID === body.granteeAppID &&
      entry.granterAppID === (body.granterAppID ?? "")
        ? { ...entry, status: "revoked", revokedAt: simulatorTimestamp }
        : entry
    )
    return { handled: true, status: 200, body: { ok: true } }
  }
  if (method === "GET" && path === "/api/v5/features") {
    return {
      handled: true,
      status: 200,
      body: { features: resolvedSimulatorFeatures() },
    }
  }
  const groupChatPath = path.split("?")[0] ?? path
  if (
    groupChatPath === "/api/v5/group-chats" ||
    groupChatPath.startsWith("/api/v5/group-chats/")
  ) {
    if (method === "GET" && groupChatPath === "/api/v5/group-chats") {
      const qs = path.includes("?") ? path.slice(path.indexOf("?") + 1) : ""
      const params = new URLSearchParams(qs)
      const parsedLimit = Number.parseInt(params.get("limit") ?? "50", 10)
      const limit =
        Number.isFinite(parsedLimit) && parsedLimit > 0
          ? Math.min(parsedLimit, 100)
          : 50
      const cursor = params.get("cursor") ?? ""
      let start = 0
      if (cursor) {
        const idx = simulatorGroupChats.findIndex((gc) => gc.id === cursor)
        start = idx >= 0 ? idx + 1 : simulatorGroupChats.length
      }
      const slice = simulatorGroupChats.slice(start, start + limit)
      const hasMore = start + limit < simulatorGroupChats.length
      const nextCursor = hasMore ? (slice[slice.length - 1]?.id ?? "") : ""
      return {
        handled: true,
        status: 200,
        body: { items: slice, nextCursor },
      }
    }
    if (method === "POST" && groupChatPath === "/api/v5/group-chats") {
      const body = (options.body ?? {}) as {
        title?: string
        spaceKgId?: string
        kgId?: string
        agents?: Array<{ agent?: string; spaceKgId?: string }>
        humans?: Array<{
          ref?: string
          uid?: string
          email?: string
          username?: string
        }>
        leadAgent?: string
        openingMessage?: string
        clientRequestId?: string
        turnPolicy?: {
          mode?: "addressed_or_lead" | "lead_only" | "all_on_human"
          maxAgentHops?: number
          maxRepliesPerTurn?: number
          allowAgentToAgent?: boolean
        }
      }
      const requestId = (body.clientRequestId ?? "").trim()
      const firstCreate = requestId
        ? simulatorGroupChatRequests.get(requestId)
        : undefined
      const retried = firstCreate
        ? simulatorGroupChats.find((gc) => gc.id === firstCreate.chatId)
        : undefined
      if (firstCreate && retried) {
        // Same answer as the first attempt: no second chat, no second opener.
        return {
          handled: true,
          status: 201,
          body: {
            groupChat: retried,
            openingMessage:
              simulatorGroupMessages
                .get(retried.id)
                ?.find((m) => m.id === firstCreate.openingMessageId) ?? null,
          },
        }
      }
      const resolvedSpaceKgId = (body.spaceKgId ?? body.kgId ?? "").trim()
      const now = new Date().toISOString()
      const id = `group:sim-${++simulatorGroupChatCounter}`
      const participants: SimulatorGroupChatParticipant[] = [
        {
          id: `${id}:human:${SIMULATOR_USER_ID}`,
          participantType: "human",
          participantId: SIMULATOR_USER_ID,
          agentUserId: "",
          agentKgId: "",
          role: "creator",
          name: `${simulatorUser.firstName} ${simulatorUser.lastName}`,
          username: simulatorUser.username,
          email: SIMULATOR_EMAIL,
          addedByUid: SIMULATOR_USER_ID,
          createdAt: now,
        },
      ]
      for (const h of body.humans ?? []) {
        const ref = (h.ref ?? h.uid ?? h.email ?? h.username ?? "").trim()
        if (!ref) continue
        // The creator is already a participant, whichever handle names them.
        if (
          [ref, h.uid, h.email, h.username].some(
            (r) => r && isSimulatorCreatorRef(r)
          )
        )
          continue
        const clean = ref.replace(/^@/, "")
        const participantId = h.uid?.trim() || `sim-user-${clean}`
        if (
          participants.some(
            (p) =>
              p.participantType === "human" && p.participantId === participantId
          )
        )
          continue
        participants.push({
          id: `${id}:human:${clean}`,
          participantType: "human",
          participantId,
          agentUserId: "",
          agentKgId: "",
          role: "member",
          name: clean,
          username: clean,
          email: "",
          addedByUid: SIMULATOR_USER_ID,
          createdAt: now,
        })
      }
      const agentIds = (body.agents ?? [])
        .map((a) => (a.agent ?? "").trim())
        .filter(Boolean)
      // The requested lead when it is one of the agents, else the first agent.
      const requestedLead = (body.leadAgent ?? "").trim()
      const leadId = agentIds.includes(requestedLead)
        ? requestedLead
        : agentIds[0]
      ;(body.agents ?? []).forEach((a) => {
        const agentId = (a.agent ?? "").trim()
        if (!agentId) return
        if (
          participants.some(
            (p) => p.participantType === "agent" && p.participantId === agentId
          )
        )
          return
        participants.push({
          id: `${id}:agent:${agentId}`,
          participantType: "agent",
          participantId: agentId,
          agentUserId: SIMULATOR_USER_ID,
          agentKgId: (a.spaceKgId ?? "").trim() || resolvedSpaceKgId,
          role: agentId === leadId ? "lead" : "member",
          name: agentId,
          username: "",
          email: "",
          addedByUid: SIMULATOR_USER_ID,
          createdAt: now,
        })
      })
      const messages: SimulatorGroupChatMessage[] = []
      let openingMessage: SimulatorGroupChatMessage | null = null
      if (body.openingMessage?.trim()) {
        const msgId = `sim-gm-${++simulatorGroupMessageCounter}`
        openingMessage = {
          id: msgId,
          threadId: id,
          threadUserId: SIMULATOR_USER_ID,
          authorType: "human",
          authorUid: SIMULATOR_USER_ID,
          authorAgentId: "",
          authorAgentKgId: "",
          authorName: `${simulatorUser.firstName} ${simulatorUser.lastName}`,
          authorUsername: simulatorUser.username,
          content: body.openingMessage.trim(),
          replyToMessageId: "",
          turnRootMessageId: msgId,
          hop: 0,
          mentionedAgentIds: [],
          status: "sent",
          clientMessageId: "",
          createdAt: now,
        }
        messages.push(openingMessage)
      }
      const groupChat: SimulatorGroupChatSummary = {
        id,
        threadUserId: SIMULATOR_USER_ID,
        title: (body.title ?? "").trim() || "Group chat",
        status: "active",
        kgId: resolvedSpaceKgId,
        creatorUid: SIMULATOR_USER_ID,
        canManageParticipants: true,
        turnPolicy: {
          mode: body.turnPolicy?.mode ?? "addressed_or_lead",
          maxAgentHops: body.turnPolicy?.maxAgentHops ?? 2,
          maxRepliesPerTurn: body.turnPolicy?.maxRepliesPerTurn ?? 4,
          allowAgentToAgent: body.turnPolicy?.allowAgentToAgent ?? true,
        },
        participants,
        lastMessage: openingMessage,
        createdAt: now,
        updatedAt: now,
      }
      simulatorGroupChats.unshift(groupChat)
      simulatorGroupMessages.set(id, messages)
      if (requestId) {
        simulatorGroupChatRequests.set(requestId, {
          chatId: id,
          openingMessageId: openingMessage?.id ?? "",
        })
      }
      return {
        handled: true,
        status: 201,
        body: { groupChat, openingMessage },
      }
    }

    const segments = groupChatPath
      .slice("/api/v5/group-chats/".length)
      .split("/")
    const threadId = decodeURIComponent(segments[0] ?? "")
    const chat = simulatorGroupChats.find((gc) => gc.id === threadId)
    if (!chat) {
      return {
        handled: true,
        status: 404,
        body: { error: "Group chat not found." },
      }
    }
    if (segments.length === 1 && method === "GET") {
      return { handled: true, status: 200, body: chat }
    }
    if (segments.length === 2 && segments[1] === "messages") {
      const list = simulatorGroupMessages.get(threadId) ?? []
      if (method === "GET") {
        return { handled: true, status: 200, body: { items: list } }
      }
      if (method === "POST") {
        const body = (options.body ?? {}) as {
          content?: string
          mentionedAgentIds?: string[]
          clientMessageId?: string
        }
        const content = (body.content ?? "").trim()
        if (!content) {
          return {
            handled: true,
            status: 400,
            body: { error: "Message content is required." },
          }
        }
        const clientMessageId = (body.clientMessageId ?? "").trim()
        const duplicate = clientMessageId
          ? list.find(
              (m) =>
                m.authorType === "human" &&
                m.authorUid === SIMULATOR_USER_ID &&
                m.clientMessageId === clientMessageId
            )
          : undefined
        if (duplicate) {
          // A retry of a message that already landed: the backend answers 200
          // with the stored message and does not run the turn again.
          return { handled: true, status: 200, body: { message: duplicate } }
        }
        const now = new Date().toISOString()
        const msgId = `sim-gm-${++simulatorGroupMessageCounter}`
        const humanMsg: SimulatorGroupChatMessage = {
          id: msgId,
          threadId,
          threadUserId: chat.threadUserId,
          authorType: "human",
          authorUid: SIMULATOR_USER_ID,
          authorAgentId: "",
          authorAgentKgId: "",
          authorName: `${simulatorUser.firstName} ${simulatorUser.lastName}`,
          authorUsername: simulatorUser.username,
          content,
          replyToMessageId: "",
          turnRootMessageId: msgId,
          hop: 0,
          mentionedAgentIds: body.mentionedAgentIds ?? [],
          status: "sent",
          clientMessageId,
          createdAt: now,
        }
        list.push(humanMsg)
        const agents = chat.participants.filter(
          (p) => p.participantType === "agent"
        )
        const responder =
          agents.find((a) =>
            (body.mentionedAgentIds ?? []).includes(a.participantId)
          ) ??
          agents.find((a) => a.role === "lead") ??
          agents[0]
        if (responder) {
          const replyId = `sim-gm-${++simulatorGroupMessageCounter}`
          const replyMsg: SimulatorGroupChatMessage = {
            id: replyId,
            threadId,
            threadUserId: chat.threadUserId,
            authorType: "agent",
            authorUid: "",
            authorAgentId: responder.participantId,
            authorAgentKgId: responder.agentKgId,
            authorName: responder.name,
            authorUsername: "",
            content: `[Simulator ${responder.name}] Got it: "${content}"`,
            replyToMessageId: msgId,
            turnRootMessageId: msgId,
            hop: 1,
            mentionedAgentIds: [],
            status: "sent",
            clientMessageId: "",
            createdAt: new Date().toISOString(),
          }
          list.push(replyMsg)
          chat.lastMessage = replyMsg
        } else {
          chat.lastMessage = humanMsg
        }
        chat.updatedAt = new Date().toISOString()
        simulatorGroupMessages.set(threadId, list)
        return { handled: true, status: 201, body: { message: humanMsg } }
      }
    }
    if (
      segments.length === 2 &&
      segments[1] === "participants" &&
      method === "POST"
    ) {
      const body = (options.body ?? {}) as {
        participantType?: "human" | "agent"
        human?: string
        uid?: string
        email?: string
        username?: string
        agent?: string
        spaceKgId?: string
        role?: string
      }
      const now = new Date().toISOString()
      const humanIdent = (
        body.human ??
        body.uid ??
        body.email ??
        body.username ??
        ""
      ).trim()
      if (
        body.participantType !== "agent" &&
        (body.participantType === "human" || !body.agent) &&
        humanIdent
      ) {
        const clean = humanIdent.replace(/^@/, "")
        const participantId = body.uid?.trim() || `sim-user-${clean}`
        if (
          !chat.participants.some(
            (p) =>
              p.participantType === "human" && p.participantId === participantId
          )
        ) {
          chat.participants.push({
            id: `${threadId}:human:${clean}`,
            participantType: "human",
            participantId,
            agentUserId: "",
            agentKgId: "",
            role: "member",
            name: clean,
            username: clean,
            email: "",
            addedByUid: SIMULATOR_USER_ID,
            createdAt: now,
          })
        }
      } else if (body.agent?.trim()) {
        const agentId = body.agent.trim()
        if (
          !chat.participants.some(
            (p) => p.participantType === "agent" && p.participantId === agentId
          )
        ) {
          chat.participants.push({
            id: `${threadId}:agent:${agentId}`,
            participantType: "agent",
            participantId: agentId,
            agentUserId: SIMULATOR_USER_ID,
            agentKgId: body.spaceKgId ?? chat.kgId,
            role: body.role || "member",
            name: agentId,
            username: "",
            email: "",
            addedByUid: SIMULATOR_USER_ID,
            createdAt: now,
          })
        }
      } else {
        return {
          handled: true,
          status: 400,
          body: { error: "Participant identifier is required." },
        }
      }
      chat.updatedAt = now
      return { handled: true, status: 200, body: chat }
    }
    if (
      segments.length === 4 &&
      segments[1] === "participants" &&
      method === "DELETE"
    ) {
      const pType = decodeURIComponent(segments[2] ?? "")
      const pId = decodeURIComponent(segments[3] ?? "")
      chat.participants = chat.participants.filter(
        (p) => !(p.participantType === pType && p.participantId === pId)
      )
      chat.updatedAt = new Date().toISOString()
      return { handled: true, status: 200, body: chat }
    }
    return {
      handled: true,
      status: 404,
      body: { error: "Group chat route not found." },
    }
  }
  // Sign in with Bittensor (DITTO-2803). The simulator is always signed in
  // and has no wallet extension, so wallet sign-in reads as off and the
  // Settings card (behind its flag) lists no coldkeys.
  if (method === "GET" && path === "/api/v5/auth/bittensor/status") {
    return {
      handled: true,
      status: 200,
      body: { enabled: false, instantStart: false, mobileEnabled: false },
    }
  }
  if (method === "GET" && path === "/api/v5/auth/bittensor/identities") {
    const custom =
      typeof window !== "undefined"
        ? (
            window as unknown as {
              __dittoSimBittensorIdentities?: unknown[]
            }
          ).__dittoSimBittensorIdentities
        : undefined
    return {
      handled: true,
      status: 200,
      body: { identities: Array.isArray(custom) ? custom : [] },
    }
  }
  if (method === "POST" && path === "/api/v5/auth/bittensor/challenge") {
    const body = (options.body ?? {}) as {
      address?: string
      cryptoType?: "sr25519" | "ed25519"
      purpose?: string
    }
    const address = typeof body.address === "string" ? body.address : ""
    const cryptoType = body.cryptoType === "ed25519" ? "ed25519" : "sr25519"
    const purpose = typeof body.purpose === "string" ? body.purpose : "sign-in"
    return {
      handled: true,
      status: 200,
      body: createSimulatorWalletChallenge({ address, cryptoType, purpose }),
    }
  }
  // "Talk to this agent" (/talk/@username/<address>): one published agent
  // with a short conversation. A send is answered a few seconds later, so the
  // answering state and the poll that ends it are both visible.
  {
    const peerMatch = path.match(
      /^\/api\/v5\/peer\/agents\/([^/?]+)\/([^/?]+)(\/messages)?(?:\?|$)/
    )
    if (peerMatch) {
      const username = decodeURIComponent(peerMatch[1])
      const address = decodeURIComponent(peerMatch[2])
      const party = simulatorPeerTalkParties(username, address)
      if (method === "GET" && !peerMatch[3]) {
        return {
          handled: true,
          status: 200,
          body: {
            agent: {
              handle: party.agent.handle,
              username,
              address,
              name: party.agent.name,
              description:
                "Plans weekend trips around the weather, trains and your budget.",
              own: false,
              price: {
                fee_credits: 0,
                fee_usd: "",
                fee_label: "Free",
                via: "public",
              },
              turn_deposit: {
                fee_credits: 50_000_000,
                fee_usd: "0.05",
                fee_label: "50,000,000 credits (≈ $0.05)",
              },
              shared_note: "Only public travel plans and saved itineraries.",
            },
          },
        }
      }
      if (method === "GET" && peerMatch[3]) {
        return {
          handled: true,
          status: 200,
          body: { messages: simulatorPeerTalkMessages(party) },
        }
      }
      if (method === "POST" && peerMatch[3]) {
        const body = (options.body ?? {}) as { body?: string }
        const sent = simulatorPeerTalkSend(party, body.body ?? "")
        return { handled: true, status: 200, body: { message: sent } }
      }
    }
  }

  // Settings → Referrals, the Billing tab's invite note, the post-sign-in claim
  // and the public code lookup.
  if (method === "GET" && path === "/api/v5/referrals/me") {
    return { handled: true, status: 200, body: simulatorReferralsMe() }
  }
  if (method === "POST" && path === "/api/v5/referrals/claim") {
    return { handled: true, status: 200, body: simulatorReferralClaim() }
  }
  {
    const codeMatch = path.match(/^\/api\/v5\/referrals\/codes\/([^/?]+)/)
    if (method === "GET" && codeMatch) {
      return {
        handled: true,
        status: 200,
        body: simulatorReferralCodeInfo(decodeURIComponent(codeMatch[1])),
      }
    }
  }

  // The per-user tool catalog, reached from the Slack workspace settings inside
  // Settings → Apps (and from Workflows). Unmocked it falls through to
  // the network and the tool matrix spins forever.
  if (
    method === "GET" &&
    /\/api\/v2\/users\/[^/]+\/automation-tools(?:\?|$)/.test(path)
  ) {
    return {
      handled: true,
      status: 200,
      body: {
        tools: [
          {
            name: "search_memories",
            label: "Search memories",
            group: "Memory",
            description: "Search the user's memory graph.",
            requiresApproval: false,
          },
          {
            name: "save_memory",
            label: "Save memory",
            group: "Memory",
            description: "Write a memory to the graph.",
            requiresApproval: false,
          },
          {
            name: "send_email",
            label: "Send email",
            group: "Google",
            description: "Send mail as the connected Google account.",
            requiresApproval: true,
          },
        ],
        defaultModel: "openai/gpt-5.6-luna",
      },
    }
  }

  // --- Chat connectors (Settings → Apps) ---
  // Without these the Apps tab falls through to a real backend from
  // inside the simulator, so its list, per-app sheet, and row-level Sync have
  // no harness coverage.
  if (method === "GET" && /\/api\/v5\/users\/[^/]+\/connectors$/.test(path)) {
    return {
      handled: true,
      status: 200,
      body: { connectors: simulatorConnectorCatalog },
    }
  }
  if (method === "GET" && /\/api\/v5\/users\/[^/]+\/connections$/.test(path)) {
    return {
      handled: true,
      status: 200,
      body: { connections: simulatorConnections },
    }
  }
  // Sender avatars (#2760). The simulator's connector sessions have no cached
  // peer photo, so every thread route answers 404 and the caller renders the
  // initials fallback. Without this route the fetch falls through to the
  // real network and every connector-chat scenario logs page errors.
  if (
    method === "GET" &&
    /\/api\/v5\/users\/[^/]+\/connectors\/telegram\/avatars\/[^/?]+$/.test(path)
  ) {
    return { handled: true, status: 404, body: { error: "not found" } }
  }
  if (
    method === "POST" &&
    typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).has("whatsappQA") &&
    /\/api\/v5\/users\/[^/]+\/connector-threads\/[^/]+\/backfill-whatsapp$/.test(
      path
    )
  ) {
    return { handled: true, status: 200, body: { imported: 0 } }
  }
  const connectorConnectMatch = path.match(
    /\/api\/v5\/users\/[^/]+\/connectors\/([^/?]+)\/connect$/
  )
  if (method === "POST" && connectorConnectMatch) {
    const provider = decodeURIComponent(connectorConnectMatch[1])
    const catalogEntry = simulatorConnectorCatalog.find(
      (entry) => entry.id === provider
    )
    const creds = (options.body ?? {}) as Record<string, string>
    if (provider === "groupme" && catalogEntry?.authKind === "account") {
      if (!creds.nativeConnectionID) {
        return {
          handled: true,
          status: 200,
          body: {
            challenge: {
              field: "nativeConnectionID",
              kind: "select",
              prompt:
                "Choose the GroupMe account whose group messages you want to import into your Ditto memories.",
              state: "groupme-synthetic-state",
              options: [
                {
                  id: "groupme-native-synthetic",
                  label: "Synthetic personal GroupMe account",
                },
              ],
              multiSelect: false,
            },
          },
        }
      }
      if (creds.nativeConnectionID !== "groupme-native-synthetic")
        return {
          handled: true,
          status: 403,
          body: { error: "Choose your existing GroupMe account." },
        }
    }
    // Telegram's two-round login: phone first, then the code challenge.
    if (catalogEntry?.authKind === "phone" && !creds._state) {
      return {
        handled: true,
        status: 200,
        body: {
          challenge: {
            field: "code",
            kind: "code",
            prompt: "Enter the login code Telegram just sent you",
            state: "simulator-challenge-state",
          },
        },
      }
    }
    if (
      provider === "googlemessages" &&
      !creds._state &&
      (creds.method === "google" || Boolean(creds.cookies))
    ) {
      return {
        handled: true,
        status: 200,
        body: {
          challenge: {
            field: "poll",
            kind: "emoji",
            prompt: "🐱",
            state: "simulator-google-messages-pairing-state",
          },
        },
      }
    }
    if (catalogEntry?.authKind === "qr" && !creds._state) {
      const googleMessages = provider === "googlemessages"
      return {
        handled: true,
        status: 200,
        body: {
          challenge: {
            field: "poll",
            kind: "qr",
            prompt: googleMessages
              ? "DITTO-SIMULATOR-GOOGLE-MESSAGES-PAIRING"
              : "DITTO-SIMULATOR-WHATSAPP-PAIRING",
            state: googleMessages
              ? "simulator-google-messages-pairing-state"
              : "simulator-whatsapp-pairing-state",
          },
        },
      }
    }
    if (catalogEntry?.authKind === "cookies" && !creds._state) {
      return {
        handled: true,
        status: 200,
        body: {
          challenge: {
            field: "poll",
            kind: "emoji",
            prompt: "🐢",
            state: "simulator-google-messages-pairing-state",
          },
        },
      }
    }
    // Like the backend, a reconnect reuses the existing row and keeps the
    // history it already imported, along with the account it names.
    const previous = simulatorConnections.find(
      (entry) => entry.provider === provider
    )
    const connection: SimulatorConnection = {
      id: `sim-connection-${provider}`,
      provider,
      name: previous?.name ?? provider,
      displayName: catalogEntry?.name ?? provider,
      status: "active",
      graphId: `app_${provider}_simulator`,
      agentId: `sim-agent-${provider}`,
      messageCount: previous?.messageCount ?? 0,
      lastSyncedAt: simulatorTimestamp,
      lastError: "",
      logoKey: catalogEntry?.logoKey ?? provider,
      capabilities: { canSend: true, sendHint: "", sendMode: "user" },
    }
    simulatorConnections = [
      ...simulatorConnections.filter((entry) => entry.provider !== provider),
      connection,
    ]
    recordSimulatorConnection("other", provider)
    return { handled: true, status: 200, body: { connection } }
  }
  const connectionSyncMatch = path.match(
    /\/api\/v5\/users\/[^/]+\/connections\/([^/?]+)\/sync$/
  )
  if (method === "POST" && connectionSyncMatch) {
    const id = decodeURIComponent(connectionSyncMatch[1])
    const existing = simulatorConnections.find((entry) => entry.id === id)
    if (!existing) return { handled: true, status: 404, body: {} }
    const synced = 12
    const connection: SimulatorConnection = {
      ...existing,
      status: "active",
      lastError: "",
      messageCount: existing.messageCount + synced,
      // Wall-clock so the connector-chat auto-sync staleness check (~2 min)
      // sees a genuinely fresh sync, not the simulator's frozen 2026-04-30.
      lastSyncedAt: new Date().toISOString(),
    }
    simulatorConnections = simulatorConnections.map((entry) =>
      entry.id === id ? connection : entry
    )
    return { handled: true, status: 200, body: { synced, connection } }
  }
  const historyImportMatch = path.match(
    /\/api\/v5\/users\/[^/]+\/connections\/([^/?]+)\/backfill$/
  )
  if (method === "POST" && historyImportMatch) {
    const id = decodeURIComponent(historyImportMatch[1])
    const existing = simulatorConnections.find((entry) => entry.id === id)
    if (!existing) return { handled: true, status: 404, body: {} }
    const connection: SimulatorConnection = { ...existing, isCatchingUp: true }
    simulatorConnections = simulatorConnections.map((entry) =>
      entry.id === id ? connection : entry
    )
    // Finishes on its own so the finished state can be exercised too.
    setTimeout(() => {
      simulatorConnections = simulatorConnections.map((entry) =>
        entry.id === id ? { ...entry, isCatchingUp: false } : entry
      )
    }, 15_000)
    const started = !existing.isCatchingUp
    return { handled: true, status: 200, body: { started, connection } }
  }
  // --- Connector-thread per-message rows (native 1:1 connector chat) ---
  if (
    method === "GET" &&
    /\/api\/v5\/users\/[^/]+\/connector-thread-read-states(?:\?|$)/.test(path)
  ) {
    return {
      handled: true,
      status: 200,
      body: {
        threads: [...simulatorConnectorUnread].map(
          ([sessionId, unreadCount]) => ({
            sessionId,
            provider: sessionId.split(":")[1]?.split("-")[0] ?? "",
            unreadCount,
          })
        ),
      },
    }
  }
  const connectorThreadReadMatch = path.match(
    /\/api\/v5\/users\/[^/]+\/connector-threads\/([^/?]+)\/read$/
  )
  if (method === "POST" && connectorThreadReadMatch) {
    const sessionId = decodeURIComponent(connectorThreadReadMatch[1])
    simulatorConnectorUnread.set(sessionId, 0)
    return {
      handled: true,
      status: 200,
      body: {
        sessionId,
        provider: sessionId.split(":")[1]?.split("-")[0] ?? "",
        unreadCount: 0,
        nativeSupported: ["telegram", "slack", "whatsapp"].includes(
          sessionId.split(":")[1]?.split("-")[0] ?? ""
        ),
        providerSynced: true,
      },
    }
  }
  const notificationChannelMatch = path.match(
    /\/api\/v5\/users\/[^/]+\/connector-threads\/([^/?]+)\/notification-channel$/
  )
  if (method === "PUT" && notificationChannelMatch) {
    const sessionId = decodeURIComponent(notificationChannelMatch[1])
    const body = (
      typeof options.body === "string" ? JSON.parse(options.body) : options.body
    ) as { enabled?: unknown }
    const enabled = body?.enabled === true
    return setSimulatorNotificationChannel(sessionId, enabled)
      ? {
          handled: true,
          status: 200,
          body: { sessionId, notificationChannel: enabled },
          delayMs: 250,
        }
      : {
          handled: true,
          status: 404,
          body: { error: "Connected chat not found" },
        }
  }
  const connectorMemorySavingMatch = path.match(
    /\/api\/v5\/users\/[^/]+\/connector-threads\/([^/?]+)\/memory-saving$/
  )
  if (method === "PUT" && connectorMemorySavingMatch) {
    const sessionId = decodeURIComponent(connectorMemorySavingMatch[1])
    let body: { enabled?: unknown } = {}
    try {
      const rawBody: unknown =
        typeof options.body === "string"
          ? JSON.parse(options.body)
          : options.body
      if (rawBody !== null && typeof rawBody === "object") {
        body = rawBody as { enabled?: unknown }
      }
    } catch {
      // Leave the body empty so invalid JSON follows the 400 path below.
    }
    if (typeof body.enabled !== "boolean") {
      return {
        handled: true,
        status: 400,
        body: { error: "enabled must be a boolean" },
      }
    }
    const saved = setSimulatorSessionMemorySaving(sessionId, body.enabled)
    if (!saved) {
      return {
        handled: true,
        status: 404,
        body: { error: "Connected chat not found" },
      }
    }
    if (saved.mutedConflict) {
      return {
        handled: true,
        status: 409,
        body: { error: "Unmute this thread before enabling memory saving" },
      }
    }
    return {
      handled: true,
      status: 200,
      body: {
        sessionId,
        memorySaving: saved.memorySaving,
        catchUpQueued: saved.catchUpQueued,
      },
      delayMs: 250,
    }
  }
  if (
    method === "DELETE" &&
    /\/api\/v5\/users\/[^/]+\/search-history(?:\?|$)/.test(path)
  ) {
    return { handled: true, status: 200, body: { deleted: 0 } }
  }
  const mutedThreadsAuditMatch = path.match(
    /\/api\/v5\/users\/[^/]+\/muted-threads\/audit(?:\?|$)/
  )
  if (method === "GET" && mutedThreadsAuditMatch) {
    const query = new URLSearchParams(path.split("?")[1] ?? "")
    const entries = listSimulatorThreadMuteAudit({
      sessionId: query.get("session_id") ?? undefined,
      limit: Number(query.get("limit") ?? "50") || 50,
    })
    return {
      handled: true,
      status: 200,
      body: { entries },
    }
  }
  const mutedThreadsDeleteMatch = path.match(
    /\/api\/v5\/users\/[^/]+\/muted-threads\/([^/?]+)(?:\?|$)/
  )
  if (method === "DELETE" && mutedThreadsDeleteMatch) {
    const sessionId = decodeURIComponent(mutedThreadsDeleteMatch[1])
    const query = new URLSearchParams(path.split("?")[1] ?? "")
    const result = unmuteSimulatorThread(
      sessionId,
      query.get("reason") ?? undefined
    )
    if (!result) {
      return {
        handled: true,
        status: 404,
        body: { error: "Muted thread not found" },
      }
    }
    return {
      handled: true,
      status: 200,
      body: result,
    }
  }
  const mutedThreadsListMatch = path.match(
    /\/api\/v5\/users\/[^/]+\/muted-threads(?:\?|$)/
  )
  if (mutedThreadsListMatch && method === "GET") {
    const query = new URLSearchParams(path.split("?")[1] ?? "")
    const mutedThreads = listSimulatorMutedThreads({
      source: query.get("source") ?? undefined,
      includeExpired: query.get("include_expired") === "true",
    })
    return {
      handled: true,
      status: 200,
      body: { mutedThreads },
    }
  }
  if (mutedThreadsListMatch && method === "POST") {
    let body: Record<string, unknown> = {}
    try {
      const rawBody: unknown =
        typeof options.body === "string"
          ? JSON.parse(options.body)
          : options.body
      if (rawBody !== null && typeof rawBody === "object") {
        body = rawBody as Record<string, unknown>
      }
    } catch {
      // handled below
    }
    const result = muteSimulatorThread({
      sessionId:
        typeof body.sessionId === "string" ? body.sessionId : undefined,
      source: typeof body.source === "string" ? body.source : undefined,
      sourceThreadId:
        typeof body.sourceThreadId === "string"
          ? body.sourceThreadId
          : undefined,
      scope: body.scope === "until_time" ? "until_time" : "until_revoked",
      mutedUntil:
        typeof body.mutedUntil === "string" ? body.mutedUntil : undefined,
      durationMinutes:
        typeof body.durationMinutes === "number"
          ? body.durationMinutes
          : undefined,
      label: typeof body.label === "string" ? body.label : undefined,
      reason: typeof body.reason === "string" ? body.reason : undefined,
    })
    if (!result) {
      return {
        handled: true,
        status: 400,
        body: { error: "invalid mute scope or expiry" },
      }
    }
    return {
      handled: true,
      status: 200,
      body: result,
    }
  }
  // --- Per-message operations: react, edit, delete, and the mention roster ---
  const connectorReactionOptionsMatch = path.match(
    /\/api\/v5\/users\/[^/]+\/connector-threads\/([^/?]+)\/reaction-options(?:\?|$)/
  )
  if (method === "GET" && connectorReactionOptionsMatch) {
    return {
      handled: true,
      status: 200,
      body: {
        reactions: [
          { emoji: "👍", title: "Thumbs up" },
          { emoji: "❤️", title: "Red heart" },
          { emoji: "🔥", title: "Fire" },
          { emoji: "🎉", title: "Party popper" },
          { emoji: "😂", title: "Face with tears of joy" },
          { emoji: "😮", title: "Surprised" },
          { emoji: "😢", title: "Crying face" },
          { emoji: "🙏", title: "Folded hands" },
          { emoji: "🤝", title: "Handshake" },
        ],
        customAllowed: false,
      },
    }
  }

  const connectorReactionMatch = path.match(
    /\/api\/v5\/users\/[^/]+\/connector-threads\/([^/?]+)\/messages\/([^/?]+)\/reactions(?:\?|$)/
  )
  if (method === "POST" && connectorReactionMatch) {
    const sessionId = decodeURIComponent(connectorReactionMatch[1])
    const messageId = decodeURIComponent(connectorReactionMatch[2])
    const body = (options.body ?? {}) as { emoji?: string }
    // Deliberately model Telegram's observed ordering: the provider mutation
    // commits, but the HTTP projection can lag behind the later socket/refetch.
    // Browser parity must prove that this stale response never flickers the
    // optimistic pill away (or back on during a removal).
    const staleMessage = listSimulatorConnectorMessages(
      sessionId,
      new URLSearchParams({ limit: "50" })
    ).messages.find((candidate) => candidate.messageId === messageId)
    const message = reactToSimulatorConnectorMessage(
      sessionId,
      messageId,
      (body.emoji ?? "").trim()
    )
    if (!message) {
      return {
        handled: true,
        status: 404,
        body: { error: "Message not found" },
      }
    }
    return {
      handled: true,
      status: 200,
      body: { message: staleMessage ?? message },
      delayMs: 300,
    }
  }

  const connectorMessageMatch = path.match(
    /\/api\/v5\/users\/[^/]+\/connector-threads\/([^/?]+)\/messages\/([^/?]+)(?:\?|$)/
  )
  if (method === "PATCH" && connectorMessageMatch) {
    const sessionId = decodeURIComponent(connectorMessageMatch[1])
    const messageId = decodeURIComponent(connectorMessageMatch[2])
    const body = (options.body ?? {}) as { text?: string }
    const text = (body.text ?? "").trim()
    if (!text) {
      return {
        handled: true,
        status: 422,
        body: { error: "Message is empty" },
      }
    }
    const message = editSimulatorConnectorMessage(sessionId, messageId, text)
    if (!message) {
      return {
        handled: true,
        status: 422,
        body: { error: "You can only edit your own messages" },
      }
    }
    return { handled: true, status: 200, body: { message } }
  }
  if (method === "DELETE" && connectorMessageMatch) {
    const sessionId = decodeURIComponent(connectorMessageMatch[1])
    const messageId = decodeURIComponent(connectorMessageMatch[2])
    deleteSimulatorConnectorMessage(sessionId, messageId)
    return { handled: true, status: 200, body: { ok: true } }
  }

  const connectorTypingMatch = path.match(
    /\/api\/v5\/users\/[^/]+\/connector-threads\/([^/?]+)\/typing(?:\?|$)/
  )
  if (method === "POST" && connectorTypingMatch) {
    const sessionId = decodeURIComponent(connectorTypingMatch[1])
    const body = (options.body ?? {}) as { action?: string }
    recordSimulatorTypingPing(sessionId, body.action ?? "typing")
    // The real route answers 204 and the client never reads it; the simulator
    // only has to not 404 so the composer's fire-and-forget ping is realistic.
    return { handled: true, status: 204, body: undefined }
  }

  const connectorParticipantsMatch = path.match(
    /\/api\/v5\/users\/[^/]+\/connector-threads\/([^/?]+)\/participants(?:\?|$)/
  )
  if (method === "GET" && connectorParticipantsMatch) {
    const sessionId = decodeURIComponent(connectorParticipantsMatch[1])
    return {
      handled: true,
      status: 200,
      body: { participants: simulatorConnectorParticipants(sessionId) },
    }
  }

  const groupMePageMatch = path.match(
    /\/connector-threads\/([^/?]+)\/groupme-page$/
  )
  if (method === "POST" && groupMePageMatch) {
    const body = (options.body ?? {}) as {
      beforeId?: string
      refresh?: boolean
    }
    return {
      handled: true,
      status: 200,
      body: loadSimulatorGroupMePage(
        decodeURIComponent(groupMePageMatch[1]),
        body.beforeId ?? "",
        body.refresh ?? false
      ),
    }
  }
  const connectorSendOriginsMatch = path.match(
    /\/api\/v5\/users\/[^/]+\/connector-threads\/([^/?]+)\/send-origins(?:\?|$)/
  )
  if (method === "GET" && connectorSendOriginsMatch) {
    return {
      handled: true,
      status: 200,
      body: listSimulatorConnectorSendOrigins(
        decodeURIComponent(connectorSendOriginsMatch[1])
      ),
    }
  }
  // A drafted reply to the newest message. Theo's asks for something only the
  // person can decide; other chats answer without a draft.
  const draftReplyMatch = path.match(
    /\/api\/v5\/users\/[^/]+\/connector-threads\/([^/?]+)\/draft-reply$/
  )
  if (method === "POST" && draftReplyMatch) {
    const sessionId = decodeURIComponent(draftReplyMatch[1])
    const drafts: Record<string, { draft: string; needsDecision?: boolean }> = {
      "external:whatsapp-away-1": { draft: "Yes, 10 works. See you then." },
      "external:telegram-away-2": {
        // Long enough to wrap to many lines, so the box has to grow for it.
        draft:
          "Still deciding, I'll tell you by tonight. It is between the lake house and the hotel by the station. The lake house has more room and a proper kitchen, but the hotel is easier for anyone who comes by train. Do you know how many people are staying both nights? If it is more than twelve I will go with the lake house and sort out a shuttle from the station.",
        needsDecision: true,
      },
    }
    return {
      handled: true,
      status: 200,
      body: drafts[sessionId] ?? { draft: "" },
    }
  }
  const connectorThreadMessagesMatch = path.match(
    /\/api\/v5\/users\/[^/]+\/connector-threads\/([^/?]+)\/messages(?:\?|$)/
  )
  if (method === "GET" && connectorThreadMessagesMatch) {
    const sessionId = decodeURIComponent(connectorThreadMessagesMatch[1])
    const params = new URLSearchParams(path.split("?")[1] ?? "")
    return {
      handled: true,
      status: 200,
      body: {
        ...listSimulatorConnectorMessages(sessionId, params),
        ...(sessionId === "external:groupme-qa-old"
          ? { groupMePage: simulatorGroupMePageState() }
          : {}),
      },
    }
  }
  if (method === "POST" && connectorThreadMessagesMatch) {
    const sessionId = decodeURIComponent(connectorThreadMessagesMatch[1])
    // A send with attachments arrives as multipart, exactly as the real route
    // takes it; a plain message is still the small JSON body.
    const form =
      typeof FormData !== "undefined" && options.body instanceof FormData
        ? options.body
        : undefined
    const body = (form ? {} : (options.body ?? {})) as {
      text?: string
      actionId?: string
      replyToMessageId?: string
    }
    const uploads = form ? (form.getAll("file") as File[]) : []
    const text = (
      form ? String(form.get("text") ?? "") : (body.text ?? "")
    ).trim()
    const actionId = form
      ? String(form.get("actionId") ?? "")
      : (body.actionId ?? "")
    const replyToMessageId = form
      ? String(form.get("replyToMessageId") ?? "")
      : (body.replyToMessageId ?? "")
    if (!text && uploads.length === 0) {
      return {
        handled: true,
        status: 422,
        body: { error: "Message is empty" },
      }
    }
    // Mirror the backend's connector-level refusal: a provider whose
    // connection cannot send rejects with the user-facing 422 message.
    const provider = sessionId.replace(/^external:/, "").split("-")[0]
    if (
      provider === "groupme" &&
      (typeof actionId !== "string" || !actionId.trim())
    ) {
      return {
        handled: true,
        status: 422,
        body: { error: "A stable actionId is required for GroupMe sends" },
      }
    }
    const connection = simulatorConnections.find(
      (entry) => entry.provider === provider
    )
    if (connection && !connection.capabilities.canSend) {
      return {
        handled: true,
        status: 422,
        body: {
          error:
            connection.capabilities.sendHint ||
            "Sending is disabled for this app",
        },
      }
    }
    const groupMeParts =
      provider === "groupme" ? groupMeMessageParts(text) : null
    if (provider === "groupme" && groupMeParts === null) {
      return {
        handled: true,
        status: 422,
        body: { error: "This GroupMe message cannot be split safely" },
      }
    }
    // Deterministic failure hook for toast testing: "[fail]" anywhere in the
    // text rejects the way a platform-side error would.
    if (text.includes("[fail]")) {
      return {
        handled: true,
        status: 422,
        body: { error: "The platform rejected this message (simulated)" },
      }
    }
    if (groupMeParts && groupMeParts.length > 1) {
      // Synthetic contract only: long sends share one intent, with files in
      // an attachment-only first row. The final row carries the root identity
      // that replaces the client's optimistic message; prior rows keep their
      // own stable identities so a retry cannot append them a second time.
      const parts = uploads.length ? ["", ...groupMeParts] : groupMeParts
      let message:
        | ReturnType<typeof appendSimulatorConnectorMessage>
        | undefined
      for (let index = 0; index < parts.length; index++) {
        const last = index === parts.length - 1
        message = appendSimulatorConnectorMessage(
          sessionId,
          parts[index],
          actionId
            ? last
              ? actionId
              : `${actionId}:part:${index}`
            : undefined,
          index === 0 && uploads.length > 0
            ? uploads.map((file) => ({
                type: file.type.startsWith("image/")
                  ? ("image" as const)
                  : file.type.startsWith("video/")
                    ? ("video" as const)
                    : file.type.startsWith("audio/")
                      ? ("audio" as const)
                      : ("file" as const),
                name: file.name,
                url: "",
              }))
            : undefined,
          index === 0 ? replyToMessageId : undefined
        )
      }
      return { handled: true, status: 200, body: { message } }
    }
    return {
      handled: true,
      status: 200,
      body: {
        message: appendSimulatorConnectorMessage(
          sessionId,
          text,
          actionId,
          uploads.length > 0
            ? uploads.map((file) => ({
                type: file.type.startsWith("image/")
                  ? ("image" as const)
                  : file.type.startsWith("video/")
                    ? ("video" as const)
                    : file.type.startsWith("audio/")
                      ? ("audio" as const)
                      : ("file" as const),
                name: file.name,
                // No media route offline: the client's own local preview is
                // what renders this row.
                url: "",
              }))
            : undefined,
          replyToMessageId
        ),
      },
    }
  }

  const connectionDeleteMatch = path.match(
    /\/api\/v5\/users\/[^/]+\/connections\/([^/?]+)$/
  )
  if (method === "DELETE" && connectionDeleteMatch) {
    const id = decodeURIComponent(connectionDeleteMatch[1])
    simulatorConnections = simulatorConnections.map((entry) =>
      entry.id === id
        ? { ...entry, status: "disconnected", lastError: "" }
        : entry
    )
    return { handled: true, status: 200, body: { ok: true } }
  }

  // Ditto Admin (developer) account. The simulator account is enabled with no
  // apps.
  if (method === "GET" && path === "/api/v5/admin/account") {
    return {
      handled: true,
      status: 200,
      body: { enabled: true, adminID: "sim-admin", name: "Sim Admin" },
    }
  }
  if (method === "GET" && path === "/api/v5/admin/scopes") {
    return { handled: true, status: 200, body: { scopes: [], all: "*" } }
  }
  if (method === "GET" && path === "/api/v5/admin/app-review/apps") {
    return { handled: true, status: 200, body: { apps: [] } }
  }
  if (
    method === "POST" &&
    /^\/api\/v5\/admin\/app-review\/requests\/[^/]+\/(?:approve|reject)$/.test(
      path
    )
  ) {
    return { handled: true, status: 200, body: { ok: true } }
  }
  if (method === "GET" && path === "/api/v5/admin/feature-flags") {
    return {
      handled: true,
      status: 200,
      body: { flags: cloneSimulatorFeatureFlags() },
    }
  }
  const featureFlagMatch = path.match(
    /^\/api\/v5\/admin\/feature-flags\/([^/?]+)(?:\/overrides)?(?:\?|$)/
  )
  if (featureFlagMatch) {
    const key = decodeURIComponent(featureFlagMatch[1])
    const flag = simulatorFeatureFlags.find((item) => item.key === key)
    if (!flag) {
      return { handled: true, status: 404, body: { error: "not found" } }
    }

    if (method === "PATCH") {
      const body = (options.body ?? {}) as Partial<SimulatorFeatureFlag>
      flag.enabled =
        typeof body.enabled === "boolean" ? body.enabled : flag.enabled
      flag.rolloutPct =
        typeof body.rolloutPct === "number" ? body.rolloutPct : flag.rolloutPct
      flag.minPlanTier =
        typeof body.minPlanTier === "number"
          ? body.minPlanTier
          : flag.minPlanTier
      return { handled: true, status: 200, body: { ...flag } }
    }

    if (path.includes("/overrides")) {
      if (method === "PUT") {
        const body = (options.body ?? {}) as {
          subjectType?: string
          subject?: string
          subjectId?: string
          state?: boolean
        }
        const subjectId = body.subjectId || body.subject || SIMULATOR_USER_ID
        flag.overrides = [
          ...flag.overrides.filter(
            (override) =>
              override.subjectType !== (body.subjectType ?? "user") ||
              override.subjectId !== subjectId
          ),
          {
            subjectType: body.subjectType ?? "user",
            subjectId,
            state: body.state ?? true,
          },
        ]
        return { handled: true, status: 200, body: { ok: true } }
      }
      if (method === "DELETE") {
        const params = new URLSearchParams(path.split("?")[1] ?? "")
        const subjectType = params.get("subjectType")
        const subjectId = params.get("subjectId")
        flag.overrides = flag.overrides.filter(
          (override) =>
            override.subjectType !== subjectType ||
            override.subjectId !== subjectId
        )
        return { handled: true, status: 200, body: { ok: true } }
      }
    }
  }
  // Per-app dev routes. MOST-SPECIFIC FIRST: the nested keys / publish-request /
  // invites / icon patterns must match before the bare apps list/create below,
  // otherwise `/apps/{id}/keys` would be swallowed by the list handler.
  if (/^\/api\/v5\/admin\/apps\/[^/]+\/keys/.test(path)) {
    return { handled: true, status: 200, body: { keys: [] } }
  }
  if (/^\/api\/v5\/admin\/apps\/[^/]+\/invites$/.test(path)) {
    return { handled: true, status: 200, body: { invites: [] } }
  }
  // Tryout link: 404 = "never created" so the dev tab renders its create state.
  if (/^\/api\/v5\/admin\/apps\/[^/]+\/tryout-link$/.test(path)) {
    return { handled: true, status: 404, body: { error: "not found" } }
  }
  if (method === "POST" && /^\/api\/v5\/admin\/apps\/[^/]+\/icon$/.test(path)) {
    return { handled: true, status: 200, body: { iconURL: "" } }
  }
  if (method === "GET" && path.startsWith("/api/v5/user-acknowledgements")) {
    return {
      handled: true,
      status: 200,
      body: { acknowledgements: simulatorUserAcknowledgements },
    }
  }

  if (method === "PUT" && path === "/api/v5/user-acknowledgements") {
    const body = options.body as
      | { acknowledgementKey?: string; metadata?: Record<string, unknown> }
      | undefined
    const acknowledgementKey = body?.acknowledgementKey ?? ""
    const existingAcknowledgement = simulatorUserAcknowledgements.find(
      (item) => item.acknowledgementKey === acknowledgementKey
    )
    const now = new Date().toISOString()
    const acknowledgement = {
      acknowledgementKey,
      metadata: body?.metadata ?? {},
      createdAt: existingAcknowledgement?.createdAt ?? now,
      updatedAt: now,
    }
    simulatorUserAcknowledgements = [
      ...simulatorUserAcknowledgements.filter(
        (item) => item.acknowledgementKey !== acknowledgement.acknowledgementKey
      ),
      acknowledgement,
    ]
    return {
      handled: true,
      status: 200,
      body: acknowledgement,
    }
  }

  // Teleport: the Storage tab reads targets to decide whether to offer the
  // mirror switch; the Teleport tab lists capsules. No capsules by default.
  if (path.startsWith("/api/v5/teleport/")) {
    if (method === "GET" && path === "/api/v5/teleport/targets") {
      return {
        handled: true,
        status: 200,
        body: {
          targets: [
            {
              target: "ditto-primary",
              providerId: "hippius",
              label: "Ditto (hippius)",
              required: true,
              available: true,
            },
            {
              target: "ditto-secondary",
              providerId: "backblaze",
              label: "Ditto (backblaze)",
              required: true,
              available: true,
            },
          ],
          quotaGb: 250,
          capsuleLimit: -1,
        },
      }
    }
    if (method === "GET" && path === "/api/v5/teleport/capsules") {
      return { handled: true, status: 200, body: { capsules: [] } }
    }
    if (method === "DELETE") return { handled: true, status: 204 }
    if (/\/generations$/.test(path)) {
      return { handled: true, status: 200, body: { generations: [] } }
    }
    return {
      handled: true,
      status: 200,
      body: {
        mirrors: [],
        headGeneration: 0,
        bytesTotal: 0,
        offloadReady: false,
      },
    }
  }

  if (path.startsWith("/api/v5/key-storage")) {
    // Saving, updating and deleting keys change the stored list for the rest
    // of the page, so provider cards read what the UI just did. The key itself
    // is never kept, only a hint, as the backend does.
    const indexOf = (provider: string, label?: string) =>
      simulatorKeyStorage.findIndex(
        (stored) =>
          stored.provider === provider &&
          ("label" in stored ? stored.label : "") === (label ?? "")
      )
    const body = (options.body ?? {}) as {
      keys?: Array<{
        provider: string
        label?: string
        key?: string
        enabled?: boolean
        keyType?: string
      }>
      providers?: string[]
    }
    if (method === "PUT") {
      for (const key of body.keys ?? []) {
        // An empty key is not a key: the backend rejects it, so never report
        // it as configured.
        if (!key.key?.trim()) continue
        const at = indexOf(key.provider, key.label)
        const previous = at >= 0 ? simulatorKeyStorage[at] : undefined
        const entry = {
          configured: true,
          provider: key.provider,
          label: key.label ?? "",
          enabled: key.enabled ?? true,
          keyHint:
            key.key.length > 10
              ? `${key.key.slice(0, 6)}...${key.key.slice(-4)}`
              : "...",
          keyType: key.keyType ?? previous?.keyType ?? "bearer",
        }
        if (at >= 0) simulatorKeyStorage.splice(at, 1, entry)
        else simulatorKeyStorage.push(entry)
      }
    } else if (method === "PATCH") {
      for (const key of body.keys ?? []) {
        const at = indexOf(key.provider, key.label)
        if (at < 0) continue
        const stored = simulatorKeyStorage[at]
        if (key.enabled !== undefined) stored.enabled = key.enabled
        if (key.keyType !== undefined) stored.keyType = key.keyType
      }
    } else if (method === "DELETE") {
      const refs = [
        ...(body.providers ?? []).map((provider) => ({ provider })),
        ...(body.keys ?? []),
      ] as Array<{ provider: string; label?: string }>
      for (const ref of refs) {
        const at = indexOf(ref.provider, ref.label)
        if (at >= 0) simulatorKeyStorage.splice(at, 1)
      }
    }
    return {
      handled: true,
      status: 200,
      body: { keys: simulatorKeyStorage },
    }
  }

  if (
    method === "GET" &&
    /^\/api\/v2\/users\/[^/]+\/storage\/hippius\/objects\/read(?:\?|$)/.test(
      path
    )
  ) {
    const params = new URLSearchParams(path.split("?")[1] ?? "")
    const key = params.get("key") ?? "simulator.txt"
    return {
      handled: true,
      status: 200,
      body: {
        bucketID: params.get("bucketID") ?? "",
        key,
        name: key.split("/").pop() || key,
        contentType: "text/plain; charset=utf-8",
        modelReadable: true,
        startLine: 1,
        endLine: 1,
        totalLines: 1,
        totalBytes: 0,
        truncated: false,
        maxDisplayLineBytes: 0,
        content: "",
        hint: "",
      },
    }
  }

  if (
    method === "POST" &&
    /^\/api\/v2\/users\/[^/]+\/storage\/hippius\/objects\/presign$/.test(path)
  ) {
    return {
      handled: true,
      status: 200,
      body: {
        downloadURL: "https://example.invalid/simulator-hippius-object",
        expiration: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      },
    }
  }

  if (
    method === "POST" &&
    /^\/api\/v2\/users\/[^/]+\/storage\/hippius\/objects\/adopt$/.test(path)
  ) {
    return {
      handled: true,
      status: 200,
      body: { ...simulatorArtifacts[0], id: "sim-hippius-adopted" },
    }
  }

  if (
    /^\/api\/v2\/users\/[^/]+\/storage\/hippius\/objects(?:\?|$)/.test(path)
  ) {
    if (method === "DELETE") return { handled: true, status: 204 }
    const params = new URLSearchParams(path.split("?")[1] ?? "")
    return {
      handled: true,
      status: 200,
      body: {
        bucketID: params.get("bucketID") ?? "",
        bucket: "simulator-hippius-bucket",
        prefix: params.get("prefix") ?? "",
        items: [],
        nextCursor: "",
        isTruncated: false,
      },
    }
  }

  if (
    method === "POST" &&
    /^\/api\/v2\/users\/[^/]+\/storage\/hippius\/test$/.test(path)
  ) {
    return { handled: true, status: 200, body: { ok: true } }
  }

  if (/^\/api\/v2\/users\/[^/]+\/storage\/hippius(?:\?|$)/.test(path)) {
    if (method === "DELETE") return { handled: true, status: 204 }
    return {
      handled: true,
      status: 200,
      body: simulatorHippiusStorageStatus,
    }
  }

  if (path === "/api/v3/voices") {
    return {
      handled: true,
      status: 200,
      body: {
        voices: [
          ["Aoede", "FEMALE"],
          ["Kore", "FEMALE"],
          ["Leda", "FEMALE"],
          ["Zephyr", "FEMALE"],
          ["Charon", "MALE"],
          ["Fenrir", "MALE"],
          ["Orus", "MALE"],
          ["Puck", "MALE"],
        ].map(([shortName, ssmlGender]) => ({
          name: `en-US-Chirp3-HD-${shortName}`,
          languageCodes: ["en-US"],
          ssmlGender,
          naturalSampleRateHertz: 24_000,
        })),
      },
    }
  }

  if (path === "/api/v2/subscriptions") {
    return {
      handled: true,
      status: 200,
      body: {
        tiers: [
          {
            name: "Starter",
            description: "Simulator subscription tier",
            features: ["Monthly inference balance"],
            prices: [
              {
                lookupKey: "ditto_starter_monthly_simulator",
                amount: 500,
                currency: "usd",
                interval: "month",
              },
            ],
            mostPopular: true,
            planTier: 1,
          },
        ],
      },
    }
  }

  if (
    method === "POST" &&
    (path.endsWith("/billing/subscription-checkout") ||
      path.endsWith("/billing/portal"))
  ) {
    return {
      handled: true,
      status: 200,
      body: { url: window.location.href },
    }
  }

  // Remote Control: placement + host presence for Router session threads, the
  // account's linked devices, and turn delivery. The "named" simulator session
  // runs on an online laptop, the "placeholder" one in Ditto Code, and the
  // legacy one has no live placement (plain chat composer).
  {
    const sessionMatch = path.match(
      /^\/api\/v5\/sessions\/([^/?]+)(\/turns|\/interrupt|\/commands|\/prompts\/[^/?]+\/answer)?(\?.*)?$/
    )
    if (sessionMatch) {
      const launchId = decodeURIComponent(sessionMatch[1])
      const allSessions = listSimulatorSessions(
        new URLSearchParams({ limit: "10000" })
      )
      const fixture = allSessions.items.find(
        (session) =>
          session.id === launchId ||
          session.metadata?.inference?.session === launchId
      )
      const threadId = fixture?.id ?? launchId
      const action = sessionMatch[2]
      if (method === "GET" && launchId === "active" && !action) {
        return {
          handled: true,
          status: 200,
          body: {
            sessions: allSessions.items
              .filter((session) =>
                [
                  "external:inference-sim-named",
                  "external:inference-sim-offline",
                ].includes(session.id)
              )
              .map((session) => ({
                threadId: session.id,
                agentId: session.agentId,
                threadKind: "router_session",
                sessionId: session.metadata?.inference?.session,
                title: session.title,
                kgID: session.kgID ?? "",
                harness: "claude-code",
                host: "Peyton's MacBook Pro",
                online: !session.id.endsWith("sim-offline"),
                metadata: session.metadata,
                createdAt: session.createdAt,
                updatedAt: session.updatedAt,
              })),
          },
        }
      }
      const headless = threadId === "external:inference-sim-placeholder"
      if (method === "GET" && action === "/commands") {
        return {
          handled: true,
          status: 200,
          body: {
            mode: headless ? "headless" : "tui",
            commands: [
              {
                name: "review-pr",
                description:
                  "Review a pull request against the repo's checklist",
                source: "skill",
                argsHint: "<pr-number>",
                headless: true,
              },
              {
                name: "release-notes",
                description: "Draft release notes from merged PRs",
                source: "skill",
                headless: true,
              },
              {
                name: "deploy-preview",
                description: "Deploy this branch to a preview lane",
                source: "custom",
                argsHint: "[lane]",
                headless: true,
              },
              {
                name: "compact",
                description: "Compact the conversation context",
                source: "builtin",
                argsHint: "[focus]",
                headless: true,
              },
              {
                name: "clear",
                description: "Start a fresh conversation",
                source: "builtin",
                headless: true,
              },
              {
                name: "model",
                description: "Pick the model interactively",
                source: "builtin",
                headless: false,
              },
              {
                name: "plan",
                description: "Switch into plan mode",
                source: "plugin",
                headless: false,
              },
            ],
          },
        }
      }
      if (method === "POST" && action?.startsWith("/prompts/")) {
        return { handled: true, status: 200, body: { status: "answered" } }
      }
      if (method === "POST" && action === "/turns") {
        const offline = threadId.endsWith("sim-offline")
        return {
          handled: true,
          status: 200,
          body: {
            turnId: `sim-turn-${Date.now()}`,
            status: offline ? "host_offline" : "delivered",
            queued: false,
          },
        }
      }
      if (method === "POST" && action === "/interrupt") {
        return { handled: true, status: 200, body: { status: "interrupted" } }
      }
      if (method === "GET" && !action) {
        if (
          threadId === "external:inference-sim-named" ||
          threadId === "external:inference-sim-offline"
        ) {
          return {
            handled: true,
            status: 200,
            body: {
              placement: { kind: "local", hostId: "sim-host-laptop" },
              online: !threadId.endsWith("sim-offline"),
              host: {
                id: "sim-host-laptop",
                name: "Peyton's MacBook Pro",
                kind: "cli",
                platform: "darwin",
                online: true,
                lastSeenAt: simulatorTimestamp,
              },
              harness: "claude-code",
              mode: "tui",
            },
          }
        }
        if (threadId === "external:inference-sim-placeholder") {
          return {
            handled: true,
            status: 200,
            body: {
              placement: {
                kind: "cloud",
                executionRef: "sim-execution",
              },
              harness: "codex",
              mode: "headless",
              lastTurn: {
                turnId: "sim-turn-1",
                status: "running",
                startedAt: simulatorTimestamp,
              },
              pendingPrompt: {
                promptId: "sim-prompt-1",
                kind: "permission",
                text: "Allow Bash: bun run build?",
                options: [
                  { id: "allow", label: "Allow" },
                  { id: "allow-session", label: "Allow for this session" },
                  { id: "deny", label: "Deny" },
                ],
                default: "allow",
              },
            },
          }
        }
        return {
          handled: true,
          status: 200,
          body: { placement: { kind: "none" } },
        }
      }
    }
  }

  if (path === "/api/v5/hosts/enrollments" && method === "GET") {
    return {
      handled: true,
      status: 200,
      body: { enrollments: [] },
    }
  }

  if (path === "/api/v5/hosts/enrollments/approve-code" && method === "POST") {
    return {
      handled: true,
      status: 404,
      body: {
        code: "enrollment_not_found",
        message: "No matching code in simulator.",
      },
    }
  }

  if (
    /^\/api\/v5\/hosts\/enrollments\/[^/]+\/(?:approve|deny)$/.test(path) &&
    method === "POST"
  ) {
    return {
      handled: true,
      status: 200,
      body: {
        enrollment: {
          id: path.split("/")[5] || "sim-enrollment-1",
          status: path.endsWith("/deny") ? "denied" : "approved",
          deviceName: "Peyton's MacBook Pro",
          platform: "darwin",
          keyAlg: "p256",
          keyFingerprint:
            "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
          requestedAt: simulatorTimestamp,
          expiresAt: simulatorTimestamp,
          decidedAt: simulatorTimestamp,
        },
      },
    }
  }

  if (method === "GET" && /^\/api\/v5\/computers(?:\?|$)/.test(path)) {
    const parsedUrl = new URL(path, "http://simulator.local")
    const threadId = parsedUrl.searchParams.get("threadId") || "main"
    const kgId = parsedUrl.searchParams.get("kgId") || ""
    return {
      handled: true,
      status: 200,
      body: getSimulatorComputersList(threadId, kgId),
    }
  }

  if (method === "GET" && /^\/api\/v5\/computers\/price(?:\?|$)/.test(path)) {
    return {
      handled: true,
      status: 200,
      body: { minHourMicroUsd: 0, maxHourMicroUsd: 0 },
    }
  }

  if (path === "/api/v5/computers/selection" && method === "PUT") {
    const body = (options.body ?? {}) as {
      threadId?: string
      kgId?: string
      computerId?: string
    }
    const res = selectSimulatorComputer(
      body.threadId || "main",
      body.kgId || "",
      body.computerId || ""
    )
    return {
      handled: true,
      status: res.status,
      body: res.body,
    }
  }

  if (path === "/api/v5/computers/primary" && method === "PUT") {
    const body = (options.body ?? {}) as { computerId?: string }
    const res = setSimulatorPrimaryComputer(body.computerId || "")
    return {
      handled: true,
      status: res.status,
      body: res.body,
    }
  }

  if (method === "GET" && /^\/api\/v5\/computers\/actions(?:\?|$)/.test(path)) {
    const parsedUrl = new URL(path, "http://simulator.local")
    const limitParam = parsedUrl.searchParams.get("limit")
    const parsedLimit = limitParam ? Number.parseInt(limitParam, 10) : undefined
    return {
      handled: true,
      status: 200,
      body: listSimulatorAllComputerActions({
        threadId: parsedUrl.searchParams.get("threadId") || undefined,
        computerId: parsedUrl.searchParams.get("computerId") || undefined,
        before: parsedUrl.searchParams.get("before") || undefined,
        limit: Number.isFinite(parsedLimit) ? parsedLimit : undefined,
      }),
    }
  }

  if (path === "/api/v5/computers/stop-all" && method === "POST") {
    return {
      handled: true,
      status: 200,
      body: stopAllSimulatorComputers(),
    }
  }

  const computerGrantsMatch = path.match(
    /^\/api\/v5\/computers\/([^/]+)\/grants$/
  )
  if (computerGrantsMatch) {
    const computerId = decodeURIComponent(computerGrantsMatch[1] || "")
    if (method === "GET") {
      return {
        handled: true,
        status: 200,
        body: listSimulatorComputerGrants(computerId),
      }
    }
    if (method === "POST") {
      const body = (options.body ?? {}) as {
        maxActionClass?: "observe" | "act"
        appName?: string
        appBundleId?: string
        origin?: string
        durationMinutes?: number
      }
      return {
        handled: true,
        status: 201,
        body: createSimulatorComputerGrant(computerId, body),
      }
    }
  }

  const revokeGrantMatch = path.match(/^\/api\/v5\/computers\/grants\/([^/]+)$/)
  if (revokeGrantMatch && method === "DELETE") {
    const grantId = decodeURIComponent(revokeGrantMatch[1] || "")
    const res = revokeSimulatorComputerGrant(grantId)
    if (!res) {
      return {
        handled: true,
        status: 404,
        body: { code: "computer_grant_not_found", message: "Grant not found." },
      }
    }
    return { handled: true, status: 200, body: res }
  }

  const computerActionsMatch = path.match(
    /^\/api\/v5\/computers\/([^/]+)\/actions(?:\?|$)/
  )
  if (computerActionsMatch && method === "GET") {
    const computerId = decodeURIComponent(computerActionsMatch[1] || "")
    const parsedUrl = new URL(path, "http://simulator.local")
    const limitParam = parsedUrl.searchParams.get("limit")
    const parsedLimit = limitParam ? Number.parseInt(limitParam, 10) : undefined
    return {
      handled: true,
      status: 200,
      body: listSimulatorComputerActions(computerId, {
        before: parsedUrl.searchParams.get("before") || undefined,
        limit: Number.isFinite(parsedLimit) ? parsedLimit : undefined,
      }),
    }
  }

  const computerLiveTokenMatch = path.match(
    /^\/api\/v5\/computers\/([^/]+)\/live-view\/token$/
  )
  if (computerLiveTokenMatch && method === "POST") {
    const computerId = decodeURIComponent(computerLiveTokenMatch[1] || "")
    const body = (options.body ?? {}) as { viewerSessionId?: string }
    const res = mintSimulatorComputerLiveViewToken(
      computerId,
      body.viewerSessionId || "sim-viewer"
    )
    if (!res) {
      return {
        handled: true,
        status: 404,
        body: { code: "computer_not_found", message: "Computer not found." },
      }
    }
    return { handled: true, status: 200, body: res }
  }

  const computerControlMatch = path.match(
    /^\/api\/v5\/computers\/([^/]+)\/control(?:\/(take-over|hand-back|resume))?$/
  )
  if (computerControlMatch) {
    const computerId = decodeURIComponent(computerControlMatch[1] || "")
    const action = computerControlMatch[2] || ""
    if (!action && method === "GET") {
      const res = getSimulatorComputerControl(computerId)
      if (!res) {
        return {
          handled: true,
          status: 404,
          body: { code: "computer_not_found", message: "Computer not found." },
        }
      }
      return { handled: true, status: 200, body: res }
    }
    if (action === "take-over" && method === "POST") {
      const res = takeOverSimulatorComputer(computerId)
      if (!res) {
        return {
          handled: true,
          status: 404,
          body: { code: "computer_not_found", message: "Computer not found." },
        }
      }
      return { handled: true, status: 200, body: res }
    }
    if (action === "hand-back" && method === "POST") {
      const body = (options.body ?? {}) as { note?: string }
      const res = handBackSimulatorComputer(computerId, body.note)
      if (!res) {
        return {
          handled: true,
          status: 404,
          body: { code: "computer_not_found", message: "Computer not found." },
        }
      }
      return { handled: true, status: 200, body: res }
    }
    if (action === "resume" && method === "POST") {
      const res = resumeSimulatorComputerControl(computerId)
      if (!res) {
        return {
          handled: true,
          status: 404,
          body: { code: "computer_not_found", message: "Computer not found." },
        }
      }
      return { handled: true, status: 200, body: res }
    }
  }

  const computerInputMatch = path.match(
    /^\/api\/v5\/computers\/([^/]+)\/live-view\/input$/
  )
  if (computerInputMatch && method === "POST") {
    const computerId = decodeURIComponent(computerInputMatch[1] || "")
    const res = dispatchSimulatorComputerLiveInput(computerId)
    return {
      handled: true,
      status: res.status,
      body: res.body,
    }
  }

  if (/^\/api\/v5\/hosts\/[^/]+$/.test(path) && method === "PATCH") {
    const id = path.split("/").pop() || ""
    const body = (options.body ?? {}) as {
      displayName?: string
      computerEnabled?: boolean
      strictApprovalMode?: boolean
      auditScreenshotsEnabled?: boolean
    }
    const updated = updateSimulatorLocalHost(id, body)
    if (!updated) {
      return {
        handled: true,
        status: 404,
        body: {
          code: "computer_not_found",
          message: "That computer is not available on your account.",
        },
      }
    }
    return {
      handled: true,
      status: 200,
      body: { host: updated },
    }
  }

  if (/^\/api\/v5\/hosts\/[^/]+\/revoke$/.test(path) && method === "POST") {
    const id = path.split("/")[4] || ""
    const revoked = revokeSimulatorLocalHost(id)
    if (!revoked) {
      return {
        handled: true,
        status: 404,
        body: {
          code: "computer_not_found",
          message: "That computer is not available on your account.",
        },
      }
    }
    return {
      handled: true,
      status: 200,
      body: { host: revoked },
    }
  }

  if (path === "/api/v5/hosts") {
    return {
      handled: true,
      status: 200,
      body: {
        hosts: getSimulatorAllHosts(),
      },
    }
  }

  if (path === "/api/v5/inference/tools") {
    return { handled: true, status: 200, body: { tools: [] } }
  }

  if (/^\/api\/v5\/inference\/sessions\/[^/]+\/traces$/.test(path)) {
    return {
      handled: true,
      status: 200,
      body: {
        session: {
          id: "sim-session-1",
          endpointId: "sim-endpoint-2",
          sessionKey: "sim",
          firstSeenAt: simulatorTimestamp,
          lastSeenAt: simulatorTimestamp,
        },
        traces: [1, 2].map((n) => ({
          id: `sim-trace-${n}`,
          sessionId: "sim-session-1",
          model: n === 1 ? "Claude Sonnet" : "Claude Haiku",
          createdAt: `2026-04-30T09:4${n}:00.000Z`,
          promptTokens: 2400,
          completionTokens: 180,
        })),
      },
    }
  }
  if (/^\/api\/v5\/inference\/traces\/[^/]+\/content$/.test(path)) {
    return {
      handled: true,
      status: 200,
      body: {
        systemPrompt:
          "You are a coding assistant. Inspect the repository, make focused changes, and verify them with tests.",
        systemPromptAvailable: true,
        trace: {
          request: {
            messages: [
              {
                role: "user",
                content:
                  "Find and fix the login redirect loop, then run the tests.",
              },
              {
                role: "assistant",
                content: "I’ll inspect the callback.",
                tool_calls: [
                  {
                    id: "read-1",
                    function: {
                      name: "Read",
                      arguments: '{"file_path":"src/auth/callback.ts"}',
                    },
                  },
                ],
              },
              {
                role: "tool",
                tool_call_id: "read-1",
                content:
                  "The callback redirects before authentication is ready.",
              },
              {
                role: "user",
                content:
                  "<system-reminder>Keep working until verified.</system-reminder>",
              },
            ],
          },
          response: { content: "The redirect now preserves the destination." },
          usage: {
            promptTokens: 2400,
            completionTokens: 180,
            cachedTokens: 2100,
          },
          timing: { durationMs: 3200 },
          toolCalls: [],
          memory: { injected: 0 },
        },
      },
    }
  }

  if (/^\/api\/v5\/inference\/endpoints\/[^/]+\/models-seen$/.test(path)) {
    return {
      handled: true,
      status: 200,
      body: {
        models: [
          {
            requested: "anthropic/claude-sonnet-5",
            resolvedModel: "anthropic/claude-sonnet-5",
            count: 84,
            lastSeenAt: simulatorTimestamp,
            kinds: { chat: 48, tool_round: 29, compaction: 7 },
          },
          {
            requested: "openai/gpt-5.5",
            resolvedModel: "openai/gpt-5.4-mini",
            count: 31,
            lastSeenAt: simulatorTimestamp,
            kinds: { aside: 19, structured_output: 12 },
          },
        ],
      },
    }
  }

  // Endpoint health panel (#2648): what the endpoint routes to right now.
  if (/^\/api\/v5\/inference\/endpoints\/[^/]+\/status$/.test(path)) {
    return {
      handled: true,
      status: 200,
      body: {
        checkedAt: simulatorTimestamp,
        model: "anthropic/claude-sonnet-5",
        failoverReturn: "session",
        degraded: false,
        providers: [
          {
            provider: "anthropic",
            model: "anthropic/claude-sonnet-5",
            state: "healthy",
            reason: "",
            since: simulatorTimestamp,
            windowCalls: 84,
            windowErrors: 0,
            windowTimeouts: 0,
            p95TtftMs: 640,
            baselineP95TtftMs: 610,
          },
        ],
        probes: [],
      },
    }
  }

  // Status webhooks: list/create/delete. The demo keeps none subscribed, and a
  // created one is echoed back with a secret exactly once, as the API does.
  if (/^\/api\/v5\/inference\/endpoints\/[^/]+\/webhooks$/.test(path)) {
    if (method === "POST") {
      const input = (options.body ?? {}) as {
        url?: string
        events?: string[]
        description?: string
      }
      return {
        handled: true,
        status: 200,
        body: {
          id: "webhook_sim_1",
          url: input.url ?? "",
          events: input.events ?? [],
          enabled: true,
          description: input.description ?? "",
          createdAt: simulatorTimestamp,
          secret: "whsec_simulator",
        },
      }
    }
    return { handled: true, status: 200, body: { webhooks: [] } }
  }

  if (
    method === "DELETE" &&
    /^\/api\/v5\/inference\/endpoints\/[^/]+\/webhooks\/[^/]+$/.test(path)
  ) {
    return { handled: true, status: 200, body: {} }
  }

  if (/^\/api\/v5\/inference\/endpoints\/[^/]+\/savings$/.test(path)) {
    return { handled: true, status: 200, body: simInferenceSavings }
  }

  if (/^\/api\/v5\/inference\/endpoints\/[^/]+\/sessions$/.test(path)) {
    return { handled: true, status: 200, body: { sessions: [] } }
  }

  // Matches the query-string form too: this used to be shadowed by an empty
  // `{ agents: [] }` stub ~2400 lines earlier, which is why Settings -> Agents
  // rendered "No agents yet" over a perfectly good fixture.
  if (method === "GET" && /^\/api\/v5\/agents(?:\?|$)/.test(path)) {
    return {
      handled: true,
      status: 200,
      body: { agents: simulatorAgentAccountList() },
    }
  }
  const agentAccountThreadsMatch = path.match(
    /^\/api\/v5\/agents\/([^/]+)\/threads$/
  )
  if (method === "GET" && agentAccountThreadsMatch) {
    return {
      handled: true,
      status: 200,
      body: {
        threadIds: simulatorAgentAccountThreads(
          decodeURIComponent(agentAccountThreadsMatch[1])
        ),
      },
    }
  }

  const instructionMatch = path.match(
    /^\/api\/v5\/(?:chat-agents\/([^/]+)\/)?instruction-extensions(?:\?.*)?$/
  )
  if (instructionMatch) {
    const agentId = instructionMatch[1]
      ? decodeURIComponent(instructionMatch[1])
      : ""
    let view =
      instructionViews.get(agentId) ??
      ({
        scope: { userId: SIMULATOR_USER_ID, agentId },
        revision: 1,
        eligible: true,
        status: "pending",
        nextSyncAt: simulatorTimestamp,
        // A scheduled check that found nothing, with its reason (DITTO-3245).
        learning: {
          state: "scheduled",
          nextCheckAt: simulatorTimestamp,
          lastRun: {
            at: simulatorTimestamp,
            outcome: "abstained",
            reason: "no_evidence",
          },
          sources: 0,
        },
        effective: [],
        effectivePrompt: "",
        settings: {
          enabled: true,
          syncEnabled: true,
          cadence: "weekly",
          extensions: [],
        },
      } as InstructionView)
    if (method === "PUT") {
      const body = options.body as {
        revision: number
        settings: InstructionView["settings"]
      }
      if (body.revision !== view.revision)
        return {
          handled: true,
          status: 409,
          body: { message: "instructions changed; reload before saving" },
        }
      view = {
        ...view,
        revision: view.revision + 1,
        settings: structuredClone(body.settings),
      }
      view.effective = view.settings.enabled
        ? view.settings.extensions.filter((e) => e.enabled)
        : []
      view.effectivePrompt = view.effective.map((e) => e.text).join("\n")
      const learning = view.settings.enabled && view.settings.syncEnabled
      view.learning = {
        ...view.learning,
        state: learning ? "scheduled" : "paused",
        pausedBy: learning
          ? undefined
          : view.settings.enabled
            ? "learning_off"
            : "instructions_off",
        nextCheckAt: learning ? simulatorTimestamp : null,
      }
      instructionViews.set(agentId, view)
    }
    // ?scenario=personality-read: the backend's live personality adapter.
    const body = agentId ? view : withPersonalityReadExtension(view)
    return { handled: true, status: 200, body }
  }

  if (/^\/api\/v5\/chat-agents\/[^/]+\/sessions(\?.*)?$/.test(path)) {
    return { handled: true, status: 200, body: { sessions: [] } }
  }

  if (
    /^\/api\/v5\/chat-agents\/[^/]+\/connections(\/[^/]+)?(\?.*)?$/.test(path)
  ) {
    if (method === "DELETE") return { handled: true, status: 204 }
    return { handled: true, status: 200, body: { connections: [] } }
  }

  if (/^\/api\/v2\/oauth\/grants(\/[^/]+)?(\?.*)?$/.test(path)) {
    if (method === "DELETE") return { handled: true, status: 204 }
    return {
      handled: true,
      status: 200,
      body: {
        grants: [
          {
            id: "sim-oauth-1",
            clientId: "sim-client",
            name: "Claude Desktop",
            agentId: "sim-chat-agent",
            scope: "memory:read memory:write",
            authorizationExpiresAt: null,
            createdAt: simulatorTimestamp,
            lastUsedAt: simulatorTimestamp,
            revokedAt: null,
          },
        ],
      },
    }
  }

  // The fixture app is public: anyone may sign in, nobody skips consent. Any
  // other client (a connector, a metadata-URL client) is not an app at all.
  if (path.split("?")[0] === "/api/v2/oauth/consent-context") {
    const clientId = new URLSearchParams(path.split("?")[1] ?? "").get(
      "client_id"
    )
    if (clientId !== "simulator-app") {
      return {
        handled: true,
        status: 200,
        body: {
          isApp: false,
          allowed: true,
          member: false,
          external: false,
          trusted: false,
        },
      }
    }
    return {
      handled: true,
      status: 200,
      body: {
        isApp: true,
        allowed: true,
        member: false,
        external: false,
        trusted: false,
        visibility: "public",
        ownerName: "Ditto QA",
      },
    }
  }

  if (path === "/api/v5/consent-profile/simulator-app") {
    return {
      handled: true,
      status: 200,
      body: {
        appID: "simulator-app",
        name: "Simulator App",
        description: "A registered third-party Ditto App fixture.",
        ownerName: "Ditto QA",
        enabled: true,
        rationale: {
          "memory:read": "Use selected memories in the app.",
        },
        endpoints: [],
      },
    }
  }

  // Metadata URL clients have no registered Ditto app profile.
  if (method === "GET" && path.startsWith("/api/v5/consent-profile/")) {
    return { handled: true, status: 404, body: { message: "App not found" } }
  }

  if (path === "/api/v2/mcp/servers") {
    if (method === "POST") {
      const created = createSimulatorMcpServer(options.body)
      return created
        ? { handled: true, status: 200, body: created }
        : {
            handled: true,
            status: 400,
            body: { message: "Give the server a name", status: 400 },
          }
    }
    return {
      handled: true,
      status: 200,
      body: { servers: listSimulatorMcpServers() },
    }
  }

  if (path === "/api/v2/terms-of-service") {
    return {
      handled: true,
      status: 200,
      body: {
        id: 1,
        content:
          "# Terms of Service\n\nSimulator terms of service. You must be at least 18 years old to use Ditto.",
        version: "2.0-simulator",
        published_at: simulatorTimestamp,
      },
    }
  }

  if (path === "/api/v2/terms-of-service/accept") {
    if (method !== "POST") return { handled: true, status: 405 }

    const body = (options.body ?? {}) as { ageAcknowledged?: boolean }
    if (!body.ageAcknowledged) {
      return {
        handled: true,
        status: 400,
        body: { error: "Age acknowledgement is required" },
      }
    }

    if (simulatorTOSAcceptFailures > 0) {
      simulatorTOSAcceptFailures--
      return {
        handled: true,
        status: 500,
        body: { error: "Simulated Terms save failure" },
      }
    }

    simulatorTerms.accept()
    return {
      handled: true,
      status: 200,
      body: { success: true },
    }
  }

  const handleAvailabilityMatch = path.match(
    /^\/api\/v4\/username\/([^/]+)\/available$/
  )
  if (method === "GET" && handleAvailabilityMatch) {
    const handle = decodeURIComponent(handleAvailabilityMatch[1]).trim()
    const normalized = handle.toLowerCase()
    const formatValid = handlePattern.test(handle)
    const reserved = reservedSimulatorHandles.has(normalized)
    const taken =
      Boolean(simulatorUser.username) &&
      simulatorUser.username.toLowerCase() === normalized
    return {
      handled: true,
      status: 200,
      body: {
        username: handle,
        available: formatValid && !reserved && !taken,
      },
    }
  }

  if (/^\/api\/v4\/users\/[^/]+\/username$/.test(path)) {
    if (method !== "PUT") return { handled: true, status: 405 }

    const body = (options.body ?? {}) as { username?: string }
    const handle = String(body.username ?? "").trim()
    const normalized = handle.toLowerCase()
    if (
      !handlePattern.test(handle) ||
      reservedSimulatorHandles.has(normalized)
    ) {
      return {
        handled: true,
        status: 400,
        body: { error: "invalid handle" },
      }
    }

    simulatorUser.username = handle
    simulatorHandleClaimed = true
    return {
      handled: true,
      status: 200,
      body: { username: simulatorUser.username },
    }
  }

  if (/^\/api\/v2\/users\/[^/]+$/.test(path)) {
    if (method === "PATCH") {
      const body = (options.body ?? {}) as {
        preferredModels?: Partial<
          typeof simulatorUser.preferences.preferredModels
        >
        voice?: {
          readAloudVoice?: string
          realtimeModel?: "fast" | "smart"
        }
        reasoningEffort?: string
        teeOnly?: boolean
        telegramAgentLabel?: { key: string; enabled: boolean }
      }
      if (body.telegramAgentLabel) {
        const { key, enabled } = body.telegramAgentLabel
        if (
          typeof key !== "string" ||
          !/^[a-f0-9]{64}$/.test(key) ||
          typeof enabled !== "boolean"
        ) {
          return {
            handled: true,
            status: 400,
            body: { error: "invalid label" },
          }
        }
        const labels = new Set(simulatorUser.preferences.telegramAgentLabels)
        if (enabled) labels.add(key)
        else labels.delete(key)
        simulatorUser.preferences.telegramAgentLabels = [...labels]
      }
      if (body.teeOnly !== undefined) {
        simulatorUser.preferences.teeOnly = body.teeOnly
      }
      if (body.preferredModels) {
        simulatorUser.preferences.preferredModels = {
          ...simulatorUser.preferences.preferredModels,
          ...body.preferredModels,
        }
      }
      if (body.voice) {
        simulatorUser.preferences.voice = {
          ...simulatorUser.preferences.voice,
          ...body.voice,
        }
      }
      if (body.reasoningEffort !== undefined) {
        simulatorUser.preferences.reasoningEffort = body.reasoningEffort
      }
    }
    return {
      handled: true,
      status: 200,
      body: simulatorUserResponse(),
    }
  }

  if (/^\/api\/v2\/users\/[^/]+\/profile$/.test(path)) {
    if (method !== "PATCH") return { handled: true, status: 405 }

    const body = (options.body ?? {}) as {
      profileDescription?: string
      profileLinks?: Array<{ title: string; url: string }>
    }
    if (body.profileDescription !== undefined) {
      simulatorUser.profileDescription = body.profileDescription
    }
    if (body.profileLinks !== undefined) {
      simulatorUser.profileLinks = body.profileLinks
    }
    return {
      handled: true,
      status: 200,
      body: simulatorUserResponse(),
    }
  }

  if (/^\/api\/v2\/users\/[^/]+\/profile\/avatar$/.test(path)) {
    if (method !== "DELETE") return { handled: true, status: 405 }

    clearSimulatorProfileAvatar()
    return {
      handled: true,
      status: 200,
      body: simulatorUserResponse(),
    }
  }

  if (/^\/api\/v2\/users\/[^/]+\/tos-status/.test(path)) {
    return {
      handled: true,
      status: 200,
      body: simulatorTerms.status("2.0-simulator", simulatorTimestamp),
    }
  }

  if (/^\/api\/v2\/users\/[^/]+\/conversation-count/.test(path)) {
    return {
      handled: true,
      status: 200,
      body: {
        count: benchmarkSpaceForPath(path)
          ? largeSpaceMemoryCount(
              LARGE_SPACE_SPECS[benchmarkSpaceForPath(path)!]
            )
          : isPersonalityReadScenario()
            ? PERSONALITY_READ_CONVERSATIONS
            : 0,
      },
    }
  }

  if (/^\/api\/v4\/users\/[^/]+\/prompt-stats/.test(path)) {
    return {
      handled: true,
      status: 200,
      body: {
        medianInputTokens: 0,
        medianOutputTokens: 0,
        source: "global",
      },
    }
  }

  if (
    method === "GET" &&
    /^\/api\/v4\/users\/[^/]+\/google\/status$/.test(path)
  ) {
    return {
      handled: true,
      status: 200,
      body: getSimulatorGoogleStatus(),
    }
  }

  if (method === "GET" && /^\/api\/v5\/users\/[^/]+\/connections$/.test(path)) {
    return {
      handled: true,
      status: 200,
      body: { connections: [] },
    }
  }

  if (
    method === "GET" &&
    /^\/api\/v2\/users\/[^/]+\/composio\/recommendations$/.test(path)
  ) {
    return {
      handled: true,
      status: 200,
      body: { apps: [], basis: "popular" },
    }
  }
  const composioCatalogMatch = path.match(
    /^\/api\/v2\/users\/[^/]+\/composio\/apps(?:\?([^#]*))?$/
  )
  if (method === "GET" && composioCatalogMatch) {
    const params = new URLSearchParams(composioCatalogMatch[1] ?? "")
    const query = (params.get("query") ?? "").toLowerCase()
    const status = params.get("status") ?? ""
    const category = params.get("category") ?? ""
    const slugs = new Set(
      (params.get("slugs") ?? "")
        .split(",")
        .map((slug) => slug.trim())
        .filter(Boolean)
    )
    const established = [
      {
        slug: "gmail",
        name: "Gmail",
        description: "Read, draft, and send email from Ditto.",
        categories: ["Productivity", "Communication"],
        toolCount: 42,
        triggerCount: 3,
        authSchemes: ["OAUTH2"],
        noAuth: false,
        iconUrl: "https://assets.heyditto.ai/apps/gmail.png",
        source: "composio",
        connections: [
          {
            id: "sim-gmail",
            status: "ACTIVE",
            alias: "maya@example.com",
            label: "Personal",
            identity: { email: "maya@example.com", name: "Maya Rivera" },
          },
        ],
        connectionStatus: "connected",
        maxConnections: 10,
      },
      {
        slug: "notion",
        name: "Notion",
        description: "Search, create, and update pages and databases.",
        categories: ["Productivity"],
        toolCount: 53,
        triggerCount: 0,
        authSchemes: ["OAUTH2"],
        noAuth: false,
        iconUrl: "https://assets.heyditto.ai/apps/notion.png",
        source: "composio",
        connections: [],
        connectionStatus: "available",
        maxConnections: 10,
      },
      // A provider that needs an admin to install its app before anyone can
      // sign in (DITTO-2063).
      {
        slug: "monday",
        name: "Monday",
        description: "Plan and track work on boards, items, and updates.",
        setupInstructions:
          "Before anyone can connect, an admin of your monday.com workspace has to install Composio.",
        installUrl:
          "https://auth.monday.com/oauth2/authorize?client_id=simulator&response_type=install",
        categories: ["Project management"],
        toolCount: 122,
        triggerCount: 0,
        authSchemes: ["OAUTH2"],
        noAuth: false,
        iconUrl: "https://assets.heyditto.ai/apps/monday.png",
        source: "composio",
        connections: [],
        connectionStatus: "available",
        maxConnections: 10,
      },
      {
        slug: "linear",
        name: "Linear",
        description: "Search and manage issues, projects, and comments.",
        categories: ["Developer tools", "Project management"],
        toolCount: 46,
        triggerCount: 2,
        authSchemes: ["OAUTH2"],
        noAuth: false,
        iconUrl: "https://assets.heyditto.ai/apps/linear.png",
        source: "composio",
        connections: [],
        connectionStatus: "available",
        maxConnections: 10,
      },
      {
        slug: "hubspot",
        name: "HubSpot",
        description: "Work with contacts, companies, deals, and tickets.",
        categories: ["CRM"],
        toolCount: 244,
        triggerCount: 8,
        authSchemes: ["OAUTH2"],
        noAuth: false,
        iconUrl: "https://assets.heyditto.ai/apps/hubspot.png",
        source: "composio",
        connections: [
          {
            id: "sim-hubspot-expired",
            status: "EXPIRED",
            label: "Customer support workspace",
            alias: "customer-support-team@example.com",
            identity: {
              email: "customer-support-team@example.com",
              name: "Customer support team",
            },
          },
        ],
        connectionStatus: "needs_attention",
        maxConnections: 10,
      },
      // Apps catalog tickets (DITTO-1888, 1892): a near-name, a substring
      // name, a description that mentions "target", and a Composio variant
      // of a native app.
      {
        slug: "loomio",
        name: "Loomio",
        description: "Group decision making.",
        categories: ["Collaboration"],
        toolCount: 12,
        triggerCount: 0,
        authSchemes: ["API_KEY"],
        noAuth: false,
        iconUrl: "",
        source: "composio",
        connections: [],
        connectionStatus: "available",
        maxConnections: 10,
      },
      {
        slug: "alpha_vantage",
        name: "Alpha Vantage",
        description: "Stock market data.",
        categories: ["Finance"],
        toolCount: 12,
        triggerCount: 0,
        authSchemes: ["API_KEY"],
        noAuth: false,
        iconUrl: "",
        source: "composio",
        connections: [],
        connectionStatus: "available",
        maxConnections: 10,
      },
      {
        slug: "klaviyo",
        name: "Klaviyo",
        description: "Send targeted email to the right target audience.",
        categories: ["Marketing"],
        toolCount: 12,
        triggerCount: 0,
        authSchemes: ["API_KEY"],
        noAuth: false,
        iconUrl: "",
        source: "composio",
        connections: [],
        connectionStatus: "available",
        maxConnections: 10,
      },
      {
        slug: "github_mcp",
        name: "GitHub MCP",
        description: "Repositories, issues and pull requests.",
        categories: ["Developer tools"],
        toolCount: 12,
        triggerCount: 0,
        authSchemes: ["API_KEY"],
        noAuth: false,
        iconUrl: "",
        source: "composio",
        connections: [],
        connectionStatus: "available",
        maxConnections: 10,
      },
    ]
    // The empty account has connected nothing; it does see the Google
    // Workspace services the onboarding bundle offers, and whatever it
    // connects during the session reads back as connected.
    const catalog = isEmptyAccountScenario()
      ? [
          ...SIMULATOR_EMPTY_GOOGLE_APPS,
          ...established.filter((app) => app.slug !== "gmail"),
        ].map((app) =>
          isSimulatorComposioConnected(app.slug)
            ? {
                ...app,
                connections: [
                  {
                    id: `sim-${app.slug}`,
                    status: "ACTIVE" as const,
                    alias: "new@example.com",
                    label: "New account",
                    identity: { email: "new@example.com", name: "New" },
                  },
                ],
                connectionStatus: "connected" as const,
              }
            : {
                ...app,
                connections: [],
                connectionStatus: "available" as const,
              }
        )
      : established
    // Renamed accounts (PATCH …/connections/:id in routes/connectionsApps.ts).
    const filtered = catalog
      .map((app) => withSimulatorComposioAliases(app))
      .filter(
        (app) =>
          (!slugs.size || slugs.has(app.slug)) &&
          // Same rule as the backend: names, not descriptions.
          (!query || catalogSearchRank(app, query) !== CATALOG_SEARCH_MISS) &&
          (!status || app.connectionStatus === status) &&
          (!category || app.categories.includes(category))
      )
    if (query)
      filtered.sort(
        (left, right) =>
          catalogSearchRank(left, query) - catalogSearchRank(right, query)
      )
    return {
      handled: true,
      status: 200,
      body: {
        apps: filtered,
        total: filtered.length,
        categories: [
          "Collaboration",
          "Communication",
          "CRM",
          "Developer tools",
          "Finance",
          "Marketing",
          "Productivity",
          "Project management",
        ],
      },
    }
  }

  const composioConnectMatch = path.match(
    /^\/api\/v2\/users\/[^/]+\/composio\/apps\/([^/]+)\/connect$/
  )
  if (method === "POST" && composioConnectMatch) {
    // The hosted flow cannot run here; treat the sign-in as approved so a
    // refetch shows the app connected and the onboarding meter moves.
    recordSimulatorConnection(
      "composio",
      decodeURIComponent(composioConnectMatch[1])
    )
    return {
      handled: true,
      status: 200,
      body: {
        redirectUrl: "https://connect.composio.dev/simulator",
        connectedAccountId: "sim-connected-account",
      },
    }
  }

  if (
    method === "POST" &&
    /^\/api\/v2\/users\/[^/]+\/composio\/apps\/[^/]+\/connections\/[^/]+\/complete$/.test(
      path
    )
  ) {
    return {
      handled: true,
      status: 200,
      body: {
        connectedAccountId: "sim-connected-account",
        status: "active",
        reused: false,
      },
    }
  }

  if (
    method === "DELETE" &&
    /^\/api\/v2\/users\/[^/]+\/composio\/apps\/[^/]+\/connections\/[^/]+$/.test(
      path
    )
  ) {
    return { handled: true, status: 200, body: { success: true } }
  }

  if (/^\/api\/v2\/users\/[^/]+\/github\/status/.test(path)) {
    return {
      handled: true,
      status: 200,
      body: { connected: false, connection: null },
    }
  }

  if (/^\/api\/v2\/users\/[^/]+\/github\/repos/.test(path)) {
    return { handled: true, status: 200, body: { repos: [] } }
  }

  if (/^\/api\/v4\/users\/[^/]+\/personality\/assessments/.test(path)) {
    if (isPersonalityReadScenario())
      return {
        handled: true,
        status: 200,
        body: { results: personalityReadAssessments() },
      }
    const results = isEmptyAccountScenario()
      ? []
      : [
          {
            assessmentId: "big-five",
            sessionId: "sim-personality-big-five",
            updatedAt: simulatorTimestamp,
            data: {
              assessment_id: "big-five",
              session_id: "sim-personality-big-five",
              name: "Big Five",
              description: "Core personality traits",
              completed_at: simulatorTimestamp,
              completed: true,
              started_at: 1777500000,
              questions_answered: 44,
              answers: [],
              results: {
                dimension_scores: {
                  openness: {
                    name: "Openness",
                    score: 4.4,
                    level: "High",
                    percentile: 88,
                  },
                  conscientiousness: {
                    name: "Conscientiousness",
                    score: 4.1,
                    level: "High",
                    percentile: 82,
                  },
                  extraversion: {
                    name: "Extraversion",
                    score: 3.4,
                    level: "Moderate",
                    percentile: 64,
                  },
                  agreeableness: {
                    name: "Agreeableness",
                    score: 3.9,
                    level: "High",
                    percentile: 76,
                  },
                  neuroticism: {
                    name: "Neuroticism",
                    score: 2.2,
                    level: "Low",
                    percentile: 28,
                  },
                },
                summary:
                  "Curious and organized, with a steady approach to product planning and teamwork.",
                descriptions: [
                  "Explores new ideas quickly while keeping clear structure and checklists.",
                ],
              },
            },
          },
          {
            assessmentId: "disc",
            sessionId: "sim-personality-disc",
            updatedAt: simulatorTimestamp,
            data: {
              assessment_id: "disc",
              session_id: "sim-personality-disc",
              name: "DISC",
              description: "Communication style",
              completed_at: simulatorTimestamp,
              completed: true,
              started_at: 1777500000,
              questions_answered: 28,
              answers: [],
              results: {
                profile_summary: "CD · Analytical Driver",
                profile_description:
                  "Direct and structured in decisions, balancing speed with careful checks.",
                dimension_scores: {
                  D: { name: "Dominance", score: 4.1, percentage: 78 },
                  I: { name: "Influence", score: 3.3, percentage: 58 },
                  S: { name: "Steadiness", score: 3.1, percentage: 52 },
                  C: { name: "Conscientiousness", score: 4.3, percentage: 84 },
                },
                primary_style: {
                  id: "C",
                  name: "Conscientiousness",
                  description:
                    "Focuses on accuracy, evidence, and clear plans.",
                },
                secondary_style: {
                  id: "D",
                  name: "Dominance",
                  description: "Moves quickly toward clear outcomes.",
                },
              },
            },
          },
          {
            assessmentId: "mbti",
            sessionId: "sim-personality-mbti",
            updatedAt: simulatorTimestamp,
            data: {
              assessment_id: "mbti",
              session_id: "sim-personality-mbti",
              name: "MBTI",
              description: "Personality type",
              completed_at: simulatorTimestamp,
              completed: true,
              started_at: 1777500000,
              questions_answered: 32,
              answers: [],
              results: {
                personality_type: "ENTJ",
                type_description:
                  "Strategic organizer who turns open-ended goals into clear next steps.",
                dimension_details: {
                  EI: { preference: "E", strength: 62 },
                  SN: { preference: "N", strength: 78 },
                  TF: { preference: "T", strength: 74 },
                  JP: { preference: "J", strength: 81 },
                },
              },
            },
          },
        ]
    return {
      handled: true,
      status: 200,
      body: { results },
    }
  }

  if (/^\/api\/v4\/users\/[^/]+\/personality\/job-status/.test(path)) {
    if (isPersonalityReadScenario())
      return {
        handled: true,
        status: 200,
        body: personalityReadJobStatus(SIMULATOR_USER_ID),
      }
    return {
      handled: true,
      status: 200,
      body: {
        status: {
          userId: SIMULATOR_USER_ID,
          status: "completed",
          lastAssessmentTime: simulatorTimestamp,
          messageCount: isEmptyAccountScenario() ? 0 : 48,
          completedAt: simulatorTimestamp,
        },
      },
    }
  }

  if (/^\/api\/v4\/users\/[^/]+\/personality\/rate-limit/.test(path)) {
    if (isPersonalityReadScenario())
      return { handled: true, status: 200, body: personalityReadRateLimit() }
    return {
      handled: true,
      status: 200,
      body: {
        rateLimit: {
          canRun: true,
          lastAssessmentTime: simulatorTimestamp,
          hoursRemaining: 0,
        },
      },
    }
  }

  const largeScenario = largeSpaceAccountScenario()
  const largeGraphParams = new URLSearchParams(path.split("?")[1] ?? "")
  const largeGraph =
    (largeScenario === LARGE_SPACE_20K_SCENARIO ||
      largeScenario === LARGE_SPACE_50K_SCENARIO) &&
    ["app_ditto_simulator", "omniaura/ditto"].includes(
      largeGraphParams.get("kg") ?? largeGraphParams.get("graph") ?? ""
    )
  const benchmarkScenario = largeScenario as
    | typeof LARGE_SPACE_20K_SCENARIO
    | typeof LARGE_SPACE_50K_SCENARIO
  const graphSubjectCount = largeGraph
    ? Math.ceil(
        largeSpaceMemoryCount(LARGE_SPACE_SPECS[benchmarkScenario]) / 10
      )
    : simulatorTopSubjects.length
  const graphSubjectAt = (index: number) =>
    largeGraph
      ? applySimulatorSubjectEdits(largeSpaceSubject(benchmarkScenario, index)!)
      : simulatorTopSubjects[index]
  // Count, prefix and overview responses never materialize the full corpus.
  const graphSubjects = largeGraph
    ? /\/kg\/graph(?:\?|$)/.test(path) &&
      largeGraphParams.get("mode") !== "overview"
      ? largeSpaceSubjects(benchmarkScenario).map(applySimulatorSubjectEdits)
      : []
    : simulatorTopSubjects

  if (/^\/api\/v4\/users\/[^/]+\/memories\/top-subjects(?:\?|$)/.test(path)) {
    const params = new URLSearchParams(path.split("?")[1] ?? "")
    const limit = Math.min(
      15,
      Math.max(Math.floor(Number(params.get("limit") ?? "7")) || 7, 1)
    )
    const memoryLimit = Math.min(
      100,
      Math.max(Math.floor(Number(params.get("memoryLimit") ?? "20")) || 20, 1)
    )
    const subjects = Array.from(
      { length: Math.min(limit, graphSubjectCount) },
      (_, i) => graphSubjectAt(i)
    )
    const memories = largeGraph
      ? largeSpaceMemoryPage(
          largeScenario as
            | typeof LARGE_SPACE_20K_SCENARIO
            | typeof LARGE_SPACE_50K_SCENARIO,
          0,
          memoryLimit
        ).items
      : simulatorTopSubjectMemories.slice(0, memoryLimit)
    const details = largeGraph
      ? Object.fromEntries(
          memories.map((memory, i) => {
            const subject = graphSubjectAt(Math.floor(i / 10))
            return [
              memory.id,
              {
                id: memory.id,
                firestorePairId: memory.id,
                title: `Router task ${i + 1}`,
                description:
                  "Synthetic Router history, with tool trace and links.",
                timestamp: memory.timestamp,
                subjects: subject
                  ? [
                      {
                        ...subject,
                        subjectText: subject.title,
                        isKeySubject: false,
                      },
                    ]
                  : [],
              },
            ]
          })
        )
      : simulatorTopSubjectDetails
    return {
      handled: true,
      status: 200,
      body: {
        memories,
        details,
        subjects,
        externalMemories: simulatorExternalMemories
          .slice(0, 1)
          .map((memory) => ({ ...memory, similarity: 0.72 })),
      },
    }
  }

  if (/^\/api\/v4\/users\/[^/]+\/kg\/atlas\/status(?:\?|$)/.test(path)) {
    return {
      handled: true,
      status: 200,
      body: {
        lastBuiltAt: simulatorTimestamp,
        graphStale: false,
        pendingCount: 0,
        pendingSubjects: [],
        totalSubjects: graphSubjectCount,
        edgeCount: largeGraph
          ? [1, 32, 97].reduce(
              (sum, delta) => sum + Math.max(0, graphSubjectCount - delta),
              0
            )
          : Math.max(0, graphSubjectCount - 1),
      },
    }
  }

  // Memories "Map" — subject knowledge graph (nodes + edges).
  if (/^\/api\/v4\/users\/[^/]+\/kg\/graph(?:\?|$)/.test(path)) {
    const params = new URLSearchParams(path.split("?")[1] ?? "")
    if (demoMemoryPersonaActive() && !largeGraph)
      return {
        handled: true,
        status: 200,
        body: demoPersonaGraph(params, isSimulatorPairDeleted),
      }
    // Split subjects across a couple of persisted clusters so the cluster-name
    // overlay + legend are exercised (mirrors the backend's clusterId/clusters
    // payload). Cluster 0 is the larger "core" region; cluster 1 the rest.
    const clusterIdFor = (i: number) =>
      largeGraph ? i % 32 : i % 3 === 2 ? 1 : 0
    const nodes = graphSubjects.map((s, i) => ({
      id: s.id,
      title: s.title,
      description: s.description,
      pairCount: s.pairCount,
      isKey: i === 0,
      clusterId: clusterIdFor(i),
      sourceMix: {
        Ditto: Math.ceil(s.pairCount / 2),
        ChatGPT: s.pairCount >> 1,
      },
    }))
    const root = graphSubjects[0]?.id
    const edges = largeGraph
      ? nodes.flatMap((node, i) =>
          [1, 32, 97]
            .filter((delta) => i + delta < nodes.length)
            .map((delta) => ({
              src: node.id,
              dst: nodes[i + delta].id,
              type: delta === 32 ? "semantic" : "cooccur",
              weight: 0.5,
              pairCount: node.pairCount,
            }))
        )
      : graphSubjects.slice(1).map((s, i) => ({
          src: root,
          dst: s.id,
          type: i % 2 === 0 ? "cooccur" : "semantic",
          weight: 0.4 + i * 0.1,
          pairCount: s.pairCount,
        }))
    const sizeOf = (cid: number) =>
      largeGraph
        ? Math.max(0, Math.ceil((graphSubjectCount - cid) / 32))
        : graphSubjects.filter((_, i) => clusterIdFor(i) === cid).length
    // One confident cluster and one deliberately borderline (below the tentative
    // threshold) so the map exercises both the solid and "emerging" render paths.
    const clusters = largeGraph
      ? Array.from({ length: 32 }, (_, id) => ({
          id,
          label: `Synthetic workstream ${id + 1}`,
          size: sizeOf(id),
          coherence: 0.8,
        }))
      : [
          {
            id: 0,
            label: "Daily Life & Planning",
            size: sizeOf(0),
            coherence: 0.82,
          },
          { id: 1, label: "Work & Projects", size: sizeOf(1), coherence: 0.45 },
        ].filter((c) => c.size > 0)
    const clusterEdges =
      clusters.length > 1 ? [{ src: 0, dst: 1, weight: 0.5 }] : []
    if (params.get("mode") === "overview") {
      return {
        handled: true,
        status: 200,
        body: {
          nodes: [],
          edges: [],
          clusters: clusters.map((cluster) => ({
            ...cluster,
            fingerprint: `simulator-${cluster.id}`,
          })),
          clusterEdges,
          hasMoreClusters: false,
        },
      }
    }
    if (params.get("mode") === "cluster") {
      const clusterId = Number(params.get("clusterId"))
      if (params.get("fingerprint") !== `simulator-${clusterId}`) {
        return { handled: true, status: 409, body: { error: "Stale cluster" } }
      }
      const matchingNodes = nodes.filter((node) => node.clusterId === clusterId)
      const visibleNodes = matchingNodes.slice(0, 60)
      const ids = new Set(visibleNodes.map((node) => node.id))
      return {
        handled: true,
        status: 200,
        body: {
          nodes: visibleNodes,
          edges: edges
            .filter((edge) => ids.has(edge.src) && ids.has(edge.dst))
            .slice(0, 300),
          clusters: clusters.filter((cluster) => cluster.id === clusterId),
          clusterEdges: [],
          hasMoreSubjects: matchingNodes.length > visibleNodes.length,
        },
      }
    }
    return {
      handled: true,
      status: 200,
      body: { nodes, edges, clusters, clusterEdges },
    }
  }

  // Memories "Insights" — latest insight report.
  if (/^\/api\/v4\/users\/[^/]+\/insights\/latest(?:\?|$)/.test(path)) {
    return {
      handled: true,
      status: 200,
      // `?demo` after a ChatGPT import: the persona's own report.
      body:
        simulatorDemoMode() && demoChatGPTImported()
          ? demoChatGPTImportInsight(simulatorTimestamp)
          : simulatorInsightReport,
    }
  }

  // Memories "Insights" — browsable report history (newest first). Also serves
  // the POST /insights/generate path (returns a scoped report when a scope body
  // is sent, otherwise the whole-graph report).
  if (/^\/api\/v4\/users\/[^/]+\/insights\/generate(?:\?|$)/.test(path)) {
    const scope = (options.body ?? {}) as {
      start?: string
      end?: string
      subjectIds?: string[]
    }
    const hasScope =
      Boolean(scope.start) ||
      Boolean(scope.end) ||
      (Array.isArray(scope.subjectIds) && scope.subjectIds.length > 0)
    return {
      handled: true,
      status: 200,
      body: hasScope
        ? { ...simulatorScopedInsightReport, scope }
        : simulatorInsightReport,
    }
  }
  if (/^\/api\/v4\/users\/[^/]+\/insights(?:\?|$)/.test(path)) {
    return {
      handled: true,
      status: 200,
      body: [simulatorInsightReport, simulatorScopedInsightReport],
    }
  }

  if (path === "/api/v4/region/status") {
    return {
      handled: true,
      status: 200,
      body: {
        countryCode: "US",
        regionNotice: null,
        blocked: false,
      },
    }
  }

  if (/^\/api\/v3\/users\/[^/]+\/app-preferences\/whats-new/.test(path)) {
    if (method === "POST") {
      return { handled: true, status: 204 }
    }
    return {
      handled: true,
      status: 200,
      body: { dismissedVersions: [] },
    }
  }

  const discordPinnedMatch = path.match(
    /^\/api\/v3\/users\/([^/]+)\/app-preferences\/discord-pinned-channels/
  )
  if (discordPinnedMatch) {
    const uid =
      String(options.headers?.["x-simulator-uid"] ?? "").trim() ||
      decodeURIComponent(discordPinnedMatch[1] ?? "simulator")
    if (method === "PUT") {
      const body = (options.body ?? {}) as {
        servers?: Record<string, string[]>
      }
      const next = {
        servers:
          body.servers && typeof body.servers === "object" ? body.servers : {},
        updatedAt: new Date().toISOString(),
      }
      simulatorDiscordPinnedChannels.set(uid, next)
      return { handled: true, status: 200, body: next }
    }
    const existing = simulatorDiscordPinnedChannels.get(uid) ?? {
      servers: {},
      updatedAt: null,
    }
    return {
      handled: true,
      status: 200,
      body: existing,
    }
  }

  const discordServerOrderMatch = path.match(
    /^\/api\/v3\/users\/([^/]+)\/app-preferences\/discord-server-order/
  )
  if (discordServerOrderMatch) {
    const uid =
      String(options.headers?.["x-simulator-uid"] ?? "").trim() ||
      decodeURIComponent(discordServerOrderMatch[1] ?? "simulator")
    if (method === "PUT") {
      const body = (options.body ?? {}) as {
        serverOrder?: string[]
      }
      const next = {
        serverOrder: Array.isArray(body.serverOrder)
          ? body.serverOrder.filter((v): v is string => typeof v === "string")
          : [],
        updatedAt: new Date().toISOString(),
      }
      simulatorDiscordServerOrder.set(uid, next)
      return { handled: true, status: 200, body: next }
    }
    const existing = simulatorDiscordServerOrder.get(uid) ?? {
      serverOrder: [],
      updatedAt: null,
    }
    return {
      handled: true,
      status: 200,
      body: existing,
    }
  }

  const sessionMutationMatch = path.match(
    /^\/api\/v3\/users\/[^/]+\/sessions(?:\/([^/?]+))?(?:\?|$)/
  )
  if (sessionMutationMatch && method === "POST" && !sessionMutationMatch[1]) {
    const body = (options.body ?? {}) as {
      title?: string
      thoughtTrainItems?: unknown[]
      metadata?: Record<string, unknown>
      clientRequestID?: string
    }
    return {
      handled: true,
      status: 200,
      body: createSimulatorSession(body),
    }
  }
  if (sessionMutationMatch && method === "PATCH" && sessionMutationMatch[1]) {
    const body = (options.body ?? {}) as {
      title?: string
      status?: string
      pinned?: boolean
      metadata?: Record<string, unknown>
    }
    const updated = updateSimulatorSession(
      decodeURIComponent(sessionMutationMatch[1]),
      body
    )
    return {
      handled: true,
      status: updated ? 200 : 404,
      body: updated ?? { error: "Session not found" },
    }
  }
  if (sessionMutationMatch?.[1] && method === "GET") {
    const found = findSimulatorSession(
      decodeURIComponent(sessionMutationMatch[1])
    )
    return {
      handled: true,
      status: found ? 200 : 404,
      body: found ?? { error: "Session not found" },
    }
  }
  if (sessionMutationMatch && method === "GET") {
    const params = new URLSearchParams(path.split("?")[1] ?? "")
    return {
      handled: true,
      status: 200,
      body: listSimulatorSessions(params),
    }
  }

  if (
    method === "GET" &&
    /^\/api\/v2\/users\/[^/]+\/agent\/jobs(?:\?|$)/.test(path)
  ) {
    return {
      handled: true,
      status: 200,
      body: { jobs: [], total: 0 },
    }
  }

  if (/^\/api\/v2\/users\/[^/]+\/agent\/jobs\/[^/]+\/events/.test(path)) {
    return {
      handled: true,
      status: 200,
      body: { events: [] },
    }
  }

  if (/^\/api\/v2\/users\/[^/]+\/prompt\/status/.test(path)) {
    return {
      handled: true,
      status: 200,
      body: { isStreaming: false },
    }
  }

  if (
    method === "GET" &&
    /^\/api\/v2\/users\/[^/]+\/agent\/jobs(?:\?|$)/.test(path)
  ) {
    return {
      handled: true,
      status: 200,
      body: { jobs: [], total: 0 },
    }
  }

  if (/^\/api\/v2\/users\/[^/]+\/conversations(?:\?|$)/.test(path)) {
    const params = new URLSearchParams(path.split("?")[1] ?? "")
    const sessionId = params.get("session_id") || "main"
    return {
      handled: true,
      status: 200,
      body: listSimulatorConversations(sessionId, params),
    }
  }

  const deleteConversationMatch = path.match(
    /^\/api\/v4\/users\/[^/]+\/conversations\/([^/?]+)(?:\?|$)/
  )
  if (method === "DELETE" && deleteConversationMatch) {
    const pairID = decodeURIComponent(deleteConversationMatch[1] ?? "")
    // The `?demo` persona's memories live outside the chat sessions.
    const personaPair =
      isDemoPersonaPair(pairID) && !isSimulatorPairDeleted(pairID)
    if (personaPair) markSimulatorPairDeleted(pairID)
    const deleted = deleteSimulatorConversation(pairID) || personaPair
    return {
      handled: true,
      status: 200,
      body: {
        success: deleted,
        message: deleted
          ? "Conversation deleted successfully"
          : "Conversation not found",
        cleanupStats: {
          firestoreDeleted: deleted,
          kgPairDeleted: deleted,
          subjectsOrphaned: 0,
          attachmentsClean: true,
          orphanPairsCleaned: 0,
          orphanSubjectsCleaned: 0,
        },
      },
    }
  }

  const openedPairID = path.match(
    /^\/api\/v5\/users\/[^/]+\/conversations\/([^/?]+)(?:\?|$)/
  )?.[1]
  const bookmarkedMemory =
    openedPairID && method === "GET"
      ? simulatorBookmarkedMemory(decodeURIComponent(openedPairID))
      : undefined
  if (bookmarkedMemory)
    return { handled: true, status: 200, body: { memory: bookmarkedMemory } }

  if (/^\/api\/v5\/memories\/[^?]+/.test(path)) {
    const sourcePairID = getSourcePairIdFromPath(path)
    if (!sourcePairID) {
      return {
        handled: true,
        status: 404,
        body: { error: "memory not found" },
      }
    }
    return {
      handled: true,
      status: 200,
      body: { memory: simulatorMemoryForSourcePairID(sourcePairID) },
    }
  }

  // Unified memory search — the Search surface reaches subjects and memories
  // through these two endpoints (see useUnifiedMemorySearch). Without mocks the
  // surface falls through to a real backend and renders nothing but Settings
  // matches, which is exactly the gap the V2 search surface used to have.
  if (
    method === "GET" &&
    /^\/api\/v4\/users\/[^/]+\/kg\/subjects\/search(?:\?|$)/.test(path)
  ) {
    const params = new URLSearchParams(path.split("?")[1] ?? "")
    const query = (params.get("query") ?? params.get("q") ?? "")
      .trim()
      .toLowerCase()
    const results =
      query.length < 2
        ? []
        : [
            ...simulatorSearchSubjects.filter((subject) =>
              subject.subjectText.toLowerCase().includes(query)
            ),
            ...(demoMemoryPersonaActive()
              ? []
              : searchSimulatorSubjects(query)),
          ]
    return {
      handled: true,
      status: 200,
      body: {
        results,
        metadata: { query, topK: 10, minSimilarity: 0.2 },
      },
    }
  }

  if (
    method === "GET" &&
    /^\/api\/v4\/users\/[^/]+\/memories\/search-with-details(?:\?|$)/.test(path)
  ) {
    const params = new URLSearchParams(path.split("?")[1] ?? "")
    const query = (params.get("queries") ?? "").trim().toLowerCase()
    const memories =
      query.length < 2
        ? []
        : simulatorSearchMemories.filter((memory) =>
            [...(memory.input ?? []), ...(memory.output ?? [])]
              .map((part) => part.content)
              .join(" ")
              .toLowerCase()
              .includes(query)
          )
    return {
      handled: true,
      status: 200,
      body: { memories, details: {}, externalMemories: [] },
    }
  }

  const publicFriendProfileMatch = path.match(
    /^\/api\/v4\/profile\/([^/?]+)(?:\?|$)/
  )
  if (method === "GET" && publicFriendProfileMatch) {
    const username = decodeURIComponent(
      publicFriendProfileMatch[1]
    ).toLowerCase()
    const profile = simulatorFriendDirectory.find(
      (user) => user.username.toLowerCase() === username
    )
    if (!profile) {
      return {
        handled: true,
        status: 404,
        body: { error: "profile not found" },
      }
    }
    return {
      handled: true,
      status: 200,
      body: {
        uid: profile.uid,
        username: profile.username,
        first_name: profile.firstName,
        last_name: profile.lastName,
        avatar_url: profile.avatarURL,
      },
    }
  }

  if (method === "GET" && path.startsWith("/api/v4/users/search")) {
    const params = new URLSearchParams(path.split("?")[1] ?? "")
    const query = (params.get("q") ?? "").trim().toLowerCase()
    const matches =
      query.length < 2
        ? []
        : simulatorFriendDirectory.filter((user) => {
            const fullName = `${user.firstName} ${user.lastName}`.toLowerCase()
            return (
              user.username.toLowerCase().startsWith(query) ||
              fullName.startsWith(query) ||
              user.email.toLowerCase() === query
            )
          })
    return {
      handled: true,
      status: 200,
      // The real search endpoint returns snake_case name fields, unlike the
      // friends endpoints.
      body: matches.slice(0, 20).map((user) => ({
        uid: user.uid,
        username: user.username,
        first_name: user.firstName,
        last_name: user.lastName,
      })),
    }
  }

  if (/^\/api\/v4\/users\/[^/]+\/friends\/requests(?:\?|$)/.test(path)) {
    const params = new URLSearchParams(path.split("?")[1] ?? "")
    const direction = params.get("direction") ?? "all"
    return {
      handled: true,
      status: 200,
      body: simulatorFriendships.filter(
        (item) =>
          item.status === "pending" &&
          (direction === "all" || item.direction === direction)
      ),
    }
  }

  const friendshipDetailMatch = path.match(
    /^\/api\/v4\/users\/[^/]+\/friends\/(\d+)(?:\?|$)/
  )
  if (friendshipDetailMatch) {
    const friendshipId = Number(friendshipDetailMatch[1])
    const friendship = simulatorFriendships.find(
      (item) => item.id === friendshipId
    )
    if (!friendship) {
      return {
        handled: true,
        status: 404,
        body: { error: "friendship not found" },
      }
    }
    if (method === "PATCH") {
      const body = (options.body ?? {}) as { status?: string }
      const nextStatus = body.status === "blocked" ? "blocked" : "accepted"
      simulatorFriendships = simulatorFriendships.map((item) =>
        item.id === friendshipId
          ? { ...item, status: nextStatus, updatedAt: new Date().toISOString() }
          : item
      )
      return { handled: true, status: 204 }
    }
    if (method === "DELETE") {
      simulatorFriendships = simulatorFriendships.filter(
        (item) => item.id !== friendshipId
      )
      return { handled: true, status: 204 }
    }
    return { handled: true, status: 405 }
  }

  if (/^\/api\/v4\/users\/[^/]+\/friends(?:\?|$)/.test(path)) {
    if (method === "POST") {
      const body = (options.body ?? {}) as {
        username?: string
        email?: string
      }
      const username = (body.username ?? "").trim().toLowerCase()
      const email = (body.email ?? "").trim().toLowerCase()
      const target = simulatorFriendDirectory.find((user) =>
        username
          ? user.username.toLowerCase() === username
          : user.email.toLowerCase() === email
      )
      if (!target && !email) {
        return {
          handled: true,
          status: 400,
          body: { error: "user not found" },
        }
      }
      const counterpart = target ? toSimulatorFriendUser(target) : null
      if (
        counterpart &&
        simulatorFriendships.some(
          (item) => item.friend?.uid === counterpart.uid
        )
      ) {
        return {
          handled: true,
          status: 409,
          body: { error: "friendship already exists" },
        }
      }
      const now = new Date().toISOString()
      const friendship: SimulatorFriendship = {
        id: ++simulatorFriendshipIdCounter,
        status: "pending",
        direction: "outgoing",
        requester: simulatorSelfFriendUser,
        recipient: counterpart,
        friend: counterpart,
        friendEmail: counterpart ? null : email || null,
        createdAt: now,
        updatedAt: now,
      }
      simulatorFriendships = [...simulatorFriendships, friendship]
      return { handled: true, status: 201, body: friendship }
    }
    return {
      handled: true,
      status: 200,
      body: simulatorFriendships.filter((item) => item.status === "accepted"),
    }
  }

  const shareAccessDetailMatch = path.match(
    /^\/api\/v4\/users\/[^/]+\/shares\/([^/]+)\/access\/([^/?]+)(?:\?|$)/
  )
  if (shareAccessDetailMatch) {
    if (method !== "DELETE") return { handled: true, status: 405 }
    const accessId = decodeURIComponent(shareAccessDetailMatch[2])
    simulatorShareAccessGrants = simulatorShareAccessGrants.filter(
      (grant) => grant.id !== accessId
    )
    return { handled: true, status: 204 }
  }

  const shareAccessMatch = path.match(
    /^\/api\/v4\/users\/[^/]+\/shares\/([^/]+)\/access(?:\?|$)/
  )
  if (shareAccessMatch) {
    const shareId = decodeURIComponent(shareAccessMatch[1])
    if (method === "POST") {
      const body = (options.body ?? {}) as {
        username?: string
        permission?: string
      }
      const username = (body.username ?? "").trim().toLowerCase()
      const target = simulatorFriendDirectory.find(
        (user) => user.username.toLowerCase() === username
      )
      if (!target) {
        return {
          handled: true,
          status: 400,
          body: { error: "user not found" },
        }
      }
      const grant: SimulatorShareAccessGrant = {
        id: `sim-share-access-${++simulatorShareAccessIdCounter}`,
        share_id: shareId,
        granted_to_user_id: target.uid,
        granted_to_email: null,
        permission: body.permission || "view",
        created_at: new Date().toISOString(),
      }
      simulatorShareAccessGrants = [...simulatorShareAccessGrants, grant]
      return { handled: true, status: 201, body: grant }
    }
    if (method === "GET") {
      return {
        handled: true,
        status: 200,
        body: simulatorShareAccessGrants.filter(
          (grant) => grant.share_id === shareId
        ),
      }
    }
    return { handled: true, status: 405 }
  }

  if (/^\/api\/v4\/users\/[^/]+\/collections/.test(path)) {
    return {
      handled: true,
      status: 200,
      body: { collections: simulatorCollections },
    }
  }

  if (/^\/api\/v4\/users\/[^/]+\/bookmarks/.test(path)) {
    return {
      handled: true,
      status: 200,
      body: { bookmarks: simulatorBookmarks },
    }
  }

  if (path.startsWith("/api/v5/home/away-mail")) {
    const answer = simulatorAwayMail(path, options.body)
    return { handled: true, status: answer.status, body: answer.body }
  }

  // Ditto speaks first (DITTO-2887). Off unless ?awayDigest is set; it must
  // never reach a real backend from a harness.
  if (path === "/api/v5/home/away-digest" && method === "POST") {
    const event = ((options.body ?? {}) as { event?: string }).event
    const mode = simulatorAwayDigestMode()
    if (event === "choice" && (mode === "speak" || mode === "empty")) {
      const { choice, index, target, until } = options.body as {
        choice: string
        index?: number
        target?: "email" | "workflow" | "update"
        until?: string
      }
      // The server refuses a snooze without a time as well.
      if (choice === "snooze" && !Date.parse(until ?? ""))
        return { handled: true, status: 400, body: {} }
      sessionStorage.setItem(
        "sim-away-" + (target ? target + "-" : "") + (index ?? "summary"),
        choice === "snooze" ? `snooze ${until}` : choice
      )
      return { handled: true, status: 200, body: { state: "saved" } }
    }
    if (event === "seen") return { handled: true, status: 204 }
    if (mode === null)
      return { handled: true, status: 200, body: { state: "off" } }
    if (mode === "quiet")
      return { handled: true, status: 200, body: { state: "quiet" } }
    const message =
      mode === "empty"
        ? {
            pairId: "sim-away-digest-1",
            text: "While you were away, one message was sent on your behalf through Telegram. Nothing is waiting on you.",
            awaySince: new Date(Date.now() - 3600_000).toISOString(),
            createdAt: new Date().toISOString(),
            counts: {
              finishedJobs: 0,
              agentSends: 1,
              waitingChats: 0,
              needsYou: 0,
            },
          }
        : {
            pairId: "sim-away-digest-1",
            text: "Sam and Priya are waiting on you in Telegram, and one email draft needs your OK. I also finished the Q4 planning summary you asked for. Want help replying to Sam first?",
            awaySince: new Date(Date.now() - 3 * 3600_000).toISOString(),
            createdAt: new Date().toISOString(),
            counts: {
              finishedJobs: 1,
              agentSends: 0,
              waitingChats: 2,
              needsYou: 1,
            },
          }
    const state = simulatorAwayDigestSpoken ? "recent" : "new"
    simulatorAwayDigestSpoken = true
    return { handled: true, status: 200, body: { state, message } }
  }

  // Engagement batches (src/lib/engagement.ts) leave every chat surface; the
  // harnesses must not send them to a real backend.
  if (path === "/api/v5/engagement/events" && method === "POST") {
    return { handled: true, status: 200, body: { stored: 0, dropped: 0 } }
  }

  // Cross-agent Files feed. The real endpoint replaced a client fan-out of one
  // request per agent (~1000 of them); the simulator must serve it or the
  // scroll/stability harnesses fall through to a real backend.
  if (path.startsWith("/api/v5/artifacts/recent") && method === "GET") {
    const url = new URL(path, "http://simulator.local")
    const limit = Number(url.searchParams.get("limit") ?? "100") || 100
    const q = url.searchParams.get("q") ?? ""
    const includeConnectors =
      url.searchParams.get("includeConnectorThreads") !== "false"
    const kind = url.searchParams.get("kind") ?? ""
    const projectParam = url.searchParams.get("project") ?? ""
    const cursor = url.searchParams.get("cursor") ?? ""
    const matches = simulatorArtifacts
      .filter((artifact) => {
        if (!includeConnectors && artifact.agentId.startsWith("external:tele"))
          return false
        // kind/project are applied HERE because the backend applies them in
        // SQL. A mock that ignores them hands the client a page it then cuts
        // down itself, which hides exactly the class of bug this endpoint's
        // own comment warns about: a full page looking short, and a category
        // looking empty while matching rows sit behind the cursor.
        if (kind && !simulatorArtifactMatchesKind(artifact, kind)) return false
        if (projectParam === "true" && !simulatorArtifactProjectDir(artifact))
          return false
        if (projectParam === "false" && simulatorArtifactProjectDir(artifact))
          return false
        return matchesSearchWords(`${artifact.title} ${artifact.path}`, q)
      })
      .slice()
      // Mirror the backend's ORDER BY updated_at DESC, id DESC exactly. A
      // comparator that returns -1 for ties is not a total order, and the
      // fixtures all share one timestamp — so the feed order (and therefore
      // the Files agent-filter option order, which is derived from it) came
      // out different run to run.
      .sort((a, b) => {
        if (a.updatedAt !== b.updatedAt)
          return a.updatedAt < b.updatedAt ? 1 : -1
        if (a.id === b.id) return 0
        return a.id < b.id ? 1 : -1
      })
    // Keyset paging over an opaque cursor, same contract as the backend:
    // base64("<updatedAt>|<id>") and a hasMore flag.
    let start = 0
    if (cursor) {
      const decoded = atob(cursor.replace(/-/g, "+").replace(/_/g, "/"))
      const lastID = decoded.split("|")[1] ?? ""
      const index = matches.findIndex((artifact) => artifact.id === lastID)
      // An unknown cursor must end the walk, not silently restart it: serving
      // page 1 again with hasMore:true is an endless duplicate-page loop.
      start = index >= 0 ? index + 1 : matches.length
    }
    const pageItems = matches.slice(start, start + limit)
    const hasMore = start + limit < matches.length
    const last = pageItems.at(-1)
    const nextCursor =
      hasMore && last
        ? btoa(`${last.updatedAt}|${last.id}`)
            .replace(/\+/g, "-")
            .replace(/\//g, "_")
            .replace(/=+$/, "")
        : ""
    return {
      handled: true,
      status: 200,
      body: {
        items: pageItems.map((artifact) => ({
          ...artifact,
          projectDir:
            typeof (artifact.metadata as Record<string, unknown> | undefined)
              ?.projectDir === "string"
              ? (artifact.metadata as Record<string, string>).projectDir
              : "",
          ...(isBookmarkArtifact(artifact as unknown as AgentArtifact)
            ? { bookmark: simulatorRecentBookmark(artifact) }
            : {}),
        })),
        nextCursor,
        hasMore,
      },
    }
  }

  // Cross-agent projects grid.
  if (path.startsWith("/api/v5/artifacts/projects") && method === "GET") {
    const byDir = new Map<string, Record<string, unknown>>()
    const managedRepositories = new Set<string>()
    for (const artifact of simulatorArtifacts) {
      const meta = (artifact.metadata ?? {}) as Record<string, unknown>
      const dir = typeof meta.projectDir === "string" ? meta.projectDir : ""
      if (!dir) continue
      if (meta.isRepoArchive === true || meta.isRepoPlaceholder === true)
        managedRepositories.add(dir)
      const entry = byDir.get(dir) ?? {
        projectDir: dir,
        agentId: artifact.agentId,
        name: typeof meta.project === "string" ? meta.project : dir,
        description: "",
        projectType: "app",
        entrypoint: "index.html",
        serviceURL: "",
        repos: [],
        fileCount: 0,
        hasBackend: false,
        createdAt: artifact.createdAt,
        updatedAt: artifact.updatedAt,
      }
      entry.fileCount = (entry.fileCount as number) + 1
      byDir.set(dir, entry)
    }
    return {
      handled: true,
      status: 200,
      body: {
        projects: [
          ...simulatorTemplateProjects.values(),
          ...[...byDir.values()].filter(
            (p) =>
              (p.fileCount as number) >= 2 ||
              managedRepositories.has(p.projectDir as string)
          ),
        ],
      },
    }
  }

  // Per-agent @mention catalog: the narrow projection the composer needs, with
  // server-side `q` instead of downloading the corpus to match in the browser.
  const mentionsMatch = path.match(
    /^\/api\/v5\/agents\/([^/]+)\/artifacts\/mentions(?:\?|$)/
  )
  if (mentionsMatch && method === "GET") {
    const mentionAgentId = decodeURIComponent(mentionsMatch[1])
    const url = new URL(path, "http://simulator.local")
    const q = (url.searchParams.get("q") ?? "").toLowerCase()
    const limit = Number(url.searchParams.get("limit") ?? "200") || 200
    const items = simulatorArtifacts
      .filter((artifact) => artifact.agentId === mentionAgentId)
      .filter(
        (artifact) =>
          artifact.artifactType !== "bookmark" &&
          artifact.artifactType !== "memory"
      )
      .filter((artifact) =>
        q
          ? `${artifact.title} ${artifact.path}`.toLowerCase().includes(q)
          : true
      )
      .slice(0, limit)
      .map((artifact) => ({
        id: artifact.id,
        path: artifact.path,
        title: artifact.title,
        fileType: artifact.fileType,
        artifactType: artifact.artifactType,
        originalFilename: artifact.originalFilename ?? "",
        updatedAt: artifact.updatedAt,
      }))
    return { handled: true, status: 200, body: { items } }
  }

  // Aggregated projects grid (mirrors backend ListProjects: one row per
  // metadata.projectDir for THIS agent, backend field name is serviceURL).
  const projectsMatch = path.match(
    /^\/api\/v5\/agents\/([^/]+)\/projects(?:\?|$)/
  )
  if (projectsMatch && method === "GET") {
    const projectsAgentId = decodeURIComponent(projectsMatch[1])
    const managedRepositories = new Set<string>()
    const byDir = new Map<
      string,
      {
        projectDir: string
        name: string
        description: string
        projectType: string
        entrypoint: string
        serviceURL: string
        repos: string[]
        fileCount: number
        hasBackend: boolean
        createdAt: string
        updatedAt: string
      }
    >()
    for (const artifact of simulatorArtifacts) {
      if (artifact.agentId !== projectsAgentId) continue
      const meta = (artifact.metadata ?? {}) as Record<string, unknown>
      const dir = typeof meta.projectDir === "string" ? meta.projectDir : ""
      if (!dir) continue
      if (meta.isRepoArchive === true || meta.isRepoPlaceholder === true)
        managedRepositories.add(dir)
      const entry = byDir.get(dir) ?? {
        projectDir: dir,
        name: typeof meta.project === "string" ? meta.project : dir,
        description:
          typeof meta.projectDescription === "string"
            ? meta.projectDescription
            : "",
        projectType:
          typeof meta.projectType === "string" ? meta.projectType : "app",
        entrypoint:
          typeof meta.entrypoint === "string" ? meta.entrypoint : "index.html",
        serviceURL: typeof meta.serviceUrl === "string" ? meta.serviceUrl : "",
        repos: [],
        fileCount: 0,
        hasBackend: false,
        createdAt: artifact.createdAt,
        updatedAt: artifact.updatedAt,
      }
      entry.fileCount += 1
      byDir.set(dir, entry)
    }
    return {
      handled: true,
      status: 200,
      body: {
        projects: [
          ...[...simulatorTemplateProjects.values()].filter(
            (p) => p.agentId === projectsAgentId
          ),
          ...[...byDir.values()].filter(
            (p) => p.fileCount >= 2 || managedRepositories.has(p.projectDir)
          ),
        ],
      },
    }
  }

  const artifactsMatch = path.match(
    /^\/api\/v5\/agents\/([^/]+)\/artifacts(?:\?|$)/
  )
  if (artifactsMatch) {
    const artifactsAgentId = decodeURIComponent(artifactsMatch[1])
    if (method === "POST") {
      const body = (options.body ?? {}) as {
        artifactType?: string
        path?: string
        title?: string
        content?: string
        conversationId?: string
        userMessage?: string
        assistantMessage?: string
        metadata?: Record<string, unknown>
        keepBoth?: boolean
        contentBase64?: string
        contentType?: string
        fileType?: string
      }
      // Like the server, which stores a fixed list of types.
      if (body.contentBase64 && body.contentType === "image/svg+xml") {
        return {
          handled: true,
          status: 400,
          body: {
            status: 400,
            code: "artifact_type_unsupported",
            message:
              "This file type isn't supported. Choose a different type of file.",
          },
        }
      }
      const content = body.content ?? ""
      const isBookmark = body.artifactType === "bookmark"
      // The server refuses a taken path, or numbers the name with keepBoth.
      const isTaken = (candidate?: string): boolean =>
        simulatorArtifacts.some(
          (artifact) =>
            artifact.agentId === artifactsAgentId && artifact.path === candidate
        )
      if (!isBookmark && body.path && isTaken(body.path)) {
        if (!body.keepBoth) {
          return {
            handled: true,
            status: 409,
            body: {
              status: 409,
              code: "artifact_path_taken",
              message:
                "A file with this name already exists. Choose another name.",
            },
          }
        }
        const { path: takenPath, title = takenPath } = body
        for (let number = 2; isTaken(body.path); number += 1) {
          body.title = title.replace(/(\.[^.]+)?$/, ` (${number})$1`)
          body.path = takenPath.startsWith(title)
            ? body.title + takenPath.slice(title.length)
            : takenPath.replace(/(\.[^.]+)?$/, ` (${number})$1`)
        }
      }
      const artifact = makeArtifact(
        `sim-artifact-${Date.now()}`,
        body.path ||
          (isBookmark
            ? `bookmarks/${body.conversationId || Date.now()}.bookmark`
            : "untitled.md"),
        body.title || body.path || "Untitled",
        content,
        {
          agentId: artifactsAgentId,
          artifactType: isBookmark ? "bookmark" : "markdown",
          fileType: isBookmark ? "bookmark" : "markdown",
          contentType: isBookmark
            ? "application/vnd.ditto.bookmark+json"
            : "text/markdown; charset=utf-8",
          editable: !isBookmark && !body.contentBase64,
          totalLines: isBookmark ? 0 : countLines(content),
          sizeBytes: isBookmark ? 0 : new TextEncoder().encode(content).length,
          ...(body.contentBase64
            ? {
                artifactType: "attachment",
                fileType: body.fileType,
                contentType: body.contentType,
                totalLines: 0,
                sizeBytes: atob(body.contentBase64).length,
                downloadURL: `data:${body.contentType};base64,${body.contentBase64}`,
              }
            : {}),
          metadata: {
            ...(body.metadata ?? { source: "simulator" }),
            ...(body.conversationId
              ? { conversationId: body.conversationId }
              : {}),
            ...(body.userMessage ? { userMessage: body.userMessage } : {}),
            ...(body.assistantMessage
              ? { assistantMessage: body.assistantMessage }
              : {}),
          },
        }
      )
      simulatorArtifacts = [artifact, ...simulatorArtifacts]
      return { handled: true, status: 201, body: artifact }
    }

    const params = new URLSearchParams(path.split("?")[1] ?? "")
    const page = Math.max(Number(params.get("page") ?? "1") || 1, 1)
    const pageSize = Math.min(
      Math.max(
        Number(params.get("pageSize") ?? params.get("maxItems") ?? "10") || 10,
        1
      ),
      100
    )
    const artifactType = params.get("artifactType") ?? ""
    // Like the server: every typed word in title, path and original filename,
    // applied to the page AND the total.
    const q = params.get("q") ?? ""
    const fileType = params.get("fileType") ?? ""
    const contentType = params.get("contentType") ?? ""
    const exactPath = params.get("path") ?? ""
    const projectDir = params.get("projectDir") ?? ""
    const filteredArtifacts = simulatorArtifacts.filter((artifact) => {
      if (
        !matchesSearchWords(
          `${artifact.title} ${artifact.path} ${artifact.originalFilename ?? ""}`,
          q
        )
      ) {
        return false
      }
      if (artifact.agentId !== artifactsAgentId) return false
      if (artifactType && artifact.artifactType !== artifactType) return false
      if (fileType && artifact.fileType !== fileType) return false
      if (contentType && artifact.contentType !== contentType) return false
      if (exactPath && artifact.path !== exactPath) return false
      if (projectDir) {
        const meta = (artifact.metadata ?? {}) as Record<string, unknown>
        if (meta.projectDir !== projectDir) return false
      }
      return true
    })
    const pageStart = (page - 1) * pageSize
    const items = filteredArtifacts.slice(pageStart, pageStart + pageSize)
    const nextPage =
      pageStart + items.length < filteredArtifacts.length ? page + 1 : undefined

    return {
      handled: true,
      status: 200,
      body: {
        items: items.map(({ content: _content, ...rest }) => ({
          ...rest,
          content: "",
        })),
        page,
        ...(nextPage ? { nextPage } : {}),
        pageSize,
        total: filteredArtifacts.length,
      },
    }
  }

  const smartNameMatch = path.match(
    /^\/api\/v5\/agents\/([^/]+)\/artifacts\/([^/?]+)\/smart-name(?:\?|$)/
  )
  if (smartNameMatch && method === "POST") {
    const id = decodeURIComponent(smartNameMatch[2])
    const artifact = simulatorArtifacts.find((item) => item.id === id)
    if (!artifact) return { handled: true, status: 404 }
    const dir = artifact.path.slice(0, artifact.path.lastIndexOf("/") + 1)
    const extension = artifact.path.match(/\.[^./]+$/)?.[0] ?? ""
    const filename = `memory-map-sketch${extension}`
    const updated = {
      ...artifact,
      path: dir + filename,
      title: filename,
      revision: artifact.revision + 1,
    }
    simulatorArtifacts = simulatorArtifacts.map((item) =>
      item.id === id ? updated : item
    )
    return { handled: true, status: 200, body: updated }
  }

  // Artifact subjects (knowledge-graph subjects extracted from a file). Must be
  // matched BEFORE the generic /artifacts/{id} handler below, which would
  // otherwise swallow this path and return an artifact body.
  const artifactSubjectsMatch = path.match(
    /^\/api\/v5\/agents\/([^/]+)\/artifacts\/([^/?]+)\/subjects(?:\?|$)/
  )
  if (artifactSubjectsMatch) {
    const artifactId = decodeURIComponent(artifactSubjectsMatch[2])
    // Distinct fixtures per artifact so the simulator exercises the states the
    // panel exists to distinguish, not just the happy path.
    // A file that produced a lot of long subjects — the state that pushed the
    // details dialog past both edges of a phone screen before it could scroll.
    if (artifactId.endsWith("AGENTS-md")) {
      return {
        handled: true,
        status: 200,
        body: {
          artifactId,
          status: "extracted",
          summary:
            "House rules for the repo: how agents plan work, what they must verify before reporting, and which surfaces carry regression risk.",
          revision: 1,
          attempts: 0,
          extractedAt: "2026-08-01T12:00:00Z",
          subjects: Array.from({ length: 8 }, (_, index) => ({
            id: `sim-subject-long-${index}`,
            subjectText: [
              "Suspense boundary invariants",
              "Scroll preservation",
              "Solid Query guards",
              "Simulator harnesses",
              "Accessibility baseline",
              "Graph and company model",
              "Release process",
              "Codex delegation",
            ][index],
            description:
              "A deliberately long description, because real extractions " +
              "return paragraphs rather than labels: it explains what the " +
              "subject covers, why it matters to the surface it came from, " +
              "and which decisions downstream depend on it.",
            subjectType: index % 2 === 0 ? "topic" : "project",
            originKind: index % 3 === 0 ? "mixed" : "artifact",
            isKeySubject: index === 0,
            sources: ["artifact"],
            linkedAt: "2026-08-01T12:00:00Z",
          })),
        },
      }
    }
    if (artifactId === "sim-artifact-short") {
      return {
        handled: true,
        status: 200,
        body: {
          artifactId,
          status: "pending",
          revision: 1,
          attempts: 0,
          subjects: [],
        },
      }
    }
    return {
      handled: true,
      status: 200,
      body: {
        artifactId,
        status: "extracted",
        summary:
          "Staged plan for Google Drive access, favoring user-selected files over workspace-wide scopes.",
        revision: 1,
        attempts: 0,
        extractedAt: "2026-08-01T12:00:00Z",
        subjects: [
          {
            id: "sim-subject-drive-rollout",
            subjectText: "Google Drive access rollout",
            description:
              "Staged trust approach: selected files first, broader scopes only when partners require them.",
            subjectType: "project",
            originKind: "artifact",
            isKeySubject: true,
            sources: ["artifact"],
            linkedAt: "2026-08-01T12:00:00Z",
          },
          {
            id: "sim-subject-artifacts",
            subjectText: "Artifacts",
            description: "Durable file trail attached to the right agent.",
            subjectType: "topic",
            // Reached from a conversation too — this is the convergence badge.
            originKind: "mixed",
            isKeySubject: true,
            sources: ["artifact", "ditto"],
            linkedAt: "2026-08-01T12:00:00Z",
          },
          {
            id: "sim-subject-launch-partners",
            subjectText: "Launch partners",
            subjectType: "topic",
            originKind: "artifact",
            isKeySubject: false,
            sources: ["artifact"],
            linkedAt: "2026-08-01T12:00:00Z",
          },
        ],
      },
    }
  }

  // Memory link for one chat turn: an owner-only share of a memory artifact,
  // created once and then returned unchanged (see ensureConversationMemoryShare).
  const conversationShareMatch = path.match(
    /^\/api\/v5\/users\/[^/]+\/conversations\/([^/?]+)\/share(?:\?|$)/
  )
  if (conversationShareMatch && method === "PUT") {
    const pairID = decodeURIComponent(conversationShareMatch[1])
    const artifactId = `sim-memory-${pairID}`
    let artifact = simulatorArtifacts.find((item) => item.id === artifactId)
    if (!artifact) {
      artifact = makeArtifact(
        artifactId,
        `memories/${pairID}.md`,
        "Shared message",
        "**You**\n\nSimulator prompt\n\n**Ditto**\n\nSimulator reply",
        {
          artifactType: "memory",
          fileType: "memory",
          editable: false,
          sourcePairID: pairID,
        }
      )
      simulatorArtifacts = [artifact, ...simulatorArtifacts]
    }
    const shareKey = getSimulatorShareKey(artifact.agentId, artifact.id)
    const existing = simulatorArtifactShares.get(shareKey)
    if (existing?.published && existing.visibility !== "private") {
      return { handled: true, status: 200, body: existing }
    }
    const share = {
      ...makePublishedSimulatorShare(
        artifact.agentId,
        artifact,
        existing,
        "shared"
      ),
      shareId: existing?.shareId || simulatorMemoryShareId(pairID),
    }
    share.publicUrl = `https://share.heyditto.ai/s/${share.shareId}`
    simulatorArtifactShares.set(shareKey, share)
    return { handled: true, status: 200, body: share }
  }

  // Public share read, as the signed-in viewer sees it. Only memory shares are
  // modelled; a revoked (unpublished) link is a 404 like the backend's.
  const publicShareMatch = path.match(/^\/api\/v4\/shares\/([^/?]+)$/)
  if (publicShareMatch && method === "GET") {
    const shareId = decodeURIComponent(publicShareMatch[1])
    const share = [...simulatorArtifactShares.values()].find(
      (item) => item.shareId === shareId && item.published
    )
    const artifact =
      share &&
      simulatorArtifacts.find(
        (item) => item.id === share.artifactId && item.agentId === share.agentId
      )
    if (!share || !artifact) {
      return { handled: true, status: 404, body: { error: "share not found" } }
    }
    return {
      handled: true,
      status: 200,
      body: {
        share_id: share.shareId,
        title: share.title,
        content_type: "agent_artifact",
        artifact: {
          artifact: {
            title: artifact.title,
            artifactType: artifact.artifactType,
          },
        },
      },
    }
  }

  // Share state for one file. A file inside a Space's folder carries ?kg=, so
  // the query must not push this path onto the generic /artifacts/{id} handler
  // below (which would answer a share read with the file and a share revoke by
  // deleting the file).
  const artifactShareMatch = path.match(
    /^\/api\/v5\/agents\/([^/]+)\/artifacts\/([^/?]+)\/share(?:\?|$)/
  )
  if (artifactShareMatch) {
    const agentId = decodeURIComponent(artifactShareMatch[1])
    const artifactId = decodeURIComponent(artifactShareMatch[2])
    const artifact = simulatorArtifacts.find(
      (item) => item.id === artifactId && item.agentId === agentId
    )
    if (!artifact) {
      return {
        handled: true,
        status: 404,
        body: { error: "artifact not found" },
      }
    }

    const shareKey = getSimulatorShareKey(agentId, artifactId)
    const existingShare = simulatorArtifactShares.get(shareKey)

    if (method === "GET") {
      return {
        handled: true,
        status: 200,
        body: existingShare ?? makeUnpublishedSimulatorShare(agentId, artifact),
      }
    }

    if (method === "PUT") {
      if (!simulatorUser.username) {
        return {
          handled: true,
          status: 403,
          body: {
            status: 403,
            message: "username required for public sharing",
            code: "handle_required",
            action: "update_settings",
          },
        }
      }

      if (!canPublishSimulatorArtifact(artifact)) {
        return {
          handled: true,
          status: 400,
          body: { error: "unsupported artifact type" },
        }
      }

      const requestedVisibility = (
        (options.body ?? {}) as { visibility?: string }
      ).visibility
      const visibility =
        requestedVisibility === "friends" || requestedVisibility === "shared"
          ? requestedVisibility
          : "public"
      const share = makePublishedSimulatorShare(
        agentId,
        artifact,
        existingShare,
        visibility
      )
      simulatorArtifactShares.set(shareKey, share)
      return { handled: true, status: 200, body: share }
    }

    if (method === "DELETE") {
      if (existingShare) {
        simulatorArtifactShares.set(shareKey, {
          ...existingShare,
          published: false,
          visibility: "",
          publicUrl: "",
          updatedAt: new Date().toISOString(),
        })
      }
      return { handled: true, status: 204 }
    }

    return { handled: true, status: 405 }
  }

  if (
    method === "GET" &&
    /^\/api\/v5\/artifact-folder-suggestions(?:\?|$)/.test(path)
  ) {
    return {
      handled: true,
      status: 200,
      body: { suggestions: [] },
    }
  }

  if (/^\/api\/v5\/agents\/[^/]+\/artifacts\/[^?]+/.test(path)) {
    const artifactId = getArtifactIdFromPath(path)
    const artifact = simulatorArtifacts.find((item) => item.id === artifactId)
    if (!artifact) {
      return {
        handled: true,
        status: 404,
        body: { error: "artifact not found" },
      }
    }

    if (method === "POST" && /\/copy(?:\?|$)/.test(path)) {
      const { path: copyPath = "", title = "" } = (options.body ?? {}) as {
        path?: string
        title?: string
      }
      // Copies go to the main agent, and a taken path is refused.
      if (
        simulatorArtifacts.some(
          (item) => item.agentId === "main" && item.path === copyPath
        )
      ) {
        return {
          handled: true,
          status: 409,
          body: {
            status: 409,
            code: "artifact_path_taken",
            message:
              "A file with this name already exists. Choose another name.",
          },
        }
      }
      const copy = {
        ...artifact,
        // The server never carries metadata over to a copy.
        metadata: {},
        id: `sim-artifact-${Date.now()}`,
        agentId: "main",
        path: copyPath,
        title,
        revision: 1,
        updatedAt: new Date().toISOString(),
      }
      simulatorArtifacts = [copy, ...simulatorArtifacts]
      return { handled: true, status: 201, body: copy }
    }

    if (method === "PATCH") {
      const body = (options.body ?? {}) as {
        path?: string
        title?: string
        content?: string
      }
      const nextContent = body.content ?? artifact.content
      const updated = {
        ...artifact,
        path: body.path ?? artifact.path,
        title: body.title || artifact.title,
        content: nextContent,
        revision: artifact.revision + 1,
        sizeBytes: new TextEncoder().encode(nextContent).length,
        totalLines: countLines(nextContent),
        updatedAt: new Date().toISOString(),
      }
      simulatorArtifacts = simulatorArtifacts.map((item) =>
        item.id === artifact.id ? updated : item
      )
      return { handled: true, status: 200, body: updated }
    }

    if (method === "DELETE") {
      simulatorArtifacts = simulatorArtifacts.filter(
        (item) => item.id !== artifact.id
      )
      return { handled: true, status: 204 }
    }

    return {
      handled: true,
      status: 200,
      body: {
        artifact: { ...artifact, content: "" },
        startLine: 1,
        endLine: artifact.totalLines,
        totalLines: artifact.totalLines,
        totalBytes: artifact.sizeBytes,
        revision: artifact.revision,
        truncated: false,
        logicalLineWrapping: false,
        maxDisplayLineBytes: 0,
        content: artifact.content,
        hint: "",
      },
    }
  }

  // ----- Settings ▸ Usage receipts and Settings ▸ Feedback -----
  // Both surfaces are query-backed and always reachable from Settings, so the
  // stability harness needs deterministic answers here or the queries fall
  // through to a real fetch and retry for the whole scenario.
  if (method === "GET" && path.startsWith("/api/v5/me/receipts")) {
    const receiptsURL = new URL(path, "http://sim")
    const legParam = receiptsURL.searchParams.get("leg") ?? ""
    const appParam = receiptsURL.searchParams.get("app") ?? ""
    const limit = Number(receiptsURL.searchParams.get("limit") ?? 50) || 50
    const offset = Number(receiptsURL.searchParams.get("offset") ?? 0) || 0
    // A busy month of own-key calls, so Settings → Receipts has pages to
    // turn (the page shows 25 at a time).
    const byokHistory = Array.from({ length: 57 }, (_, index) => ({
      id: 9200 + index,
      timestamp: new Date(
        Date.parse(simulatorTimestamp) - (index + 1) * 60_000
      ).toISOString(),
      leg: "byok",
      serviceName: "chat",
      // Two own keys, so the own-key filter lists more than one provider.
      ...(index % 3 === 0
        ? { model: "anthropic/claude-sonnet-5", provider: "anthropic" }
        : { model: "openai/gpt-5.5", provider: "openai" }),
      dittoTokens: 0,
      estimatedTokens: 4_000,
      inputTokens: 300,
      outputTokens: 90,
      totalTokens: 390,
      cachedInputTokens: 0,
    }))
    const allReceipts = [
      // A metered compute VM receipt showing machine size, duration, and hourly rate.
      {
        id: 9104,
        timestamp: simulatorTimestamp,
        leg: "ditto",
        category: "compute",
        serviceName: "ditto-vm-large-a1b2c3",
        provider: "cathedral",
        machineSize: "large",
        vcpu: 8,
        memoryGiB: 16,
        durationSeconds: 3600,
        hourlyRateMicroUsd: 96_000,
        dittoTokens: 96_000_000,
        estimatedTokens: 0,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        cachedInputTokens: 0,
      },
      // The newest call ran on the person's own OpenAI key.
      {
        id: 9103,
        timestamp: simulatorTimestamp,
        leg: "byok",
        serviceName: "chat",
        model: "openai/gpt-5.5",
        provider: "openai",
        dittoTokens: 0,
        estimatedTokens: 8_800,
        inputTokens: 640,
        outputTokens: 210,
        totalTokens: 850,
        cachedInputTokens: 0,
      },
      {
        id: 9101,
        timestamp: simulatorTimestamp,
        leg: "ditto",
        serviceName: "chat",
        model: "openai/gpt-5.6-luna",
        provider: "openai",
        dittoTokens: 12_400_000,
        estimatedTokens: 12_400_000,
        inputTokens: 1_200,
        outputTokens: 380,
        totalTokens: 1_580,
        cachedInputTokens: 0,
      },
      {
        id: 9102,
        timestamp: simulatorTimestamp,
        leg: "ditto",
        serviceName: "inference",
        appID: "sim-app-dittobench",
        model: "screener",
        provider: "openai",
        billing: "user",
        dittoTokens: 3_100_000,
        estimatedTokens: 3_100_000,
        inputTokens: 900,
        outputTokens: 120,
        totalTokens: 1_020,
        cachedInputTokens: 300,
      },
      ...byokHistory,
    ]
    const matching = allReceipts.filter(
      (receipt: { leg: string; appID?: string }) =>
        (!legParam || receipt.leg === legParam) &&
        (!appParam ||
          (appParam === "-" ? !receipt.appID : receipt.appID === appParam))
    )
    const receipts = matching.slice(offset, offset + limit)
    return {
      handled: true,
      status: 200,
      body: {
        since: simulatorTimestamp,
        receipts,
        summary: [
          {
            leg: "ditto",
            calls: 2,
            dittoTokens: 108_400_000,
            estimatedTokens: 12_400_000,
          },
          {
            leg: "ditto",
            appID: "sim-app-dittobench",
            appName: "DittoBench",
            calls: 1,
            dittoTokens: 3_100_000,
            estimatedTokens: 3_100_000,
          },
          {
            leg: "byok",
            calls: 1 + byokHistory.length,
            dittoTokens: 0,
            estimatedTokens: 8_800 + 4_000 * byokHistory.length,
          },
        ],
        limit,
        offset,
      },
    }
  }

  const feedbackBase = `/api/v4/users/${SIMULATOR_USER_ID}/feedback-`
  if (path.startsWith(feedbackBase)) {
    const url = new URL(path, "http://sim")
    const rest = url.pathname.slice(feedbackBase.length)
    if (method === "GET" && rest === "summary") {
      return {
        handled: true,
        status: 200,
        body: {
          counts: simulatorFeedbackReports.reduce<Record<string, number>>(
            (counts, report) => ({
              ...counts,
              [report.status]: (counts[report.status] ?? 0) + 1,
            }),
            {}
          ),
          total: simulatorFeedbackReports.length,
        },
      }
    }
    if (method === "GET" && rest === "reports") {
      const status = url.searchParams.get("status") ?? ""
      const open = new Set(["new", "triaging", "planned", "in_progress"])
      const filtered = simulatorFeedbackReports.filter((report) => {
        if (!status) return true
        if (status === "open") return open.has(report.status)
        if (status === "closed") return !open.has(report.status)
        return report.status === status
      })
      return { handled: true, status: 200, body: filtered }
    }
    if (rest.startsWith("report-by-ticket/")) {
      const ticket = Number(
        rest.slice("report-by-ticket/".length).replace(/^FB-/i, "")
      )
      const report = simulatorFeedbackReports.find(
        (entry) => entry.ticketNumber === ticket
      )
      return report
        ? { handled: true, status: 200, body: report }
        : { handled: true, status: 404, body: { message: "no such ticket" } }
    }
    if (rest.startsWith("report-by-tool-call/")) {
      const toolCallId = decodeURIComponent(
        rest.slice("report-by-tool-call/".length)
      )
      const filed = simulatorFeedbackReports.find(
        (entry) => entry.sourceToolCallId === toolCallId
      )
      return filed
        ? { handled: true, status: 200, body: filed }
        : { handled: true, status: 404, body: { message: "not filed yet" } }
    }
    if (rest.startsWith("reports/")) {
      const [reportId, sub] = rest.slice("reports/".length).split("/")
      const report = simulatorFeedbackReports.find(
        (entry) => entry.id === reportId
      )
      if (!report)
        return {
          handled: true,
          status: 404,
          body: { message: "no such report" },
        }
      if (sub === "messages") {
        if (method === "POST") {
          const sent = options.body as
            | { body?: string; sourceToolCallId?: string }
            | undefined
          const toolCallId = sent?.sourceToolCallId ?? ""
          // Idempotent on the card's tool call, like the backend (FB-82).
          const existing = toolCallId
            ? simulatorFeedbackFollowUps.find(
                (m) => m.sourceToolCallId === toolCallId
              )
            : undefined
          if (existing) return { handled: true, status: 200, body: existing }
          const message = {
            id: `sim-feedback-msg-${simulatorFeedbackFollowUps.length + 2}`,
            reportId,
            authorType: "human",
            visibility: "user",
            body: String(sent?.body ?? ""),
            createdAt: simulatorTimestamp,
            ...(toolCallId ? { sourceToolCallId: toolCallId } : {}),
          }
          simulatorFeedbackFollowUps.push(message)
          if (toolCallId)
            setSimulatorCardFields(toolCallId, {
              status: "applied",
              message: "The user sent this follow-up to the Ditto team.",
            })
          return { handled: true, status: 201, body: message }
        }
        return {
          handled: true,
          status: 200,
          body: [
            ...(reportId === "sim-feedback-1"
              ? [
                  {
                    id: "sim-feedback-msg-1",
                    reportId,
                    authorType: "human",
                    visibility: "user",
                    body: "Thanks, we can reproduce this on iOS 26 and an engineer is on it.",
                    createdAt: simulatorTimestamp,
                  },
                ]
              : []),
            ...simulatorFeedbackFollowUps.filter(
              (m) => m.reportId === reportId
            ),
          ],
        }
      }
      if (sub === "attachments") {
        if (method === "GET")
          return { handled: true, status: 200, body: report.attachments }
        return {
          handled: true,
          status: 200,
          body: report.attachments[0] ?? {},
        }
      }
      if (sub === "submit" && method === "POST") {
        return {
          handled: true,
          status: 200,
          body: { ...report, status: "new" },
        }
      }
      if (method === "DELETE") return { handled: true, status: 204 }
      if (method === "PATCH") {
        return {
          handled: true,
          status: 200,
          body: { ...report, ...((options.body as object) ?? {}) },
        }
      }
      return { handled: true, status: 200, body: report }
    }
  }

  // The declarative route table (src/simulator/routes/) answers here too, in
  // the same synchronous pass as the legacy handlers above. Reaching it only
  // through the mockFetch fallback adds several awaits, and that later answer
  // painted a connector transcript at the top for one frame on a cold
  // remount (simulator-scroll v2-connector-remount-paints-no-transient-position).
  // Paths mockFetch answers with its own legacy handlers keep precedence.
  if (
    !answeredByMockFetchLegacy(
      new URL(path, "https://sim.local").pathname,
      method
    )
  ) {
    const routed = handleSimulatorRoutes(
      path,
      method,
      options.body,
      options.headers
    )
    if (routed) return routed
  }

  return { handled: false }
}

export async function fetchDittoAPI<TSchema extends ZodType<unknown>>(
  url: string | ((userId: string) => string),
  schema: TSchema,
  callerOptions: FetchDittoAPIOptions = {}
): Promise<Result<z.infer<TSchema>>> {
  const options: FetchDittoAPIOptions = callerOptions.user?.uid
    ? {
        ...callerOptions,
        headers: {
          ...callerOptions.headers,
          [SIMULATOR_UID_HEADER]: callerOptions.user.uid,
        },
      }
    : callerOptions
  try {
    if (options.user === null)
      return { err: new AccountTransitionPendingError() }
    const principalUID = options.user?.uid ?? SIMULATOR_USER_ID
    if (options.expectedUserID && principalUID !== options.expectedUserID) {
      const error = new Error("Account scope changed")
      error.name = "AbortError"
      return { err: error }
    }
    const requestPath = requestPathFor(url)
    const record = beginSimulatorRequest(requestPath, options.method ?? "GET")
    // Under the benchmark transport the answer is built after the request's
    // latency, as a server's is (DITTO-3065); a no-op without simWire.
    await awaitSimulatorLatency(record, options.signal)
    const uploadFault = await applySimulatorUploadFault(
      new URL(requestPath, "https://simulator.local").pathname,
      options.method ?? "GET",
      options.body,
      options.signal
    )
    if (uploadFault) {
      await finishSimulatorRequest(record, options.signal)
      const bodyText = await uploadFault.text()
      return { err: parseDittoErrorResponse(uploadFault, bodyText) }
    }
    // Legacy dispatcher first: injected overrides and not-yet-ported routes win.
    // Anything it does not handle is offered to the scenario simulator, which
    // owns the resources that have been ported (see src/simulator/scenarioSim.ts).
    const simulatorResponse =
      (await feedbackReviewResponse(
        requestPath,
        options.method ?? "GET",
        options.body
      )) ??
      firstHandled(handleSimulatorRequest(requestPath, options)) ??
      (await handleRestViaScenarioSim(requestPath, options)) ??
      ({ handled: false } as const)

    if (simulatorResponse.handled) {
      if (simulatorResponse.delayMs && simulatorResponse.delayMs > 0) {
        await delay(simulatorResponse.delayMs)
      }
      const encoded = encodeSimulatorBody(record, simulatorResponse.body)
      await finishSimulatorRequest(record, options.signal)
      const decoded = decodeSimulatorBody(
        record,
        encoded,
        simulatorResponse.body
      )

      if (simulatorResponse.status >= 400) {
        // Route error bodies through the same parser as production so a mocked
        // 422 {error: "…"} surfaces its message (connector-chat send toasts,
        // etc.) instead of a generic "Simulator request failed".
        const bodyText =
          simulatorResponse.body === undefined
            ? ""
            : JSON.stringify(simulatorResponse.body)
        return {
          err: parseDittoErrorResponse(
            new Response(bodyText || null, {
              status: simulatorResponse.status,
              headers: { "Content-Type": "application/json" },
            }),
            bodyText
          ),
        }
      }

      if (simulatorResponse.status === 204) {
        return { ok: undefined as z.infer<TSchema> }
      }

      const validationStart = performance.now()
      const parseResult = schema.safeParse(decoded)
      if (record) record.validationMs = performance.now() - validationStart
      if (!parseResult.success) {
        console.error(
          `"[fetchDittoAPI] Zod validation failed: for simulator path ${requestPath}`,
          z.treeifyError(parseResult.error)
        )
        return {
          err: new ResponseValidationError(
            `Invalid response: ${parseResult.error.message}`,
            { cause: parseResult.error }
          ),
        }
      }

      return { ok: parseResult.data }
    }

    // fetchWithDittoHeaders records (and delays) the request it passes on;
    // latency already waited above is not waited again there.
    const latencyWaitedMs = simulatorLatencyWaitedMs(record)
    discardSimulatorRequest(record)
    // Same FormData handling as the real client: pass a multipart body
    // through untouched so the browser sets its own boundary.
    const isForm =
      typeof FormData !== "undefined" && options.body instanceof FormData
    const response = await fetchWithDittoHeaders(url, {
      simulatorLatencyWaitedMs: latencyWaitedMs,
      method: options.method ?? "GET",
      headers: isForm
        ? { ...options.headers }
        : {
            "Content-Type": "application/json",
            ...options.headers,
          },
      body: isForm
        ? (options.body as FormData)
        : options.body
          ? JSON.stringify(options.body)
          : undefined,
    })
    if (response.status === 401) {
      return { err: new AuthRequiredError() }
    }
    const contentLength = response.headers.get("content-length")
    let text = ""
    try {
      text = await response.text()
    } catch (error) {
      if (!response.ok) {
        return {
          err: new DittoHTTPError(
            response.status,
            `HTTP ${response.status}: Unknown error`,
            { cause: error, bodyText: "Unknown error" }
          ),
        }
      }
      throw error
    }

    if (!response.ok) {
      return { err: parseDittoErrorResponse(response, text) }
    }

    if (response.status === 204 || contentLength === "0" || !text) {
      return { ok: undefined as z.infer<TSchema> }
    }
    const rawData: unknown = parseSimulatorResponseText(response, text)
    const parseResult = schema.safeParse(rawData)
    if (!parseResult.success) {
      console.error(
        `"[fetchDittoAPI] Zod validation failed: for path ${url}`,
        z.treeifyError(parseResult.error)
      )
      return {
        err: new ResponseValidationError(
          `Invalid response: ${parseResult.error.message}`,
          { cause: parseResult.error }
        ),
      }
    }
    return { ok: parseResult.data }
  } catch (error) {
    console.error(
      `[fetchDittoAPI] Error for simulator path ${requestPathFor(url)}:`,
      error
    )
    return {
      err: error instanceof Error ? error : new Error("Unknown error occurred"),
    }
  }
}

export async function fetchDittoAPIOrThrow<TSchema extends ZodType<unknown>>(
  url: string | ((userId: string) => string),
  schema: TSchema,
  options: FetchDittoAPIOptions = {}
): Promise<z.infer<TSchema>> {
  const result = await fetchDittoAPI(url, schema, options)
  if (result.err) {
    throw result.err
  }
  if (!("ok" in result)) {
    throw new Error("No data returned")
  }
  if (result.ok === undefined) {
    return undefined as z.infer<TSchema>
  }
  return result.ok
}

export function parseDittoErrorResponse(
  response: Response,
  text: string
): Error {
  const contentType = response.headers.get("content-type") ?? ""
  const trimmedText = text.trim()

  if (contentType.includes("application/problem+json")) {
    const parsed = tryParseJSON(trimmedText)
    if (isProblemDetail(parsed)) {
      return new ProblemDetailError(parsed)
    }
  }

  const parsed = tryParseJSON(trimmedText)
  if (isBackendErrorPayload(parsed)) {
    // As in the real client: a 402 that names its action is not "out of credits".
    if (parsed.status === 402 && !parsed.action && !parsed.ref) {
      return ErrorPaymentRequired
    }
    return new DittoBackendError(parsed, {
      bodyText: trimmedText,
      referenceId: parsed.ref,
      userMessage:
        parsed.status === 402 ? ErrorPaymentRequired.message : undefined,
    })
  }

  if (response.status === 402) {
    return ErrorPaymentRequired
  }

  if (
    parsed &&
    typeof parsed === "object" &&
    "message" in parsed &&
    typeof (parsed as { message?: unknown }).message === "string"
  ) {
    return new DittoHTTPError(
      response.status,
      `HTTP ${response.status}: ${(parsed as { message: string }).message}`,
      { payload: parsed, bodyText: trimmedText }
    )
  }

  if (
    parsed &&
    typeof parsed === "object" &&
    "error" in parsed &&
    typeof (parsed as { error?: unknown }).error === "string"
  ) {
    return new DittoHTTPError(
      response.status,
      `HTTP ${response.status}: ${(parsed as { error: string }).error}`,
      { payload: parsed, bodyText: trimmedText }
    )
  }

  return new DittoHTTPError(
    response.status,
    `HTTP ${response.status}: ${trimmedText || "Unknown error"}`,
    { bodyText: trimmedText || "Unknown error" }
  )
}

function tryParseJSON(text: string): unknown {
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}
