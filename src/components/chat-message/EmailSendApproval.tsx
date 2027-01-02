import { SendAttachments } from "./SendAttachments"
import { useSendProgress } from "./SendProgress"
import {
  Check,
  CornerUpLeft,
  Info,
  Loader2,
  Mail,
  Paperclip,
  X,
} from "lucide-solid"
import { createEffect, createMemo, createUniqueId, Show } from "solid-js"
import type { Accessor, Component } from "solid-js"
import type { JSX } from "@solidjs/web"
import type { SendPresentation } from "@/api/sendPresentation"
import { Button } from "@/components/ui/button"
import { msg, T, useT } from "@/i18n"
import { isComposingKey } from "@/lib/isComposingKey"
import {
  type EmailDraft,
  emailProblem,
  MAX_SUBJECT_CHARS,
  type RecipientList,
  resolvePending,
  sameAddresses,
} from "@/lib/sendEdit"
import { cn } from "@/lib/utils"
import {
  createApprovalCollapse,
  DecidedApprovalShell,
} from "./CollapsibleApprovalCard"
import {
  canonicalEmailHtml,
  emailHtmlEditableInPlace,
  emailHtmlText,
  sanitizeEmailHtml,
} from "./emailHtml"
import { emailRecipientReceiptLabel } from "./gmailSentReceipt"
import { type ContactSearch, RecipientField } from "./RecipientField"
import type { TelegramCardState as SendCardState } from "./TelegramSendApproval"

/**
 * An email Ditto drafted and is holding for the person (DITTO-2469), from
 * native Gmail or a connected Gmail or Outlook account. It reads as the
 * email it is: who it is from, who it goes to, the subject and the body,
 * each changeable in place. Who it is from is never changeable: it is the
 * account the email was drafted on, and the server refuses to send from
 * another.
 *
 * Everything shown comes from the server's `presentation`. The draft and
 * the decision live in the card that owns this view, so a refetch or a
 * remount never loses what the person changed.
 */

/** How a sent email's outcome is known. */
export type EmailOutcome = "sent" | "accepted" | "uncertain"

/**
 * Whether an email the app accepted is known to be sent: Gmail answers a
 * send with the sent message's id. Anything else is not proof.
 */
export function emailSendConfirmed(result: unknown): boolean {
  const record = (value: unknown): Record<string, unknown> | undefined =>
    value && typeof value === "object"
      ? (value as Record<string, unknown>)
      : undefined
  const top = record(result)
  if (!top) return false
  for (const candidate of [top, record(top.result), record(top.data)]) {
    // Either id proves the send; a blank one never hides the other
    // (review f_1dd1a3121f5e).
    for (const id of [candidate?.id, candidate?.messageId])
      if (typeof id === "string" && id.trim()) return true
  }
  return false
}

// The app's global reset strips list markers and paragraph spacing; an
// email body keeps the ordinary formatting it was written with (the same
// semantics MarkdownRenderer.css gives prose).
const EMAIL_PROSE =
  "[&_ul]:list-disc [&_ol]:list-decimal [&_ul]:pl-6 [&_ol]:pl-6 [&_li]:my-0.5 [&_p]:my-2 [&_p:first-child]:mt-0 [&_p:last-child]:mb-0 [&_blockquote]:border-l-2 [&_blockquote]:border-border [&_blockquote]:pl-3 [&_a]:underline [&_a]:underline-offset-2"

const appName = (provider: string | undefined) =>
  provider === "outlook" ? "Outlook" : "Gmail"

