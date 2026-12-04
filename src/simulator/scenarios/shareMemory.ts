/**
 * The two sides of sharing a memory Space with one friend, for the "Share
 * your memory with a friend" demo (.agents/skills/demo-video/examples/
 * share-memory). Each simulator tab keeps its own state, so each side is its
 * own scenario:
 *
 * `?scenario=share-memory` is Maya's account with a clean Spaces & sharing
 * page: her Personal Space is private, Sam Patel is an accepted friend (the
 * backend shares only with accepted friends), and nothing is seeded into the
 * share list, subscribers, invitations or subscriptions. Telling her Ditto
 * about Lisbon gets a short reply instead of the long scroll-QA stream.
 *
 * `?scenario=share-memory-friend` plays Sam on the same mocks. His "Shared
 * with you" inbox holds Maya's share of her Personal Space. Once he
 * subscribes, his Main Ditto's memory tools reach her Lisbon note the way the
 * backend fans a first-party search out to subscribed graphs: search_memories
 * returns the chat payload ({queries: [{query_index, results: [{id,
 * timestamp, summary}]}]}), and fetch_memories returns the full memory
 * annotated source "subscribed_graph" and sourceContext "@mayarivera"
 * (backend pkg/tools/memory/tools.go, annotateSubscribedMemory). Before he
 * subscribes, the same question finds nothing.
 */
import type { ContentV2 } from "@/types/memory"
import type { PromptOptions } from "../streams/simulatePrompt"
import { simulatorScenario } from "../simulatorScenario"
import { streamChunks } from "../streams/streamChunks"

export const isShareMemoryScenario = () => {
  const scenario = simulatorScenario()
  return scenario === "share-memory" || scenario === "share-memory-friend"
}

export const isShareMemoryFriendScenario = () =>
  simulatorScenario() === "share-memory-friend"

/** Sam, as he appears in the simulator's friend directory. */
export const SHARE_MEMORY_FRIEND = {
  firstName: "Sam",
  lastName: "Patel",
  username: "sampatel",
  email: "sam@example.com",
}

/** Maya, the owner of the shared Space, seen from Sam's account. */
export const SHARE_MEMORY_OWNER = {
  uid: "sim-share-owner-maya",
  username: "mayarivera",
  firstName: "Maya",
  lastName: "Rivera",
}

const SHARED_AT = "2026-11-28T18:20:00.000Z"
const NOTE_AT = "2026-11-24T21:05:00.000Z"

/** Sam's inbox: Maya's Personal Space (kg "" has no title or description). */
export const shareMemorySharesToMe = () => [
  {
    id: 92,
    graphUserId: SHARE_MEMORY_OWNER.uid,
    kgId: "",
    graphUsername: SHARE_MEMORY_OWNER.username,
    graphFirstName: SHARE_MEMORY_OWNER.firstName,
    graphLastName: SHARE_MEMORY_OWNER.lastName,
    graphTitle: "",
    graphDescription: "",
    createdAt: SHARED_AT,
    updatedAt: SHARED_AT,
  },
]

const LISBON_NOTE = /\blisbon\b.*\balfama\b|\balfama\b.*\blisbon\b/i
const ALFAMA_QUESTION = /\bmaya\b.*\balfama\b|\balfama\b.*\bmaya\b/i

const MAYA_PROMPT =
  "Remember my Lisbon picks: in Alfama, dinner at Tasca Sete Andorinhas. Get the grilled sardines and book ahead. Then sunset at Miradouro de Santa Luzia."
const MAYA_REPLY =
  "Got it. Dinner in Alfama at Tasca Sete Andorinhas, with the grilled sardines, booked ahead. Then sunset at Miradouro de Santa Luzia, a short walk up the hill. I'll remember it."
const MAYA_NOTE_ID = "sim-share-maya-lisbon"

const SAM_ANSWER =
  "Maya's pick in Alfama is **Tasca Sete Andorinhas**. Get the grilled sardines, and book ahead.\n\n" +
  "After dinner she says to walk up to **Miradouro de Santa Luzia** for sunset.\n\n" +
  "This comes from Maya's shared memory (@mayarivera)."
const SAM_NOT_FOUND =
  "I couldn't find anything about where Maya eats in Alfama in your memories."

