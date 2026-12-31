/**
 * Scenario-sim world for the v5 agent-chat WebSocket protocol
 * (`ditto-agent-chat`, see src/api/chatSocket.ts). Lets the REAL socket client
 * run in the simulator — reconnect/backoff, sinceEventID resume, sync.required,
 * stream sequencing — against an in-page server whose timing, drops and
 * failures are scriptable from the panel or `solid-pulse scenario.*`.
 *
 * Frames follow ChatSocketEventSchema: every published event carries `topic`
 * and a per-topic monotonic `eventID`; streams carry `streamID`, `threadID`,
 * `graphID` and a 1-based `seq` (`stream.start` is seq 1; the client skips ordering for a falsy seq).
 */

import {
  type ScenarioDefinition,
  type SimSocket,
  ws,
} from "@omniaura/scenario-sim"
import {
  addSimulatorPartsConversation,
  simulatorChatAgentRows,
  simulatorSessions,
} from "@/simulator/mockChatState"
import {
  addSimulatorAgentJob,
  makeSimulatorAgentJob,
  simulatorAgentJobList,
  updateSimulatorAgentJob,
} from "@/simulator/simulatorAgentData"
import { simulatorSeedMemories } from "@/simulator/mockChatState"
import { SIMULATOR_USER_ID } from "@/simulator/simulatorConfig"
import type { ContentV2 } from "@/types/memory"

export const AGENT_CHAT_WS_PATH = "/api/v5/agents/chat/ws"

// Topic helpers duplicated from src/api/chatSocket.ts on purpose: importing
// chatSocket here would create a cycle (chatSocket → fetchDittoAPI → the
// simulator mock → this scenario). Keep in step with THREAD_TOPIC_SEPARATOR.
const THREAD_TOPIC_SEPARATOR = "\u0000"
export const userTopic = (uid: string) => `user:${uid}`
export const threadTopic = (ownerUid: string, threadID: string) =>
  `thread:${ownerUid}${THREAD_TOPIC_SEPARATOR}${threadID}`
/** Sends go over the socket only when the server advertises this (see chatQueueTransport.ts). */
export const CHAT_COMMAND_CAPABILITY = "chat_commands_v2"
/** Failed turns can be re-run in place with `turn.retry`. */
export const CHAT_FAILED_TURN_RETRY_CAPABILITY = "failed_turn_retry_v1"
export function parseThreadTopic(
  topic: string
): { ownerUid: string; threadID: string } | null {
  if (!topic.startsWith("thread:")) return null
  const rest = topic.slice("thread:".length)
  const sep = rest.indexOf(THREAD_TOPIC_SEPARATOR)
  if (sep < 0) return null
  return { ownerUid: rest.slice(0, sep), threadID: rest.slice(sep + 1) }
}

const REPLY_WORDS = [
  "Sure,",
  "here's",
  "what",
  "I",
  "found",
  "in",
  "the",
  "simulator:",
  "the",
  "thread",
  "stays",
  "in",
  "sync",
  "over",
  "the",
  "socket.",
]

interface Timing {
  /** Delay before stream.start (virtual ms). */
  startMs: number
  /** Delay between chat.content chunks. */
  chunkMs: number
  /** Hard-drop the socket after this chunk index (0 = never). */
  dropAfterChunk: number
  /** Answer enqueue with stream.error instead of a reply. */
  failStream: boolean
  /** Optional failure code when failStream is true (default: generation_failed). */
  failCode?: string
  /** Optional failure message when failStream is true. */
  failError?: string
  /** Optional retryable flag when failStream is true (default: true). */
  failRetryable?: boolean
  /** Optional organization whose spending limit refused the turn. */
  failSpendLimitCompanyId?: string
}

/** What the backend's queue worker emits when a running turn is cancelled. */
export const AGENT_CHAT_NO_PAIR_ERROR =
  "response ended before a durable assistant message was created"

interface SimTurn {
  topic: string
  threadID: string
  messageID: string
  content: string
  streamID: string
  /** Chunks published so far; > 0 means the turn is running. */
  seq: number
  started: boolean
  finished: boolean
  canceled: boolean
  failed: boolean
  /** Retried attempts stream normally, so the error variant can recover. */
  retried: boolean
  /** Its reply has begun: the thread is this turn's until it ends. */
  claimed: boolean
  /** Queue position: submit order. A retry keeps it (re-queued in place). */
  order: number
  /** This app shows a message inside the running reply. */
  joinable?: boolean
  /** The messages waiting behind this turn that can join it now. */
  takeWaiting?: () => SimTurn[]
  /** Ends the rows of the messages that joined this turn, when it is canceled. */
  cancelJoined?: () => void
}

const isLiveTurn = (turn: SimTurn) =>
  !turn.finished && !turn.canceled && !turn.failed

/**
 * The queue worker runs one turn per thread, oldest first: a turn may start
 * when no other live turn holds the thread and none older is waiting. One rule
 * for submits and retries, so neither can overtake the other and nothing
 * waits on a turn that is waiting on it.
 */
function mayStartTurn(turns: Map<string, SimTurn>, turn: SimTurn): boolean {
  for (const other of turns.values()) {
    if (other === turn || other.threadID !== turn.threadID) continue
    if (!isLiveTurn(other)) continue
    if (other.claimed || other.order < turn.order) return false
  }
  return true
}

