import type { ContentV2 } from "@/types/memory"
import type { addSimulatorConversation } from "../mockChatState"
import type { PromptOptions } from "./simulatePrompt"

/**
 * The payoff of the "connect Google Workspace" demo video
 * (.agents/skills/demo-video/examples/connect-google-workspace): asked about
 * the week, Ditto reads the calendar and the inbox it was just given, then
 * answers from both. Keyed off the prompt so nothing else changes.
 *
 * The tool names are the Composio actions the backend calls for these apps;
 * the week, people and mail are fictional.
 */
const PROMPT = /what'?s on my calendar this week/i

export const googleWorkspaceDemoTurnFor = (inputText: string): boolean =>
  PROMPT.test(inputText) && /inbox/i.test(inputText)

const STEPS = [
  {
    name: "GOOGLECALENDAR_EVENTS_LIST",
    args: { calendarId: "primary", timeMin: "this week" },
    result: { events: 3 },
  },
  {
    name: "GMAIL_FETCH_EMAILS",
    args: { query: "newer_than:14d", max_results: 40 },
    result: { messages: 40 },
  },
] as const

export const GOOGLE_WORKSPACE_DEMO_REPLY = [
  "Three things on your calendar this week, and two need something from your inbox first:",
  "",
  "- **Tuesday, 10:00 · Q1 planning with Priya.** Priya sent the draft roadmap on Friday and asked for your comments before the meeting. You haven't replied yet.",
  "- **Wednesday, 2:30 · Kestrel Studio kickoff.** Their contract arrived yesterday, and the signature page is still open.",
  "- **Friday, 9:00 · Dentist.** Nothing to prepare.",
  "",
  "The roadmap is the one to do first. Want me to draft your comments for Priya?",
].join("\n")

export async function runGoogleWorkspaceDemoTurn(
  opts: PromptOptions,
  record: typeof addSimulatorConversation
): Promise<string> {
  opts.onOpen?.()
  const pairId = `sim-google-workspace-demo-${Date.now()}`
  const output: ContentV2[] = []
  for (const [index, step] of STEPS.entries()) {
    const id = `sim-gws-${index + 1}`
    const args = JSON.stringify(step.args)
    await new Promise((resolve) => setTimeout(resolve, 450))
    opts.onToolCallProgress?.({ id, name: step.name, arguments: args })
    await new Promise((resolve) => setTimeout(resolve, 650))
    opts.onToolCallCompleted?.(id, step.name)
    const result = JSON.stringify(step.result)
    opts.onToolResult?.({ id, output: result })
    output.push(
      {
        type: "tool_call",
        content: "",
        toolCall: { id, name: step.name, args },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: { id, output: result },
      }
    )
  }
  const text = GOOGLE_WORKSPACE_DEMO_REPLY
  for (const chunk of text.match(/[\s\S]{1,24}/g) ?? [text]) {
    await new Promise((resolve) => setTimeout(resolve, 30))
    opts.textCallback?.(chunk)
  }
  const memory = record(opts.sessionId, opts.input, text, pairId)
  memory.output = [...output, { type: "text", content: text }]
  opts.onPairID?.(memory.id)
  return text
}
