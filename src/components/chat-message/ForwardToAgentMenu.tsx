import { type Component, createMemo, For, Show } from "solid-js"
import { Send } from "@/components/shell/AppIcons"
import {
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/ui/dropdown-menu"
import { type ChatAgent, chatAgentDisplayName } from "@/api/chatAgents"
import { dittoCodeAgentIds } from "@/components/shell/dittoCodeFilter"
import { sessionAgentId } from "@/components/threads/agentFolders"
import { useComposeContext } from "@/contexts/ComposeContext"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { useChatAgents } from "@/hooks/useChatAgents"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useThreads } from "@/hooks/useThreads"
import { msg, T, useT } from "@/i18n"
import { agentDisplayLabels } from "@/lib/agentDisplayLabels"
import { track } from "@/lib/analytics"
import { MAIN_SESSION_ID } from "@/lib/chatSocketBridge"
import { isMentionableDittoAgent } from "@/lib/chat/mentionSearch"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import {
  mainAgentVisibleName,
  resolveMainAgentIdentity,
} from "@/lib/mainAgentIdentity"
import { queueComposerPrefill } from "@/lib/pendingComposerPrefill"
import { deferSurfaceLeave } from "@/lib/surfaceLeaveGuard"
import { toast } from "@/lib/toast"

/** One agent a message can be handed to, and how its chat is opened. */
export type ForwardTarget = {
  agentId: string
  name: string
  /** The draft scope the composer reads while that chat is open. */
  draftThreadId: string
  /** Main opens through its own route; every other agent by its main chat. */
  main: boolean
}

/**
 * The agents a message can be forwarded to: Main and the person's chat agents
 * that have a chat to open, never the agent the message is already in. Apps,
 * coding clients, the "Other apps" inbox and Router endpoints (Ditto Code's
 * too) are left out by the @ menu's rule: several are stored as `chat` agents,
 * but their chats are not a conversation with a Ditto agent.
 */
export function forwardTargets(args: {
  kgID: string | undefined
  agents: readonly ChatAgent[]
  main: ReturnType<typeof resolveMainAgentIdentity>
  currentAgentId: string
  /** Agents known to be Ditto Code only from the sessions they own. */
  codeAgentIds?: ReadonlySet<string>
  mainLabel: string
  untitledLabel: string
}): ForwardTarget[] {
  const { main } = args
  const targets: ForwardTarget[] = [
    {
      agentId: main.agentId,
      name: mainAgentVisibleName(main.name, args.mainLabel),
      draftThreadId:
        main.virtual || main.mainThreadId === MAIN_SESSION_ID
          ? MAIN_SESSION_ID
          : main.mainThreadId,
      main: true,
    },
  ]
  for (const agent of args.agents) {
    if (agent.kind !== "chat") continue
    if (!isMentionableDittoAgent(agent, args.codeAgentIds)) continue
    if (!agent.mainThreadId || agent.id === main.agentId) continue
    if (args.kgID && agent.kgId && agent.kgId !== args.kgID) continue
    targets.push({
      agentId: agent.id,
      name: chatAgentDisplayName(agent, args.mainLabel, args.untitledLabel),
      draftThreadId: agent.mainThreadId,
      main: false,
    })
  }
  // Match the sidebar even when the current agent is one of the namesakes.
  const labels = agentDisplayLabels(
    targets.map(({ agentId, name }) => ({ id: agentId, name })),
    (agent) => agent.name
  )
  return targets
    .filter((target) => target.agentId !== args.currentAgentId)
    .map((target) => ({
      ...target,
      name: labels.get(target.agentId) ?? target.name,
    }))
}

/** The text the receiving agent sees, marked as coming from another chat. */
export function forwardedMessageText(text: string, header: string): string {
  return `${header}\n\n${text.trim()}`
}

