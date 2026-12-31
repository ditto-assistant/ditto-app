import { createMemo, createSignal, Match, Show, Switch } from "solid-js"
import type { JSX } from "@solidjs/web"

import { type ChatAgent, ChatAgentSchema } from "@/api/chatAgents"
import AgentAvatar from "@/components/shell/AgentAvatar"
import { ArrowUpRight, Loader2 } from "lucide-solid"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useOptionalThreads } from "@/hooks/useThreads"
import { msg, T, useT, Var } from "@/i18n"
import type { AgentHandoff } from "@/lib/agentHandoff"
import { agentActivityPreview } from "@/lib/agentActivityNote"
import { crossAgentReplyPreviewText } from "@/lib/crossAgentReply"
import { isMainAgentID, mainAgentVisibleName } from "@/lib/mainAgentIdentity"
import MarkdownRenderer from "../MarkdownRenderer"
import { CrossAgentReplyPreview } from "./CrossAgentReplyPreview"

/**
 * An agent-to-agent handoff drawn as a thread under the turn that asked for it
 * (FB-128), the way Slack and Discord hang a thread off a message: the agent
 * that was messaged, its reply state, and a one-line preview, expanding in
 * place to the request this chat's agent sent and the reply it got.
 */
export function AgentHandoffThread(props: {
  handoff: AgentHandoff
  /** Stable id for the expandable body (the approval id). */
  id: string
  /** Receives the element that takes focus after a decision lands here. */
  setStatusRef?: (el: HTMLElement) => void
  /** Rendered under the thread row (the "Always allow" bar). */
  footer?: JSX.Element
}) {
  const t = useT()
  const threads = useOptionalThreads()
  // The coordinator needs the thread context; cards rendered outside the app
  // shell (tests, standalone mounts) simply offer no "Open chat" action.
  const surfaces = threads ? useSurfaceCoordinator() : undefined
  const [expanded, setExpanded] = createSignal(false)

  const knownAgent = (id: string, threadId = ""): ChatAgent | undefined => {
    if (!threads || (!id && !threadId)) return undefined
    return threads
      .sidebarAgents()
      .find(
        (agent) =>
          (id && agent.id === id) ||
          (threadId && agent.mainThreadId === threadId)
      )
  }

  // Faces come from the sidebar's own rows when this chat knows the agent, so
  // a bot looks the same here as in the sidebar; otherwise a stable face from
  // its id and name.
  const faceFor = (
    agent: ChatAgent | undefined,
    id: string,
    name: string
  ): ChatAgent =>
    agent ??
    ChatAgentSchema.parse({
      id: id || name,
      kind: id === "main" || id.startsWith("main:") ? "main" : "chat",
      name,
    })

  const target = createMemo(() =>
    knownAgent(props.handoff.targetAgentId, props.handoff.targetThreadId)
  )
  const source = createMemo(() => knownAgent(props.handoff.sourceAgentId))
  const targetName = () =>
    isMainAgentID(props.handoff.targetAgentId)
      ? mainAgentVisibleName(props.handoff.targetName, t(msg("Ditto")))
      : props.handoff.targetName
  // One face object per agent, parsed once rather than on every read of the
  // avatar's agent prop.
  const targetFace = createMemo(() =>
    faceFor(target(), props.handoff.targetAgentId, targetName())
  )
  const sourceName = () =>
    isMainAgentID(props.handoff.sourceAgentId)
      ? mainAgentVisibleName(source()?.name, t(msg("Ditto")))
      : source()?.name.trim() || t(msg("This agent"))
  const sourceFace = createMemo(() =>
    faceFor(source(), props.handoff.sourceAgentId, sourceName())
  )

  const replyText = () => {
    const reply = props.handoff.reply
    return reply.state === "answered" ? (reply.text ?? "") : ""
  }

  const detail = () => {
    switch (props.handoff.reply.state) {
      case "answered":
        return t(msg("1 reply"))
      case "sending":
        return t(msg("sending…"))
      case "working":
        return t(msg("working on it"))
      case "failed":
        return t(msg("couldn't reply"))
      case "canceled":
        return t(msg("canceled"))
    }
  }

  // The collapsed row shows the latest message in the thread: the reply once
  // there is one, the request until then.
  const preview = () => {
    const reply = replyText()
    if (reply)
      return crossAgentReplyPreviewText([{ type: "text", content: reply }])
    // Answered, but the reply could only be read in the agent's own chat.
    if (props.handoff.reply.state === "answered")
      return t(msg("Replied in its own chat."))
    return agentActivityPreview(`${sourceName()}: ${props.handoff.request}`)
  }

  // The thread that received the message (a handoff can go to one of the
  // agent's other threads). A Main alias ("main", "main:<kg>") is not a
  // thread id this Space can open as is, so it opens the agent's own main
  // chat row instead.
  const openTarget = () => {
    const agent = target()
    if (!surfaces || !agent) return
    const sent = props.handoff.targetThreadId
    const mainAlias = sent === "main" || sent.startsWith("main:")
    surfaces.openThread(
      sent && !mainAlias ? sent : agent.mainThreadId || agent.id
    )
  }

  const author = (name: string, note?: JSX.Element) => (
    <div class="agent-handoff-author">
      <span class="agent-handoff-author-name">{name}</span>
      <Show when={note}>
        <span class="agent-handoff-author-note">{note}</span>
      </Show>
    </div>
  )

  return (
    <div
      class="agent-handoff"
      data-agent-handoff={props.id}
      data-reply-state={props.handoff.reply.state}
      ref={(el: HTMLElement) => props.setStatusRef?.(el)}
      tabindex="-1"
    >
      <span class="sr-only" aria-live="polite">
        {`${targetName()}, ${detail()}`}
      </span>
      <CrossAgentReplyPreview
        agentName={targetName()}
        detail={detail()}
        leading={
          <AgentAvatar
            agent={targetFace()}
            size={20}
            working={
              props.handoff.reply.state === "sending" ||
              props.handoff.reply.state === "working"
            }
          />
        }
        preview={preview()}
        thread
        pairId={`handoff-${props.id}`}
        expanded={expanded()}
        onToggle={() => setExpanded((open) => !open)}
      >
        {() => (
          <div class="agent-handoff-thread">
            <ol
              class="agent-handoff-messages"
              aria-label={t(msg("Thread with {{agent}}"), {
                agent: targetName(),
              })}
            >
              <li class="agent-handoff-message">
                <AgentAvatar agent={sourceFace()} size={24} />
                <div class="agent-handoff-message-body">
                  {author(
                    sourceName(),
                    <Show
                      when={props.handoff.spaceName}
                      fallback={
                        <T>
                          to <Var>{targetName()}</Var>
                        </T>
                      }
                    >
                      {(space) => (
                        <T>
                          to <Var>{targetName()}</Var> in <Var>{space()}</Var>
                        </T>
                      )}
                    </Show>
                  )}
                  <p class="agent-handoff-request">{props.handoff.request}</p>
                </div>
              </li>
              <li class="agent-handoff-message">
                <AgentAvatar
                  agent={targetFace()}
                  size={24}
                  working={
                    props.handoff.reply.state === "sending" ||
                    props.handoff.reply.state === "working"
                  }
                />
                <div class="agent-handoff-message-body">
                  {author(targetName())}
                  <Switch>
                    <Match when={replyText()}>
                      <div class="agent-handoff-reply">
                        <MarkdownRenderer>{replyText()}</MarkdownRenderer>
                      </div>
                    </Match>
                    <Match when={props.handoff.reply.state === "answered"}>
                      <p class="agent-handoff-status">
                        <T>Replied in its own chat.</T>
                      </p>
                    </Match>
                    <Match when={props.handoff.reply.state === "sending"}>
                      <p class="agent-handoff-status">
                        <Loader2
                          size={14}
                          class="animate-spin"
                          aria-hidden="true"
                        />
                        <T>Sending…</T>
                      </p>
                    </Match>
                    <Match when={props.handoff.reply.state === "working"}>
                      <p class="agent-handoff-status">
                        <T>
                          Still working on it. The reply will be in{" "}
                          <Var>{targetName()}</Var>’s chat.
                        </T>
                      </p>
                    </Match>
                    <Match when={props.handoff.reply.state === "failed"}>
                      <p class="agent-handoff-status">
                        <T>
                          <Var>{targetName()}</Var> couldn’t answer this
                          message.
                        </T>
                      </p>
                    </Match>
                    <Match when={props.handoff.reply.state === "canceled"}>
                      <p class="agent-handoff-status">
                        <T>The message was canceled before it was answered.</T>
                      </p>
                    </Match>
                  </Switch>
                </div>
              </li>
            </ol>
            <Show when={surfaces && target()}>
              <button
                type="button"
                class="agent-handoff-open"
                data-testid="agent-handoff-open"
                onClick={openTarget}
              >
                <T>
                  Open <Var>{targetName()}</Var>’s chat
                </T>
                <ArrowUpRight size={14} aria-hidden="true" />
              </button>
            </Show>
          </div>
        )}
      </CrossAgentReplyPreview>
      {props.footer}
    </div>
  )
}
