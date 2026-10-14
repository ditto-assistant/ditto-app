import { AppResponseSchema } from "@/api/appStore"
import { AutomationRunSchema } from "@/api/automations"
import { RecipeRunSchema } from "@/api/recipes"
import { AutomationRunDetail } from "@/components/automations/AutomationRunDetail"
import { RecipeRunDetail } from "@/components/recipes/RecipeRunDetail"
import ArtifactsModal from "@/components/ArtifactsModal"
import { ModelSwitchModal } from "@/components/modals/ModelSwitchModal"
import { AppMetadataEditor } from "@/components/modals/Settings/AppMetadataEditor"
import RegionBlocked from "@/screens/RegionBlocked"
import V2FileSuggestionsReviewDialog from "@/components/v2/V2FileSuggestionsReviewDialog"
import {
  clearFileSuggestionReviewRequest,
  requestFileSuggestionReview,
} from "@/hooks/useHomeScreen"
import { agentAutomationRoutes } from "@/simulator/routes/agentsAutomations"
import { agentRecipeRoutes } from "@/simulator/routes/agentsRecipes"
import { createRouter } from "@/simulator/routes/router"
import { strToU8, zipSync } from "fflate"
import { AgentArtifactSchema } from "@/api/agentArtifacts"
import { AgentWorkflowSchema } from "@/api/agentWorkflows"
import { RecipeSchema } from "@/api/recipes"
import { ProjectSchema } from "@/api/projects"
import { AgentJobDetail } from "@/components/agent-tasks/AgentJobDetail"
import { AgentWorkflowDetail } from "@/components/agent-tasks/AgentWorkflowDetail"
import { AutomationDetail } from "@/components/automations/AutomationDetail"
import { RecipeDetail } from "@/components/recipes/RecipeDetail"
import { V2CodeProjectEditor } from "@/components/code/V2CodeProjectEditor"
import { SubjectBrowser } from "@/components/SubjectSurface"
import V2FilePreview from "@/components/v2/V2FilePreview"
import DocxArtifactViewer from "@/components/DocxArtifactViewer"
import TextAttachmentPreview from "@/components/TextAttachmentPreview"
import MemoryNodeModal from "@/components/modals/MemoryNodeModal"
import ComposeModal from "@/components/modals/ComposeModal"
import { GoogleWorkspacePanel } from "@/components/modals/Settings/GoogleWorkspacePanel"
import GraphKeysList from "@/components/modals/Settings/GraphKeysList"
import { EndpointHealthPanel } from "@/components/modals/Settings/EndpointHealthPanel"
import { ComposeProvider, useComposeContext } from "@/contexts/ComposeContext"
import { ThreadProvider } from "@/hooks/useThreads"
import { ReadAloudProvider } from "@/hooks/useReadAloud"
import { setNodeData } from "@/hooks/useMemoryNodeViewer"
import { setActiveSubject } from "@/hooks/useHomeScreen"
import { simulatorAgentJobById } from "@/simulator/simulatorAgentData"
import { simulatorAutomationList } from "@/simulator/routes/agentsAutomations"
import { saveSimulatorRecipe } from "@/simulator/mockRecipes"
import {
  type SimulatorArtifact,
  updateSimulatorArtifacts,
} from "@/simulator/mockFetchDittoAPI"
import { DOCX_CONTENT_TYPE } from "@/lib/docx"
import {
  createSignal,
  type JSX,
  Match,
  onCleanup,
  onMount,
  Switch,
} from "solid-js"
import { ChatAgentSchema } from "@/api/chatAgents"
import { ConnectorSchema } from "@/api/connectors"
import { FeedbackReportSchema } from "@/api/feedbackReports"
import { LLMModelSchema } from "@/api/schemas/model"
import KeyboardShortcutsModal from "@/components/modals/KeyboardShortcutsModal"
import PersonalityAssessmentOverlay from "@/components/modals/PersonalityAssessments/PersonalityAssessmentOverlay"
import SubjectModal from "@/components/modals/SubjectModal"
import WhatsNew from "@/components/WhatsNew/WhatsNew"
import { ModalId, ModalProvider, useModal } from "@/hooks/useModal"
import { useSubjectViewer } from "@/hooks/useSubjectViewer"
import AIDataConsentDialog from "@/components/AIDataConsentDialog"
import PersonalityInfoDialog from "@/components/PersonalityInfoDialog"
import { ProviderKeyRecoveryDialog } from "@/components/ProviderKeyRecoveryDialog"
import { UsageLimitDialog } from "@/components/UsageLimitDialog"
import { AgentProjectsDialog } from "@/components/agents/AgentProjectsDialog"
import MergeAgentsDialog from "@/components/agents/MergeAgentsDialog"
import MoveAgentDialog from "@/components/agents/MoveAgentDialog"
import TransferAgentDialog from "@/components/agents/TransferAgentDialog"
import {
  AgentConnectionForm,
  defaultAgentConnectionValue,
} from "@/components/agents/AgentConnectionForm"
import { ArtifactDetailsDialog } from "@/components/artifacts/ArtifactDetailsDialog"
import { RenameArtifactDialog } from "@/components/artifacts/RenameArtifactDialog"
import DocumentAssistantSheet, {
  type DocumentAssistantReviewVariant,
} from "@/components/artifacts/DocumentAssistantSheet"
import FeedbackFlagDialog from "@/components/chat-message/FeedbackFlagDialog"
import FeedbackCommentDialog from "@/components/chat-message/FeedbackCommentDialog"
import { FeedbackReportDialog } from "@/components/chat-message/FeedbackReportDialog"
import { ModelDetailSheet } from "@/components/model-preferences/ModelDetailSheet"
import { ModelDetails } from "@/components/model-preferences/ModelDetails"
import { ModelComparison } from "@/components/model-preferences/ModelComparison"
import { ChatAppDialog } from "@/components/modals/Settings/ChatAppDialog"
import GraphKeyThreadEditor from "@/components/modals/Settings/GraphKeyThreadEditor"
import GraphKeyToolEditor from "@/components/modals/Settings/GraphKeyToolEditor"
import PassphraseDialog from "@/components/modals/Settings/secrets/PassphraseDialog"
import RotatePassphraseDialog from "@/components/modals/Settings/secrets/RotatePassphraseDialog"
import SecretFormDialog from "@/components/modals/Settings/secrets/SecretFormDialog"
import { AutomationForm } from "@/components/automations/AutomationForm"
import { RecipeForm } from "@/components/recipes/RecipeForm"
import { WorkflowEditor } from "@/components/workflows/WorkflowEditor"
import AgentStep from "@/components/onboarding/steps/AgentStep"
import AppsStep from "@/components/onboarding/steps/AppsStep"
import DoneStep from "@/components/onboarding/steps/DoneStep"
import HandleStep from "@/components/onboarding/steps/HandleStep"
import NotificationsStep from "@/components/onboarding/steps/NotificationsStep"
import RoleStep from "@/components/onboarding/steps/RoleStep"
import TermsStep from "@/components/onboarding/steps/TermsStep"
import TermsOfServiceDialog from "@/components/ui/TermsOfServiceDialog"
import ConnectorRecoveryDialog from "@/components/v2/ConnectorRecoveryDialog"
import { AIDataConsentProvider } from "@/hooks/useAIDataConsent"