type Record = (
  sessionId: PromptOptions["sessionId"],
  input: PromptOptions["input"],
  text: string,
  pairId?: string
) => { id: string; output?: ContentV2[] }

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))

// The backend's chat.progress lines for a memory turn (chatv2_progress.go,
// chatprogress.FallbackSummary): the consumer chat shows these while tool
// details stay hidden.
let progressSeq = 0
const progress = (
  opts: PromptOptions,
  summary: string,
  phase: "memory" | "tools"
) =>
  opts.onChatProgress?.({
    summary,
    icons: ["memory"],
    phase,
    seq: ++progressSeq,
  })

async function streamText(opts: PromptOptions, text: string) {
  for (const chunk of streamChunks(text)) {
    await pause(40)
    opts.textCallback?.(chunk)
  }
}

async function toolStep(
  opts: PromptOptions,
  output: ContentV2[],
  id: string,
  name: string,
  args: unknown,
  result: unknown,
  ms: number
) {
  const argText = JSON.stringify(args)
  opts.onToolCallProgress?.({ id, name, arguments: argText })
  await pause(ms)
  opts.onToolCallCompleted?.(id, name)
  const resultText = JSON.stringify(result)
  opts.onToolResult?.({ id, originToolName: name, output: resultText })
  output.push(
    { type: "tool_call", content: "", toolCall: { id, name, args: argText } },
    {
      type: "tool_result",
      content: "",
      toolCallResponse: { id, output: resultText },
    }
  )
}

/**
 * This scenario's chat turn, or undefined to fall through to the default
 * stream. `subscribedTo` reads the simulator's subscription list.
 */
export async function shareMemoryTurn(
  opts: PromptOptions,
  inputText: string,
  record: Record,
  subscribedTo: (username: string) => boolean
): Promise<string | undefined> {
  if (!isShareMemoryScenario()) return undefined

  if (!isShareMemoryFriendScenario() && LISBON_NOTE.test(inputText)) {
    progress(opts, "Checking your memories", "memory")
    await pause(900)
    await streamText(opts, MAYA_REPLY)
    const memory = record(opts.sessionId, opts.input, MAYA_REPLY)
    opts.onPairID?.(memory.id)
    return MAYA_REPLY
  }

  if (!isShareMemoryFriendScenario() || !ALFAMA_QUESTION.test(inputText))
    return undefined

  const output: ContentV2[] = []
  const subscribed = subscribedTo(SHARE_MEMORY_OWNER.username)
  progress(opts, "Checking your memories", "memory")
  await pause(900)
  progress(opts, "Searching your memories", "tools")
  await toolStep(
    opts,
    output,
    "sim-share-search",
    "search_memories",
    { queries: ["Maya restaurant recommendations in Alfama, Lisbon"] },
    {
      queries: [
        {
          results: subscribed
            ? [
                {
                  id: MAYA_NOTE_ID,
                  timestamp: NOTE_AT,
                  summary: `User: ${MAYA_PROMPT}\nDitto: ${MAYA_REPLY}`,
                },
              ]
            : [],
          query_index: 0,
        },
      ],
    },
    1100
  )
  if (!subscribed) {
    await streamText(opts, SAM_NOT_FOUND)
    const memory = record(opts.sessionId, opts.input, SAM_NOT_FOUND)
    memory.output = [...output, { type: "text", content: SAM_NOT_FOUND }]
    opts.onPairID?.(memory.id)
    return SAM_NOT_FOUND
  }
  await pause(300)
  await toolStep(
    opts,
    output,
    "sim-share-fetch",
    "fetch_memories",
    { pairIds: [MAYA_NOTE_ID] },
    {
      memories: [
        {
          id: MAYA_NOTE_ID,
          timestamp: NOTE_AT,
          prompt: MAYA_PROMPT,
          response: MAYA_REPLY,
          source: "subscribed_graph",
          sourceContext: `@${SHARE_MEMORY_OWNER.username}`,
        },
      ],
    },
    900
  )
  await pause(300)
  await streamText(opts, SAM_ANSWER)
  const memory = record(opts.sessionId, opts.input, SAM_ANSWER)
  memory.output = [...output, { type: "text", content: SAM_ANSWER }]
  opts.onPairID?.(memory.id)
  return SAM_ANSWER
}
