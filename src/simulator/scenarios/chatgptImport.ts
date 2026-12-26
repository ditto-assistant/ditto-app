/**
 * The ChatGPT export demo (`?scenario=chatgpt-import`): Maya picks the four
 * home chats out of a 412-chat export in the real import card, imports them
 * from chat, then asks what color the hallway is. Only after the import does
 * the question find its memory, and the pill opens the original question and
 * answer. Every person, chat and paint name here is made up.
 *
 * Kept free of the simulator's heavier modules so memoryFixtures.ts can read
 * the memory without an import cycle.
 */
import {
  demoChatGPTImported,
  type DemoImportSample,
} from "../demoChatGPTImport"
import { makeSimulatorMemory } from "../mockChatState"
import { simulatorScenario } from "../simulatorScenario"
import type { PromptOptions } from "../streams/simulatePrompt"
import { streamChunks } from "../streams/streamChunks"

export const isChatGPTImportScenario = () =>
  simulatorScenario() === "chatgpt-import"

/** The four chats the recorder checks, newest first, as the import samples them. */
export const HOME_CHATS: readonly DemoImportSample[] = [
  {
    session_id: "sim-home-paint",
    title: "Hallway paint color",
    memories: 9,
    snippet:
      "We went with Quiet Fern in eggshell for the hallway. How many gallons do I need?",
    timestamp: "2024-12-07T16:20:00.000Z",
  },
  {
    session_id: "sim-home-stair",
    title: "Fixing a squeaky stair",
    memories: 7,
    snippet: "The third step from the top squeaks when you step on the left.",
    timestamp: "2024-12-05T19:02:00.000Z",
  },
  {
    session_id: "sim-home-shelf",
    title: "Shelf anchors for plaster",
    memories: 8,
    snippet: "The walls are plaster, so use toggle bolts for the long shelf.",
    timestamp: "2024-12-03T18:11:00.000Z",
  },
  {
    session_id: "sim-home-filter",
    title: "Furnace filter size",
    memories: 5,
    snippet: "The filter slot takes a 16 by 25 by 1.",
    timestamp: "2024-12-02T13:40:00.000Z",
  },
]

const total = HOME_CHATS.reduce((sum, chat) => sum + chat.memories, 0)

/** What the preview counts and the commit imports. */
export const HOME_IMPORT_COUNTS = {
  memories: total,
  subjects: 12,
  subject_links: 31,
  sessions: HOME_CHATS.length,
  flagged: 0,
}

const PAINT = {
  pairID: "sim-memory-hallway-paint",
  prompt:
    "We went with Quiet Fern in eggshell for the hallway. How many gallons do I need?",
  response:
    "Two gallons covers a hallway that size with two coats. Write “Quiet Fern, eggshell” on the lid so touch-ups match later.",
  timestamp: HOME_CHATS[0]!.timestamp,
}

/** The imported memory, as the memory viewer opens it. */
export const chatGPTImportMemories = () =>
  isChatGPTImportScenario() && demoChatGPTImported()
    ? [
        {
          ...makeSimulatorMemory(
            PAINT.pairID,
            PAINT.prompt,
            PAINT.response,
            PAINT.timestamp
          ),
          source: "import:chatgpt:conversation",
          sourceContext: HOME_CHATS[0]!.title,
        },
      ]
    : []

const QUESTION = /\bcolou?r\b.*\bhallway\b/i
const ANSWER =
  "**Quiet Fern**, in **eggshell**. You settled on it in December 2024."

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** This scenario's chat turn, or undefined to fall through. */
export async function chatGPTImportTurn(
  opts: PromptOptions,
  inputText: string,
  record: (
    sessionId: PromptOptions["sessionId"],
    input: PromptOptions["input"],
    text: string
  ) => { id: string; seedMemories?: unknown }
): Promise<string | undefined> {
  if (
    !isChatGPTImportScenario() ||
    !demoChatGPTImported() ||
    !QUESTION.test(inputText)
  )
    return undefined
  const memories = [
    {
      pairID: PAINT.pairID,
      preview: `User: ${PAINT.prompt}`,
      timestamp: PAINT.timestamp,
    },
  ]
  await pause(700)
  opts.onSeedMemories?.({ memories })
  await pause(500)
  for (const chunk of streamChunks(ANSWER)) {
    await pause(50)
    opts.textCallback?.(chunk)
  }
  const memory = record(opts.sessionId, opts.input, ANSWER)
  memory.seedMemories = memories
  opts.onPairID?.(memory.id)
  return ANSWER
}
