/**
 * Starting a saved guide in chat: picked with @ in the composer (its
 * `@workflow:` token), or by name (`Start my guide "<name>".`, the request
 * "Start in a chat" sends; see components/workflows/startGuide.ts).
 *
 * The backend answers it with run_workflow's guide result (workflowGuide in
 * pkg/api/v2/chatv2-workflow-run.go), which the chat draws as the "Guide
 * started" card, and the model then follows the guide's instructions. The
 * simulator has no model, so its replies are read off the instructions: the
 * questions the guide quotes, asked one per turn in order. Once they run out,
 * the chat falls back to the default reply.
 */
import { workflowMentionToken } from "@/lib/contextMentions"
import { onSimulatorSessionDeleted } from "@/simulator/mockChatState"
import { simulatorGuides } from "@/simulator/mockRecipes"
import type { ContentV2 } from "@/types/memory"
import type { PromptOptions } from "./simulatePrompt"
import { streamChunks } from "./streamChunks"

const START_GUIDE = /^Start my guide "(.+)"\.$/

// A question the guide tells Ditto to ask, in quotes: Ask: "What shipped?"
const QUOTED_QUESTION = /["“]([^"”\n]+\?)["”]/g

/**
 * Chats following a guide: the questions left to ask, in order. The main
 * Ditto feed has no session id; it is keyed "".
 */
const following = new Map<string, string[]>()
const stopForgetting = onSimulatorSessionDeleted((sessionId) =>
  following.delete(sessionId)
)
// A hot reload re-runs this module: drop the old listener and its map.
import.meta.hot?.dispose(stopForgetting)

/** Keeps the questions left, and drops the chat once none are. */
function remember(sessionId: string | undefined, left: string[]) {
  if (left.length) following.set(sessionId ?? "", left)
  else following.delete(sessionId ?? "")
}

const guideQuestions = (instructions: string) =>
  [...instructions.matchAll(QUOTED_QUESTION)].map((m) => m[1]!.trim())

/** The guide's result and reply for this turn, or null if it is not one. */
export function guideTurn(
  sessionId: string | undefined,
  inputText: string
): { toolResult?: { recipeId: string; output: string }; text: string } | null {
  const byName = START_GUIDE.exec(inputText.trim())?.[1]?.trim().toLowerCase()
  const guide = simulatorGuides().find((recipe) =>
    byName
      ? recipe.name.trim().toLowerCase() === byName
      : inputText.includes(workflowMentionToken(recipe.name, recipe.id))
  )
  if (guide) {
    const instructions = guide.steps.map((step) => step.goal ?? "").join("\n\n")
    const [first, ...rest] = guideQuestions(instructions)
    remember(sessionId, rest)
    return {
      toolResult: {
        recipeId: guide.id,
        output: JSON.stringify({
          kind: "workflow_guide",
          recipeId: guide.id,
          recipeName: guide.name,
          description: guide.description ?? undefined,
          instructions,
        }),
      },
      text: first ? `Let's start. ${first}` : "Let's start.",
    }
  }
  const left = following.get(sessionId ?? "")
  if (!left?.length) return null
  const [next, ...rest] = left
  remember(sessionId, rest)
  return { text: `Got it. ${next}` }
}

export async function runGuideTurn(
  opts: PromptOptions,
  turn: NonNullable<ReturnType<typeof guideTurn>>,
  record: (
    sessionId: PromptOptions["sessionId"],
    input: PromptOptions["input"],
    text: string
  ) => { id: string; output?: ContentV2[] }
): Promise<string> {
  await new Promise((resolve) => setTimeout(resolve, 500))
  const callId = turn.toolResult
    ? `sim-guide-${turn.toolResult.recipeId}-${Date.now()}`
    : ""
  if (turn.toolResult)
    opts.onToolResult?.({
      id: callId,
      originToolName: "run_workflow",
      output: turn.toolResult.output,
    })
  for (const chunk of streamChunks(turn.text)) {
    await new Promise((resolve) => setTimeout(resolve, 45))
    opts.textCallback?.(chunk)
  }
  const memory = record(opts.sessionId, opts.input, turn.text)
  // Kept with the turn, as the picked-workflow path does, so the "Guide
  // started" card is drawn again after a reload.
  if (turn.toolResult)
    memory.output = [
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: callId,
          name: "run_workflow",
          args: JSON.stringify({ recipe_id: turn.toolResult.recipeId }),
        },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: { id: callId, output: turn.toolResult.output },
      },
      { type: "text", content: turn.text },
    ]
  opts.onPairID?.(memory.id)
  return turn.text
}