const noop = () => undefined
const resolved = async () => undefined
const rejectedProposal = async () => false

const researchAgent = ChatAgentSchema.parse({
  id: "sim-chat-agent",
  name: "Research",
  mainThreadId: "sim-agent-research-main",
  kind: "chat",
  threadCount: 4,
})
const mainAgent = ChatAgentSchema.parse({
  id: "main",
  name: "Main Ditto",
  kind: "main",
})

// These values only supply content to the real components; they are not API responses.
const model = LLMModelSchema.parse({
  name: "gpt-4o",
  displayName: "GPT-4o",
  description: "A multimodal model for writing, analysis, and everyday work.",
  version: "gpt-4o",
  provider: "OpenAI",
  modelFamily: "gpt-4o",
  modelFamilyDisplayName: "GPT-4o",
  modelFlavor: "Standard",
  speedLevel: 4,
  intelligenceLevel: 4,
  creativityLevel: 4,
  staminaLevel: 4,
  characterClass: "General",
  personality: "Versatile",
  specialAbility: "Text and image understanding",
  strengths: "Writing and analysis",
  weaknesses: "Complex long-running tasks",
  avatarStyle: "",
  supportsTools: true,
  isDateTagged: false,
  attachableImageCount: 10,
  attachableFileCount: 10,
  costPerMillionInputTokens: 0,
  costPerMillionOutputTokens: 0,
  hasCatalogPricing: false,
  contextLength: 128000,
  inputModalities: ["text", "image", "file"],
})
const comparisonModel = {
  ...model,
  name: "claude-sonnet-4" as typeof model.name,
  displayName: "Claude Sonnet",
  provider: "Anthropic",
  modelFamily: "claude-sonnet",
  modelFamilyDisplayName: "Claude Sonnet",
  contextLength: 200000,
}
const report = FeedbackReportSchema.parse({
  id: "catalog-feedback",
  userId: "sim-user-001",
  category: "bug",
  status: "draft",
  title: "Document toolbar on mobile",
  summary: "The formatting tools wrap into a second row on a narrow screen.",
  expectedBehavior: "The toolbar stays in one swipeable row.",
  actualBehavior: "Tools move to another row when the viewport narrows.",
  reproductionSteps: [
    "Open a document",
    "Switch to editing mode",
    "Use a mobile viewport",
  ],
  createdAt: "2026-10-05T12:00:00.000Z",
})

const proposal = (
  id: string,
  title: string,
  after: string
): DocumentAssistantReviewVariant => ({
  id,
  title,
  summary: "A revised opening paragraph.",
  prepared: {
    id,
    beforeHTML:
      "<h1>Launch brief</h1><p>We are planning a launch for the new workspace. The team needs a clear plan.</p>",
    afterHTML: `<h1>Launch brief</h1><p>${after}</p>`,
    beforeMarkdown:
      "# Launch brief\n\nWe are planning a launch for the new workspace. The team needs a clear plan.",
    afterMarkdown: `# Launch brief\n\n${after}`,
    changes: [
      { type: "replace_text", before: "The team needs a clear plan.", after },
    ],
    changedCharacters: 88,
    affectedBlockCount: 1,
    structuralChange: false,
  },
})

