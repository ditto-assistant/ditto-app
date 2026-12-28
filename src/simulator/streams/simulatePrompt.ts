/**
 * The simulator's stand-in for the chat backend: what `prompt()` streams when
 * the app runs without a server. Kept out of `src/api/LLM.ts` so the real
 * client reads as the real client; `prompt()` lazy-loads this module only in
 * simulator builds.
 */
import type { ModelRouting, prompt, TokenUsage } from "@/api/LLM"
import { conversationStartMetadata } from "@/lib/conversationStart"
import { voiceAgentMetadata } from "@/lib/voiceAgentMessage"
import {
  addSimulatorConversation,
  simulatorSeedMemories,
} from "@/simulator/mockChatState"
import {
  isNewUserScenario,
  simulatorScenario,
} from "@/simulator/simulatorScenario"
import {
  demoMemoryPersonaActive,
  demoPersonaAboutMeReply,
  demoPersonaSeedMemories,
} from "@/simulator/demoMemoryPersona"
import {
  demoChatGPTImported,
  demoChatGPTSeedMemories,
} from "@/simulator/demoChatGPTImport"
import { isSimulatorPairDeleted } from "@/simulator/routes/memoryFixtures"
import {
  isWorkflowFromChatPrompt,
  runWorkflowFromChatTurn,
} from "@/simulator/scenarios/workflowFromChat"
import { startSimulatorChatRun } from "@/simulator/routes/agentsRecipes"
import { DittoHTTPError } from "@/types/errors"
import type { ContentV2 } from "@/types/memory"
import {
  simulatorArtifactEditPlan,
  simulatorGenUIForPrompt,
} from "./promptFixtures"
import { guideTurn, runGuideTurn } from "./guideInChat"
import {
  googleWorkspaceDemoTurnFor,
  runGoogleWorkspaceDemoTurn,
} from "./googleWorkspaceDemo"
import { runScriptedStream, scriptedStreamFor } from "./scriptedStreams"
import { streamChunks } from "./streamChunks"
import { shareMemoryTurn } from "@/simulator/scenarios/shareMemory"
import { chatGPTImportTurn } from "@/simulator/scenarios/chatgptImport"
import { noveltySearchTurn } from "@/simulator/scenarios/noveltySearch"
import { personalityReadTurn } from "@/simulator/scenarios/personalityRead"
import { simulatorKGSubscriptions } from "@/simulator/mockFetchDittoAPI"
import {
  runXRepostDemoTurn,
  xRepostDemoTurnFor,
} from "@/simulator/scenarios/xRepostDemo"
import {
  isOaxacaTripPrompt,
  runOaxacaTripTurn,
} from "@/simulator/scenarios/oaxacaTrip"

export type PromptOptions = Parameters<typeof prompt>[0]

