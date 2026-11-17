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
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useThreads } from "@/hooks/useThreads"
import { msg, T, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { attachHomeContext } from "@/lib/homeContextAttachment"
import { resolveMainAgentIdentity } from "@/lib/mainAgentIdentity"
import { deferSurfaceLeave } from "@/lib/surfaceLeaveGuard"
import { toast } from "@/lib/toast"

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
        <T>Continue with</T>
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
 * "Continue with an agent" under the Home conversation (DITTO-2801,
 * DITTO-2915). Opens a NEW chat with the chosen agent with this Home session
 * attached as a context blurb above an empty composer. The agent receives the
 * session's turns from the main agent's thread when the person sends their
 * first message; nothing is written into the composer and nothing is sent.
 */
export function HomeContinueInChat(props: {
  sessionId: string
  /** The first Home question: the blurb's label. */
  title: string
  turnCount: number
  graphId: string
  disabled?: boolean
}): JSX.Element {
  const t = useT()
  const { user } = useAuth()
  const activeKgID = useActiveGraphKgID()
  const surfaces = useSurfaceCoordinator()
  const compose = useComposeContext()

  // The new chat opens in the active workspace. A Home conversation from
  // another workspace (or before the active one is known) must not land there.
  const unavailable = () =>
    !!props.disabled ||
    !user()?.uid ||
    !props.sessionId ||
    props.turnCount < 1 ||
    activeKgID() !== props.graphId

  const continueWith = (target: ForwardTarget): void => {
    const open = () => {
      const uid = user()?.uid
      if (!uid || !props.sessionId || activeKgID() !== props.graphId) return
      triggerHaptic(HapticPattern.Light)
      attachHomeContext({
        uid,
        kgID: props.graphId,
        sessionId: props.sessionId,
        agentId: target.agentId,
        title: props.title,
        turns: props.turnCount,
      })
      if (target.main) surfaces.openNewChat()
      else
        surfaces.openNewChat({
          agentId: target.agentId,
          agentName: target.name,
        })
      track("conversation", {
        action: "home_continue_with_agent",
        context: target.main ? "main" : "agent",
      })
      toast.success(
        t(msg("Opened a chat with {{agent}} with your Home conversation."), {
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
        title={t(
          msg("Opens a chat with this Home conversation attached as context")
        )}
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