function AssistantFixture(props: { variations?: boolean }) {
  const [instruction, setInstruction] = createSignal("")
  const [selected, setSelected] = createSignal("concise")
  const variants = [
    proposal(
      "concise",
      "Concise",
      "Launch the workspace with a clear owner, a focused scope, and a shared timeline."
    ),
    proposal(
      "detailed",
      "Detailed",
      "The workspace launch will bring the team’s documents, conversations, and decisions together. Assign an owner to each milestone and review progress weekly."
    ),
  ]
  return (
    <DocumentAssistantSheet
      title="Launch brief.md"
      instruction={instruction()}
      onInstructionChange={setInstruction}
      selectionText=""
      imageHydrationToken={0}
      busy={false}
      error=""
      messages={
        props.variations
          ? [
              { role: "user", content: "Make the opening clearer." },
              {
                role: "assistant",
                content: "Choose the opening that fits your audience.",
              },
            ]
          : []
      }
      variants={props.variations ? variants : []}
      selectedVariantId={selected()}
      reviewError=""
      reviewNotice=""
      applied={false}
      canUndo={false}
      requestDisabled={false}
      onSelectVariant={setSelected}
      onSubmit={rejectedProposal}
      onApply={noop}
      onDiscard={noop}
      onUndo={noop}
      onStop={noop}
      onClose={noop}
    />
  )
}

function Step(props: { children: JSX.Element }) {
  return (
    <div class="onboarding-root v2-portal-scope min-h-screen bg-background text-foreground">
      <div class="mx-auto w-full max-w-4xl p-4 sm:p-8">{props.children}</div>
    </div>
  )
}
function Panel(props: { children: JSX.Element }) {
  return (
    <div class="v2-portal-scope mx-auto min-h-screen w-full max-w-5xl bg-background p-4 text-foreground sm:p-6">
      {props.children}
    </div>
  )
}
function ConnectionFixture() {
  const [value, setValue] = createSignal(
    defaultAgentConnectionValue({ name: "Claude desktop" })
  )
  return (
    <Panel>
      <AgentConnectionForm
        idPrefix="catalog-agent-connection"
        value={value()}
        onChange={setValue}
        agents={[mainAgent, researchAgent]}
        showCooldown
      />
    </Panel>
  )
}

function OpenRegisteredModal(props: { id: ModalId }) {
  const modal = useModal()
  const subject = useSubjectViewer()
  onMount(() => {
    if (props.id === ModalId.subjectViewer) {
      subject.viewSubject({
        id: "sim-subject-launch",
        name: "Launch planning",
        description:
          "Decisions, milestones, and next steps for the workspace launch.",
      })
    } else modal.createOpenHandler(props.id)()
  })
  return null
}
function RegisteredModalFixture(props: { id: ModalId }) {
  return (
    <ModalProvider
      registry={{
        [ModalId.keyboardShortcuts]: {
          component: () => <KeyboardShortcutsModal />,
        },
        [ModalId.whatsNew]: { component: () => <WhatsNew /> },
        [ModalId.personalityAssessments]: {
          component: () => <PersonalityAssessmentOverlay />,
        },
        [ModalId.subjectViewer]: { component: () => <SubjectModal /> },
        [ModalId.artifacts]: { component: () => <ArtifactsModal /> },
      }}
    >
      <OpenRegisteredModal id={props.id} />
    </ModalProvider>
  )
}