export async function simulatePrompt(opts: PromptOptions): Promise<string> {
  // The simulator's stand-in for the backend recording where a turn started,
  // so a divider drawn at send time is still there after the feed refetches.
  const recordSimulatorTurn: typeof addSimulatorConversation = (...args) => {
    const memory = addSimulatorConversation(...args)
    if (opts.conversationStart || opts.voiceAgent) {
      memory.metadata = {
        ...(opts.conversationStart
          ? conversationStartMetadata(opts.conversationStart)
          : {}),
        ...(opts.voiceAgent ? voiceAgentMetadata() : {}),
      }
    }
    return memory
  }
  const inputText = opts.input
    .map((part) => (typeof part.content === "string" ? part.content : ""))
    .join("\n")
  // Worst-case backends for chat feed and composer QA (?stream=<name> or a
  // "sim:<name>" prompt). They open the stream themselves: some fail first.
  const script = scriptedStreamFor(inputText)
  if (script) return runScriptedStream(opts, script, recordSimulatorTurn)
  // The connect-google-workspace demo video's payoff: the week, from the
  // calendar and inbox just connected. Brand-new accounts only (the video
  // records ?scenario=empty), so Maya's default simulator is unchanged.
  if (
    isNewUserScenario() &&
    !opts.a2uiAction &&
    googleWorkspaceDemoTurnFor(inputText)
  )
    return runGoogleWorkspaceDemoTurn(opts, recordSimulatorTurn)
  // ?scenario=x-repost-demo: write and post an X post, then share it to the
  // connected chats, each through its real approval card.
  const xRepostTurn = opts.a2uiAction ? null : xRepostDemoTurnFor(inputText)
  if (xRepostTurn)
    return runXRepostDemoTurn(opts, xRepostTurn, recordSimulatorTurn)
  // ?scenario=oaxaca-trip: a page from a memory and the latest email, sent
  // to a friend through the page-link and Google Messages approval cards.
  if (!opts.a2uiAction && isOaxacaTripPrompt(inputText))
    return runOaxacaTripTurn(opts, recordSimulatorTurn)
  opts.onOpen?.()
  // A card response (an a2ui submit) answers fast, like the other
  // fixtures. The default stream below is ~150 setTimeout ticks for
  // scroll QA; in a hidden or automated tab Chrome throttles timers to as
  // little as one per minute, which turns that stream into a submit that
  // appears hung for minutes. Card QA needs the receipt, not the scroll.
  if (opts.a2uiAction) {
    await new Promise((resolve) => setTimeout(resolve, 120))
    const text = `Got it, noted: ${inputText.slice(0, 120)}`
    opts.textCallback?.(text)
    const memory = recordSimulatorTurn(opts.sessionId, opts.input, text)
    opts.onPairID?.(memory.id)
    return text
  }

  // This scenario tests the actual send -> empty composer -> followup
  // lifecycle. Keep its reply bounded instead of the long scroll fixture.
  if (simulatorScenario() === "prompt-autocomplete") {
    const text =
      "The plan has three decisions: freeze the scope today, ask Maya to confirm the checklist, and have Sam verify the release build. The remaining question is who owns the final review."
    for (const chunk of text.match(/[\s\S]{1,32}/g) ?? [text]) {
      await new Promise((resolve) => setTimeout(resolve, 35))
      opts.textCallback?.(chunk)
    }
    const memory = recordSimulatorTurn(opts.sessionId, opts.input, text)
    opts.onPairID?.(memory.id)
    return text
  }

  // Private "silent Ditto" turns inside connector threads: a short grounded
  // reply streamed in a few chunks, instead of the 14-paragraph scroll-QA
  // stream, so the private rail reads like a real answer about the chat.
  if (opts.sessionId?.startsWith("external:")) {
    const text =
      "Here's my private read on this chat: launch prep is on track. The " +
      "status page shipped, the signup-email DKIM issue is fixed and " +
      "verified, and the launch review moved to 3pm today. Nothing is on " +
      "the blocker list, and none of this is posted to the chat."
    const chunks = text.match(/.{1,28}(?:\s|$)/g) ?? [text]
    for (const chunk of chunks) {
      await new Promise((resolve) => setTimeout(resolve, 45))
      opts.textCallback?.(chunk)
    }
    const memory = recordSimulatorTurn(opts.sessionId, opts.input, text)
    opts.onPairID?.(memory.id)
    return text
  }

  // "Save as workflow" QA (?scenario=workflow-from-chat): a long multi-step
  // turn; its workflow suggestion follows a few seconds after it, on the
  // user stream, as the backend's judge job sends it.
  if (isWorkflowFromChatPrompt(opts.sessionId, inputText)) {
    return runWorkflowFromChatTurn(opts, inputText, addSimulatorConversation)
  }

  // A saved workflow picked under @ in the composer: the pick is the
  // go-ahead, so run_workflow starts it and returns the card that follows the
  // run, with one short sentence (backend chatv2-workflow-run.go).
  const picked = opts.contextMentions?.find((m) => m.type === "workflow")
  const started = picked ? startSimulatorChatRun(picked.id) : undefined
  if (started) {
    const { run, recipe } = started
    const callId = `sim-run-workflow-${run.id}`
    const args = JSON.stringify({ recipe_id: recipe.id })
    const output = JSON.stringify({
      kind: "recipe_run_proposal",
      status: "started",
      recipeId: recipe.id,
      recipeName: recipe.name,
      kgId: "",
      runId: run.id,
    })
    await new Promise((resolve) => setTimeout(resolve, 500))
    opts.onToolCallProgress?.({
      id: callId,
      name: "run_workflow",
      arguments: args,
    })
    opts.onToolCallCompleted?.(callId, "run_workflow")
    opts.onToolResult?.({ id: callId, originToolName: "run_workflow", output })
    await new Promise((resolve) => setTimeout(resolve, 250))
    const text = `Your ${recipe.name.split(",")[0].toLowerCase()} has started.`
    opts.textCallback?.(text)
    const memory = recordSimulatorTurn(opts.sessionId, opts.input, text)
    memory.output = [
      {
        type: "tool_call",
        content: "",
        toolCall: { id: callId, name: "run_workflow", args },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: { id: callId, output },
      },
      { type: "text", content: text },
    ]
    opts.onPairID?.(memory.id)
    return text
  }

  // A saved guide started in chat ("Start in a chat"), and its follow-ups.
  const guide = guideTurn(opts.sessionId ?? undefined, inputText)
  if (guide) return runGuideTurn(opts, guide, recordSimulatorTurn)

  // "connect my own Discord bot": the discord_bot_setup tool's card, so the
  // inline setup can be exercised in a real chat turn. Check this before the
  // Bittensor subnet branch so prompts like "add my own discord bot to the
  // bittensor discord server" still route to own-bot setup.
  if (
    /\b(set ?up|connect|add|use)\b.*\b(own|my|a)\b.*\bdiscord bot\b|\bdiscord bot setup\b/i.test(
      inputText
    )
  ) {
    await new Promise((resolve) => setTimeout(resolve, 400))
    opts.onToolResult?.({
      id: `sim-discord-setup-${Date.now()}`,
      originToolName: "discord_bot_setup",
      output: JSON.stringify({
        kind: "discord_bot_setup",
        version: "1",
        steps: [],
        troubleshooting: [],
      }),
    })
    const text =
      "Love it. Your bot will answer in your server with its own name and avatar, powered by me. Four quick steps, all in this card. Your token goes straight into your encrypted Secrets, never into this chat."
    opts.textCallback?.(text)
    const memory = recordSimulatorTurn(opts.sessionId, opts.input, text)
    opts.onPairID?.(memory.id)
    return text
  }

  // "connect my Bittensor subnet Discord": the subnet_discord_setup tool's card.
  if (
    /\b(bittensor|subnet|sn\d+)\b.*\bdiscord\b|\bsubnet discord setup\b/i.test(
      inputText
    )
  ) {
    await new Promise((resolve) => setTimeout(resolve, 400))
    const netuidMatch = inputText.match(/\bsn(\d+)\b/i)
    const netuid = netuidMatch ? Number.parseInt(netuidMatch[1], 10) : undefined
    opts.onToolResult?.({
      id: `sim-subnet-discord-setup-${Date.now()}`,
      originToolName: "subnet_discord_setup",
      output: JSON.stringify({
        kind: "subnet_discord_setup",
        version: "1",
        ...(netuid !== undefined && netuid >= 0 && netuid <= 65535
          ? { netuid }
          : {}),
        author: { agentId: "main", name: "Main Ditto" },
        steps: [],
        troubleshooting: [],
      }),
    })
    const text =
      "Follow the Bittensor Subnet Discord setup card right here: confirm your subnet netuid and responder agent, generate the 15-minute Finney remark challenge, sign it with your owner coldkey or ProxyType::Owner wallet, and verify finality to auto-provision the signed webhook."
    opts.textCallback?.(text)
    const memory = recordSimulatorTurn(opts.sessionId, opts.input, text)
    opts.onPairID?.(memory.id)
    return text
  }

  // ?scenario=share-memory(-friend): Maya's Lisbon note, and Sam asking his
  // Ditto about it through his subscription to her shared Space.
  const shared = await shareMemoryTurn(
    opts,
    inputText,
    recordSimulatorTurn,
    (username) =>
      simulatorKGSubscriptions.some((g) => g.graphUsername === username)
  )
  if (shared !== undefined) return shared

  // ?scenario=novelty-search: asking about episode 100 through the public
  // @heydittoai/novelty-search Space once subscribed.
  const novelty = await noveltySearchTurn(
    opts,
    inputText,
    recordSimulatorTurn,
    (username) =>
      simulatorKGSubscriptions.some((g) => g.graphUsername === username)
  )
  if (novelty !== undefined) return novelty

  // ?scenario=chatgpt-import: the hallway paint, once its chat is imported.
  const paint = await chatGPTImportTurn(opts, inputText, recordSimulatorTurn)
  if (paint !== undefined) return paint

  // ?scenario=personality-read: a brief, direct answer for a profile that is
  // high in conscientiousness and low in agreeableness.
  const personality = await personalityReadTurn(
    opts,
    inputText,
    recordSimulatorTurn
  )
  if (personality !== undefined) return personality

  // `?demo` "what do you know about me?": a short answer grounded in the
  // demo persona's memories that still exist, with the ones it recalled as
  // the backend's `seed.memories`, so deleting a memory changes the answer.
  const aboutMe = demoMemoryPersonaActive()
    ? demoPersonaAboutMeReply(inputText, isSimulatorPairDeleted, {
        chatGPTImported: demoChatGPTImported(),
      })
    : null
  if (aboutMe) {
    const seedMemories = [
      ...demoChatGPTSeedMemories(aboutMe.recalled),
      ...demoPersonaSeedMemories(aboutMe.recalled),
    ]
    opts.onChatEmote?.({
      mood: "thinking",
      phase: "prompt",
      motion: "",
      confidence: 0.9,
    })
    await new Promise((resolve) => setTimeout(resolve, 700))
    opts.onSeedMemories?.({ memories: seedMemories })
    await new Promise((resolve) => setTimeout(resolve, 500))
    const chunks = streamChunks(aboutMe.text)
    for (const chunk of chunks) {
      await new Promise((resolve) => setTimeout(resolve, 70))
      opts.textCallback?.(chunk)
    }
    opts.onChatEmote?.({
      mood: "dimples",
      phase: "response",
      motion: "",
      confidence: 0.9,
    })
    const memory = recordSimulatorTurn(opts.sessionId, opts.input, aboutMe.text)
    memory.seedMemories = seedMemories
    opts.onPairID?.(memory.id)
    return aboutMe.text
  }

  // "show me link previews": links inside prose, and a link alone in
  // its paragraph as a full preview card, and an outside image to load.
  if (inputText.trim().toLowerCase() === "show me link previews") {
    const text = [
      "These are the ones I'd try first:",
      "",
      "- [Gemini Tasks](https://gemini.google.com/tasks): free in the US since Nov 17. [The Verge](https://www.theverge.com/ai-agents-week) liked it but found it unsettling.",
      "- [Ditto](https://heyditto.ai/): the [privacy policy](https://heyditto.ai/privacy) openly says there's no end-to-end encryption yet. See https://github.com/ditto-assistant for the code.",
      "",
      "The full review:",
      "",
      "https://www.theverge.com/ai-agents-week",
      "",
      "![Usage chart](https://images.example.test/usage.png)",
    ].join("\n")
    for (const chunk of streamChunks(text)) {
      await new Promise((resolve) => setTimeout(resolve, 30))
      opts.textCallback?.(chunk)
    }
    const memory = recordSimulatorTurn(opts.sessionId, opts.input, text)
    opts.onPairID?.(memory.id)
    return text
  }

  const genUICard = simulatorGenUIForPrompt(inputText)
  if (genUICard) {
    await new Promise((resolve) => setTimeout(resolve, 400))
    opts.onToolResult?.({
      id: `sim-gen-ui-${Date.now()}`,
      output: JSON.stringify(genUICard),
    })
    const text = "Here is the card."
    opts.textCallback?.(text)
    const memory = recordSimulatorTurn(opts.sessionId, opts.input, text)
    opts.onPairID?.(memory.id)
    return text
  }

  const editPlan = simulatorArtifactEditPlan(inputText)
  if (editPlan) {
    opts.onToolResult?.({
      id: "sim-artifact-edit-plan",
      output: JSON.stringify(editPlan),
    })
    const text = "I prepared a structured edit plan for this file."
    opts.textCallback?.(text)
    return text
  }

  // Out-of-usage is otherwise unreachable in the simulator: this branch never
  // touches the network, so there is no 402 to intercept and no way to see
  // the dialog the real backend triggers.
  if (inputText.toLowerCase().includes("usage limit dialog")) {
    throw new DittoHTTPError(402, "payment required")
  }

  if (inputText.toLowerCase().includes("usage footer race")) {
    const pairId = `sim-usage-footer-${Date.now()}`
    const text =
      "Hey Nick, good to hear from you again. Want another story tonight?"
    const usage: TokenUsage = {
      pairID: pairId,
      model: "simulator/usage-footer-race",
      agentTurns: 1,
      inputTokens: 17,
      outputTokens: 14,
      costCredits: 23,
      billed: true,
      costAvailable: true,
    }

    // End the first chunk at "goo", emit terminal usage, then complete the
    // word with the late "d..." delta. This deterministically exercises the
    // same ordering race as Android's delayed moderation-safe reveal queue.
    opts.textCallback?.(text.slice(0, 14))
    opts.onUsage?.(usage)
    await new Promise((resolve) => setTimeout(resolve, 90))
    opts.textCallback?.(text.slice(14))

    const memory = recordSimulatorTurn(opts.sessionId, opts.input, text, pairId)
    memory.output = [
      { type: "text", content: text },
      { type: "token_usage", content: JSON.stringify(usage) },
    ]
    opts.onPairID?.(memory.id)
    return text
  }

  if (inputText.toLowerCase().includes("tool argument streaming")) {
    const pairId = `sim-tool-argument-stream-${Date.now()}`
    const toolCallId = "sim-tool-argument-stream"
    const toolName = "search_web"
    const argumentDeltas = ['{"query":"', "t", "o", "o", "l", '"}']
    let argumentsText = ""

    for (const argumentDelta of argumentDeltas) {
      await new Promise((resolve) => setTimeout(resolve, 180))
      argumentsText += argumentDelta
      opts.onToolCallProgress?.({
        id: toolCallId,
        name: toolName,
        arguments: argumentDelta,
      })
    }
    await new Promise((resolve) => setTimeout(resolve, 180))

    opts.onToolCallCompleted?.(toolCallId, toolName)
    opts.onToolResult?.({
      id: toolCallId,
      output: JSON.stringify({ result: "stream verified" }),
    })
    const text = "Simulator verified tool argument streaming."
    opts.textCallback?.(text)

    const memory = recordSimulatorTurn(opts.sessionId, opts.input, text, pairId)
    memory.output = [
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: toolCallId,
          name: toolName,
          args: argumentsText,
        },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: toolCallId,
          output: JSON.stringify({ result: "stream verified" }),
        },
      },
      { type: "text", content: text },
    ]
    opts.onPairID?.(memory.id)
    return text
  }

  // A reply that works through many steps before answering, for QA of the
  // bounded Details box (its height cap and following the newest step).
  if (inputText.toLowerCase().includes("many tool steps")) {
    const pairId = `sim-many-tool-steps-${Date.now()}`
    const output: ContentV2[] = []
    for (let step = 1; step <= 14; step++) {
      const id = `sim-step-${step}`
      const name = step % 2 ? "search_web" : "run_code"
      const args = JSON.stringify({ query: `step ${step}` })
      await new Promise((resolve) => setTimeout(resolve, 220))
      opts.onToolCallProgress?.({ id, name, arguments: args })
      opts.onToolCallCompleted?.(id, name)
      const result = JSON.stringify({ result: `Result for step ${step}` })
      opts.onToolResult?.({ id, output: result })
      output.push(
        { type: "tool_call", content: "", toolCall: { id, name, args } },
        {
          type: "tool_result",
          content: "",
          toolCallResponse: { id, output: result },
        }
      )
    }
    const text = "Here is the answer after fourteen steps of work."
    opts.textCallback?.(text)
    const memory = recordSimulatorTurn(opts.sessionId, opts.input, text, pairId)
    memory.output = [...output, { type: "text", content: text }]
    opts.onPairID?.(memory.id)
    return text
  }

  const simulatorStreamConfig =
    typeof window === "undefined"
      ? undefined
      : window.__dittoSimulatorStreamConfig
  // Longer, slower chunks so QA can toggle the Files sidebar mid-stream and
  // watch scroll via `window.__dittoReadChatScroll` / `__dittoSampleScroll`.
  const SIMULATOR_STREAM_PARAGRAPHS = simulatorStreamConfig?.paragraphs ?? 14
  const SIMULATOR_STREAM_CHUNK_MS = simulatorStreamConfig?.chunkMs ?? 90
  const text = Array.from(
    { length: SIMULATOR_STREAM_PARAGRAPHS },
    (_, index) =>
      `Simulator streamed response paragraph ${index + 1}: this text is intentionally long so the assistant message grows over several seconds. Use DevTools (__dittoSampleScroll(200)) while opening and closing the right Files sidebar to confirm scroll position is not reset to the top. Reflow from sidebar width changes should preserve relative position when you are not pinned to the bottom.`
  ).join("\n\n")
  // Auto's decision arrives before the first token, as the backend's
  // `model.routing` notice does, so the reply shows the choice being made.
  const promptText = opts.input
    .filter((p) => p.type === "text")
    .map((p) => p.content)
    .join(" ")
    .toLowerCase()
  const promptEmote = /oh no|urgent|panic|emergency|deadline/.test(promptText)
    ? { mood: "shocked", phase: "prompt", motion: "hop", confidence: 0.93 }
    : /thanks|lifesaver|love|awesome|amazing/.test(promptText)
      ? { mood: "love", phase: "prompt", motion: "hop", confidence: 0.94 }
      : /remember|birthday|save/.test(promptText)
        ? { mood: "thinking", phase: "prompt", motion: "", confidence: 0.9 }
        : /plan|budget|calculate|code/.test(promptText)
          ? { mood: "focused", phase: "prompt", motion: "", confidence: 0.89 }
          : {
              mood: "excited",
              phase: "prompt",
              motion: "hop",
              confidence: 0.91,
            }
  opts.onChatEmote?.(promptEmote)
  const routing: ModelRouting = {
    mode: "auto",
    model: "openai/gpt-5.6-luna",
    effort: "low",
    level: "balanced",
    tier: "fast",
    reason: "simple",
    decisionMs: 140,
  }
  opts.onModelRouting?.({
    ...routing,
    candidates: [
      "openai/gpt-5.6-luna",
      "anthropic/claude-sonnet-5",
      "anthropic/claude-opus-5",
    ],
  })
  // Then the memories Ditto recalled, as the backend's `seed.memories`.
  opts.onSeedMemories?.({ memories: simulatorSeedMemories })
  const chunks = text.match(/.{1,32}(?:\s|$)/g) ?? [text]
  for (let idx = 0; idx < chunks.length; idx++) {
    const chunk = chunks[idx]!
    await new Promise((resolve) =>
      setTimeout(resolve, SIMULATOR_STREAM_CHUNK_MS)
    )
    if (idx === 2) {
      const responseEmote = /oh no|urgent|panic|deadline/.test(promptText)
        ? { mood: "determined", phase: "response", motion: "", confidence: 0.9 }
        : /remember|birthday|save/.test(promptText)
          ? {
              mood: "proud",
              phase: "response",
              motion: "nod",
              confidence: 0.92,
            }
          : /funny|joke|card/.test(promptText)
            ? {
                mood: "cool",
                phase: "response",
                motion: "hop",
                confidence: 0.93,
              }
            : {
                mood: "dimples",
                phase: "response",
                motion: "",
                confidence: 0.88,
              }
      opts.onChatEmote?.(responseEmote)
    }
    opts.textCallback?.(chunk)
  }
  const memory = recordSimulatorTurn(opts.sessionId, opts.input, text)
  // The saved pair keeps what it recalled, as the backend's does.
  memory.seedMemories = simulatorSeedMemories
  // As the backend does, the reply's usage (live `chat.usage`, and the saved
  // pair) keeps Auto's choice in its routing, so the finished reply reads the
  // same header back.
  memory.tokenUsage = {
    pairID: memory.id,
    model: routing.model!,
    agentTurns: 1,
    inputTokens: 0,
    outputTokens: 0,
    costCredits: 0,
    billed: false,
    costAvailable: false,
    execution: {
      routing,
      requestedModel: "ditto/auto",
      finalModel: routing.model,
      totalAttempts: 1,
      attempts: [],
    },
  }
  opts.onUsage?.(memory.tokenUsage)
  opts.onPairID?.(memory.id)
  return text
}
