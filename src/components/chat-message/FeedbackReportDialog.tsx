import {
  FileText,
  Image as ImageIcon,
  Loader2,
  Mic,
  Paperclip,
  Send,
} from "lucide-solid"
import { Component, createMemo, createSignal, For, Show } from "solid-js"
import {
  FEEDBACK_CATEGORY_LABELS,
  FEEDBACK_ENGINEERING_LABELS,
  FEEDBACK_STATUS_LABELS,
  type FeedbackAttachment,
  type FeedbackReport,
  isFeedbackOpen,
  ticketLabel,
} from "@/api/feedbackReports"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import {
  useAddFeedbackAttachment,
  useFeedbackMessages,
  useSendFeedbackFollowUp,
  useSetFeedbackAttachmentIncluded,
} from "@/hooks/useFeedbackReports"
import { type MediaMetadata } from "@/hooks/useImageViewer"
import { useImageViewerHandler } from "@/hooks/useImageViewerHandler"
import { msg, T, useT, Var } from "@/i18n"
import { formatDateTime } from "@/lib/time"
import { cn } from "@/lib/utils"

/**
 * The full view of one feedback report: every field, the attachments with
 * their include toggles (drafts), the thread with the Ditto team and the
 * follow-up composer (submitted, open reports). Used by the in-chat card's
 * "Review" action and by Settings ▸ Feedback.
 */

export function statusBadgeVariant(
  status: string
): "default" | "secondary" | "success" | "warning" | "outline" {
  switch (status) {
    case "draft":
      return "outline"
    case "resolved":
      return "success"
    case "in_progress":
    case "planned":
      return "warning"
    case "closed":
      return "secondary"
    default:
      return "default"
  }
}

export const FeedbackStatusBadge: Component<{ status: string }> = (props) => {
  const t = useT()
  return (
    <Badge variant={statusBadgeVariant(props.status)}>
      {t(FEEDBACK_STATUS_LABELS[props.status] ?? props.status)}
    </Badge>
  )
}

export const FeedbackEngineeringBadge: Component<{
  state?: string | null
}> = (props) => {
  const t = useT()
  return (
    <Show when={props.state && props.state !== "untracked"}>
      <Badge variant={props.state === "shipped" ? "success" : "outline"}>
        {t(FEEDBACK_ENGINEERING_LABELS[props.state!] ?? props.state!)}
      </Badge>
    </Show>
  )
}

function attachmentIcon(kind: string) {
  switch (kind) {
    case "image":
      return ImageIcon
    case "audio":
      return Mic
    default:
      return FileText
  }
}

function attachmentMediaType(
  att: FeedbackAttachment
): NonNullable<MediaMetadata["type"]> {
  const contentType = att.contentType?.toLowerCase() ?? ""
  const filename = att.filename.toLowerCase()
  if (att.kind === "image" || contentType.startsWith("image/")) return "image"
  if (contentType === "application/pdf" || filename.endsWith(".pdf"))
    return "pdf"
  if (contentType.startsWith("audio/")) return "audio"
  if (contentType.startsWith("video/")) return "video"
  if (
    contentType === "text/markdown" ||
    contentType === "text/x-markdown" ||
    /\.(md|markdown|mdown)$/.test(filename)
  )
    return "markdown"
  if (contentType === "text/csv" || filename.endsWith(".csv")) return "csv"
  return "file"
}

/**
 * The attachment list with the user's include toggles. `editable` is true
 * while the report is a draft: the user decides per file what the team gets.
 */