const fixtureDate = "2026-10-05T12:00:00.000Z"
const workflow = AgentWorkflowSchema.parse({
  id: "catalog-workflow",
  userId: "sim-user-001",
  kgId: "",
  goal: "Prepare a launch plan with research, milestones, and owners.",
  status: "completed",
  billingMode: "ditto_tokens",
  jobIds: ["sim-job-001", "sim-job-002"],
  estimatedMillicents: 0,
  actualMillicents: 0,
  actualInputTokens: 2400,
  actualOutputTokens: 650,
  synthesisOutput:
    "The launch plan is ready. Research and milestones have been combined into a shared brief.",
  createdAt: fixtureDate,
  updatedAt: fixtureDate,
  completedAt: fixtureDate,
  plan: {
    rationale:
      "Research and planning can run together, then be combined into one brief.",
    subTasks: [
      { label: "Research", prompt: "Summarize the audience and requirements." },
      { label: "Plan", prompt: "Define milestones, owners, and dependencies." },
    ],
  },
})
const recipe = RecipeSchema.parse({
  id: "catalog-recipe",
  userId: "sim-user-001",
  name: "Weekly project briefing",
  description: "Gather project updates and produce a short team briefing.",
  enabled: true,
  createdAt: fixtureDate,
  updatedAt: fixtureDate,
  steps: [
    {
      id: "catalog-recipe-1",
      recipeId: "catalog-recipe",
      position: 0,
      name: "Gather updates",
      kind: "agentic",
      goal: "Find the latest project updates and open decisions.",
      allowedTools: ["search_memory"],
      autoApproveTools: [],
      createdAt: fixtureDate,
      updatedAt: fixtureDate,
    },
    {
      id: "catalog-recipe-2",
      recipeId: "catalog-recipe",
      position: 1,
      name: "Write briefing",
      kind: "agentic",
      goal: "Write a concise briefing with completed work and next steps.",
      allowedTools: [],
      autoApproveTools: [],
      createdAt: fixtureDate,
      updatedAt: fixtureDate,
    },
  ],
})
function RecipeDetailFixture() {
  saveSimulatorRecipe(recipe)
  return (
    <Panel>
      <RecipeDetail
        recipe={recipe}
        onBack={noop}
        onSelectRun={noop}
        onDeleted={noop}
      />
    </Panel>
  )
}
function ProjectFixture() {
  const project = ProjectSchema.parse({
    id: "catalog-project",
    name: "Workspace launch",
    description: "Documents, tasks, and release work for the workspace launch.",
    repos: [
      {
        url: "https://github.com/ditto-assistant/ditto-app",
        fullName: "ditto-assistant/ditto-app",
        name: "ditto-app",
      },
    ],
    resources: [
      { kind: "artifact", ref: "sim-artifact-markdown", label: "Launch brief" },
    ],
  })
  return (
    <V2CodeProjectEditor
      projectId={project.id}
      projects={{
        projects: () => [project],
        available: () => true,
        byId: () => new Map([[project.id, project]]),
        applyProject: noop,
        refetch: noop,
      }}
      onClose={noop}
    />
  )
}
function MemoryFixture(props: { connector?: boolean }) {
  return (
    <ThreadProvider directoryOnly>
      <ComposeProvider>
        <AIDataConsentProvider>
          <ReadAloudProvider>
            <ModalProvider
              registry={{
                [ModalId.memoryNodeViewer]: {
                  component: () => <MemoryNodeModal />,
                },
              }}
            >
              <OpenMemoryFixture connector={props.connector} />
            </ModalProvider>
          </ReadAloudProvider>
        </AIDataConsentProvider>
      </ComposeProvider>
    </ThreadProvider>
  )
}
function OpenMemoryFixture(props: { connector?: boolean }) {
  const modal = useModal()
  onMount(() => {
    setNodeData({
      id: "catalog-memory",
      timestamp: new Date(fixtureDate),
      source: props.connector ? "chat:slack:channel" : "chat",
      sourceContext: props.connector ? "#product" : "Launch planning",
      input: [
        {
          type: "text",
          content: props.connector
            ? "Alex: The launch brief is ready for review.\nSam: I will check the mobile layouts this afternoon."
            : "What should we finish before launch?",
        },
      ],
      output: props.connector
        ? []
        : [
            {
              type: "text",
              content:
                "## Launch checklist\n\n- Review the mobile and desktop layouts.\n- Confirm the document editor saves correctly.\n- Assign an owner to each remaining item.",
            },
          ],
    })
    modal.createOpenHandler(ModalId.memoryNodeViewer)()
  })
  onCleanup(() => setNodeData(null))
  return null
}
function ComposeFixture() {
  return (
    <ThreadProvider directoryOnly>
      <ComposeProvider>
        <OpenComposeFixture />
        <ComposeModal />
      </ComposeProvider>
    </ThreadProvider>
  )
}
function OpenComposeFixture() {
  const compose = useComposeContext()
  onMount(() => compose.openComposeModal())
  return null
}
function SubjectFixture() {
  setActiveSubject({
    id: "sim-subject-launch",
    name: "Launch planning",
    description: "Launch decisions, milestones, and next steps.",
  })
  onCleanup(() => setActiveSubject(null))
  return (
    <ThreadProvider directoryOnly>
      <Panel>
        <SubjectBrowser v2 onBack={noop} />
      </Panel>
    </ThreadProvider>
  )
}
const csvContent =
  "Milestone,Owner,Status,Due date\nDocument editor,Alex,In review,Oct 08\nMobile layouts,Sam,In progress,Oct 09\nLaunch checklist,Jordan,Ready,Oct 10"
