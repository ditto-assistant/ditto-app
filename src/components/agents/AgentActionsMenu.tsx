import { ArrowRightLeft, GitMerge, MoreHorizontal, Send } from "lucide-solid"
import { type Component, createMemo, createSignal, Show } from "solid-js"
import type { ChatAgent } from "@/api/chatAgents"
import { mergeCandidates } from "@/components/agents/agentMoveMerge"
import MergeAgentsDialog from "@/components/agents/MergeAgentsDialog"
import MoveAgentDialog from "@/components/agents/MoveAgentDialog"
import TransferAgentDialog from "@/components/agents/TransferAgentDialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { MAIN_AGENT_ID } from "@/components/threads/agentFolders"
import { msg, T, useT } from "@/i18n"
import { cn } from "@/lib/utils"

type AgentDialog = "move" | "merge" | "transfer"

const TRIGGER_CLASS =
  "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"

/**
 * Compact "…" menu with the agent lifecycle actions: move to another Space,
 * merge into another agent, transfer to another account. Hidden for the Main
 * Agent. Without an agent (an inference endpoint whose agent cannot be
 * resolved yet) it renders a disabled trigger explaining why, when a reason is
 * given.
 *
 * The dialogs mount only while open, so their queries never run for the
 * hundreds of rows a sidebar can hold.
 */
export const AgentActionsMenu: Component<{
  agent: ChatAgent | undefined
  /** Every live agent of the same graph (merge targets are derived from it). */
  agents: readonly ChatAgent[]
  /** The graph the agent lives in ("" = personal main). */
  currentKgID: string
  /** Why the actions are unavailable; renders a disabled trigger + tooltip. */
  disabledReason?: string
  class?: string
}> = (props) => {
  const t = useT()
  const [dialog, setDialog] = createSignal<AgentDialog | null>(null)
  const agent = () =>
    props.agent && props.agent.id !== MAIN_AGENT_ID ? props.agent : undefined
  const candidates = createMemo(() => {
    // Sorting every agent for every closed row magnifies sidebar updates.
    // The merge dialog is the only consumer of these candidates.
    if (dialog() !== "merge") return []
    const current = agent()
    return current ? mergeCandidates(props.agents, current.id) : []
  })
  const label = () => t(msg("Ditto actions"))
  const close = (open: boolean) => {
    if (!open) setDialog(null)
  }

  return (
    <Show
      when={agent()}
      fallback={
        <Show when={!props.agent && props.disabledReason}>
          {(reason) => (
            <Tooltip>
              <TooltipTrigger
                as="button"
                type="button"
                disabled
                aria-disabled="true"
                aria-label={label()}
                title={reason()}
                class={cn(TRIGGER_CLASS, props.class)}
              >
                <MoreHorizontal class="h-3.5 w-3.5" />
              </TooltipTrigger>
              <TooltipContent>{reason()}</TooltipContent>
            </Tooltip>
          )}
        </Show>
      }
    >
      {(current) => (
        // Rows that open on click (sidebar threads) must not also switch when
        // the menu is used.
        <span class="contents" onClick={(e) => e.stopPropagation()}>
          <DropdownMenu placement="bottom-end">
            <DropdownMenuTrigger class={cn(TRIGGER_CLASS, props.class)}>
              <MoreHorizontal class="h-3.5 w-3.5" />
              {/* Accessible name via <T>, not t(): this trigger renders in the
                  always-mounted sidebar for every agent. */}
              <span class="sr-only">
                <T>Ditto actions</T>
              </span>
            </DropdownMenuTrigger>
            <DropdownMenuContent class="min-w-[14rem]">
              <DropdownMenuItem onSelect={() => setDialog("move")}>
                <ArrowRightLeft />
                <T>Move to another Space…</T>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setDialog("merge")}>
                <GitMerge />
                <T>Merge into another Ditto…</T>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setDialog("transfer")}>
                <Send />
                <T>Transfer to another account…</T>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Show when={dialog() === "move"}>
            <MoveAgentDialog
              agent={current()}
              currentKgID={props.currentKgID}
              open
              onOpenChange={close}
            />
          </Show>
          <Show when={dialog() === "merge"}>
            <MergeAgentsDialog
              agent={current()}
              candidates={candidates()}
              currentKgID={props.currentKgID}
              open
              onOpenChange={close}
            />
          </Show>
          <Show when={dialog() === "transfer"}>
            <TransferAgentDialog
              agent={current()}
              currentKgID={props.currentKgID}
              open
              onOpenChange={close}
            />
          </Show>
        </span>
      )}
    </Show>
  )
}

export default AgentActionsMenu