function agentChatStreams(timing: Timing) {
  const turns = new Map<string, SimTurn>()
  let nextTurnOrder = 0
  return [
    ws(AGENT_CHAT_WS_PATH, {
      protocols: ["ditto-agent-chat"],
      onOpen(ctx, socket) {
        const uid = SIMULATOR_USER_ID
        socket.meta.uid = uid
        socket.send({
          type: "ready",
          protocolVersion: 1,
          capabilities: [
            CHAT_COMMAND_CAPABILITY,
            CHAT_FAILED_TURN_RETRY_CAPABILITY,
          ],
        })
        // The server auto-subscribes the personal topic; honour the resume cursor from the URL.
        const since = ctx.query.get("sinceEventID")
        const r = socket.subscribe(userTopic(uid), { since: since || null })
        socket.send({ type: "subscribed", topic: userTopic(uid) })
        if (r.missed)
          socket.send({ type: "sync.required", topic: userTopic(uid) })
      },
      onMessage(ctx, socket, raw) {
        let frame: Record<string, unknown>
        try {
          frame = JSON.parse(String(raw)) as Record<string, unknown>
        } catch {
          return socket.send({ type: "error", error: "invalid json" })
        }
        switch (frame.type) {
          case "subscribe": {
            // One frame = the full desired topic set (matches the real server).
            const topics =
              (frame.topics as
                | Array<{ topic: string; sinceEventID?: string }>
                | undefined) ?? []
            for (const t of topics) {
              if (!t?.topic || socket.subscriptions.has(t.topic)) continue
              const r = socket.subscribe(t.topic, {
                since: t.sinceEventID ?? null,
              })
              socket.send({ type: "subscribed", topic: t.topic })
              if (r.missed)
                socket.send({ type: "sync.required", topic: t.topic })
            }
            return
          }
          case "enqueue": {
            const topic = String(frame.topic ?? "")
            const parsed = parseThreadTopic(topic)
            const threadID = parsed?.threadID ?? ""
            const clientMessageID = String(frame.clientMessageID ?? "")
            const messageID = ctx.rng.id("msg")
            ctx.streams.publish(topic, {
              type: "message",
              id: messageID,
              messageID,
              clientMessageID,
              threadID,
              role: "user",
              status: "queued",
              content: String(frame.content ?? ""),
              metadata:
                (frame.metadata as Record<string, unknown> | undefined) ?? null,
              createdAt: ctx.clock.iso(),
            })
            reply(
              ctx,
              socket,
              topic,
              threadID,
              String(frame.content ?? ""),
              timing
            )
            return
          }
          case "claim":
          case "update":
          case "status":
          case "steer": {
            const topic = String(frame.topic ?? "")
            if (frame.messageID) {
              ctx.streams.publish(topic, {
                type: "message",
                id: String(frame.messageID),
                messageID: String(frame.messageID),
                threadID: parseThreadTopic(topic)?.threadID ?? "",
                role: "user",
                status:
                  frame.type === "steer"
                    ? "running"
                    : String(frame.status ?? "queued"),
                content: String(frame.content ?? ""),
              })
            }
            return
          }
          case "resume": {
            // Stream-level resume after a gap or reconnect: replay this
            // stream's frames after lastSeq straight to the asking socket, or
            // tell it the stream is gone so it rehydrates over REST.
            const requests = Array.isArray(frame.resumes)
              ? (frame.resumes as Array<Record<string, unknown>>)
              : [frame]
            for (const r of requests) {
              const streamID = String(r.streamID ?? "")
              const lastSeq = Number(r.lastSeq ?? 0)
              let replayed = 0
              let known = false
              for (const topic of socket.subscriptions.keys()) {
                const { events } = ctx.streams.topics.replay(topic, "0")
                for (const e of events) {
                  if (e.data.streamID !== streamID) continue
                  known = true
                  if (Number(e.data.seq ?? 0) <= lastSeq) continue
                  socket.send({ ...e.data, topic, eventID: e.eventID })
                  replayed++
                }
              }
              // As the backend's broker.ReplayStream: a stream it holds that
              // has nothing after lastSeq is caught up, not missed. Only an
              // unknown stream is a resume.miss (the client then drops the
              // live row and rehydrates over REST).
              if (!known) {
                socket.send({
                  type: "resume.miss",
                  streamID,
                  topic:
                    [...socket.subscriptions.keys()].find((t) =>
                      t.startsWith("thread:")
                    ) ?? "",
                  threadID: String(r.threadID ?? ""),
                  graphID: String(r.graphID ?? ""),
                })
              }
              ctx.log("resume", { streamID, lastSeq, replayed })
            }
            return
          }
          case "command": {
            // v5 command protocol: the composer sends turn.submit here when the
            // server advertises chat_commands_v2; the ack must satisfy
            // ChatCommandResultSchema (turnID, messageID, embedded message event).
            const commandID = String(frame.commandID ?? "")
            const name = String(frame.name ?? "")
            const target =
              (frame.target as
                | { threadID?: string; graphID?: string }
                | undefined) ?? {}
            const payload =
              (frame.payload as Record<string, unknown> | undefined) ?? {}
            if (name === "turn.cancel") {
              const topic = threadTopic(
                SIMULATOR_USER_ID,
                String(target.threadID ?? "main")
              )
              const routerRow = routerRowsByTurn.get(
                String(payload.turnID ?? "")
              )
              if (routerRow) {
                cancelRouterRow(ctx, socket, topic, commandID, routerRow)
                return
              }
              cancelTurn(
                ctx,
                socket,
                topic,
                commandID,
                turns.get(String(payload.turnID ?? ""))
              )
              return
            }
            if (name === "turn.retry") {
              const turn = turns.get(String(payload.turnID ?? ""))
              if (!turn || !turn.failed) {
                socket.send({
                  type: "command.nack",
                  commandID,
                  error: "turn is missing or cannot be retried",
                  code: "turn_not_retryable",
                  retryable: false,
                })
                return
              }
              // Mirrors RetryFailedAgentChatMessage: the SAME row is re-queued
              // in place, so a retry never adds a second copy of the prompt.
              Object.assign(turn, {
                streamID: "",
                seq: 0,
                started: false,
                finished: false,
                canceled: false,
                failed: false,
                retried: true,
                claimed: false,
              })
              const retryWaits = !mayStartTurn(turns, turn)
              const requeued = {
                type: "message",
                id: turn.messageID,
                messageID: turn.messageID,
                turnID: turn.messageID,
                threadID: turn.threadID,
                graphID: "",
                role: "user",
                status: "queued",
                content: turn.content,
                authorUID: SIMULATOR_USER_ID,
                createdAt: ctx.clock.iso(),
              }
              ctx.streams.publish(userTopic(SIMULATOR_USER_ID), requeued)
              const published = ctx.streams.publish(turn.topic, requeued) as {
                eventID?: string
              }
              socket.send({
                type: "command.ack",
                commandID,
                topic: turn.topic,
                threadID: turn.threadID,
                data: {
                  turnID: turn.messageID,
                  messageID: turn.messageID,
                  disposition: retryWaits ? "queued" : "starting",
                  revision: 3,
                  queuePosition: 0,
                  message: {
                    ...requeued,
                    topic: turn.topic,
                    eventID: published?.eventID ?? "",
                  },
                },
              })
              // Mirrors the submit path: a retry waits its turn behind a reply
              // already running in the thread rather than streaming beside it.
              const startRetry = () => {
                if (turn.canceled) return
                if (!mayStartTurn(turns, turn)) {
                  ctx.clock.after(timing.chunkMs, startRetry, "retried turn")
                  return
                }
                turn.claimed = true
                reply(
                  ctx,
                  socket,
                  turn.topic,
                  turn.threadID,
                  turn.content,
                  timing,
                  turn.messageID,
                  turn
                )
              }
              startRetry()
              return
            }
            if (name !== "turn.submit") {
              socket.send({
                type: "command.nack",
                commandID,
                error: `command ${name} is not simulated`,
                code: "unsupported",
                retryable: false,
              })
              return
            }
            const threadID = String(target.threadID ?? "main")
            const topic = threadTopic(SIMULATOR_USER_ID, threadID)
            if (!socket.subscriptions.has(topic))
              socket.subscribe(topic, { since: null })
            // turn.submit's depth: a turn starts at once only when no other
            // turn in its thread is still queued or running. Otherwise it
            // waits in the queue, and its row stays `queued`, until they end.
            const threadBusy = [...turns.values()].some(
              (turn) => turn.threadID === threadID && isLiveTurn(turn)
            )
            // The backend uses one id for the queue row and its turn.
            const messageID = ctx.rng.id("msg")
            const turnID = messageID
            // A Ditto Code task's follow-up starts a continuation job, whose
            // turn streams from Ditto Router rather than the chat queue
            // worker; while a run is going it steers it.
            const routerThread = isRouterCodeThread(threadID)
            const routerStarts =
              routerThread && !routerRunsByThread.has(threadID)
            const starting = routerThread ? routerStarts : !threadBusy
            const baseMetadata =
              (payload.metadata as Record<string, unknown> | undefined) ?? null
            // Non-router simulator turns wait in startWhenFree rather than
            // preempting a running turn; only router follow-ups steer.
            const steering = routerThread && !starting
            const metadata = steering
              ? { ...(baseMetadata ?? {}), steer: true }
              : baseMetadata
            const message = {
              type: "message",
              id: messageID,
              messageID,
              turnID,
              clientMessageID: String(payload.clientMessageID ?? ""),
              threadID,
              graphID: String(target.graphID ?? ""),
              role: "user",
              status: "queued",
              content: String(payload.content ?? ""),
              metadata,
              createdAt: ctx.clock.iso(),
            }
            // The backend publishes the inserted row to the user topic and the
            // thread topic before it answers the command.
            ctx.streams.publish(userTopic(SIMULATOR_USER_ID), message)
            const published = ctx.streams.publish(topic, message)
            const ack = {
              type: "command.ack",
              commandID,
              topic,
              threadID,
              data: {
                turnID,
                messageID,
                disposition: starting
                  ? "starting"
                  : steering
                    ? "steering"
                    : "queued",
                revision: 1,
                queuePosition: 0,
                message: { ...message, topic, eventID: published.eventID },
              },
            }
            // A real acknowledgement is a network round trip away;
            // `window.__dittoSimCommandAckMs` puts one in (default: none).
            const ackMs = commandAckMs()
            if (ackMs > 0) ctx.clock.after(ackMs, () => socket.send(ack))
            else socket.send(ack)
            if (routerThread) {
              routerTurn(ctx, {
                threadID,
                prompt: String(payload.content ?? ""),
                queueMessageID: messageID,
                // A continuation job takes a while to reach its first model
                // request (tens of seconds on a real VM);
                // `window.__dittoSimRouterStartMs` stretches it.
                startMs: Math.max(timing.startMs, routerFollowUpStartMs()),
                chunkMs: timing.chunkMs,
              })
              return
            }
            const turn: SimTurn = {
              topic,
              threadID,
              messageID,
              content: String(payload.content ?? ""),
              streamID: "",
              seq: 0,
              started: false,
              finished: false,
              canceled: false,
              failed: false,
              retried: false,
              claimed: false,
              order: nextTurnOrder++,
              joinable:
                (
                  baseMetadata?.requestContext as
                    | { showsJoinedMessages?: boolean }
                    | undefined
                )?.showsJoinedMessages === true,
              takeWaiting: () => {
                const waiting = [...turns.values()].filter(
                  (other) =>
                    other !== turn &&
                    other.threadID === threadID &&
                    isLiveTurn(other) &&
                    !other.claimed
                )
                return waiting.every((other) => other.joinable) ? waiting : []
              },
            }
            turns.set(turnID, turn)
            const startWhenFree = () => {
              if (turn.canceled || turn.finished) return
              if (!mayStartTurn(turns, turn)) {
                ctx.clock.after(timing.chunkMs, startWhenFree, "queued turn")
                return
              }
              turn.claimed = true
              reply(
                ctx,
                socket,
                topic,
                threadID,
                String(payload.content ?? ""),
                timing,
                turnID,
                turn
              )
            }
            startWhenFree()
            return
          }
          default:
            socket.send({
              type: "error",
              error: `unknown frame ${String(frame.type)}`,
            })
        }
      },
    }),
  ]
}