function smallPdf() {
  const stream =
    "BT /F1 24 Tf 54 720 Td (Launch brief) Tj /F1 12 Tf 0 -44 Td (A shared plan for the workspace launch.) Tj 0 -30 Td (1. Review mobile and desktop layouts.) Tj 0 -22 Td (2. Confirm document editing and saving.) Tj 0 -22 Td (3. Assign an owner to each milestone.) Tj ET"
  const parts = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ]
  let data = "%PDF-1.4\n"
  const offsets = [0]
  parts.forEach((part, index) => {
    offsets.push(data.length)
    data += `${index + 1} 0 obj\n${part}\nendobj\n`
  })
  const start = data.length
  data += `xref\n0 6\n0000000000 65535 f \n${offsets
    .slice(1)
    .map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`)
    .join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`
  return new Blob([data], { type: "application/pdf" })
}
function smallAudio() {
  const rate = 8000,
    count = rate * 8,
    buffer = new ArrayBuffer(44 + count * 2),
    view = new DataView(buffer)
  const text = (offset: number, value: string) => {
    ;[...value].forEach((char, index) =>
      view.setUint8(offset + index, char.charCodeAt(0))
    )
  }
  text(0, "RIFF")
  view.setUint32(4, 36 + count * 2, true)
  text(8, "WAVE")
  text(12, "fmt ")
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  text(36, "data")
  view.setUint32(40, count * 2, true)
  return new Blob([buffer], { type: "audio/wav" })
}
function smallDocx() {
  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="44"/></w:rPr><w:t>Launch brief</w:t></w:r></w:p><w:p><w:r><w:t>A shared plan for the workspace launch.</w:t></w:r></w:p><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Next steps</w:t></w:r></w:p><w:p><w:r><w:t>Review mobile and desktop layouts. Confirm the document editor saves correctly. Assign an owner to each milestone.</w:t></w:r></w:p><w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>`
  const bytes = zipSync({
    "[Content_Types].xml": strToU8(
      `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`
    ),
    "_rels/.rels": strToU8(
      `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`
    ),
    "word/document.xml": strToU8(document),
  })
  return new Blob([new Uint8Array(bytes).buffer], { type: DOCX_CONTENT_TYPE })
}
function ArtifactFixture(props: {
  kind: "csv" | "pdf" | "audio" | "docx" | "binary"
}) {
  const kind = props.kind
  const mime =
    kind === "csv"
      ? "text/csv"
      : kind === "pdf"
        ? "application/pdf"
        : kind === "audio"
          ? "audio/wav"
          : kind === "docx"
            ? DOCX_CONTENT_TYPE
            : "application/octet-stream"
  const ext = kind === "audio" ? "wav" : kind === "binary" ? "bin" : kind
  const blob =
    kind === "pdf"
      ? smallPdf()
      : kind === "audio"
        ? smallAudio()
        : kind === "docx"
          ? smallDocx()
          : new Blob([kind === "csv" ? csvContent : "Catalog file"], {
              type: mime,
            })
  const url = URL.createObjectURL(blob)
  const artifact = AgentArtifactSchema.parse({
    id: `catalog-${kind}`,
    userId: "sim-user-001",
    agentId: "main",
    path: `launch-brief.${ext}`,
    originalFilename: `launch-brief.${ext}`,
    title: `Launch brief.${ext}`,
    artifactType: "attachment",
    fileType: ext,
    contentType: mime,
    content: kind === "csv" ? csvContent : "",
    fileURL: url,
    downloadURL: url,
    revision: 1,
    editable: false,
    sizeBytes: blob.size,
    totalLines: kind === "csv" ? csvContent.split("\n").length : 0,
    createdAt: fixtureDate,
    updatedAt: fixtureDate,
  })
  const row: SimulatorArtifact = {
    ...artifact,
    metadata: {},
    contentIndex: null,
  }
  updateSimulatorArtifacts((rows) => [
    ...rows.filter((item) => item.id !== artifact.id),
    row,
  ])
  onCleanup(() => {
    updateSimulatorArtifacts((rows) =>
      rows.filter((item) => item.id !== artifact.id)
    )
    URL.revokeObjectURL(url)
  })
  return (
    <ThreadProvider directoryOnly>
      <div class="v2-files-surface h-screen min-h-0 w-full">
        {kind === "docx" ? (
          <Panel>
            <DocxArtifactViewer artifact={artifact} />
          </Panel>
        ) : (
          <V2FilePreview
            target={{ artifactId: artifact.id, agentId: "main", artifact }}
            onBack={noop}
          />
        )}
      </div>
    </ThreadProvider>
  )
}
function TextAttachmentFixture() {
  const url = URL.createObjectURL(
    new Blob(
      [
        "# Launch brief\n\nA shared plan for the workspace launch.\n\n## Next steps\n\n- Review layouts\n- Confirm saving\n- Assign owners",
      ],
      { type: "text/markdown" }
    )
  )
  onCleanup(() => URL.revokeObjectURL(url))
  return (
    <Panel>
      <TextAttachmentPreview url={url} kind="markdown" />
    </Panel>
  )
}

