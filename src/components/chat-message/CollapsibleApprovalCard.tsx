import { ChevronDown, ChevronRight } from "lucide-solid"
import {
  type Accessor,
  children,
  type Component,
  createEffect,
  createSignal,
  createUniqueId,
  Show,
} from "solid-js"
import type { JSX } from "@solidjs/web"
import { msg, useT } from "@/i18n"
import { cn } from "@/lib/utils"

/**
 * Manages collapse/expand state for an approval card once a decision lands.
 *
 * - While undecided (or in a failure/unconfirmed state that needs attention),
 *   the card stays expanded (`collapsible() === false`, `expanded() === true`).
 * - Once decided (approved or rejected), the card collapses automatically to
 *   reclaim vertical space while staying expandable on click.
 * - Background refetches that keep the same decided state do not collapse a
 *   card the user manually expanded; switching to a different approval/account
 *   (`resetKey`) resets expansion cleanly.
 */
export function createApprovalCollapse(
  shouldCollapse: Accessor<boolean>,
  resetKey?: Accessor<string>
) {
  const [userExpanded, setUserExpanded] = createSignal(false)

  createEffect(
    () => `${resetKey?.() ?? ""}\u0000${shouldCollapse() ? "1" : "0"}`,
    () => {
      setUserExpanded(false)
    }
  )

  const collapsible = () => shouldCollapse()
  const expanded = () => !shouldCollapse() || userExpanded()
  const collapsed = () => shouldCollapse() && !userExpanded()
  const toggle = () => {
    if (!shouldCollapse()) return
    setUserExpanded((open) => !open)
  }

  return {
    collapsible,
    expanded,
    collapsed,
    toggle,
    setExpanded: setUserExpanded,
  }
}

export interface DecidedApprovalShellProps {
  expanded: Accessor<boolean>
  onToggle: () => void
  icon: JSX.Element
  title: JSX.Element
  titleDataAttr?: boolean
  subtitle?: JSX.Element
  outcome: JSX.Element
  statusRef?: (el: HTMLElement) => void
  cardClass?: string
  detailsClass?: string
  dataToolApproval?: string
  dataToolApprovalKind?: string
  dataEmailProvider?: string
  dataComposioActionProposal?: string
  dataEmailOutcome?: string
  dataTelegramOutcome?: string
  dataDelivery?: string
  /** Optional read-only action rendered in the collapsed/expanded header row. */
  headerAction?: JSX.Element
  footer?: JSX.Element
  children: JSX.Element
}

/**
 * Compact, expandable shell used by approval cards after a decision has been
 * made (approved or rejected). Keeps the title and decision outcome visible in
 * a single scannable row while hiding the full details until expanded.
 */
export const DecidedApprovalShell: Component<DecidedApprovalShellProps> = (
  props
) => {
  const t = useT()
  const detailsId = `approval-details-${createUniqueId()}`
  const resolvedHeaderAction = children(() => props.headerAction)
  const hasHeaderAction = () => {
    const value = resolvedHeaderAction()
    return Array.isArray(value) ? value.length > 0 : Boolean(value)
  }
  const resolvedFooter = children(() => props.footer)
  const hasFooter = () => {
    const value = resolvedFooter()
    return Array.isArray(value) ? value.length > 0 : Boolean(value)
  }

  return (
    <div
      class={cn(
        "not-prose my-1.5 w-full min-w-0 max-w-full overflow-hidden rounded-lg border border-border bg-card",
        props.cardClass
      )}
      data-approval-collapsed={props.expanded() ? "false" : "true"}
      data-tool-approval={props.dataToolApproval}
      data-tool-approval-kind={props.dataToolApprovalKind}
      data-email-provider={props.dataEmailProvider}
      data-composio-action-proposal={props.dataComposioActionProposal}
    >
      <div class="relative flex min-w-0 items-center gap-2 px-2.5 py-1.5 transition-colors hover:bg-muted/40">
        <span class="flex shrink-0 items-center justify-center">
          {props.icon}
        </span>
        <div
          class={cn(
            "min-w-0 flex-1",
            !props.expanded() && "flex items-center gap-x-2"
          )}
        >
          <div
            class={cn(
              "flex min-w-0 items-baseline gap-x-2 gap-y-0.5",
              !props.expanded() ? "flex-1 flex-nowrap" : "flex-wrap"
            )}
          >
            <h3
              class={cn(
                "min-w-0 max-w-full text-xs font-medium leading-snug text-foreground sm:text-sm",
                props.expanded() ? "[overflow-wrap:anywhere]" : "truncate"
              )}
              data-tool-approval-title={props.titleDataAttr ? "" : undefined}
            >
              {props.title}
            </h3>
            <Show when={props.subtitle && props.expanded()}>
              <span class="min-w-0 max-w-full truncate text-xs text-muted-foreground">
                {props.subtitle}
              </span>
            </Show>
          </div>
          <span
            ref={props.statusRef}
            tabindex="-1"
            aria-live="polite"
            data-email-outcome={props.dataEmailOutcome}
            data-telegram-outcome={props.dataTelegramOutcome}
            data-delivery={props.dataDelivery}
            class={cn(
              "flex min-w-0 items-center gap-1 rounded-sm text-xs text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              !props.expanded()
                ? "max-w-[55%] shrink-0 truncate whitespace-nowrap"
                : "mt-0.5 items-start [overflow-wrap:anywhere]"
            )}
          >
            {props.outcome}
          </span>
        </div>
        <Show when={hasHeaderAction()}>
          <div class="relative z-10 shrink-0">{resolvedHeaderAction()}</div>
        </Show>
        <button
          type="button"
          class="inline-flex min-h-8 min-w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring after:absolute after:inset-0 sm:min-h-7 sm:min-w-7"
          aria-expanded={props.expanded() ? "true" : "false"}
          aria-controls={props.expanded() ? detailsId : undefined}
          aria-label={
            props.expanded() ? t(msg("Hide details")) : t(msg("Show details"))
          }
          data-approval-toggle
          onClick={() => props.onToggle()}
        >
          <Show
            when={props.expanded()}
            fallback={<ChevronRight size={14} aria-hidden="true" />}
          >
            <ChevronDown size={14} aria-hidden="true" />
          </Show>
        </button>
      </div>

      <Show when={props.expanded()}>
        <div
          id={detailsId}
          class={cn(
            "min-w-0 max-w-full overflow-hidden border-t border-border px-3 py-2.5",
            props.detailsClass
          )}
          data-approval-details
        >
          {props.children}
        </div>
      </Show>
      <Show when={hasFooter() && props.expanded()}>
        <div
          class="min-w-0 max-w-full border-t border-border px-3 py-2"
          data-approval-footer
        >
          {resolvedFooter()}
        </div>
      </Show>
    </div>
  )
}