export const FeedbackAttachmentList: Component<{
  report: FeedbackReport
  editable: boolean
  compact?: boolean
  onPreview?: () => void
}> = (props) => {
  const t = useT()
  const toggle = useSetFeedbackAttachmentIncluded()
  const { handleImageClick } = useImageViewerHandler()
  return (
    <ul class="space-y-1.5">
      <For each={props.report.attachments}>
        {(att: FeedbackAttachment) => {
          const Icon = attachmentIcon(att.kind)
          return (
            <li
              class={cn(
                "flex items-center gap-2 rounded-md border border-border px-2 py-1.5 text-sm",
                !att.included && "opacity-60"
              )}
            >
              <Show
                when={att.url}
                fallback={
                  <>
                    <Icon size={14} class="shrink-0 text-muted-foreground" />
                    <span class="min-w-0 flex-1 truncate">
                      {att.filename || t(msg("Attachment"))}
                    </span>
                  </>
                }
              >
                <button
                  type="button"
                  class="flex min-w-0 flex-1 items-center gap-2 text-left underline-offset-2 hover:underline"
                  onClick={() => {
                    // The report dialog sits above the app's media viewer.
                    // Close it before opening the shared viewer.
                    props.onPreview?.()
                    handleImageClick(att.url!, {
                      type: attachmentMediaType(att),
                      filename: att.filename || t(msg("Attachment")),
                      contentType: att.contentType,
                    })
                  }}
                >
                  <Show
                    when={att.kind === "image"}
                    fallback={
                      <Icon size={14} class="shrink-0 text-muted-foreground" />
                    }
                  >
                    <img
                      src={att.url}
                      alt=""
                      loading="lazy"
                      class="h-12 w-12 shrink-0 rounded object-cover"
                    />
                  </Show>
                  <span class="min-w-0 truncate">
                    {att.filename || t(msg("Attachment"))}
                  </span>
                </button>
              </Show>
              <Show when={att.addedBy === "user"}>
                <span class="text-xs text-muted-foreground">
                  <T>added by you</T>
                </span>
              </Show>
              <Show
                when={props.editable}
                fallback={
                  <Show when={!att.included}>
                    <span class="text-xs text-muted-foreground">
                      <T>not shared</T>
                    </span>
                  </Show>
                }
              >
                <Switch
                  checked={att.included}
                  disabled={toggle.isPending}
                  aria-label={t(msg("Include this attachment"))}
                  onChange={(included) =>
                    toggle.mutate({
                      reportId: props.report.id,
                      attachmentId: att.id,
                      included,
                    })
                  }
                />
              </Show>
            </li>
          )
        }}
      </For>
    </ul>
  )
}

const FeedbackThread: Component<{ report: FeedbackReport }> = (props) => {
  const t = useT()
  const messages = useFeedbackMessages(() => props.report.id)
  const sendFollowUp = useSendFeedbackFollowUp()
  const addFile = useAddFeedbackAttachment()
  const [body, setBody] = createSignal("")
  let fileInput: HTMLInputElement | undefined
  const canReply = () => isFeedbackOpen(props.report.status)
  const thread = () => (messages.isSuccess ? messages.data : [])
  const submit = async () => {
    const text = body().trim()
    if (!text) return
    await sendFollowUp.mutateAsync({ reportId: props.report.id, body: text })
    setBody("")
  }
  return (
    <div class="space-y-3">
      <h4 class="text-sm font-medium">
        <T>Conversation with the Ditto team</T>
      </h4>
      <Show
        when={thread().length > 0}
        fallback={
          <p class="text-sm text-muted-foreground">
            <T>No messages yet. You'll see replies from the team here.</T>
          </p>
        }
      >
        <ul class="space-y-2">
          <For each={thread()}>
            {(m) => {
              const mine = () =>
                m.authorType === "human" && m.authorId === props.report.userId
              return (
                <li
                  class={cn(
                    "rounded-lg px-3 py-2 text-sm",
                    mine()
                      ? "ml-6 bg-primary/10"
                      : "mr-6 border border-border bg-card"
                  )}
                >
                  <div class="mb-1 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span>{mine() ? t(msg("You")) : t(msg("Ditto team"))}</span>
                    <span>{formatDateTime(m.createdAt)}</span>
                  </div>
                  <p class="whitespace-pre-wrap">{m.body}</p>
                </li>
              )
            }}
          </For>
        </ul>
      </Show>
      <Show when={canReply()}>
        <div class="space-y-2">
          <Textarea
            value={body()}
            onInput={(e) => setBody(e.currentTarget.value)}
            placeholder={t(msg("Add more detail or ask for an update…"))}
            rows={3}
            aria-label={t(msg("Follow-up message"))}
          />
          <div class="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              onClick={submit}
              disabled={!body().trim() || sendFollowUp.isPending}
            >
              <Show
                when={sendFollowUp.isPending}
                fallback={
                  <>
                    <Send size={14} /> <T>Send follow-up</T>
                  </>
                }
              >
                <Loader2 size={14} class="animate-spin" /> <T>Sending…</T>
              </Show>
            </Button>
            <input
              ref={(el) => {
                fileInput = el
              }}
              type="file"
              class="hidden"
              onChange={(e) => {
                const file = e.currentTarget.files?.[0]
                if (file) addFile.mutate({ reportId: props.report.id, file })
                e.currentTarget.value = ""
              }}
            />
            <Button
              size="sm"
              variant="outline"
              disabled={addFile.isPending}
              onClick={() => fileInput?.click()}
            >
              <Paperclip size={14} />{" "}
              {addFile.isPending ? <T>Uploading…</T> : <T>Attach a file</T>}
            </Button>
          </div>
        </div>
      </Show>
    </div>
  )
}