function RunFixture(props: { recipe?: boolean }) {
  // Populate this iframe's in-memory simulator only. These handlers do not call an API or execute tools.
  let id: string
  if (props.recipe) {
    saveSimulatorRecipe(recipe)
    const result = createRouter(agentRecipeRoutes)(
      "/api/v2/users/sim-user-001/recipes/catalog-recipe/run-now",
      "POST",
      {}
    )
    const parsed = RecipeRunSchema.safeParse(result?.body)
    if (!parsed.success) return <Panel>Run fixture unavailable</Panel>
    id = parsed.data.id
  } else {
    const result = createRouter(agentAutomationRoutes)(
      `/api/v2/users/sim-user-001/automations/${simulatorAutomationList()[0].id}/run-now`,
      "POST",
      {}
    )
    const parsed = AutomationRunSchema.safeParse(result?.body)
    if (!parsed.success) return <Panel>Run fixture unavailable</Panel>
    id = parsed.data.id
  }
  return (
    <Panel>
      {props.recipe ? (
        <RecipeRunDetail runId={id} onBack={noop} />
      ) : (
        <AutomationRunDetail runId={id} onBack={noop} />
      )}
    </Panel>
  )
}
function OrganizationReviewFixture() {
  onMount(() =>
    requestFileSuggestionReview({
      kgID: "",
      workspaceName: "Main Memory",
      canWrite: false,
      accessState: "available",
    })
  )
  onCleanup(clearFileSuggestionReviewRequest)
  return <V2FileSuggestionsReviewDialog />
}
function AppMetadataFixture() {
  const [root, setRoot] = createSignal<HTMLDivElement>()
  onMount(() =>
    root()
      ?.querySelector<HTMLButtonElement>('button[aria-expanded="false"]')
      ?.click()
  )
  const app = AppResponseSchema.parse({
    appID: "catalog-app",
    name: "Workspace assistant",
    enabled: true,
    metadata: {
      description:
        "A shared workspace for team documents, conversations, and decisions.",
      landingURL: "https://example.com",
      appURL: "https://app.example.com",
    },
  })
  return (
    <Panel>
      <div ref={setRoot}>
        <AppMetadataEditor app={app} />
      </div>
    </Panel>
  )
}

export const fixtureIds: string[] = [
  "workflow-run",
  "recipe-run",
  "model-picker",
  "region-blocked",
  "file-organize-review",
  "app-metadata",
  "artifacts-hub",

  "task-detail",
  "workflow-task",
  "workflow-automation",
  "recipe-detail",
  "memory-node",
  "memory-node-connector",
  "memory-subject",
  "code-project",
  "compose",
  "file-pdf",
  "file-csv",
  "file-audio",
  "file-binary",
  "document-docx",
  "text-attachment",
  "google-workspace",
  "graph-keys",
  "endpoint-health",

  "keyboard-help",
  "whats-new",
  "personality-assessment",
  "subject-modal",
  "ai-consent",
  "terms-dialog",
  "usage-limit",
  "provider-key-recovery",
  "feedback-flag",
  "feedback-comment",
  "feedback-report",
  "feedback-ticket",
  "agent-merge",
  "agent-move",
  "agent-transfer",
  "agent-projects",
  "agent-connection",
  "file-details",
  "file-rename",
  "document-assistant",
  "document-assistant-variations",
  "secrets-unlock",
  "secrets-rotate",
  "secret-form",
  "personality-info",
  "connector-recovery",
  "chat-app",
  "model-detail",
  "model-details-full",
  "model-comparison",
  "onboarding-terms",
  "onboarding-role",
  "onboarding-handle",
  "onboarding-apps",
  "onboarding-agent",
  "onboarding-notifications",
  "onboarding-done",
  "workflow-editor",
  "automation-form",
  "recipe-form",
  "graph-key-threads",
  "graph-key-tools",
]

