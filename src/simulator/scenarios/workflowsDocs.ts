/**
 * `?scenario=workflows-docs-interactive`: the account the docs screens of
 * workflow questions, workflows in chat, guides and skill import are captured
 * from (simulator/scripts/generate-docs-screens.ts).
 *
 * It is the `workflows-docs` account plus:
 *
 * - "Weekly review, with a few questions", the ready-made workflow of that
 *   name as saved: it looks back at the week, asks four questions, then
 *   writes the review.
 * - One run of it, started from a chat a minute ago and stopped on its
 *   questions (seeded by routes/agentsRecipes.ts the first time it is read).
 * - The chat it was started from: the workflow picked in the composer, and
 *   the reply carrying the card that follows the run.
 * - "Trip packing coach", a guide: one AI step holding instructions, set to
 *   run as a conversation.
 *
 * `workflows-docs` itself is left as it was, so the screens captured from it
 * do not change.
 */
import type { RecipeWriteSpec } from "@/api/recipes"
import type { Session } from "@/api/sessions"
import { workflowMentionToken } from "@/lib/contextMentions"
import type { ContentV2, Memory } from "@/types/memory"
import {
  simulatorConversationsBySession,
  simulatorSessions,
} from "../mockChatState"
import { simulatorScenario } from "../simulatorScenario"

export const isWorkflowsDocsInteractiveScenario = () =>
  simulatorScenario() === "workflows-docs-interactive"

export const DOCS_REVIEW_RECIPE_ID = "sim-recipe-weekly-review"
export const DOCS_REVIEW_RUN_ID = "sim-recipe-run-weekly-review"
export const DOCS_REVIEW_SESSION_ID = "sim-workflow-question"
export const DOCS_GUIDE_RECIPE_ID = "sim-recipe-trip-packing-coach"

/** How long before now the seeded run was started from the chat. */
export const DOCS_REVIEW_RUN_AGO_MS = 60_000

const REVIEW_NAME = "Weekly review, with a few questions"

// The ready-made "Weekly review, with a few questions" as its steps
// (backend workflowtemplates/templates/weekly-review-interview.yaml).
export const docsReviewRecipe: RecipeWriteSpec = {
  name: REVIEW_NAME,
  description:
    "When you start it: asks how your week went in four short questions, then writes your review from your answers and your notes, with goals for next week.",
  status: "active",
  steps: [
    {
      name: "Look back at your week",
      key: "week",
      kind: "agentic",
      goal: "Find what I worked on in the past 7 days: wins, problems, goals I set and things left unfinished.",
      allowedTools: ["search_memories"],
      outputKey: "week",
    },
    {
      name: "Ask how your week went",
      key: "ask",
      kind: "ask",
      outputKey: "answers",
      control: {
        prompt: "A few quick questions before I write your review.",
        // As the backend stores a plan's questions (askStep in
        // automationexec/synthesize_assemble.go): the question is the
        // field's label, with no description (the app reads a missing one
        // as ""). Long text may be
        // left blank; the rest need an answer.
        questions: [
          {
            name: "went_well",
            label: "What went well this week?",
            description: "",
            type: "string",
            kind: "textarea",
            required: false,
          },
          {
            name: "got_in_the_way",
            label: "What got in the way?",
            description: "",
            type: "string",
            kind: "textarea",
            required: false,
          },
          {
            name: "energy",
            label: "How was your energy?",
            description: "",
            type: "string",
            kind: "radio",
            required: true,
            options: ["Low", "Okay", "Good", "Great"].map((value) => ({
              value,
            })),
          },
          {
            name: "next_week",
            label: "What matters most next week?",
            description: "",
            type: "string",
            kind: "text",
            required: true,
          },
        ],
      },
    },
    {
      name: "Write the review and next week's goals",
      key: "review",
      kind: "agentic",
      goal: "Write my weekly review from what I answered and the notes from the week: what went well, what got in the way, what is still open, then one to three goals for the coming week. Keep it to one page.",
      allowedTools: ["none"],
      outputKey: "result",
      inputMapping: { week: "week", answers: "answers" },
    },
  ],
}

// What the guide follows, as a person would have written it.
export const DOCS_GUIDE_INSTRUCTIONS = [
  "Help me pack for a trip, one question at a time.",
  "",
  "1. Ask where I am going, for how many nights, and what I plan to do there.",
  "2. Look up the weather for those dates.",
  "3. Build the packing list in groups: **clothes**, **toiletries**, **documents** and **electronics**.",
  "4. Ask what I already have ready, and take it off the list.",
  "",
  "Keep the list short. If the trip is three nights or fewer, plan for one carry-on bag.",
].join("\n")

export const docsGuideRecipe: RecipeWriteSpec = {
  name: "Trip packing coach",
  description: "Helps you pack for a trip, one question at a time.",
  status: "active",
  runsInChat: true,
  steps: [
    {
      name: "Follow the guide",
      kind: "agentic",
      goal: DOCS_GUIDE_INSTRUCTIONS,
    },
  ],
}

const text = (content: string): ContentV2 => ({ type: "text", content })

function reviewSession(now: number): Session {
  const at = new Date(now - DOCS_REVIEW_RUN_AGO_MS).toISOString()
  return {
    id: DOCS_REVIEW_SESSION_ID,
    type: "chat",
    title: "Weekly review",
    status: "active",
    pinned: false,
    metadata: null,
    createdAt: at,
    updatedAt: at,
  }
}

// The turn that started the run: the workflow picked in the composer, then
// run_workflow's card as the backend returns it for a pick (status "started"
// and the run's id, chatv2-workflow-run.go), and one short sentence.
function reviewHistory(now: number): Memory[] {
  const callId = "sim-workflow-question-call"
  return [
    {
      id: "sim-workflow-question-turn",
      score: 1,
      timestamp: new Date(now - DOCS_REVIEW_RUN_AGO_MS),
      vector_distance: 0.82,
      depth: 0,
      input: [text(workflowMentionToken(REVIEW_NAME, DOCS_REVIEW_RECIPE_ID))],
      output: [
        {
          type: "tool_call",
          content: "",
          toolCall: {
            id: callId,
            name: "run_workflow",
            args: JSON.stringify({ recipe_id: DOCS_REVIEW_RECIPE_ID }),
          },
        },
        {
          type: "tool_result",
          content: "",
          toolCallResponse: {
            id: callId,
            output: JSON.stringify({
              kind: "recipe_run_proposal",
              status: "started",
              recipeId: DOCS_REVIEW_RECIPE_ID,
              recipeName: REVIEW_NAME,
              kgId: "",
              runId: DOCS_REVIEW_RUN_ID,
            }),
          },
        },
        text("Your weekly review has started."),
      ],
    },
  ]
}

/** Put the chat first in the account (scenario only). */
export function seedWorkflowsDocsInteractiveScenario(now = Date.now()) {
  if (simulatorConversationsBySession.has(DOCS_REVIEW_SESSION_ID)) return
  simulatorSessions.unshift(reviewSession(now))
  simulatorConversationsBySession.set(
    DOCS_REVIEW_SESSION_ID,
    reviewHistory(now)
  )
}

if (
  import.meta.env.VITE_SIMULATOR &&
  typeof window !== "undefined" &&
  isWorkflowsDocsInteractiveScenario()
)
  seedWorkflowsDocsInteractiveScenario()
