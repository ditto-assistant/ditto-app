import { createMemo, For, Show } from "solid-js"
import type { JSX } from "@solidjs/web"
import { MessageSquarePlus } from "lucide-solid"
import {
  type ForwardTarget,
  forwardTargets,
} from "@/components/chat-message/ForwardToAgentMenu"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useComposeContext } from "@/contexts/ComposeContext"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { useChatAgents } from "@/hooks/useChatAgents"
import { newThreadDraftAgentID } from "@/hooks/usePendingAgentThread"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useThreads } from "@/hooks/useThreads"
import { msg, T, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { MAIN_SESSION_ID } from "@/lib/chatSocketBridge"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { resolveMainAgentIdentity } from "@/lib/mainAgentIdentity"
import { queueComposerPrefill } from "@/lib/pendingComposerPrefill"
import { deferSurfaceLeave } from "@/lib/surfaceLeaveGuard"
import { toast } from "@/lib/toast"

/** One Home exchange. `answer` is plain text: the message plus each card's title and body. */
export interface HomeContinueTurn {
  question: string
  answer: string
}

/** The words the handoff is written with, so the component can translate them. */
export interface HomeHandoffCopy {
  intro: string
  question: string
  answer: string
  omitted: string
  next: string
}

export const DEFAULT_HOME_HANDOFF_COPY: HomeHandoffCopy = {
  intro:
    "Continuing from my Home dashboard. Here is what I asked there and what it showed:",
  question: "I asked:",
  answer: "Home showed:",
  omitted: "(Earlier exchanges were left out.)",
  next: "Next, I'd like you to:",
}

/** The composer must stay usable; an agent gets the gist, not every card. */
export const HOME_HANDOFF_MAX_CHARS = 4000
const QUESTION_LIMIT = 600
const ANSWER_LIMIT = 1600
const SEPARATOR = "\n\n"

function tidy(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

/** Cut to at most `limit` UTF-16 units, never inside a surrogate pair. */
function clip(text: string, limit: number): string {
  if (text.length <= limit) return text
  if (limit <= 0) return ""
  let out = ""
  for (const char of text) {
    if (out.length + char.length > limit - 1) break
    out += char
  }
  return `${out.trimEnd()}…`
}

/**
 * The draft a new agent chat opens with: says it came from Home, keeps the
 * newest exchanges that fit in `maxChars`, notes when older ones were left
 * out, and ends inviting the person's next instruction. Empty when there is
 * nothing to hand over. Pure; the person reviews it before anything is sent.
 */
export function buildHomeHandoffDraft(
  turns: readonly HomeContinueTurn[],
  copy: HomeHandoffCopy = DEFAULT_HOME_HANDOFF_COPY,
  maxChars: number = HOME_HANDOFF_MAX_CHARS
): string {
  const blocks: string[] = []
  for (const turn of turns) {
    const question = clip(tidy(turn.question ?? ""), QUESTION_LIMIT)
    const answer = clip(tidy(turn.answer ?? ""), ANSWER_LIMIT)
    if (!question && !answer) continue
    blocks.push(
      [
        question ? `${copy.question} ${question}` : "",
        answer ? `${copy.answer} ${answer}` : "",
      ]
        .filter(Boolean)
        .join("\n")
    )
  }
  if (!blocks.length) return ""

  // Every part is joined by SEPARATOR. Reserve the intro, the closing line
  // and the omitted note up front so the newest exchange is never what gets
  // dropped to make room for them.
  let budget =
    maxChars -
    copy.intro.length -
    copy.next.length -
    SEPARATOR.length -
    (copy.omitted.length + SEPARATOR.length)
  const kept: string[] = []
  for (let index = blocks.length - 1; index >= 0; index--) {
    const block = blocks[index]
    const cost = block.length + SEPARATOR.length
    if (cost <= budget) {
      kept.push(block)
      budget -= cost
      continue
    }
    if (!kept.length) {
      const clipped = clip(block, budget - SEPARATOR.length)
      if (clipped) kept.push(clipped)
    }
    break
  }
  kept.reverse()
  const parts = [
    copy.intro,
    ...(kept.length < blocks.length ? [copy.omitted] : []),
    ...kept,
    copy.next,
  ]
  return clip(parts.join(SEPARATOR), maxChars)
}

/** Main first, then the person's chat agents in this workspace. */
function HandoffTargets(props: {
  kgID: string
  onSelect: (target: ForwardTarget) => void
}) {
  const t = useT()
  const threads = useThreads()
  // Fetched when the menu opens, not whenever Home renders.
  const directory = useChatAgents()
  const agents = () =>
    directory.isSuccess ? (directory.data?.agents ?? []) : []
  const targets = createMemo(() =>
    forwardTargets({
      kgID: props.kgID,
      agents: agents(),
      main: resolveMainAgentIdentity(props.kgID, agents(), threads.sessions()),
      currentAgentId: "",
      mainLabel: t(msg("Main Agent")),
      untitledLabel: t(msg("Untitled agent")),
    })
  )
  return (
    <DropdownMenuGroup>
      <DropdownMenuLabel>
        <T>Continue in a new chat with</T>
      </DropdownMenuLabel>
      <For each={targets()}>
        {(target) => (
          <DropdownMenuItem
            class="min-h-11 gap-2"
            data-testid="home-continue-target"
            onSelect={() => props.onSelect(target)}
          >
            <span class="min-w-0 truncate">
              {target.main
                ? t(msg("New chat with {{agent}}"), { agent: target.name })
                : target.name}
            </span>
          </DropdownMenuItem>
        )}
      </For>
      <Show when={!directory.isSuccess && !directory.isError}>
        <DropdownMenuItem class="min-h-11 gap-2" disabled>
          <span>
            <T>Loading agents…</T>
          </span>
        </DropdownMenuItem>
      </Show>
    </DropdownMenuGroup>
  )
}

/**
 * "Continue with an agent" under the Home conversation (DITTO-2801). Opens a
 * NEW chat with the chosen agent and puts the conversation in its composer as
 * a draft; nothing is sent until the person sends it there.
 */
export function HomeContinueInChat(props: {
  turns: HomeContinueTurn[]
  graphId: string
  disabled?: boolean
}): JSX.Element {
  const t = useT()
  const { user } = useAuth()
  const activeKgID = useActiveGraphKgID()
  const threads = useThreads()
  const surfaces = useSurfaceCoordinator()
  const compose = useComposeContext()

  const draft = createMemo(() =>
    buildHomeHandoffDraft(props.turns, {
      intro: t(
        msg(
          "Continuing from my Home dashboard. Here is what I asked there and what it showed:"
        )
      ),
      question: t(msg("I asked:")),
      answer: t(msg("Home showed:")),
      omitted: t(msg("(Earlier exchanges were left out.)")),
      next: t(msg("Next, I'd like you to:")),
    })
  )
  // The new chat opens in the active workspace. A Home conversation from
  // another workspace (or before the active one is known) must not land there.
  const unavailable = () =>
    !!props.disabled ||
    !user()?.uid ||
    !draft() ||
    activeKgID() !== props.graphId

  const continueWith = (target: ForwardTarget): void => {
    const open = () => {
      const uid = user()?.uid
      const text = draft()
      if (!uid || !text || activeKgID() !== props.graphId) return
      triggerHaptic(HapticPattern.Light)
      // Main's chat uses the "main" draft scope, another agent's new chat its
      // own. Coming from a different one, the scope changes and ComposeContext hydrates it once: queue
      // the text for that hydration, which joins it to any draft waiting
      // there. Already in that scope, hydration will not run again, so write
      // the composer directly, keeping what the person had typed.
      const targetScope =
        newThreadDraftAgentID({
          agentId: target.agentId,
          agentName: target.name,
          main: target.main,
        }) ?? MAIN_SESSION_ID
      const switchingScope =
        (threads.activeThreadId() ??
          newThreadDraftAgentID() ??
          MAIN_SESSION_ID) !== targetScope
      if (switchingScope) {
        queueComposerPrefill(uid, targetScope, text, {
          onBlocked: "append",
        })
      }
      if (target.main) surfaces.openNewChat()
      else
        surfaces.openNewChat({
          agentId: target.agentId,
          agentName: target.name,
        })
      if (!switchingScope) {
        const existing = compose.message().trim()
        compose.setMessage(existing ? `${existing}\n\n${text}` : text)
      }
      track("conversation", {
        action: "home_continue_with_agent",
        context: target.main ? "main" : "agent",
      })
      toast.success(
        t(msg("Opened a new chat with {{agent}}. Review it, then send."), {
          agent: target.name,
        })
      )
      requestAnimationFrame(() => compose.focusMainInput())
    }
    if (deferSurfaceLeave(open)) return
    open()
  }

  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger
        as="button"
        type="button"
        class="inline-flex min-h-11 items-center gap-2 rounded-full px-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50"
        disabled={unavailable()}
        // Shown as a tooltip and read as the button's description.
        title={t(msg("Opens a full chat with this conversation ready to send"))}
        data-testid="home-continue-in-chat"
      >
        <MessageSquarePlus size={16} aria-hidden="true" />
        <span>
          <T>Continue with an agent</T>
        </span>
      </DropdownMenuTrigger>
      <DropdownMenuContent class="max-h-72 max-w-72 overflow-y-auto">
        <HandoffTargets kgID={props.graphId} onSelect={continueWith} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export default HomeContinueInChat
