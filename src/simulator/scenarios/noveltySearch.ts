/**
 * The Novelty Search Space demo (`?scenario=novelty-search`): Maya subscribes
 * to the public @heydittoai/novelty-search Space (recaps of the weekly
 * BitTensor show) from Settings, Spaces & sharing, then asks her Ditto about
 * episode 100. Her subscription list starts empty. Once she subscribes, her
 * Main Ditto's memory tools reach the episode recap the way the backend fans
 * a first-party search out to subscribed graphs (search_memories, then
 * fetch_memories annotated source "subscribed_graph"; see shareMemory.ts and
 * backend pkg/tools/memory/tools.go). The answer paraphrases the published
 * episode 100 recap in that Space.
 */
import type { ContentV2 } from "@/types/memory"
import type { PromptOptions } from "../streams/simulatePrompt"
import { simulatorScenario } from "../simulatorScenario"
import { streamChunks } from "../streams/streamChunks"

export const isNoveltySearchScenario = () =>
  simulatorScenario() === "novelty-search"

/** The account that owns the public Space. */
export const NOVELTY_SEARCH_OWNER = {
  uid: "sim-heydittoai",
  username: "heydittoai",
  firstName: "HeyDitto",
  lastName: "",
}

export const NOVELTY_SEARCH_SLUG = "novelty-search"
export const NOVELTY_SEARCH_TITLE = "Novelty Search"
export const NOVELTY_SEARCH_DESCRIPTION =
  "Every public episode of the weekly BitTensor show"

const EPISODE_AT = "2026-12-17T22:00:00.000Z"
const RECAP_ID = "sim-novelty-search-ep100"
const RECAP_PROMPT = "Novelty Search episode 100 (Dec 17, 2026)"
const RECAP =
  "Const on the v508 liquidity burn: it drains about 18% a year from every subnet pool to pop the bubbles before 2027, puts a clock on subnets that only mint to themselves, and lets well-founded shorts win. He said Yuma's ASMR (Alpha Subnet Market Reloaded) plan, presented by Youssef El Moujahid, isn't possible without it."

const QUESTION = /\bconst\b.*\b(burn|liquidity)\b|\bepisode\s*100\b/i

const ANSWER =
  "On **episode 100**, Const said the **v508 burn** drains about 18% a year from every subnet pool. It's there to pop the bubbles before 2027.\n\n" +
  "It puts a clock on subnets that only mint to themselves, so well-founded shorts can finally win. He also said Yuma's **ASMR** liquidity plan isn't possible without it.\n\n" +
  "This comes from the Novelty Search Space (@heydittoai/novelty-search)."

type Record = (
  sessionId: PromptOptions["sessionId"],
  input: PromptOptions["input"],
  text: string,
  pairId?: string
) => { id: string; output?: ContentV2[] }

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))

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

/** This scenario's chat turn, or undefined to fall through. */
export async function noveltySearchTurn(
  opts: PromptOptions,
  inputText: string,
  record: Record,
  subscribedTo: (username: string) => boolean
): Promise<string | undefined> {
  if (!isNoveltySearchScenario() || !QUESTION.test(inputText)) return undefined
  if (!subscribedTo(NOVELTY_SEARCH_OWNER.username)) return undefined

  const output: ContentV2[] = []
  progress(opts, "Checking your memories", "memory")
  await pause(800)
  progress(opts, "Searching your memories", "tools")
  await toolStep(
    opts,
    output,
    "sim-ns-search",
    "search_memories",
    { queries: ["Const liquidity burn Novelty Search episode 100"] },
    {
      queries: [
        {
          results: [
            {
              id: RECAP_ID,
              timestamp: EPISODE_AT,
              summary: `${RECAP_PROMPT}\n${RECAP}`,
            },
          ],
          query_index: 0,
        },
      ],
    },
    1000
  )
  await pause(300)
  await toolStep(
    opts,
    output,
    "sim-ns-fetch",
    "fetch_memories",
    { pairIds: [RECAP_ID] },
    {
      memories: [
        {
          id: RECAP_ID,
          timestamp: EPISODE_AT,
          prompt: RECAP_PROMPT,
          response: RECAP,
          source: "subscribed_graph",
          sourceContext: `@${NOVELTY_SEARCH_OWNER.username}/${NOVELTY_SEARCH_SLUG}`,
        },
      ],
    },
    800
  )
  await pause(300)
  await streamText(opts, ANSWER)
  const memory = record(opts.sessionId, opts.input, ANSWER)
  memory.output = [...output, { type: "text", content: ANSWER }]
  opts.onPairID?.(memory.id)
  return ANSWER
}
