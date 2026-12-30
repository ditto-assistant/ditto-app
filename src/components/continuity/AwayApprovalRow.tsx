import { Hand } from "lucide-solid"
import {
  createEffect,
  createMemo,
  createSignal,
  Loading,
  onCleanup,
  Show,
} from "solid-js"
import type { JSX } from "@solidjs/web"
import type { ToolApproval } from "@/api/chatToolApprovals"
import { ToolApprovalCard } from "@/components/chat-message/feedCards"
import ConnectorLogo, {
  hasConnectorBrand,
} from "@/components/connectors/ConnectorLogo"
import { useAuth } from "@/hooks/useAuth"
import {
  isToolApprovalUnavailable,
  useToolApproval,
} from "@/hooks/useToolApproval"
import { msg, useAppLocale } from "@/i18n"
import type { AwayAction } from "@/lib/awaySnapshot"
import { awayMoment } from "@/lib/awayDigestTime"
import { hydratedCardState, toolApprovalCardKey } from "@/lib/chatCardState"
import { busyControlAttrs } from "@/lib/busyControlAttrs"
import { latestQueryData } from "@/lib/queryData"
import { awayQuiet, AwayRow } from "./AwayRow"

/** What the request is about, in the words the person will decide on. */
function subject(row: ToolApproval | undefined): string {
  const send = row?.presentation
  const quoted = send?.subject || send?.text || send?.body
  if (quoted && send?.bodyFormat !== "html") return quoted
  if (send?.subject) return send.subject
  const task = row?.arguments?.task ?? row?.arguments?.prompt
  return row?.summary || (typeof task === "string" ? task : "")
}

export function AwayApprovalRow(props: {
  item: AwayAction
  open: boolean
  busy: boolean
  onOpen: () => void
  onClose: () => void
  onClear: () => void
  onHandled: (handled: boolean) => void
  result: (text: string, bad?: boolean) => JSX.Element
}) {
  const { t, locale } = useAppLocale()
  const auth = useAuth()
  const query = useToolApproval(() => props.item.id)
  const row = () => latestQueryData(query)
  // Expiry comes with time, not with new data. Same pace as the card's clock.
  const [now, setNow] = createSignal(Date.now())
  const clock = setInterval(() => setNow(Date.now()), 15_000)
  onCleanup(() => clearInterval(clock))
  // A decision made anywhere reaches the card state first (chatCardState).
  const status = createMemo(() => {
    const live = row()?.status
    if (live && live !== "pending") return live
    const hydrated = hydratedCardState(
      auth.user()?.uid,
      toolApprovalCardKey(props.item.id)
    )?.status
    if (hydrated && hydrated !== "pending") return hydrated
    if (query.isError && isToolApprovalUnavailable(query.error))
      return "unavailable"
    const expires = row()?.expiresAt
    if (expires && Date.parse(expires) <= now()) return "expired"
    return "pending"
  })
  const waiting = () => status() === "pending"
  createEffect(
    () => !waiting(),
    (value) => {
      props.onHandled(value)
    }
  )
  const title = () => row()?.toolTitle || props.item.label || t(msg("Approval"))
  const outcome = (): string => {
    const values = { title: title() }
    switch (status()) {
      case "applying":
      case "applied":
      case "approved":
        return t(msg("Approved: {{title}}"), values)
      case "failed":
        return t(msg("Approved, but it failed: {{title}}"), values)
      case "expired":
        return t(msg("Expired: {{title}}"), values)
      case "unavailable":
        return t(msg("A request that is no longer open"))
      default:
        return t(msg("Rejected: {{title}}"), values)
    }
  }
  const provider = () => row()?.presentation?.provider
  return (
    <Show
      when={waiting()}
      fallback={props.result(outcome(), status() === "failed")}
    >
      <AwayRow
        avatar={
          <span class="flex size-10 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <Show
              when={hasConnectorBrand(provider() ?? undefined)}
              fallback={<Hand class="size-5" aria-hidden="true" />}
            >
              <ConnectorLogo
                decorative
                provider={provider()}
                logoKey={provider()}
                size={20}
              />
            </Show>
          </span>
        }
        name={title()}
        time={awayMoment(row()?.createdAt, locale())}
        text={subject(row()) || t(msg("Needs your OK"))}
        action={t(msg("Review"))}
        open={props.open}
        busy={props.busy}
        onAction={() => props.onOpen()}
        onClose={() => props.onClose()}
        onClear={() => props.onClear()}
      >
        <Loading
          fallback={
            <p class="text-sm text-muted-foreground">
              {t(msg("Checking approval…"))}
            </p>
          }
        >
          <ToolApprovalCard
            fromDigest
            proposal={{
              kind: "tool_approval_proposal",
              spec: { approvalId: props.item.id, toolName: "" },
            }}
          />
        </Loading>
        <div class="-ml-3 md:hidden">
          <button
            type="button"
            class={awayQuiet}
            {...busyControlAttrs(props.busy)}
            onClick={() => props.onClear()}
          >
            {t(msg("Skip"))}
          </button>
        </div>
      </AwayRow>
    </Show>
  )
}