function scriptedReplyMarkdown(): string {
  if (typeof window === "undefined") return ""
  const value = (window as { __dittoSimReplyMarkdown?: unknown })
    .__dittoSimReplyMarkdown
  return typeof value === "string" ? value : ""
}

/** Split a scripted reply into stream deltas of about 24 characters. */
function chunkScriptedReply(markdown: string): string[] {
  const chunks: string[] = []
  for (let index = 0; index < markdown.length; index += 24)
    chunks.push(markdown.slice(index, index + 24))
  return chunks
}

/**
 * Mirrors publishPromptStreamStatusForGraph: the queue worker announces each
 * turn's stream starting and ending on the user topic and the thread topic.
 * The composer leaves Stop on the `false` frame for a turn it was told was
 * starting.
 */
function publishPromptStatus(
  streams: { publish(topic: string, data: Record<string, unknown>): unknown },
  topic: string,
  threadID: string,
  isStreaming: boolean
) {
  const event = {
    type: "prompt.status",
    agentID: threadID,
    authorUID: SIMULATOR_USER_ID,
    data: {
      isStreaming,
      sessionID: threadID,
      authorUID: SIMULATOR_USER_ID,
      graphID: "",
    },
  }
  streams.publish(userTopic(SIMULATOR_USER_ID), event)
  streams.publish(topic, event)
}

const SIM_CANVA_APP = {
  slug: "canva",
  name: "Canva",
  source: "composio",
  connectionStatus: "available",
  connectUrl: "/connections/apps?connect=canva&connectSource=composio",
}

