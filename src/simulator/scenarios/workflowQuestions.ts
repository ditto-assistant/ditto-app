/**
 * `?scenario=workflow-questions`: the account the "Workflows that stop and ask
 * you" demo video is recorded from (.agents/skills/demo-video/examples/
 * workflow-asks). It is the `workflows-docs` account plus two ready-made
 * workflows that ask questions, saved as the backend writes them
 * (workflowtemplates/templates/*.yaml):
 *
 * - "Weekly review, with a few questions": asks four questions first, then
 *   looks back at the week, writes the review from the answers and saves a
 *   copy. Started from a chat by picking it under @ (simulatePrompt.ts), its
 *   card asks the questions and shows the review built from the answers.
 * - "Plan my day, then check with me": drafts a plan for today and asks
 *   whether to keep it. One scheduled run of it is
 *   already stopped on that question (routes/agentsRecipes.ts), the run the
 *   "Workflow has a question for you" notification is about
 *   (`planQuestionNotificationFrame`).
 */
import type { RecipeWriteSpec } from "@/api/recipes"
import {
  simulatorConversationsBySession,
  simulatorSessions,
} from "../mockChatState"
import { simulatorScenario } from "../simulatorScenario"

export const isWorkflowQuestionsScenario = () =>
  simulatorScenario() === "workflow-questions"

export const WQ_REVIEW_RECIPE_ID = "sim-recipe-weekly-review-questions"
export const WQ_PLAN_RECIPE_ID = "sim-recipe-plan-my-day"
export const WQ_PLAN_RUN_ID = "sim-recipe-run-plan-my-day"
export const WQ_PLAN_STEP_ID = `${WQ_PLAN_RUN_ID}-step-3`
export const WQ_PLAN_SESSION_ID = "sim-plan-chat"
const WQ_PLAN_PAIR_ID = "sim-plan-question"
const WQ_PLAN_SOURCE = "sim-plan-authoring"

const stamp = `new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")`