/** The read-only field grid shared by the dialog and the settings detail. */
export const FeedbackReportFields: Component<{ report: FeedbackReport }> = (
  props
) => {
  const t = useT()
  const fields = createMemo(() => {
    const r = props.report
    const out: { label: string; value: string }[] = []
    if (r.expectedBehavior)
      out.push({ label: t(msg("Expected")), value: r.expectedBehavior })
    if (r.actualBehavior)
      out.push({ label: t(msg("Actual")), value: r.actualBehavior })
    if (r.impact) out.push({ label: t(msg("Impact")), value: r.impact })
    return out
  })
  return (
    <div class="space-y-3 text-sm">
      <p class="whitespace-pre-wrap">{props.report.summary}</p>
      <Show when={props.report.userMessageQuote}>
        <blockquote class="border-l-2 border-border pl-2 italic text-muted-foreground">
          {props.report.userMessageQuote}
        </blockquote>
      </Show>
      <Show when={fields().length > 0}>
        <dl class="space-y-1">
          <For each={fields()}>
            {(f) => (
              <div class="flex gap-1.5">
                <dt class="shrink-0 text-muted-foreground">{f.label}:</dt>
                <dd class="min-w-0 whitespace-pre-wrap">{f.value}</dd>
              </div>
            )}
          </For>
        </dl>
      </Show>
      <Show when={props.report.reproductionSteps.length > 0}>
        <div>
          <p class="mb-1 text-muted-foreground">
            <T>Steps to reproduce</T>
          </p>
          <ol class="list-inside list-decimal space-y-0.5">
            <For each={props.report.reproductionSteps}>
              {(step) => <li>{step}</li>}
            </For>
          </ol>
        </div>
      </Show>
    </div>
  )
}

export const FeedbackReportDialog: Component<{
  report: FeedbackReport | undefined
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Draft cards pass their Send/Dismiss so the modal is a complete surface. */
  actions?: () => import("solid-js").JSX.Element
}> = (props) => {
  const t = useT()
  const isDraft = () => props.report?.status === "draft"
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent class="max-h-[92dvh] w-[calc(100%-1rem)] overflow-y-auto sm:max-w-2xl">
        <Show when={props.report}>
          {(report) => (
            <>
              <DialogHeader class="text-left">
                <div class="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <Show when={ticketLabel(report())}>
                    <span class="font-mono">{ticketLabel(report())}</span>
                  </Show>
                  <span>
                    {t(
                      FEEDBACK_CATEGORY_LABELS[report().category] ??
                        FEEDBACK_CATEGORY_LABELS.other
                    )}
                  </span>
                  <FeedbackStatusBadge status={report().status} />
                  <FeedbackEngineeringBadge
                    state={report().engineering?.state}
                  />
                </div>
                <DialogTitle class="pr-8">{report().title}</DialogTitle>
                <DialogDescription>
                  <Show
                    when={isDraft()}
                    fallback={
                      <T>
                        Sent{" "}
                        <Var>
                          {formatDateTime(
                            report().submittedAt ?? report().createdAt
                          )}
                        </Var>
                      </T>
                    }
                  >
                    <T>
                      Draft — nothing has been sent to the Ditto team yet. Ask
                      Ditto to change anything, or send it as is.
                    </T>
                  </Show>
                </DialogDescription>
              </DialogHeader>
              <FeedbackReportFields report={report()} />
              <Show when={report().attachments.length > 0}>
                <div>
                  <p class="mb-1.5 text-sm font-medium">
                    <Show when={isDraft()} fallback={<T>Attachments</T>}>
                      <T>
                        Attachments — switch off anything you don't want to
                        share
                      </T>
                    </Show>
                  </p>
                  <FeedbackAttachmentList
                    report={report()}
                    editable={isDraft()}
                    onPreview={() => props.onOpenChange(false)}
                  />
                </div>
              </Show>
              <Show when={!isDraft()}>
                <FeedbackThread report={report()} />
              </Show>
              <Show when={props.actions}>{(actions) => actions()()}</Show>
            </>
          )}
        </Show>
      </DialogContent>
    </Dialog>
  )
}