function reply(
  ctx: {
    rng: { id(p: string): string; pick<T>(a: readonly T[]): T }
    clock: {
      after(ms: number, fn: () => void, label?: string): unknown
      iso(): string
    }
    streams: {
      publish(topic: string, data: Record<string, unknown>): unknown
      disconnect(t: { path?: string }, o: { drop?: boolean }): string[]
    }
    log(m: string, d?: unknown): void
  },
  _socket: SimSocket,
  topic: string,
  threadID: string,
  prompt: string,
  timing: Timing,
  turnIDOverride?: string,
  turn?: SimTurn
) {
  const streamID = ctx.rng.id("stream")
  const turnID = turnIDOverride ?? ctx.rng.id("turn")
  if (turn) turn.streamID = streamID
  // A cancelled turn's pending frames must never publish.
  const live = () => !turn?.canceled
  // A page may script the reply's markdown (`window.__dittoSimReplyMarkdown`,
  // e.g. a long multi-block answer for render measurements). It then streams
  // in small chunks and is saved as a pair (pair.created) before stream.done,
  // as the backend's queue worker records it, so the post-turn refetch reads
  // the same turn back.
  const scripted = scriptedReplyMarkdown()
  const words = scripted
    ? chunkScriptedReply(scripted)
    : [
        ...REPLY_WORDS,
        ...prompt
          .split(/\s+/)
          .filter(Boolean)
          .slice(0, 6)
          .map((w) => `“${w}”`),
      ]
  ctx.clock.after(
    timing.startMs,
    () => {
      if (!live()) return
      if (turn) {
        turn.started = true
        turn.seq = 1
        // The queue worker claims the row (running) before the stream opens.
        const running = {
          type: "message",
          id: turn.messageID,
          messageID: turn.messageID,
          turnID: turn.messageID,
          threadID,
          graphID: "",
          role: "user",
          status: "running",
          content: turn.content,
          authorUID: SIMULATOR_USER_ID,
          createdAt: ctx.clock.iso(),
        }
        ctx.streams.publish(userTopic(SIMULATOR_USER_ID), running)
        ctx.streams.publish(topic, running)
      }
      ctx.streams.publish(topic, {
        type: "stream.start",
        streamID,
        turnID,
        threadID,
        graphID: "",
        seq: 1,
        // The queue worker opens a turn's stream with its prompt.
        content: prompt,
      })
      if (turn) publishPromptStatus(ctx.streams, topic, threadID, true)
      // Auto's decision, as the backend announces it before the first token
      // (`model.routing`), so the reply shows the choice while it streams.
      ctx.streams.publish(topic, {
        type: "model.routing",
        streamID,
        turnID,
        threadID,
        graphID: "",
        data: {
          mode: "auto",
          model: "openai/gpt-5.6-luna",
          effort: "low",
          candidates: [
            "openai/gpt-5.6-luna",
            "anthropic/claude-sonnet-5",
            "anthropic/claude-opus-5",
          ],
          level: "balanced",
          tier: "fast",
          reason: "simple",
          decisionMs: 140,
        },
      })
      // The memories Ditto recalled before the prompt went out, as the
      // backend sends them ahead of the first token (`seed.memories`).
      ctx.streams.publish(topic, {
        type: "seed.memories",
        streamID,
        turnID,
        threadID,
        graphID: "",
        data: { memories: simulatorSeedMemories },
      })
      if (timing.failStream && !turn?.retried) {
        ctx.clock.after(
          timing.chunkMs,
          () => {
            if (!live()) return
            if (turn) {
              turn.finished = true
              turn.failed = true
            }
            ctx.streams.publish(topic, {
              type: "stream.error",
              streamID,
              turnID,
              threadID,
              graphID: "",
              seq: 2,
              code: timing.failCode ?? "generation_failed",
              error: timing.failError ?? "simulated upstream failure",
              retryable: timing.failRetryable ?? true,
            })
            if (turn) publishPromptStatus(ctx.streams, topic, threadID, false)
            // Mirrors failAgentChatQueueMessage: the queue row turns `failed`
            // with the configured failure, which is what renders the Retry card.
            if (turn) {
              const failedEvent = {
                type: "message",
                id: turn.messageID,
                messageID: turn.messageID,
                turnID: turn.messageID,
                threadID,
                graphID: "",
                role: "user",
                status: "failed",
                content: turn.content,
                authorUID: SIMULATOR_USER_ID,
                code: timing.failCode ?? "generation_failed",
                error:
                  timing.failError ??
                  "Ditto couldn't generate a response. Your message is saved and can be retried.",
                retryable: timing.failRetryable ?? true,
                ...(timing.failSpendLimitCompanyId
                  ? { spendLimitCompanyId: timing.failSpendLimitCompanyId }
                  : {}),
                createdAt: ctx.clock.iso(),
                // Live failure toasts check failedAt against wall-clock Date.now().
                failedAt: new Date().toISOString(),
              }
              ctx.streams.publish(userTopic(SIMULATOR_USER_ID), failedEvent)
              ctx.streams.publish(topic, failedEvent)
            }
          },
          "stream.error"
        )
        return
      }
      // A "sim:tools" prompt calls tools first, as a real tool turn does:
      // three frames per call, then the answer. Like the queue worker, it
      // records the pair under its own thread only when the turn completes,
      // so a refetch after that finds the steps and one mid-turn does not.
      const toolOutput: ContentV2[] = []
      // As the backend does, a message sent mid-reply joins the reply after the
      // tool result that is running when it arrives: a `chat.user_message`
      // frame, and a queue row that names the turn it joined.
      const joined: SimTurn[] = []
      const joinedRow = (row: SimTurn, status: string, pairID = "") => {
        const message = {
          type: "message",
          id: row.messageID,
          messageID: row.messageID,
          turnID: row.messageID,
          threadID,
          graphID: "",
          role: "user",
          status,
          content: row.content,
          authorUID: SIMULATOR_USER_ID,
          metadata: {
            joinedTurnID: turnID,
            ...(pairID ? { resultPairID: pairID } : {}),
          },
          createdAt: ctx.clock.iso(),
        }
        ctx.streams.publish(userTopic(SIMULATOR_USER_ID), message)
        ctx.streams.publish(topic, message)
      }
      const joinWaiting = (toolCallID: string, seq: number) => {
        let at =
          toolOutput.findIndex(
            (part) => part.toolCallResponse?.id === toolCallID
          ) + 1
        for (const row of turn?.takeWaiting?.() ?? []) {
          row.finished = true
          joined.push(row)
          if (turn)
            turn.cancelJoined = () => {
              for (const each of joined) joinedRow(each, "canceled")
            }
          toolOutput.splice(at++, 0, {
            type: "user_message",
            messageId: row.messageID,
            content: row.content,
          })
          ctx.streams.publish(topic, {
            type: "chat.user_message",
            streamID,
            turnID,
            threadID,
            graphID: "",
            seq: seq + joined.length,
            data: { id: row.messageID, content: row.content },
          })
          joinedRow(row, "queued")
        }
      }
      const toolFrames: Array<{ type: string; data: Record<string, unknown> }> =
        []
      // "sim:connector-panel" replays FB-135's production turn: a catalog
      // lookup, then the direct present_connector_panel card, then the reply.
      const connectorPanel = /sim:connector-panel/i.test(prompt)
      const toolCount = /sim:tools/i.test(prompt) ? 4 : connectorPanel ? 2 : 0
      for (let i = 0; i < toolCount; i++) {
        const id = `${streamID}-tool-${i + 1}`
        const name = connectorPanel
          ? i
            ? "present_connector_panel"
            : "search_tools"
          : i % 2
            ? "run_code"
            : "search_web"
        const args = connectorPanel
          ? JSON.stringify(
              i ? { app_ids: ["composio:canva"] } : { query: "canva" }
            )
          : JSON.stringify({ query: `${threadID} step ${i + 1}` })
        const output = connectorPanel
          ? JSON.stringify({
              kind: i ? "connector_panel" : "chat_discovery",
              showConnectActions: i === 1,
              apps: [SIM_CANVA_APP],
            })
          : JSON.stringify({ result: `${threadID} result ${i + 1}` })
        toolOutput.push(
          { type: "tool_call", content: "", toolCall: { id, name, args } },
          {
            type: "tool_result",
            content: "",
            toolCallResponse: { id, output },
          }
        )
        toolFrames.push(
          {
            type: "tool.call.progress",
            data: { id, name, arguments: args },
          },
          { type: "tool.call.completed", data: { id, name } },
          { type: "tool.result", data: { id, output } }
        )
      }
      toolFrames.forEach((toolFrame, i) => {
        ctx.clock.after(
          timing.chunkMs * (i + 1),
          () => {
            if (!live()) return
            const seq = i + 2 + joined.length
            if (turn) turn.seq = seq
            ctx.streams.publish(topic, {
              type: toolFrame.type,
              streamID,
              turnID,
              threadID,
              graphID: "",
              seq,
              data: toolFrame.data,
            })
            if (toolFrame.type === "tool.result")
              joinWaiting(String(toolFrame.data.id), i + 2)
          },
          `${toolFrame.type} ${i + 1}`
        )
      })
      const offset = toolFrames.length
      words.forEach((word, i) => {
        ctx.clock.after(
          timing.chunkMs * (offset + i + 1),
          () => {
            if (!live()) return
            if (turn) turn.seq = offset + i + 2 + joined.length
            ctx.streams.publish(topic, {
              type: "chat.content",
              streamID,
              turnID,
              threadID,
              graphID: "",
              seq: offset + i + 2 + joined.length,
              content: scripted ? word : (i ? " " : "") + word,
            })
            if (timing.dropAfterChunk && i + 1 === timing.dropAfterChunk) {
              ctx.log("dropping agent-chat socket mid-stream", {
                streamID,
                chunk: i + 1,
              })
              ctx.streams.disconnect(
                { path: AGENT_CHAT_WS_PATH },
                { drop: true }
              )
            }
          },
          `chunk ${i + 1}`
        )
      })
      ctx.clock.after(
        timing.chunkMs * (offset + words.length + 1),
        () => {
          if (!live()) return
          if (turn) turn.finished = true
          const messageID = ctx.rng.id("msg")
          let pairID = ""
          if (scripted) {
            const pair = addSimulatorPartsConversation(
              threadID,
              [{ type: "text", content: prompt }],
              [...toolOutput, { type: "text", content: scripted }]
            )
            ctx.streams.publish(topic, {
              type: "pair.created",
              id: pair.id,
              streamID,
              turnID,
              threadID,
              graphID: "",
              // After the last chunk (seq offset + words.length + 1).
              seq: offset + words.length + 2 + joined.length,
              data: { pairID: pair.id },
            })
            pairID = pair.id
          } else if (toolOutput.length > 0) {
            addSimulatorPartsConversation(
              threadID || "main",
              [{ type: "text", content: prompt }],
              [...toolOutput, { type: "text", content: words.join(" ") }],
              messageID
            )
            pairID = messageID
          }
          for (const row of joined) joinedRow(row, "completed", pairID)
          ctx.streams.publish(topic, {
            type: "stream.done",
            streamID,
            turnID,
            threadID,
            graphID: "",
            seq: offset + words.length + (scripted ? 3 : 2) + joined.length,
            messageID,
            // The backend's stream.done carries the persisted pair id.
            ...(pairID ? { data: { pairID } } : {}),
          })
          if (turn) {
            // The worker completes the user's queue row too (a preview's
            // frames: message:user:completed after stream.done). Rows match
            // by id, not turn id, so without it the row stays `running`.
            const completed = {
              type: "message",
              id: turn.messageID,
              messageID: turn.messageID,
              turnID: turn.messageID,
              threadID,
              graphID: "",
              role: "user",
              status: "completed",
              content: turn.content,
              authorUID: SIMULATOR_USER_ID,
              createdAt: ctx.clock.iso(),
            }
            ctx.streams.publish(userTopic(SIMULATOR_USER_ID), completed)
            ctx.streams.publish(topic, completed)
            publishPromptStatus(ctx.streams, topic, threadID, false)
          }
          ctx.streams.publish(topic, {
            type: "message",
            id: messageID,
            messageID,
            turnID,
            threadID,
            role: "assistant",
            status: "completed",
            content: scripted || words.join(" "),
            createdAt: ctx.clock.iso(),
          })
        },
        "stream.done"
      )
    },
    "stream.start"
  )
}