export const wqReviewRecipe: RecipeWriteSpec = {
  name: "Weekly review, with a few questions",
  description:
    "When you start it, asks you four short questions about your week, then writes your weekly review from your answers and your notes and keeps a copy.",
  status: "active",
  steps: [
    {
      name: "Ask how your week went",
      key: "ask",
      kind: "ask",
      outputKey: "answers",
      control: {
        prompt: "A few quick questions before I write your review.",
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
      name: "Look back at your week",
      key: "gather",
      kind: "script",
      script:
        'const data = {}\ndata.week = tools.search_memories({ "queries": ["what I worked on", "wins and things that went well", "problems and frustrations", "goals I set for this week", "things left unfinished"], "since": "7d" })\nreturn data',
      outputKey: "gathered",
    },
    {
      name: "Write the review and next week's goals",
      key: "reason",
      kind: "agentic",
      goal: "Write my weekly review. Start from what I answered - what went well, what got in the way, my energy and what matters most next week - and fill it in with these notes from the week. Sections - What went well, What got in the way, What is still open. Then one to three goals for the coming week, the first built on what I said matters most, each specific enough to know when it is done. Keep it to one page. Where my answers and the notes disagree, go with my answers.",
      allowedTools: ["none"],
      outputKey: "result",
    },
    {
      name: "Tell you, save a copy and remember it",
      key: "deliver",
      kind: "script",
      script: `const __result = typeof context.result === "string" ? context.result : JSON.stringify(context.result)
tools.notify_me({ "body": __result, "title": "Your weekly review" })
tools.save_artifact({ "content": __result, "path": String("reviews/weekly-review-") + String(${stamp}) + String(".md"), "title": "Weekly review" })
tools.save_memory({ "content": __result, "source_context": "Weekly review" })
return "done"`,
      outputKey: "step4",
    },
  ],
}

export const wqPlanRecipe: RecipeWriteSpec = {
  source: { sessionId: WQ_PLAN_SESSION_ID, pairIds: [WQ_PLAN_SOURCE] },
  name: "Plan my day, then check with me",
  description:
    "Every weekday morning, drafts a plan for today from what you told Ditto you need to do, shows it to you, and saves it only if you say yes.",
  status: "active",
  steps: [
    {
      name: "Recall what is on your plate",
      key: "gather",
      kind: "script",
      script:
        'const data = {}\ndata.plate = tools.search_memories({ "queries": ["things I need to do", "deadlines coming up", "what I said I would do today or this week", "things I keep putting off"], "since": "7d" })\nreturn data',
      outputKey: "gathered",
    },
    {
      name: "Draft today's plan",
      key: "reason",
      kind: "agentic",
      goal: "Draft a plan for my day from these notes. Three things to get done at most, the most important first, each with a rough time. Then a short list of what can wait. Do not invent tasks the notes do not mention.",
      allowedTools: ["none"],
      outputKey: "result",
    },
    {
      name: "Check the plan with you",
      key: "ask",
      kind: "ask",
      outputKey: "answers",
      control: {
        prompt: "Here is a plan for today.",
        showKey: "result",
        questions: [
          {
            name: "keep",
            label: "Keep this plan?",
            description: "",
            type: "boolean",
            kind: "boolean",
            required: false,
          },
        ],
      },
    },
    {
      name: "Remember the plan",
      key: "deliver",
      kind: "script",
      condition: {
        key: "answers.keep",
        op: "truthy",
        value: "",
        otherwise: "skip",
      },
      script: `const __result = typeof context.result === "string" ? context.result : JSON.stringify(context.result)
tools.save_memory({ "content": String("Today's plan: ") + String(__result), "source_context": "Day plan" })
tools.save_artifact({ "content": __result, "path": String("plans/day-plan-") + String(${stamp}) + String(".md"), "title": "Plan for today" })
return "done"`,
      outputKey: "step4",
    },
  ],
}

/** What "Draft today's plan" writes (fictional to-dos from the week's notes). */
export const WQ_PLAN_DRAFT = [
  "1. Book the dentist, 15 min",
  "2. Finish the Q1 budget draft, 2 h",
  "3. Order Sam's birthday gift, 20 min",
  "Can wait: clear the inbox, plan the garden",
].join("\n")

/**
 * The review "Write the review and next week's goals" writes, built from the
 * answers like the real step: the answers lead each section, the notes from
 * the week fill in what is still open.
 */
export function wqReviewFromAnswers(answers: Record<string, unknown>) {
  const str = (key: string) => {
    const v = answers[key]
    return typeof v === "string" ? v.trim() : ""
  }
  const lines = (key: string) =>
    str(key)
      .replace(/\.\s+(?=[A-Z])/g, ".\n")
      .split(/\n+/)
      .map((line) => line.trim())
      .filter(Boolean)
  const bullets = (items: string[]) => items.map((item) => `- ${item}`)
  const well = lines("went_well")
  const blocked = lines("got_in_the_way")
  const energy = str("energy")
  const next = str("next_week").replace(/\.$/, "")
  return [
    "### What went well",
    ...bullets(
      well.length ? well : ["You did not say; the notes show a steady week."]
    ),
    ...(energy ? [`- Energy: ${energy.toLowerCase()}.`] : []),
    "",
    "### What got in the way",
    ...bullets(blocked.length ? blocked : ["Nothing you flagged."]),
    "",
    "### What is still open",
    "- The Q1 budget draft is waiting on numbers from Sam.",
    "",
    "### Goals for next week",
    ...(next ? [`1. ${next[0].toUpperCase()}${next.slice(1)}.`] : []),
    `${next ? 2 : 1}. Send Sam the budget draft by Wednesday.`,
  ].join("\n")
}

/**
 * The inbox row the backend sends for the scheduled run stopped on its
 * question (pkg/services/recipes/ask.go notifyAsking -> needsYou), as the
 * socket frame that delivers it.
 */
export function planQuestionNotificationFrame(userId: string) {
  return {
    topic: `user:${userId}`,
    type: "notification",
    graphID: "",
    eventID: "sim-wq-plan-question",
    data: {
      notificationId: "sim-wq-plan-question",
      kind: "workflow_needs_you",
      type: "workflow_needs_you",
      title: "Workflow has a question for you",
      body: '"Plan my day, then check with me" has a question for you (Check the plan with you). It will not continue until you answer.',
      href: `/chat/${WQ_PLAN_SESSION_ID}`,
      agentId: WQ_PLAN_SESSION_ID,
      actionable: true,
      stepRunId: WQ_PLAN_STEP_ID,
      severity: "warning",
      resourceType: "recipe_run",
      resourceId: WQ_PLAN_RUN_ID,
      kgId: "",
      metadata: {
        need: "answer",
        recipeId: WQ_PLAN_RECIPE_ID,
        pairId: WQ_PLAN_PAIR_ID,
      },
    },
  }
}

/** Deliver the same run to the chat that authored it, once per scenario. */
export function seedPlanQuestionChat(userId: string, now = Date.now()) {
  if (simulatorConversationsBySession.has(WQ_PLAN_SESSION_ID)) return
  const created = new Date(now - 86_400_000)
  const asked = new Date(now)
  simulatorSessions.unshift({
    id: WQ_PLAN_SESSION_ID,
    type: "chat",
    title: "Morning plan",
    agentId: "main",
    threadKind: "normal",
    status: "active",
    pinned: false,
    metadata: null,
    createdAt: created.toISOString(),
    updatedAt: asked.toISOString(),
  })
  simulatorConversationsBySession.set(WQ_PLAN_SESSION_ID, [
    {
      id: WQ_PLAN_PAIR_ID,
      timestamp: asked,
      score: 1,
      authorUID: userId,
      messageOrigin: "system_notification",
      source: "notification",
      // The conversations feed marks this one-sided system pair as saved.
      agentSaved: true,
      input: [{ type: "text", content: "Workflow question" }],
      metadata: {
        workflowQuestion: {
          recipeId: WQ_PLAN_RECIPE_ID,
          runId: WQ_PLAN_RUN_ID,
          stepRunId: WQ_PLAN_STEP_ID,
          sessionId: WQ_PLAN_SESSION_ID,
          kgId: "",
          userId,
          trigger: "scheduled",
        },
      },
    },
    {
      id: WQ_PLAN_SOURCE,
      timestamp: created,
      score: 1,
      input: [
        {
          type: "text",
          content:
            "Every weekday morning, draft my plan and ask before saving it.",
        },
      ],
      output: [
        {
          type: "text",
          content:
            "I’ll draft a plan at 8 each weekday and check with you here.",
        },
      ],
    },
  ])
}