const ForwardTargetItems: Component<{ text: () => string }> = (props) => {
  const t = useT()
  const { user } = useAuth()
  const kgID = useActiveGraphKgID()
  const threads = useThreads()
  const surfaces = useSurfaceCoordinator()
  const compose = useComposeContext()
  // Fetched when this submenu opens, not for every reply in the feed.
  // The server must leave out app inboxes: these rows don't carry the thread
  // metadata that marks one, so the full list can't be filtered here.
  const directory = useChatAgents({ dittoAgentsOnly: true })
  const agents = () =>
    directory.isSuccess ? (directory.data?.agents ?? []) : []
  // The open chat can belong to an app or endpoint, which only the sidebar's
  // rows name.
  const findAgent = (match: (agent: ChatAgent) => boolean) =>
    agents().find(match) ?? threads.sidebarAgents().find(match)
  const main = () =>
    resolveMainAgentIdentity(kgID(), agents(), threads.sessions())
  const currentAgentId = () => {
    const active = threads.activeThreadId()
    if (!active || active === MAIN_SESSION_ID) return main().agentId
    const session = threads.sessions().find((row) => row.id === active)
    if (session) return sessionAgentId(session)
    return findAgent((agent) => agent.mainThreadId === active)?.id ?? ""
  }
  const currentAgentName = () => {
    const id = currentAgentId()
    if (!id) return ""
    if (id === main().agentId)
      return mainAgentVisibleName(main().name, t(msg("Ditto")))
    return findAgent((row) => row.id === id)?.name.trim() ?? ""
  }
  const targets = createMemo(() =>
    forwardTargets({
      kgID: kgID(),
      agents: agents(),
      main: main(),
      currentAgentId: currentAgentId(),
      codeAgentIds: dittoCodeAgentIds(threads.sessions()),
      mainLabel: t(msg("Ditto")),
      untitledLabel: t(msg("Untitled agent")),
    })
  )

  const forward = (target: ForwardTarget) => {
    const uid = user()?.uid
    const text = props.text().trim()
    if (!uid || !text) return
    triggerHaptic(HapticPattern.Light)
    const from = currentAgentName()
    const header = from
      ? t(msg("Forwarded from {{agent}}:"), { agent: from })
      : t(msg("Forwarded message:"))
    const open = () => {
      queueComposerPrefill(
        uid,
        target.draftThreadId,
        forwardedMessageText(text, header),
        { onBlocked: "append" }
      )
      if (target.main) surfaces.openMainAgent()
      else surfaces.openThread(target.draftThreadId)
      track("conversation", { action: "forward_to_agent" })
      toast.success(
        t(msg("Added to {{agent}}'s chat. Review it, then send."), {
          agent: target.name,
        })
      )
      requestAnimationFrame(() => compose.focusMainInput())
    }
    if (deferSurfaceLeave(open)) return
    open()
  }

  return (
    <Show
      when={directory.isSuccess || directory.isError}
      fallback={
        <DropdownMenuItem class="gap-2" disabled>
          <span>
            <T>Loading agents…</T>
          </span>
        </DropdownMenuItem>
      }
    >
      <For
        each={targets()}
        fallback={
          <DropdownMenuItem class="gap-2" disabled>
            <span>
              <T>No other agents yet</T>
            </span>
          </DropdownMenuItem>
        }
      >
        {(target) => (
          <DropdownMenuItem
            class="gap-2"
            data-testid="forward-to-agent-target"
            onSelect={() => forward(target)}
          >
            <span class="min-w-0 whitespace-normal [overflow-wrap:anywhere]">
              {target.name}
            </span>
          </DropdownMenuItem>
        )}
      </For>
    </Show>
  )
}

/**
 * "Send to another agent" in a message's ⋯ menu (DITTO-2248). Opens the
 * chosen agent's chat with the message waiting in its composer; nothing is
 * sent until the person sends it there.
 */
export const ForwardToAgentMenu: Component<{
  text: () => string
  disabled?: boolean
}> = (props) => (
  // A phone's ⋯ menu leaves no room beside it, so the list may slide over
  // its parent rather than run off the screen.
  <DropdownMenuSub overflowPadding={8} overlap>
    <DropdownMenuSubTrigger
      class="gap-2"
      disabled={props.disabled}
      data-testid="forward-to-agent"
    >
      <Send class="h-4 w-4" />
      <span>
        <T>Send to another agent</T>
      </span>
    </DropdownMenuSubTrigger>
    <DropdownMenuSubContent class="max-h-72 max-w-64 overflow-y-auto">
      <ForwardTargetItems text={props.text} />
    </DropdownMenuSubContent>
  </DropdownMenuSub>
)

export default ForwardToAgentMenu