/**
 * Mirrors backend `turn.cancel`: a queued turn is cancelled outright (the ack
 * carries status `canceled`); a running turn only has cancellation requested
 * (the ack still says `running`), after which the worker's cancelled prompt
 * closes the stream with the generic no-pair `stream.error` and finalizes the
 * row as `canceled`.
 */
function cancelTurn(
  ctx: {
    clock: { after(ms: number, fn: () => void, label?: string): unknown }
    streams: {
      publish(
        topic: string,
        data: Record<string, unknown>
      ): { eventID: string } | unknown
    }
  },
  socket: SimSocket,
  topic: string,
  commandID: string,
  turn: SimTurn | undefined
) {
  if (!turn || turn.finished || turn.canceled) {
    socket.send({
      type: "command.nack",
      commandID,
      error: "turn is missing or no longer cancelable",
      code: "turn_not_editable",
      retryable: false,
    })
    return
  }
  turn.canceled = true
  turn.cancelJoined?.()
  const running = turn.started
  const message = (status: string) => ({
    type: "message",
    id: turn.messageID,
    messageID: turn.messageID,
    turnID: turn.messageID,
    threadID: turn.threadID,
    graphID: "",
    role: "user",
    status,
    content: turn.content,
  })
  const ackMessage = message(running ? "running" : "canceled")
  const published = ctx.streams.publish(topic, ackMessage) as {
    eventID?: string
  }
  socket.send({
    type: "command.ack",
    commandID,
    topic,
    threadID: turn.threadID,
    data: {
      turnID: turn.messageID,
      messageID: turn.messageID,
      disposition: "",
      revision: 2,
      message: { ...ackMessage, topic, eventID: published?.eventID ?? "" },
    },
  })
  if (!running) return
  ctx.clock.after(
    60,
    () => {
      ctx.streams.publish(topic, {
        type: "stream.error",
        streamID: turn.streamID,
        turnID: turn.messageID,
        threadID: turn.threadID,
        graphID: "",
        seq: turn.seq + 1,
        error: AGENT_CHAT_NO_PAIR_ERROR,
      })
      publishPromptStatus(ctx.streams, topic, turn.threadID, false)
      ctx.streams.publish(topic, message("canceled"))
    },
    "turn.cancel terminal"
  )
}