/** Catalog-only compositions of production components. The simulator owns all queries. */
export default function ScreenFixtures(props: { id: string }) {
  return (
    <Switch>
      <Match when={props.id === "workflow-run"}>
        <RunFixture />
      </Match>
      <Match when={props.id === "recipe-run"}>
        <RunFixture recipe />
      </Match>
      <Match when={props.id === "model-picker"}>
        <ModelSwitchModal isOpen onClose={noop} presentation="drawer" />
      </Match>
      <Match when={props.id === "region-blocked"}>
        <RegionBlocked />
      </Match>
      <Match when={props.id === "file-organize-review"}>
        <OrganizationReviewFixture />
      </Match>
      <Match when={props.id === "app-metadata"}>
        <AppMetadataFixture />
      </Match>
      <Match when={props.id === "artifacts-hub"}>
        <ThreadProvider directoryOnly>
          <RegisteredModalFixture id={ModalId.artifacts} />
        </ThreadProvider>
      </Match>
      <Match when={props.id === "task-detail"}>
        <ThreadProvider directoryOnly>
          <Panel>
            <AgentJobDetail
              job={simulatorAgentJobById("sim-job-002")!}
              canMutate={false}
              onBack={noop}
              onApprove={resolved}
              onDelete={resolved}
              onCancel={resolved}
            />
          </Panel>
        </ThreadProvider>
      </Match>
      <Match when={props.id === "workflow-task"}>
        <Panel>
          <AgentWorkflowDetail
            workflow={workflow}
            canMutate={false}
            onBack={noop}
            onApprove={resolved}
            onCancel={resolved}
            onSelectJob={noop}
          />
        </Panel>
      </Match>
      <Match when={props.id === "workflow-automation"}>
        <Panel>
          <AutomationDetail
            automation={simulatorAutomationList()[0]}
            writable={false}
            onBack={noop}
            onSelectRun={noop}
            onDeleted={noop}
          />
        </Panel>
      </Match>
      <Match when={props.id === "recipe-detail"}>
        <RecipeDetailFixture />
      </Match>
      <Match when={props.id === "memory-node"}>
        <MemoryFixture />
      </Match>
      <Match when={props.id === "memory-node-connector"}>
        <MemoryFixture connector />
      </Match>
      <Match when={props.id === "memory-subject"}>
        <SubjectFixture />
      </Match>
      <Match when={props.id === "code-project"}>
        <ProjectFixture />
      </Match>
      <Match when={props.id === "compose"}>
        <ComposeFixture />
      </Match>
      <Match when={props.id === "file-pdf"}>
        <ArtifactFixture kind="pdf" />
      </Match>
      <Match when={props.id === "file-csv"}>
        <ArtifactFixture kind="csv" />
      </Match>
      <Match when={props.id === "file-audio"}>
        <ArtifactFixture kind="audio" />
      </Match>
      <Match when={props.id === "file-binary"}>
        <ArtifactFixture kind="binary" />
      </Match>
      <Match when={props.id === "document-docx"}>
        <ArtifactFixture kind="docx" />
      </Match>
      <Match when={props.id === "text-attachment"}>
        <TextAttachmentFixture />
      </Match>
      <Match when={props.id === "google-workspace"}>
        <Panel>
          <GoogleWorkspacePanel />
        </Panel>
      </Match>
      <Match when={props.id === "graph-keys"}>
        <Panel>
          <GraphKeysList appId="sim-research" />
        </Panel>
      </Match>
      <Match when={props.id === "endpoint-health"}>
        <Panel>
          <EndpointHealthPanel endpointId="sim-endpoint-coding" open />
        </Panel>
      </Match>
      <Match when={props.id === "keyboard-help"}>
        <RegisteredModalFixture id={ModalId.keyboardShortcuts} />
      </Match>
      <Match when={props.id === "whats-new"}>
        <RegisteredModalFixture id={ModalId.whatsNew} />
      </Match>
      <Match when={props.id === "personality-assessment"}>
        <RegisteredModalFixture id={ModalId.personalityAssessments} />
      </Match>
      <Match when={props.id === "subject-modal"}>
        <RegisteredModalFixture id={ModalId.subjectViewer} />
      </Match>
      <Match when={props.id === "ai-consent"}>
        <AIDataConsentDialog
          open
          surface="chat_send"
          isAccepting={false}
          error={null}
          onAccept={noop}
          onCancel={noop}
        />
      </Match>
      <Match when={props.id === "terms-dialog"}>
        <TermsOfServiceDialog
          open
          onOpenChange={noop}
          requiresAcceptance={false}
        />
      </Match>
      <Match when={props.id === "usage-limit"}>
        <UsageLimitDialog
          open
          modelName="GPT-4o"
          showPlanOption
          onOpenChange={noop}
          onBuyCredits={noop}
          onAddApiKey={noop}
          onManagePlan={noop}
        />
      </Match>
      <Match when={props.id === "provider-key-recovery"}>
        <ProviderKeyRecoveryDialog
          open
          providerName="OpenAI"
          onOpenChange={noop}
          onReconnect={noop}
        />
      </Match>
      <Match when={props.id === "feedback-flag"}>
        <FeedbackFlagDialog open onSubmit={rejectedProposal} onClose={noop} />
      </Match>
      <Match when={props.id === "feedback-comment"}>
        <FeedbackCommentDialog
          open
          feedbackType="dislike"
          onSubmit={resolved}
          onClose={noop}
        />
      </Match>
      <Match
        when={props.id === "feedback-report" || props.id === "feedback-ticket"}
      >
        <FeedbackReportDialog open report={report} onOpenChange={noop} />
      </Match>
      <Match when={props.id === "agent-merge"}>
        <MergeAgentsDialog
          open
          agent={researchAgent}
          candidates={[mainAgent]}
          currentKgID=""
          onOpenChange={noop}
        />
      </Match>
      <Match when={props.id === "agent-move"}>
        <MoveAgentDialog
          open
          agent={researchAgent}
          currentKgID=""
          onOpenChange={noop}
        />
      </Match>
      <Match when={props.id === "agent-transfer"}>
        <TransferAgentDialog
          open
          agent={researchAgent}
          currentKgID=""
          onOpenChange={noop}
        />
      </Match>
      <Match when={props.id === "agent-projects"}>
        <AgentProjectsDialog
          agentId="sim-chat-agent"
          agentName="Research"
          onClose={noop}
        />
      </Match>
      <Match when={props.id === "agent-connection"}>
        <ConnectionFixture />
      </Match>
      <Match when={props.id === "file-details"}>
        <ArtifactDetailsDialog
          onClose={noop}
          data={{
            kind: "file",
            title: "Launch brief.md",
            subtitle: "Markdown document",
            fields: [
              { label: "Location", value: "Documents / Launch", mono: true },
              { label: "Owner", value: "Main Ditto" },
              { label: "Size", value: "12.4 KB" },
              { label: "Modified", value: "October 5, 2026" },
            ],
          }}
        />
      </Match>
      <Match when={props.id === "file-rename"}>
        <RenameArtifactDialog
          target={{ kind: "file", currentName: "Launch brief.md" }}
          onCancel={noop}
          onConfirm={noop}
        />
      </Match>
      <Match when={props.id === "document-assistant"}>
        <AssistantFixture />
      </Match>
      <Match when={props.id === "document-assistant-variations"}>
        <AssistantFixture variations />
      </Match>
      <Match when={props.id === "secrets-unlock"}>
        <PassphraseDialog
          open
          title="Unlock secrets"
          description="Enter your passphrase to unlock your vault."
          confirmLabel="Unlock"
          onConfirm={noop}
          onCancel={noop}
        />
      </Match>
      <Match when={props.id === "secrets-rotate"}>
        <RotatePassphraseDialog open onClose={noop} />
      </Match>
      <Match when={props.id === "secret-form"}>
        <SecretFormDialog open onClose={noop} />
      </Match>
      <Match when={props.id === "personality-info"}>
        <PersonalityInfoDialog isOpen onClose={noop} />
      </Match>
      <Match when={props.id === "connector-recovery"}>
        <ConnectorRecoveryDialog
          provider="telegram"
          providerLabel="Telegram"
          onClose={noop}
        />
      </Match>
      <Match when={props.id === "chat-app"}>
        <ChatAppDialog
          app={{
            id: "telegram",
            name: "Telegram",
            logoKey: "telegram",
            description: "Sync your Telegram conversations with Ditto.",
            connector: ConnectorSchema.parse({
              id: "telegram",
              name: "Telegram",
              authKind: "phone",
              logoKey: "telegram",
            }),
            bot: null,
            botInstalls: 0,
            connected: false,
            needsAttention: false,
            comingSoon: false,
          }}
          onRefresh={noop}
          onOpenChange={noop}
          onConnect={async () => ({ kind: "error" })}
          onDisconnect={noop}
        />
      </Match>
      <Match when={props.id === "model-detail"}>
        <ModelDetailSheet
          model={model}
          isOpen
          onClose={noop}
          onViewDetails={noop}
        />
      </Match>
      <Match when={props.id === "model-details-full"}>
        <ModelDetails model={model} isOpen onClose={noop} />
      </Match>
      <Match when={props.id === "model-comparison"}>
        <ModelComparison
          models={[model, comparisonModel]}
          open
          onOpenChange={noop}
          onRemove={noop}
        />
      </Match>
      <Match when={props.id === "onboarding-terms"}>
        <AIDataConsentProvider>
          <Step>
            <TermsStep
              eyebrow="Step 1"
              updateOnly={false}
              accepted={false}
              onAccepted={noop}
            />
          </Step>
        </AIDataConsentProvider>
      </Match>
      <Match when={props.id === "onboarding-role"}>
        <Step>
          <RoleStep
            eyebrow="Step 2"
            role="design"
            roleDetail=""
            saving={false}
            onSubmit={noop}
            onSkip={noop}
          />
        </Step>
      </Match>
      <Match when={props.id === "onboarding-handle"}>
        <Step>
          <HandleStep
            eyebrow="Step 3"
            currentHandle="maya"
            onClaimed={noop}
            onSkip={noop}
          />
        </Step>
      </Match>
      <Match when={props.id === "onboarding-apps"}>
        <Step>
          <AppsStep
            eyebrow="Step 4"
            role="design"
            credits={null}
            onContinue={noop}
            onSkip={noop}
          />
        </Step>
      </Match>
      <Match when={props.id === "onboarding-agent"}>
        <Step>
          <AgentStep eyebrow="Step 5" onDone={noop} onSkip={noop} />
        </Step>
      </Match>
      <Match when={props.id === "onboarding-notifications"}>
        <Step>
          <NotificationsStep eyebrow="Step 6" onDone={noop} onSkip={noop} />
        </Step>
      </Match>
      <Match when={props.id === "onboarding-done"}>
        <Step>
          <DoneStep
            eyebrow="Ready"
            items={[
              { id: "handle", label: "Handle", done: true },
              { id: "apps", label: "Connected apps", done: true },
              { id: "agent", label: "Agent", done: true },
            ]}
            credits={null}
            finishing={false}
            onFinish={noop}
          />
        </Step>
      </Match>
      <Match when={props.id === "workflow-editor"}>
        <Panel>
          <WorkflowEditor
            seedName="Weekly briefing"
            seedSteps={[
              {
                type: "agentic",
                goal: "Summarize this week’s project updates.",
              },
            ]}
            onDone={noop}
          />
        </Panel>
      </Match>
      <Match when={props.id === "automation-form"}>
        <Panel>
          <AutomationForm onDone={noop} autosave={false} />
        </Panel>
      </Match>
      <Match when={props.id === "recipe-form"}>
        <Panel>
          <RecipeForm onDone={noop} onSubmit={resolved} autosave={false} />
        </Panel>
      </Match>
      <Match when={props.id === "graph-key-threads"}>
        <Panel>
          <GraphKeyThreadEditor
            appId="sim-graph-research"
            keyId={1}
            onSaved={noop}
          />
        </Panel>
      </Match>
      <Match when={props.id === "graph-key-tools"}>
        <Panel>
          <GraphKeyToolEditor
            keyId={1}
            initialTools={["search_memory", "save_memory"]}
            onSaved={noop}
          />
        </Panel>
      </Match>
    </Switch>
  )
}
