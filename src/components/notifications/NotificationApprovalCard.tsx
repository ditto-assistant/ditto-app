import {
  type Component,
  createEffect,
  createSignal,
  createUniqueId,
  Show,
} from "solid-js"
import { Dynamic, type JSX } from "@solidjs/web"
import { Bot, ChevronDown, Monitor, Workflow } from "lucide-solid"
import { msg, useT } from "@/i18n"
import { isComposingKey } from "@/lib/isComposingKey"
import {
  type Notification,
  notificationPreviewText,
} from "@/components/notifications/notificationList"
import {
  originFields,
  reviewFields,
  reviewTitle,
  shortFields,
  whoAsked,
} from "./approvalReview"
import { ReviewFields } from "./ReviewFields"

const ICONS = { agent: Bot, workflow: Workflow, computer: Monitor }

/**
 * A held tool call as a question: who asks, for what, with which values. The
 * same card is in the list and in the banner of a new request. Tapping it opens
 * everything the call would do.
 */
export const NotificationApprovalCard: Component<{
  entry: Notification
  time?: JSX.Element
  /** The banner's close button takes the place of the chevron. */
  hideChevron?: boolean
  unread?: boolean
  onOpen?: () => void
  actions: JSX.Element
  /** Shown at the end of the opened card. */
  link?: JSX.Element
}> = (props) => {
  const t = useT()
  let header: HTMLButtonElement | undefined
  const detailId = createUniqueId()
  const [open, setOpen] = createSignal(false)
  // The closed card cuts a long message off, and then says so.
  const [clipped, setClipped] = createSignal(false)
  let detail: HTMLDivElement | undefined
  createEffect(
    () => [open(), props.entry.approval] as const,
    ([shown]) => {
      if (!detail || shown) return
      const measure = () => {
        const message = detail?.querySelector("[data-long] > dd")
        setClipped(!!message && message.scrollHeight > message.clientHeight + 1)
      }
      measure()
      if (typeof ResizeObserver === "undefined") return
      const observer = new ResizeObserver(measure)
      observer.observe(detail)
      return () => observer.disconnect()
    }
  )
  const review = () => props.entry.approval
  const who = () => {
    const known = review()
    return known
      ? whoAsked(known, t)
      : { name: t(msg("An agent")), kind: "agent" as const, where: [] }
  }
  const title = () => {
    const known = review()
    return known
      ? reviewTitle(known, t)
      : props.entry.title.replace(/^Approval needed:\s*(?=\S)/, "")
  }
  const short = () => {
    const known = review()
    return known ? shortFields(known, t) : { fields: [], more: false }
  }
  // Without values to show, the server's own sentence says what is asked.
  const sentence = () =>
    props.entry.approvalNotice ??
    (review() && (short().fields.length || short().more)
      ? undefined
      : notificationPreviewText(props.entry))
  const toggle = () => {
    setOpen((shown) => !shown)
    props.onOpen?.()
  }
  return (
    <div class="approval-card" data-open={open() ? "true" : "false"}>
      <button
        type="button"
        class="approval-card-head"
        ref={(element) => {
          header = element
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && event.repeat && !isComposingKey(event))
            event.preventDefault()
        }}
        data-unread={props.unread ? "true" : undefined}
        aria-expanded={open() ? "true" : "false"}
        aria-controls={detailId}
        onClick={toggle}
      >
        <span class="approval-card-icon" aria-hidden="true">
          <Dynamic component={ICONS[who().kind]} />
        </span>
        <span class="approval-card-who">
          <strong dir="auto">
            {who().name}
            <Show when={props.unread}>
              <span class="notification-unread-dot">
                <span class="sr-only">{t(msg("Unread"))}</span>
              </span>
            </Show>
          </strong>
          <span dir="auto">
            {[...who().where].join(" · ")}
            <Show when={props.time && who().where.length}>{" · "}</Show>
            {props.time}
          </span>
        </span>
        <Show when={!props.hideChevron}>
          <ChevronDown class="approval-card-chevron" aria-hidden="true" />
        </Show>
        <span class="approval-card-title" dir="auto">
          {title()}
        </span>
      </button>
      <Show when={sentence()}>
        {(text) => (
          <p class="approval-card-text" dir="auto">
            {text()}
          </p>
        )}
      </Show>
      <div
        id={detailId}
        class="approval-card-detail"
        ref={(element) => {
          detail = element
        }}
      >
        <Show
          when={open() && review()}
          fallback={<ReviewFields fields={short().fields} short />}
        >
          {(known) => (
            <>
              <ReviewFields fields={reviewFields(known(), t)} />
              <ReviewFields fields={originFields(known(), t)} />
              {props.link}
            </>
          )}
        </Show>
      </div>
      <Show when={review() && !open() && !props.entry.approvedAfterReading}>
        <button
          type="button"
          class="approval-card-more"
          onClick={(event) => {
            // Expanding removes this button. Keep keyboard focus on its toggle.
            const focused = document.activeElement === event.currentTarget
            toggle()
            if (focused) header?.focus({ preventScroll: true })
          }}
        >
          {clipped() ? t(msg("Show full message")) : t(msg("Review details"))}
        </button>
      </Show>
      <div class="notification-actions approval-card-actions">
        {props.actions}
      </div>
    </div>
  )
}