/** A Ditto Code task's thread (`?simCodeRouter=1`): its turns come from Ditto Router. */
function isRouterCodeThread(threadID: string): boolean {
  const metadata = simulatorSessions.find(
    (session) => session.id === threadID
  )?.metadata
  const inference = metadata?.inference as Record<string, unknown> | undefined
  return !!metadata?.codeTask && inference?.systemKind === "ditto-code"
}

function commandAckMs(): number {
  const configured =
    typeof window === "undefined"
      ? undefined
      : (window as { __dittoSimCommandAckMs?: unknown }).__dittoSimCommandAckMs
  return typeof configured === "number" && configured > 0 ? configured : 0
}

function routerFollowUpStartMs(): number {
  const configured =
    typeof window === "undefined"
      ? undefined
      : (window as { __dittoSimRouterStartMs?: unknown })
          .__dittoSimRouterStartMs
  return typeof configured === "number" && configured > 0 ? configured : 1500
}

interface RouterRun {
  start: () => void
  /** Stopping the task's job: the live turn errors, its queue row cancels. */
  cancel: () => void
  /** Whether the run has started (its queue row is running). */
  started: () => boolean
  /**
   * The follow-up's continuation job, once its row runs. A run played by the
   * `routerTurn` action has none: it belongs to the task's own job.
   */
  jobID: () => string
  /** The follow-up's queue row, when the run answers one. */
  queueMessageID?: string
  prompt: string
}

/** Router runs going (or waiting) per code task thread, oldest first. */
const routerRunsByThread = new Map<string, RouterRun[]>()

/** Follow-up queue rows on code task threads, by turn id, while not settled. */
const routerRowsByTurn = new Map<string, { threadID: string; run: RouterRun }>()

let continuationJobCounter = 0

/**
 * Stop the running Router turn on a code task's thread, as cancelling its job
 * does on the backend (`closeCodeTaskRun` errors the live turn; the dispatcher
 * settles the follow-up's queue row as canceled). Only the job that owns the
 * run stops it: cancelling a finished earlier run changes nothing. Returns
 * whether one ran.
 */
export function cancelSimulatorRouterRun(
  threadID: string,
  jobID?: string
): boolean {
  const runs = routerRunsByThread.get(threadID)
  const current =
    (jobID ? runs?.find((run) => run.jobID() === jobID) : undefined) ??
    runs?.[0]
  if (!current) return false
  const owner = current.jobID()
  if (!current.started() && !owner) return false
  if (owner && jobID && owner !== jobID) return false
  current.cancel()
  return true
}

/**
 * turn.cancel on a code task follow-up's row (backend code_task_queue.go): a
 * queued row is cancelled outright; for a running row the dispatcher cancels
 * its job, which ends the run.
 */
function cancelRouterRow(
  ctx: {
    clock: { after(ms: number, fn: () => void, label?: string): unknown }
    streams: {
      publish(
        topic: string,
        data: Record<string, unknown>
      ): { eventID: string } | unknown
    }
  },
  socket: SimSocket,
  topic: string,
  commandID: string,
  row: { threadID: string; run: RouterRun }
) {
  const { run, threadID } = row
  const turnID = run.queueMessageID ?? ""
  const running = run.started()
  if (!running) {
    const runs = routerRunsByThread.get(threadID) ?? []
    const index = runs.indexOf(run)
    if (index >= 0) runs.splice(index, 1)
    routerRowsByTurn.delete(turnID)
    if (runs.length === 0) routerRunsByThread.delete(threadID)
  }
  const ackMessage = {
    type: "message",
    id: turnID,
    messageID: turnID,
    turnID,
    threadID,
    graphID: "",
    role: "user",
    status: running ? "running" : "canceled",
    content: run.prompt,
  }
  const published = ctx.streams.publish(topic, ackMessage) as {
    eventID?: string
  }
  socket.send({
    type: "command.ack",
    commandID,
    topic,
    threadID,
    data: {
      turnID,
      messageID: turnID,
      disposition: "",
      revision: 2,
      message: { ...ackMessage, topic, eventID: published?.eventID ?? "" },
    },
  })
  if (!running) return
  // The dispatcher's next poll tick cancels the row's job.
  ctx.clock.after(
    300,
    () => {
      const jobID = run.jobID()
      if (jobID) {
        const job = simulatorAgentJobList().jobs.find((job) => job.id === jobID)
        if (job?.status === "running")
          updateSimulatorAgentJob(jobID, {
            status: "cancelled",
            completedAt: new Date().toISOString(),
          })
      }
      run.cancel()
    },
    "router row cancel"
  )
}

/**
 * The continuation job a follow-up's row starts (backend
 * codeTaskQueueTurn): a new job on the same thread, created once the earlier
 * run has ended — which the backend guarantees, since it runs one job per
 * thread at a time.
 */
function startContinuationJob(threadID: string, prompt: string): string {
  const jobs = simulatorAgentJobList().jobs.filter(
    (job) => job.threadId === threadID
  )
  const parent = jobs[0]
  const at = new Date().toISOString()
  for (const job of jobs) {
    if (job.status === "running")
      updateSimulatorAgentJob(job.id, { status: "completed", completedAt: at })
    else if (job.status === "pending")
      updateSimulatorAgentJob(job.id, { status: "cancelled", completedAt: at })
  }
  continuationJobCounter += 1
  const job = addSimulatorAgentJob(
    makeSimulatorAgentJob({
      ...(parent ?? {}),
      id: `sim-continuation-job-${continuationJobCounter}`,
      canResume: false,
      prompt,
      status: "running",
      threadId: threadID,
      startedAt: at,
      firstEventAt: at,
      completedAt: null,
      createdAt: at,
      updatedAt: at,
    })
  )
  return job.id
}

interface RouterTurnOptions {
  threadID: string
  /** What the user asked; the harness wraps it in its own prompt. */
  prompt: string
  /** The chat-queue row this turn answers (a follow-up); completed at the end. */
  queueMessageID?: string
  /** Explicit task run (Resume); follow-ups create their own continuation job. */
  jobID?: string
  tools?: number
  startMs?: number
  chunkMs?: number
}

/**
 * One user turn of a harness running through Ditto Router, as the gateway's
 * live stream publishes it (backend pkg/services/inference/live.go): one
 * stream whose streamID is also its turn and message id, no graph (Personal
 * Main), the harness prompt as the turn's text, the recording's provenance in
 * `data.sourceContext`, the harness's tool calls, and `stream.done` naming the
 * recorded pair. The gateway records the turn's pair per request, so a partial
 * pair is in the thread from the first tool round on (a refetch mid-run loads
 * it) and grows to the whole turn before `stream.done`. A follow-up's queue
 * row completes after.
 */