export const EmailSendApproval: Component<{
  approvalId: string
  state: Accessor<SendCardState>
  artifacts?: unknown
  presentation: Accessor<SendPresentation | undefined>
  /** Mail provider known from the tool before the server's presentation loads. */
  provider?: Accessor<string | undefined> | string
  /** Reply intent known from the tool before the server's presentation loads. */
  isReply?: Accessor<boolean | undefined> | boolean
  draft: Accessor<EmailDraft>
  setDraft: (next: EmailDraft) => void
  decisionError: Accessor<string>
  /** The server refused this send for good (a new draft is needed): Send
   * stays off; the draft stays visible and Don't send stays available. */
  refused?: Accessor<boolean>
  /** What the server would send now is not on the screen, so neither Send nor
   * Save draft goes out. */
  blocked?: Accessor<boolean>
  /** The server closed the request before anything was sent. */
  closedNotRun?: Accessor<boolean>
  outcome: Accessor<EmailOutcome>
  search?: ContactSearch
  /** Sends with the draft as resolved at the click (typed-but-unadded
   * recipients folded in), not as last rendered. */
  onSend: (draft: EmailDraft) => void
  /** Updates a saved draft in place without sending (used when editBeforeSend is true). */
  onSaveDraft?: (draft: EmailDraft) => void
  savingDraft?: Accessor<boolean>
  draftSavedMessage?: Accessor<string>
  onDiscard: () => void
  onReload: () => void
  setStatusRef: (el: HTMLElement) => void
  footer?: JSX.Element
}> = (props) => {
  const t = useT()
  const instance = createUniqueId()
  const ids = {
    to: `email-to-${instance}`,
    cc: `email-cc-${instance}`,
    bcc: `email-bcc-${instance}`,
    subject: `email-subject-${instance}`,
    body: `email-body-${instance}`,
    hint: `email-hint-${instance}`,
  }
  const p = () => props.presentation()
  const resolvedProvider = () =>
    p()?.provider ??
    (typeof props.provider === "function" ? props.provider() : props.provider)
  const resolvedIsReply = () =>
    p()?.isReply ??
    (typeof props.isReply === "function" ? props.isReply() : props.isReply)
  const app = () => appName(resolvedProvider())
  const editable = (field: string) =>
    props.state() === "pending" &&
    !props.savingDraft?.() &&
    !!p()?.editable &&
    !!p()?.editableFields?.includes(field)
  const anyEditable = () =>
    props.state() === "pending" &&
    !!p()?.editable &&
    (p()?.editableFields?.length ?? 0) > 0
  const decided = () =>
    props.state() === "applied" ||
    props.state() === "rejected" ||
    props.state() === "failed" ||
    props.state() === "expired"
  const canCollapse = createMemo(
    () =>
      (props.state() === "applied" && props.outcome() !== "uncertain") ||
      props.state() === "rejected"
  )
  const collapse = createApprovalCollapse(canCollapse, () => props.approvalId)
  const busy = () =>
    props.state() === "approving" ||
    props.state() === "rejecting" ||
    !!props.savingDraft?.()

  const html = () => p()?.bodyFormat === "html"
  // An HTML body is edited in place only when that loses nothing; else it
  // is shown simplified and sent exactly as drafted.
  const htmlInPlace = createMemo(() =>
    html() ? emailHtmlEditableInPlace(p()?.body ?? "") : true
  )
  const bodyEditable = () => editable("body") && htmlInPlace()
  // May the field still change, versus whose value the card shows. While
  // Sending or saving a draft, the fields lock but keep showing what was
  // submitted: drawing the server's original there would show a different
  // email than the one being sent or saved, until the response arrives.
  const shows = (field: string) =>
    (props.state() === "pending" ||
      props.state() === "approving" ||
      !!props.savingDraft?.()) &&
    !!p()?.editable &&
    !!p()?.editableFields?.includes(field)

  // What the card shows: the person's change where there is one (and the
  // field may still change), else the server's value.
  // Each reader takes the draft to read, so Send can check the draft as
  // just written in the same event (a contact chosen by Cmd+Enter), not
  // only as last rendered.
  const pick = <K extends keyof EmailDraft>(
    field: K,
    server: NonNullable<EmailDraft[K]>,
    draft: EmailDraft = props.draft()
  ): NonNullable<EmailDraft[K]> => {
    const value = draft[field]
    return shows(field) && value !== undefined
      ? (value as NonNullable<EmailDraft[K]>)
      : server
  }
  const to = (draft?: EmailDraft) => pick("to", p()?.to ?? [], draft)
  const cc = (draft?: EmailDraft) => pick("cc", p()?.cc ?? [], draft)
  const bcc = (draft?: EmailDraft) => pick("bcc", p()?.bcc ?? [], draft)
  const subject = (draft?: EmailDraft) =>
    // The server's presentation is the authority: an omitted subject is an
    // empty one, never the chat envelope's (review f_253506b352c2).
    pick("subject", p()?.subject ?? "", draft)
  const serverBody = () => p()?.body ?? ""
  const body = (draft: EmailDraft = props.draft()) =>
    shows("body") && htmlInPlace() && draft.body !== undefined
      ? (draft.body ?? "")
      : serverBody()

  // Solid 2 commits a write when the batch ends, so two changes in one
  // handler (a chip added, then its typed text cleared) would each start
  // from the draft as it was, and the second would undo the first. Writes
  // here start from the newest draft written, until the batch settles.
  let latest: EmailDraft | undefined
  const currentDraft = () => latest ?? props.draft()
  const writeDraft = (next: EmailDraft) => {
    if (!latest) queueMicrotask(() => (latest = undefined))
    latest = next
    props.setDraft(next)
  }
  const setField = <K extends keyof EmailDraft>(
    field: K,
    value: EmailDraft[K] | undefined
  ) => {
    const next = { ...currentDraft() }
    if (value === undefined) delete next[field]
    else next[field] = value
    writeDraft(next)
  }

  // Counts only changes to fields the current presentation lets the save
  // path apply, so an edit hidden by a refetch that narrowed editableFields
  // neither blocks Send nor offers a Save draft that would save nothing.
  const edited = createMemo(() => {
    const draft = props.draft()
    const presentation = p()
    if (!presentation) return false
    const canEdit = (field: string) =>
      !!presentation.editable && !!presentation.editableFields?.includes(field)
    if (
      Object.entries(draft.pending ?? {}).some(
        ([field, value]) => canEdit(field) && value?.trim()
      )
    )
      return true
    if (canEdit("to") && draft.to && !sameAddresses(draft.to, presentation.to))
      return true
    if (canEdit("cc") && draft.cc && !sameAddresses(draft.cc, presentation.cc))
      return true
    if (
      canEdit("bcc") &&
      draft.bcc &&
      !sameAddresses(draft.bcc, presentation.bcc)
    )
      return true
    if (
      canEdit("subject") &&
      draft.subject !== undefined &&
      draft.subject.trim() !== (presentation.subject ?? "").trim()
    )
      return true
    if (!canEdit("body") || draft.body === undefined) return false
    return html()
      ? draft.body !== canonicalEmailHtml(presentation.body ?? "")
      : draft.body !== (presentation.body ?? "")
  })

  const pendingOf = (field: RecipientList, draft: EmailDraft = props.draft()) =>
    editable(field) ? (draft.pending?.[field] ?? "") : ""
  const setPending = (field: RecipientList, value: string) => {
    const pending = { ...currentDraft().pending }
    if (value) pending[field] = value
    else delete pending[field]
    const next = { ...currentDraft() }
    if (Object.keys(pending).length) next.pending = pending
    else delete next.pending
    writeDraft(next)
  }
  // The recipients as Send would send them: typed addresses still in a
  // field count, and anything typed that is not an address blocks Send.
  const resolvedFor = (draft: EmailDraft) =>
    resolvePending(
      { to: to(draft), cc: cc(draft), bcc: bcc(draft) },
      {
        to: pendingOf("to", draft),
        cc: pendingOf("cc", draft),
        bcc: pendingOf("bcc", draft),
      }
    )
  const resolved = createMemo(() => resolvedFor(props.draft()))
  // An untouched body is whatever the draft holds, images and tables
  // included; only an edited body is judged by its text.
  const bodyHasContent = (draft: EmailDraft = props.draft()) => {
    if (!bodyEditable() || draft.body === undefined)
      return serverBody().trim() !== ""
    return (html() ? emailHtmlText(body(draft)) : body(draft)).trim() !== ""
  }
  const problemFor = (draft: EmailDraft) => {
    if (!anyEditable()) return undefined
    const current = resolvedFor(draft)
    return emailProblem(
      {
        ...current.lists,
        unresolved: current.unresolved,
        subject: subject(draft),
        bodyHasContent: bodyHasContent(draft),
      },
      {
        toFixed: !!p()?.toFixed,
        hasSubject: !!p()?.hasSubject,
        toRequired: !!p()?.toRequired,
      }
    )
  }
  const problem = createMemo(() => problemFor(props.draft()))
  // Safeguards that hold whether or not anything is editable: an email is
  // never sent from an account, or to a reply destination, or for a draft,
  // the card could not show.
  const blocked = (): "draft" | "sender" | "recipient" | undefined => {
    const presentation = p()
    if (!presentation) return undefined
    if (presentation.draftFetchFailed) return "draft"
    if (!presentation.sender?.trim()) return "sender"
    if (
      presentation.recipientUnknown ||
      (presentation.toFixed && (presentation.to?.length ?? 0) === 0)
    )
      return "recipient"
    return undefined
  }
  const editBeforeSend = () =>
    !!p()?.editBeforeSend && !!props.onSaveDraft && anyEditable()
  const canSend = (draft?: EmailDraft) =>
    props.state() === "pending" &&
    !!p() &&
    !props.refused?.() &&
    !props.blocked?.() &&
    !blocked() &&
    !busy() &&
    !(editBeforeSend() && edited()) &&
    (draft ? problemFor(draft) : problem()) === undefined
  const canSaveDraft = (draft?: EmailDraft) =>
    props.state() === "pending" &&
    !!p() &&
    editBeforeSend() &&
    edited() &&
    !props.refused?.() &&
    !props.blocked?.() &&
    !blocked() &&
    !busy() &&
    (draft ? problemFor(draft) : problem()) === undefined
  const buildDraftPayload = (draft: EmailDraft): EmailDraft => {
    const { lists, added } = resolvedFor(draft)
    const next: EmailDraft = { ...draft }
    for (const field of added) next[field] = lists[field]
    delete next.pending
    if (added.length) writeDraft(next)
    // What is sent is what the card shows. A body the card no longer lets
    // the person edit (a refetch made it read-only) is sent as the server
    // holds it, and a body back to the editor's canonical form of the
    // original is no edit at all; either way no body patch travels. The
    // stored draft is kept (review f_ee3768c7a283, f_ad8b95f36ca9).
    const payload: EmailDraft = { ...next }
    if (
      payload.body !== undefined &&
      (!bodyEditable() ||
        (html() && payload.body === canonicalEmailHtml(serverBody())))
    )
      delete payload.body
    return payload
  }
  const send = () => {
    // The draft as just written: a recipient committed by this same
    // keydown counts, and anything still unresolved still blocks.
    const draft = currentDraft()
    if (!canSend(draft)) return
    props.onSend(buildDraftPayload(draft))
  }
  const saveDraft = () => {
    const draft = currentDraft()
    if (!canSaveDraft(draft)) return
    props.onSaveDraft?.(buildDraftPayload(draft))
  }

  const senderLabel = () =>
    p()?.sender?.trim() || t(msg("Account not confirmed"))
  const heading = () => {
    const shown = subject().trim()
    if (shown) return shown
    const first = to()[0]
    return first
      ? t(msg("Email to {{recipient}}"), { recipient: first })
      : t(msg("Email"))
  }

  const review = useSendProgress(() => ({
    id: props.approvalId,
    app: app(),
    destination: to().join(", ") || heading(),
    state: props.state(),
    confirmed: props.state() === "applied" && props.outcome() === "sent",
  }))

  const statusLine = () => {
    switch (props.state()) {
      case "approving":
        return t(msg("Sending…"))
      case "rejecting":
        return t(msg("Discarding…"))
      case "applied":
        return props.outcome() === "sent"
          ? p()?.isReply
            ? t(msg("Sent · {{app}} reply"), { app: app() })
            : t(msg("Sent · {{app}} email"), { app: app() })
          : t(msg("Delivery not confirmed"))
      case "rejected":
        return t(msg("Not sent"))
      case "failed":
        if (props.closedNotRun?.()) return t(msg("Closed"))
        // No receipt says either way: never claim nothing was sent.
        return t(msg("Delivery not confirmed"))
      case "expired":
        return t(msg("Expired"))
      default:
        return resolvedIsReply()
          ? t(msg("Draft · {{app}} reply"), { app: app() })
          : t(msg("Draft · {{app}} email"), { app: app() })
    }
  }

  const decidedSubtitle = () =>
    p()?.isReply ? t(msg("{{app}} reply"), { app: app() }) : app()

  const sentRecipientLabel = () => emailRecipientReceiptLabel(p(), t)

  const sentByLabel = () => {
    const sender = p()?.sender?.trim()
    return sender ? t(msg("Sent from {{sender}}"), { sender }) : t(msg("Sent"))
  }

  const sentReceiptCopy = () => (
    <span
      class="inline-flex flex-wrap items-center gap-x-1"
      data-email-sent-receipt="true"
    >
      <span>{sentByLabel()}</span>
      <Show when={sentRecipientLabel()}>
        {(recipientLabel) => (
          <>
            <span>·</span>
            <span>{recipientLabel()}</span>
          </>
        )}
      </Show>
    </span>
  )

  const readOnlyReason = () => {
    const presentation = p()
    if (!presentation || props.state() !== "pending") return ""
    if (presentation.readOnly === "draft")
      return t(msg("This sends a saved {{app}} draft exactly as it is."), {
        app: app(),
      })
    if (html() && !htmlInPlace() && editable("body"))
      return t(
        msg(
          "This email has images or formatting that can't be edited here. It's shown simplified and sent exactly as drafted."
        )
      )
    return ""
  }

  const blockedText = () =>
    blocked() === "draft"
      ? t(
          msg(
            "Ditto couldn't load this Gmail draft, so it cannot be sent yet. Check that the draft still exists and try again."
          )
        )
      : blocked() === "sender"
        ? t(
            msg(
              "Ditto couldn't confirm which account this sends from, so it can't be sent yet. Check that {{app}} is still connected."
            ),
            { app: app() }
          )
        : t(
            msg(
              "Ditto couldn't confirm who this reply goes to, so it can't be sent yet."
            )
          )

  const problemText = () => {
    switch (problem()) {
      case "unresolved-recipient":
        return t(
          msg("Finish or remove the recipient you started typing, then send.")
        )
      case "no-recipient":
        return t(msg("Add someone to send this to."))
      case "no-to":
        return t(msg("{{app}} needs someone in To to send this."), {
          app: app(),
        })
      case "too-many":
        return t(msg("Too many recipients. Remove some to send."))
      case "invalid-subject":
        return t(msg("Shorten the subject to {{max}} characters or fewer."), {
          max: MAX_SUBJECT_CHARS,
        })
      case "empty":
        return t(msg("Add a subject or a message to send."))
      default:
        return ""
    }
  }

  const sendKeys = (event: KeyboardEvent) => {
    // An IME's confirming keystroke is never Send.
    if (isComposingKey(event)) return
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      if (editBeforeSend() && edited()) {
        saveDraft()
        return
      }
      send()
    }
  }

  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let editor!: HTMLDivElement
  // The rich body is owned by the browser while the person types; it is
  // written from the draft only when that changes from outside (a restore,
  // Undo, a refetch of another approval), never on each keystroke.
  let written: string | undefined
  const writeEditor = (value: string) => {
    if (!editor) return
    const safe = sanitizeEmailHtml(value)
    if (safe === written) return
    written = safe
    editor.innerHTML = safe
  }
  createEffect(
    () => [body(), bodyEditable() && html()] as const,
    ([value, live]) => {
      if (live) writeEditor(value)
    }
  )

  const row = (
    label: JSX.Element,
    content: JSX.Element,
    forId?: string
  ): JSX.Element => (
    <div class="grid grid-cols-[3.75rem_1fr] items-start gap-x-3 gap-y-1 py-1.5">
      <Show
        when={forId}
        fallback={
          <span class="pt-2 text-xs text-muted-foreground sm:pt-1.5">
            {label}
          </span>
        }
      >
        <label for={forId} class="pt-2 text-xs text-muted-foreground sm:pt-1.5">
          {label}
        </label>
      </Show>
      <div class="min-w-0">{content}</div>
    </div>
  )

  const addressList = (values: readonly string[]) => (
    <p class="break-words pt-1.5 text-sm [overflow-wrap:anywhere]">
      {values.join(", ")}
    </p>
  )

  const recipients = (
    field: "to" | "cc" | "bcc",
    label: string,
    values: () => readonly string[]
  ) => (
    <Show when={editable(field)} fallback={addressList(values())}>
      <RecipientField
        id={ids[field]}
        label={label}
        values={values}
        onChange={(next) => setField(field, next)}
        pending={() => pendingOf(field)}
        setPending={(value) => setPending(field, value)}
        otherCount={() =>
          (["to", "cc", "bcc"] as const)
            .filter((other) => other !== field)
            .reduce((sum, other) => sum + resolved().lists[other].length, 0)
        }
        search={props.search}
        invalid={() =>
          resolved().unresolved.includes(field) ||
          (field === "to" &&
            (problem() === "no-recipient" || problem() === "no-to"))
        }
      />
    </Show>
  )

  const draftDetails = () => (
    <Show when={p()?.draftId}>
      {(draftId) => (
        <details
          class="mt-3 rounded-md border border-border/60 bg-muted/20 px-3 py-2 text-xs text-muted-foreground"
          data-email-draft-details
        >
          <summary class="cursor-pointer select-none font-medium text-foreground">
            <T>Details</T>
          </summary>
          <dl class="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
            <dt class="text-muted-foreground">
              <T>Draft ID</T>
            </dt>
            <dd class="break-all font-mono text-foreground" data-email-draft-id>
              {draftId()}
            </dd>
          </dl>
        </details>
      )}
    </Show>
  )

  const decidedView = () => (
    <DecidedApprovalShell
      expanded={collapse.expanded}
      onToggle={collapse.toggle}
      dataToolApproval={props.approvalId}
      dataToolApprovalKind="email"
      dataEmailProvider={p()?.provider}
      dataEmailOutcome={props.state()}
      titleDataAttr
      statusRef={props.setStatusRef}
      footer={props.footer}
      icon={
        <span class="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
          <Mail size={15} aria-hidden="true" />
        </span>
      }
      title={heading()}
      subtitle={decidedSubtitle()}
      outcome={
        <Show
          when={props.state() === "applied" && props.outcome() === "sent"}
          fallback={
            <>
              <Show
                when={props.state() === "applied"}
                fallback={
                  <X size={13} class="mt-0.5 shrink-0" aria-hidden="true" />
                }
              >
                <Info size={13} class="mt-0.5 shrink-0" aria-hidden="true" />
              </Show>
              {props.state() === "applied"
                ? t(
                    msg(
                      "{{app}} accepted this email. Check Sent Items to confirm it went out."
                    ),
                    { app: app() }
                  )
                : t(msg("Not sent. Nothing went to {{app}}."), {
                    app: app(),
                  })}
            </>
          }
        >
          <Check size={13} class="mt-0.5 shrink-0" aria-hidden="true" />
          {sentReceiptCopy()}
        </Show>
      }
    >
      <Show when={p()}>
        <div class="divide-y divide-border/60">
          {row(
            <T>From</T>,
            <div class="pt-1.5 text-sm" data-email-sender>
              <p
                class={cn(
                  "break-words [overflow-wrap:anywhere]",
                  !p()?.sender && "text-muted-foreground"
                )}
              >
                {p()?.from?.trim() || p()?.mailbox?.trim() || senderLabel()}
              </p>
              <Show
                when={
                  (p()?.from?.trim() || p()?.mailbox?.trim()) &&
                  p()?.sender?.trim()
                }
              >
                <p class="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                  {p()?.mailbox?.trim() && !p()?.from?.trim()
                    ? t(msg("Mailbox, through {{account}}"), {
                        account: p()?.sender ?? "",
                      })
                    : t(msg("Sent as this address, through {{account}}"), {
                        account: p()?.sender ?? "",
                      })}
                </p>
              </Show>
            </div>
          )}
          {row(
            <T>To</T>,
            <Show
              when={!p()?.toFixed}
              fallback={
                <div class="pt-1.5 text-sm" data-email-reply-to>
                  <Show
                    when={(p()?.to?.length ?? 0) > 0}
                    fallback={
                      <p class="text-muted-foreground">
                        <T>Not confirmed</T>
                      </p>
                    }
                  >
                    <p class="break-words [overflow-wrap:anywhere]">
                      {(p()?.to ?? []).join(", ")}
                    </p>
                  </Show>
                </div>
              }
            >
              {addressList(to())}
            </Show>
          )}
          <Show when={cc().length > 0}>
            {row(<T>Cc</T>, addressList(cc()))}
          </Show>
          <Show when={bcc().length > 0}>
            {row(<T>Bcc</T>, addressList(bcc()))}
          </Show>
          <Show when={p()?.hasSubject}>
            {row(
              <T>Subject</T>,
              <p class="break-words pt-1.5 text-sm [overflow-wrap:anywhere]">
                {subject()}
              </p>
            )}
          </Show>
        </div>

        <div class="mt-3">
          <Show
            when={html()}
            fallback={
              <p
                class="max-h-[60vh] overflow-y-auto whitespace-pre-wrap break-words rounded-md bg-muted/40 px-3 py-2 text-[15px] leading-relaxed"
                data-email-body
              >
                {body()}
              </p>
            }
          >
            <div
              class={cn(
                "email-body relative isolate max-h-[60vh] overflow-y-auto break-words rounded-md bg-muted/40 px-3 py-2 text-[15px] leading-relaxed [contain:paint] [&_a]:pointer-events-none",
                EMAIL_PROSE
              )}
              data-email-body
              innerHTML={sanitizeEmailHtml(body())}
            />
          </Show>
        </div>

        <Show when={p()?.isReply || p()?.attachments}>
          <ul class="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <Show when={p()?.isReply}>
              <li class="flex items-center gap-1">
                <CornerUpLeft size={12} aria-hidden="true" />
                <T>Reply in the same conversation</T>
              </li>
            </Show>
            <Show when={p()?.attachments}>
              {(count) => (
                <li class="flex items-center gap-1">
                  <Paperclip size={12} aria-hidden="true" />
                  {count() === 1
                    ? t(msg("1 file attached"))
                    : t(msg("{{count}} files attached"), { count: count() })}
                </li>
              )}
            </Show>
          </ul>
        </Show>
        <SendAttachments
          approvalId={props.approvalId}
          presentation={p()}
          artifacts={props.artifacts}
        />
        {draftDetails()}
      </Show>
    </DecidedApprovalShell>
  )

  return review(() => (
    <Show when={!collapse.collapsible()} fallback={decidedView()}>
      <div
        class="my-2 rounded-lg border border-border bg-card p-4"
        data-tool-approval={props.approvalId}
        data-tool-approval-kind="email"
        data-email-provider={resolvedProvider()}
        onKeyDown={sendKeys}
      >
        <div class="flex items-center gap-3">
          <span class="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <Mail size={16} aria-hidden="true" />
          </span>
          <div class="min-w-0 flex-1">
            <h3
              class="font-medium leading-tight [overflow-wrap:anywhere]"
              data-tool-approval-title
            >
              {heading()}
            </h3>
            <p
              class="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground"
              data-email-status
            >
              <Show when={busy()}>
                <Loader2 size={12} class="animate-spin" aria-hidden="true" />
              </Show>
              {statusLine()}
            </p>
          </div>
        </div>

        <Show
          when={p()}
          fallback={
            <p class="mt-3 text-sm text-muted-foreground">
              <Show
                when={props.state() === "loading"}
                fallback={<T>Couldn't load this draft.</T>}
              >
                <T>Loading the draft…</T>
              </Show>
            </p>
          }
        >
          <div class="mt-2 divide-y divide-border/60">
            {row(
              <T>From</T>,
              <div class="pt-1.5 text-sm" data-email-sender>
                <p
                  class={cn(
                    "break-words [overflow-wrap:anywhere]",
                    !p()?.sender && "text-muted-foreground"
                  )}
                >
                  {p()?.from?.trim() || p()?.mailbox?.trim() || senderLabel()}
                </p>
                {/* The address the email says it is from, when the call
                  names one, and the account it goes through. */}
                <Show
                  when={
                    (p()?.from?.trim() || p()?.mailbox?.trim()) &&
                    p()?.sender?.trim()
                  }
                >
                  <p class="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                    {p()?.mailbox?.trim() && !p()?.from?.trim()
                      ? t(msg("Mailbox, through {{account}}"), {
                          account: p()?.sender ?? "",
                        })
                      : t(msg("Sent as this address, through {{account}}"), {
                          account: p()?.sender ?? "",
                        })}
                  </p>
                </Show>
              </div>
            )}
            <Show when={!p()?.draftFetchFailed}>
              {row(
                <T>To</T>,
                <Show
                  when={!p()?.toFixed}
                  fallback={
                    <div class="pt-1.5 text-sm" data-email-reply-to>
                      <Show
                        when={(p()?.to?.length ?? 0) > 0}
                        fallback={
                          <p class="text-muted-foreground">
                            <T>Not confirmed</T>
                          </p>
                        }
                      >
                        <p class="break-words [overflow-wrap:anywhere]">
                          {(p()?.to ?? []).join(", ")}
                        </p>
                      </Show>
                      <p class="text-xs text-muted-foreground">
                        <T>Replies go to the original message's sender.</T>
                      </p>
                    </div>
                  }
                >
                  {recipients("to", t(msg("To")), to)}
                </Show>,
                undefined
              )}
              <Show when={editable("cc") || cc().length > 0}>
                {row(<T>Cc</T>, recipients("cc", t(msg("Cc")), cc), undefined)}
              </Show>
              <Show when={editable("bcc") || bcc().length > 0}>
                {row(
                  <T>Bcc</T>,
                  recipients("bcc", t(msg("Bcc")), bcc),
                  undefined
                )}
              </Show>
              <Show when={p()?.hasSubject}>
                {row(
                  <T>Subject</T>,
                  <Show
                    when={editable("subject")}
                    fallback={
                      <p class="break-words pt-1.5 text-sm [overflow-wrap:anywhere]">
                        {subject()}
                      </p>
                    }
                  >
                    <input
                      id={ids.subject}
                      type="text"
                      value={subject()}
                      maxlength={MAX_SUBJECT_CHARS * 2}
                      onInput={(event) =>
                        setField("subject", event.currentTarget.value)
                      }
                      aria-invalid={
                        problem() === "invalid-subject" ? "true" : undefined
                      }
                      class="h-11 w-full rounded-md border border-border bg-muted/40 px-3 text-base text-foreground sm:h-9 sm:text-sm caret-foreground transition-colors hover:border-ring/50 touch:focus-visible:border-ring focus-visible:bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30 sm:h-9"
                      data-email-subject
                    />
                  </Show>,
                  editable("subject") ? ids.subject : undefined
                )}
              </Show>
            </Show>
          </div>

          <Show when={!p()?.draftFetchFailed}>
            <div class="mt-3">
              <Show
                when={bodyEditable()}
                fallback={
                  <Show
                    when={html()}
                    fallback={
                      <p
                        class="max-h-[60vh] overflow-y-auto whitespace-pre-wrap break-words rounded-md bg-muted/40 px-3 py-2 text-[15px] leading-relaxed"
                        data-email-body
                      >
                        {body()}
                      </p>
                    }
                  >
                    <div
                      class={cn(
                        "email-body relative isolate max-h-[60vh] overflow-y-auto break-words rounded-md bg-muted/40 px-3 py-2 text-[15px] leading-relaxed [contain:paint] [&_a]:pointer-events-none",
                        EMAIL_PROSE
                      )}
                      data-email-body
                      innerHTML={sanitizeEmailHtml(body())}
                    />
                  </Show>
                }
              >
                <label for={ids.body} class="sr-only">
                  <T>Email message</T>
                </label>
                <Show
                  when={html()}
                  fallback={
                    <textarea
                      id={ids.body}
                      rows={4}
                      value={body()}
                      onInput={(event) =>
                        setField("body", event.currentTarget.value)
                      }
                      aria-describedby={ids.hint}
                      aria-invalid={problem() === "empty" ? "true" : undefined}
                      spellcheck
                      class="block field-sizing-content max-h-[60vh] min-h-24 w-full resize-none overflow-y-auto whitespace-pre-wrap [overflow-wrap:anywhere] rounded-md border border-border bg-muted/40 px-3 py-2 text-base leading-relaxed text-foreground sm:text-[15px] caret-foreground transition-colors hover:border-ring/50 touch:focus-visible:border-ring focus-visible:bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
                      data-email-body
                    />
                  }
                >
                  <div
                    ref={(el: HTMLDivElement) => {
                      // Ref callbacks are unowned: capture the element here
                      // and fill it once the render has committed.
                      editor = el
                      written = undefined
                      queueMicrotask(() => {
                        if (editor === el) writeEditor(body())
                      })
                    }}
                    id={ids.body}
                    role="textbox"
                    aria-multiline="true"
                    aria-label={t(msg("Email message"))}
                    aria-describedby={ids.hint}
                    aria-invalid={problem() === "empty" ? "true" : undefined}
                    contenteditable="true"
                    spellcheck
                    class={cn(
                      "email-body relative isolate block max-h-[60vh] [contain:paint] min-h-24 w-full overflow-y-auto break-words rounded-md border border-border bg-muted/40 px-3 py-2 text-base leading-relaxed text-foreground sm:text-[15px] caret-foreground transition-colors hover:border-ring/50 focus-visible:border-ring focus-visible:bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30",
                      EMAIL_PROSE
                    )}
                    onInput={(event) => {
                      const value = sanitizeEmailHtml(
                        event.currentTarget.innerHTML
                      )
                      written = value
                      setField("body", value)
                    }}
                    // Pasted content arrives as text: pasted markup could carry
                    // anything, and the email's own formatting stays as it is.
                    onPaste={(event) => {
                      event.preventDefault()
                      const text =
                        event.clipboardData?.getData("text/plain") ?? ""
                      if (!text) return
                      if (!document.execCommand?.("insertText", false, text)) {
                        const selection = window.getSelection()
                        const range = selection?.rangeCount
                          ? selection.getRangeAt(0)
                          : undefined
                        if (!range) return
                        range.deleteContents()
                        range.insertNode(document.createTextNode(text))
                        range.collapse(false)
                        event.currentTarget.dispatchEvent(
                          new InputEvent("input", { bubbles: true })
                        )
                      }
                    }}
                    onDrop={(event) => event.preventDefault()}
                    data-email-body
                    data-email-body-format="html"
                  />
                </Show>
              </Show>
            </div>
          </Show>

          <Show when={p()?.isReply || p()?.attachments}>
            <ul class="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <Show when={p()?.isReply}>
                <li class="flex items-center gap-1">
                  <CornerUpLeft size={12} aria-hidden="true" />
                  <T>Reply in the same conversation</T>
                </li>
              </Show>
              <Show when={p()?.attachments}>
                {(count) => (
                  <li class="flex items-center gap-1">
                    <Paperclip size={12} aria-hidden="true" />
                    {count() === 1
                      ? t(msg("1 file attached"))
                      : t(msg("{{count}} files attached"), { count: count() })}
                  </li>
                )}
              </Show>
            </ul>
          </Show>
          <SendAttachments
            approvalId={props.approvalId}
            presentation={p()}
            artifacts={props.artifacts}
          />

          <div
            id={ids.hint}
            class="mt-2 flex min-h-5 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground"
          >
            <Show
              when={readOnlyReason()}
              fallback={
                <Show when={anyEditable()}>
                  <Show
                    when={problemText()}
                    fallback={
                      <Show
                        when={edited()}
                        fallback={
                          <>
                            <span class="pointer-coarse:hidden">
                              <T>Click any part to change it.</T>
                            </span>
                            <span class="hidden pointer-coarse:inline">
                              <T>Tap any part to change it.</T>
                            </span>
                          </>
                        }
                      >
                        <span class="inline-flex items-center gap-1">
                          <Show
                            when={editBeforeSend()}
                            fallback={<T>Edited</T>}
                          >
                            <T>
                              Save your changes to the draft before sending.
                            </T>
                          </Show>
                          <span aria-hidden="true">·</span>
                          <button
                            type="button"
                            disabled={busy()}
                            class="inline-flex min-h-11 items-center rounded-sm underline underline-offset-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 sm:min-h-6"
                            onClick={() => {
                              if (!busy()) writeDraft({})
                            }}
                          >
                            <T>Undo changes</T>
                          </button>
                        </span>
                      </Show>
                    }
                  >
                    <span class="text-destructive">{problemText()}</span>
                  </Show>
                </Show>
              }
            >
              {/* What blocks Send comes first; the read-only note stays. */}
              <Show when={problemText()}>
                <span class="text-destructive">{problemText()}</span>
              </Show>
              <span class="flex items-start gap-1">
                <Info size={12} class="mt-0.5 shrink-0" aria-hidden="true" />
                {readOnlyReason()}
              </span>
            </Show>
          </div>
          {draftDetails()}
        </Show>

        <Show
          when={
            props.draftSavedMessage?.() &&
            !edited() &&
            props.state() === "pending"
          }
        >
          <p
            class="mt-2 text-xs text-muted-foreground"
            data-email-draft-saved
            role="status"
          >
            {props.draftSavedMessage?.()}
          </p>
        </Show>

        <Show when={p()?.signature && props.state() === "pending"}>
          <p class="mt-2 text-xs text-muted-foreground" data-email-signature>
            <T>Gmail may add your saved signature when this is sent.</T>
          </p>
        </Show>

        <Show when={blocked() && props.state() === "pending"}>
          <div
            class="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-muted-foreground"
            data-email-blocked={blocked()}
          >
            <p class="min-w-0 flex-1">{blockedText()}</p>
            <Button
              size="sm"
              variant="outline"
              class="min-h-11 sm:min-h-9"
              onClick={() => props.onReload()}
            >
              <T>Check again</T>
            </Button>
          </div>
        </Show>

        <Show when={props.decisionError() && props.state() === "pending"}>
          <p class="mt-2 text-xs text-destructive" role="alert">
            {props.decisionError()}
          </p>
        </Show>

        <div class="mt-3 flex flex-wrap items-center gap-2" aria-live="polite">
          <Show
            when={
              props.state() === "pending" ||
              props.state() === "loading" ||
              busy()
            }
          >
            <Show
              when={
                editBeforeSend() &&
                edited() &&
                blocked() !== "draft" &&
                props.state() === "pending"
              }
            >
              <Button
                size="sm"
                variant="secondary"
                class="min-h-11 sm:min-h-9"
                onClick={saveDraft}
                disabled={!canSaveDraft()}
                data-email-save-draft
              >
                <Show when={props.savingDraft?.()} fallback={<T>Save draft</T>}>
                  <Loader2 size={14} class="animate-spin" aria-hidden="true" />{" "}
                  <T>Saving draft…</T>
                </Show>
              </Button>
            </Show>
            <Show when={blocked() !== "draft"}>
              <Button
                size="sm"
                class="min-h-11 sm:min-h-9"
                data-send-decision
                onClick={send}
                disabled={!canSend()}
                data-email-send
              >
                <Show
                  when={props.state() === "approving"}
                  fallback={<T>Send</T>}
                >
                  <Loader2 size={14} class="animate-spin" aria-hidden="true" />{" "}
                  <T>Sending…</T>
                </Show>
              </Button>
            </Show>
            <Button
              size="sm"
              variant="ghost"
              class="min-h-11 sm:min-h-9"
              data-send-decision
              onClick={() => props.onDiscard()}
              disabled={props.state() !== "pending" || !!props.savingDraft?.()}
            >
              <Show
                when={props.state() === "rejecting"}
                fallback={<T>Don't send</T>}
              >
                <Loader2 size={14} class="animate-spin" aria-hidden="true" />
                <span class="sr-only">
                  <T>Discarding…</T>
                </span>
              </Show>
            </Button>
          </Show>

          <Show when={props.state() === "load-error"}>
            <Button
              size="sm"
              variant="outline"
              class="min-h-11 sm:min-h-9"
              onClick={() => props.onReload()}
            >
              <T>Try again</T>
            </Button>
          </Show>

          <Show when={props.state() === "unavailable"}>
            <span class="text-sm text-muted-foreground">
              <T>Only the account owner can send this email.</T>
            </span>
          </Show>

          <Show when={decided()}>
            <span
              ref={(el: HTMLElement) => props.setStatusRef(el)}
              tabindex="-1"
              class="flex items-start gap-1.5 rounded-sm text-sm text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              data-email-outcome={props.state()}
            >
              <Show
                when={props.state() === "applied" && props.outcome() === "sent"}
                fallback={
                  <>
                    <Show
                      when={props.state() === "applied"}
                      fallback={
                        <X
                          size={14}
                          class="mt-0.5 shrink-0"
                          aria-hidden="true"
                        />
                      }
                    >
                      <Info
                        size={14}
                        class="mt-0.5 shrink-0"
                        aria-hidden="true"
                      />
                    </Show>
                    {props.state() === "applied"
                      ? props.outcome() === "accepted"
                        ? t(
                            msg(
                              "{{app}} accepted this email. Check Sent Items to confirm it went out."
                            ),
                            { app: app() }
                          )
                        : t(
                            msg(
                              "{{app}} didn't confirm this email was sent. Check your Sent folder before sending it again."
                            ),
                            { app: app() }
                          )
                      : props.state() === "rejected"
                        ? t(msg("Not sent. Nothing went to {{app}}."), {
                            app: app(),
                          })
                        : props.state() === "expired"
                          ? t(msg("This draft expired. Nothing was sent."))
                          : props.closedNotRun?.()
                            ? t(msg("Closed. Nothing was run."))
                            : t(
                                msg(
                                  "Ditto couldn't confirm this email was sent. Check your Sent folder before sending it again."
                                )
                              )}
                  </>
                }
              >
                <Check size={14} class="mt-0.5 shrink-0" aria-hidden="true" />
                {sentReceiptCopy()}
              </Show>
            </span>
          </Show>
        </div>
        {props.footer}
      </div>
    </Show>
  ))
}