function routerTurn(
  ctx: {
    rng: { id(p: string): string }
    clock: {
      after(ms: number, fn: () => void, label?: string): unknown
      iso(): string
    }
    streams: { publish(topic: string, data: Record<string, unknown>): unknown }
  },
  options: RouterTurnOptions
): { streamID: string; pairID: string } {
  const { threadID } = options
  const topic = threadTopic(SIMULATOR_USER_ID, threadID)
  const streamID = ctx.rng.id("router-stream")
  const pairID = ctx.rng.id("router-pair")
  // One run at a time per task: a later one starts when the current ends.
  const runs = routerRunsByThread.get(threadID) ?? []
  routerRunsByThread.set(threadID, runs)
  const finishRun = () => {
    if (options.queueMessageID) routerRowsByTurn.delete(options.queueMessageID)
    const index = runs.indexOf(run)
    if (index < 0) return
    runs.splice(index, 1)
    if (runs.length === 0) routerRunsByThread.delete(threadID)
    else if (index === 0 && !runs[0].started()) runs[0].start()
  }
  const chunkMs = options.chunkMs ?? 40
  const tools = Math.max(0, options.tools ?? 12)
  const session = simulatorSessions.find((s) => s.id === threadID)
  const inference = session?.metadata?.inference as
    | Record<string, unknown>
    | undefined
  const sourceContext = JSON.stringify({
    v: 1,
    kind: "chat",
    requestedModel: "ditto-code",
    model: "Simulator Code Model",
    provider: "simulator",
    api: "openai",
    sessionId: String(inference?.session ?? ""),
  })
  const harnessPrompt = `You are working in the task's repository.\n\nTASK\n${options.prompt}\n\nWhen you are done, say what you changed.`
  let emittedSeq = 0
  const frame = (type: string, extra: Record<string, unknown>) => {
    return ctx.streams.publish(topic, {
      type,
      streamID,
      turnID: streamID,
      messageID: streamID,
      threadID,
      agentID: threadID,
      graphID: "",
      seq: ++emittedSeq,
      ...extra,
    })
  }
  const output: ContentV2[] = []
  const steps: Array<() => void> = []
  const say = (text: string) => {
    output.push({ type: "text", content: text })
    steps.push(() => frame("chat.content", { content: text }))
  }
  for (let i = 0; i < tools; i++) {
    const id = `${streamID}-call-${i + 1}`
    const args = JSON.stringify({
      command: `sed -n '1,40p' src/module${i}.ts`,
    })
    const result = Array.from(
      { length: 6 },
      (_, line) =>
        `src/module${i}.ts:${line + 1}: export const value${line} = ${line}`
    ).join("\n")
    say(`Step ${i + 1}: reading module ${i}.\n\n`)
    output.push(
      { type: "tool_call", content: "", toolCall: { id, name: "bash", args } },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: { id, output: result },
      }
    )
    steps.push(() =>
      frame("tool.call.progress", {
        data: { id, name: "bash", arguments: args },
      })
    )
    steps.push(() =>
      frame("tool.call.completed", { data: { id, name: "bash" } })
    )
    steps.push(() => frame("tool.result", { data: { id, output: result } }))
  }
  for (let p = 1; p <= 4; p++) {
    say(
      `Summary paragraph ${p}: the harness finished this part of the task and recorded what it changed, so the thread keeps the whole run after the stream ends.\n\n`
    )
  }
  const queueMessage = (status: string) => ({
    type: "message",
    id: options.queueMessageID,
    messageID: options.queueMessageID,
    turnID: options.queueMessageID,
    threadID,
    graphID: "",
    role: "user",
    status,
    content: options.prompt,
    authorUID: SIMULATOR_USER_ID,
    createdAt: ctx.clock.iso(),
  })
  let streamStarted = false
  let ended = false
  let runStarted = false
  let jobID = options.jobID ?? ""
  let recorded: { output?: ContentV2[] } | null = null
  // The pair as recorded after the request that ran step `index` (the first
  // tool round ends with its result, four steps in).
  const record = (upTo: number) => {
    const partial = output.slice(0, upTo)
    if (recorded) {
      recorded.output = partial
      return
    }
    const memory = addSimulatorPartsConversation(
      threadID,
      [{ type: "text", content: harnessPrompt }],
      partial,
      pairID
    )
    memory.sourceContext = sourceContext
    recorded = memory
    frame("pair.created", { data: { pairID } })
  }
  const firstRoundSteps = tools > 0 ? 4 : steps.length
  const firstRoundParts = tools > 0 ? 3 : output.length
  const start = () => {
    runStarted = true
    if (jobID)
      updateSimulatorAgentJob(jobID, {
        status: "running",
        startedAt: ctx.clock.iso(),
        updatedAt: ctx.clock.iso(),
      })
    // The queue row runs once its job starts; the job's first model request,
    // and so the stream, comes later.
    if (options.queueMessageID) {
      jobID = startContinuationJob(threadID, options.prompt)
      ctx.streams.publish(topic, queueMessage("running"))
    }
    ctx.clock.after(
      options.startMs ?? 120,
      () => {
        if (ended) return
        streamStarted = true
        if (jobID)
          updateSimulatorAgentJob(jobID, {
            firstEventAt: ctx.clock.iso(),
            updatedAt: ctx.clock.iso(),
          })
        frame("stream.start", {
          content: harnessPrompt,
          data: {
            turnKey: `turn_${streamID}`,
            requestKind: "chat",
            sourceContext,
          },
        })
        steps.forEach((step, index) =>
          ctx.clock.after(
            chunkMs * (index + 1),
            () => {
              if (ended) return
              step()
              if (index + 1 === firstRoundSteps) record(firstRoundParts)
            },
            `router step ${index + 1}`
          )
        )
        ctx.clock.after(
          chunkMs * (steps.length + 1),
          () => {
            if (ended) return
            ended = true
            record(output.length)
            frame("stream.done", { data: { pairID } })
            if (jobID)
              updateSimulatorAgentJob(jobID, {
                status: "completed",
                completedAt: ctx.clock.iso(),
                updatedAt: ctx.clock.iso(),
              })
            if (options.queueMessageID)
              ctx.streams.publish(topic, queueMessage("completed"))
            finishRun()
          },
          "router stream.done"
        )
      },
      "router stream.start"
    )
  }
  const cancel = () => {
    if (ended) return
    ended = true
    // The next frame after the last one sent: steps not yet sent never go.
    if (streamStarted) frame("stream.error", { error: "the task was stopped" })
    if (options.queueMessageID)
      ctx.streams.publish(topic, queueMessage("canceled"))
    finishRun()
  }
  const run: RouterRun = {
    start,
    cancel,
    started: () => runStarted,
    jobID: () => jobID,
    queueMessageID: options.queueMessageID,
    prompt: options.prompt,
  }
  if (options.queueMessageID)
    routerRowsByTurn.set(options.queueMessageID, { threadID, run })
  runs.push(run)
  if (runs.length === 1) start()
  return { streamID, pairID }
}

/** The agents `agentsWorking` puts to work when none are named. */
const WORKING_AGENTS = [
  "main",
  "sim-chat-agent",
  "sim-chat-agent-ops",
  "sim-chat-agent-planning",
  "sim-chat-agent-empty",
]

const actions: ScenarioDefinition["actions"] = {
  /**
   * Play one Ditto Router turn on a code task's thread (a task's run, no
   * queue row): `{ threadID, prompt, tools?, startMs?, chunkMs? }`.
   */
  routerTurn: (ctx) =>
    routerTurn(ctx, {
      threadID: String(ctx.args.threadID ?? ""),
      prompt: String(ctx.args.prompt ?? "Run the task"),
      jobID: typeof ctx.args.jobID === "string" ? ctx.args.jobID : undefined,
      tools: typeof ctx.args.tools === "number" ? ctx.args.tools : undefined,
      startMs:
        typeof ctx.args.startMs === "number" ? ctx.args.startMs : undefined,
      chunkMs:
        typeof ctx.args.chunkMs === "number" ? ctx.args.chunkMs : undefined,
    }),
  /**
   * Publish one raw frame on a topic, through the server's event log (so it
   * has an eventID and replays on resume): `{ topic, frame }`. For fault
   * fixtures — out-of-order, duplicated or truncated stream frames.
   */
  publishFrame: ({ streams, args }) =>
    streams.publish(
      String(args.topic ?? ""),
      (args.frame as Record<string, unknown> | undefined) ?? {}
    ),
  /**
   * Several agents busy at once, announced the way the backend does it: one
   * `prompt.status` per agent's main thread on the personal topic, naming the
   * chat agent. `{ agents?: string[], working?: boolean }`; they stay busy
   * until called again with `working: false`.
   */
  agentsWorking: ({ args, streams }) => {
    const ids = Array.isArray(args.agents)
      ? args.agents.map(String)
      : WORKING_AGENTS
    const working = args.working !== false
    const announced: string[] = []
    for (const id of ids) {
      const row = simulatorChatAgentRows.find((agent) => agent.id === id)
      if (!row) continue
      const sessionID = row.kind === "main" ? "main" : row.mainThreadId
      streams.publish(userTopic(SIMULATOR_USER_ID), {
        type: "prompt.status",
        agentID: sessionID,
        chatAgentID: row.id,
        authorUID: SIMULATOR_USER_ID,
        data: {
          isStreaming: working,
          sessionID,
          authorUID: SIMULATOR_USER_ID,
          graphID: row.kgId ?? "",
        },
      })
      announced.push(row.id)
    }
    return { working, agents: announced }
  },
  /** Hard-drop every agent-chat socket (1006); the client must reconnect and resume. */
  dropSocket: ({ streams }) => ({
    dropped: streams.disconnect({ path: AGENT_CHAT_WS_PATH }, { drop: true }),
  }),
  /** Graceful server close (1001). */
  closeSocket: ({ streams }) => ({
    closed: streams.disconnect(
      { path: AGENT_CHAT_WS_PATH },
      { code: 1001, reason: "server going away" }
    ),
  }),
  /** Send a keepalive on the personal topic. */
  keepalive: ({ streams }) =>
    streams.publish(userTopic(SIMULATOR_USER_ID), { type: "keepalive" }),
  /** Force a resync: every subscriber of the personal topic gets sync.required. */
  syncRequired: ({ streams }) =>
    streams.publish(userTopic(SIMULATOR_USER_ID), { type: "sync.required" }),
}

export interface AgentChatVariant {
  name: string
  label: string
  description: string
  timing: Timing
  clock?: ScenarioDefinition["clock"]
}

/** WebSocket behaviour variants; scenarioSim.ts composes each with the REST routes. */
export const agentChatVariants: AgentChatVariant[] = [
  {
    name: "agent-chat-live",
    label: "Agent chat over WebSocket",
    description:
      "Real ditto-agent-chat client against an in-page server: enqueue → queued message → streamed assistant reply (40 ms chunks).",
    timing: { startMs: 120, chunkMs: 40, dropAfterChunk: 0, failStream: false },
  },
  {
    name: "agent-chat-slow",
    label: "Slow stream",
    description:
      "Chunks every 350 ms: long streaming for scroll/reader-position checks.",
    timing: {
      startMs: 400,
      chunkMs: 350,
      dropAfterChunk: 0,
      failStream: false,
    },
  },
  {
    name: "agent-chat-drop",
    label: "Socket drop mid-stream",
    description:
      "The socket is hard-dropped after the 4th chunk of every reply; the client must reconnect with sinceEventID and the UI must not lose scroll or focus.",
    timing: { startMs: 120, chunkMs: 60, dropAfterChunk: 4, failStream: false },
  },
  {
    name: "agent-chat-error",
    label: "Stream error",
    description:
      "Every first attempt ends in stream.error and a failed queue row; Retry re-runs the same turn, which then streams normally.",
    timing: { startMs: 120, chunkMs: 40, dropAfterChunk: 0, failStream: true },
  },
  {
    name: "agent-chat-out-of-credits",
    label: "Out of credits",
    description:
      "Every first attempt fails with wallet_funds_exhausted (even with legacy retryable: false); Retry re-runs the same turn after credits or an API key are added.",
    timing: {
      startMs: 120,
      chunkMs: 40,
      dropAfterChunk: 0,
      failStream: true,
      failCode: "wallet_funds_exhausted",
      failError: "You're out of credits. Add credits to keep going.",
      failRetryable: false,
    },
  },
  {
    name: "agent-chat-spend-limit",
    label: "Organization spending limit",
    description:
      "Every first attempt fails with resource_spend_limit_reached for one organization; the card links to that organization's limits in the Admin console, and Retry then streams normally.",
    timing: {
      startMs: 120,
      chunkMs: 40,
      dropAfterChunk: 0,
      failStream: true,
      failCode: "resource_spend_limit_reached",
      failError: "You've reached your monthly spending limit.",
      failSpendLimitCompanyId: "sim-company",
    },
  },
  {
    name: "agent-chat-manual",
    label: "Manual clock",
    description:
      "Nothing streams until the clock is stepped (`solid-pulse scenario.step ms=100`), for deterministic frame-by-frame repros.",
    timing: {
      startMs: 100,
      chunkMs: 100,
      dropAfterChunk: 0,
      failStream: false,
    },
    clock: { mode: "manual" },
  },
]

export const agentChatStreamsFor = (v: AgentChatVariant) =>
  agentChatStreams(v.timing)
export const agentChatActions = actions
