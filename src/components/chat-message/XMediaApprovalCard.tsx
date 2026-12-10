import {
  AlertTriangle,
  Check,
  Film,
  Image as ImageIcon,
  Loader2,
  ShieldCheck,
  Subtitles,
  X,
} from "lucide-solid"
import { createMemo, For, Show } from "solid-js"
import type { Component } from "solid-js"
import { Button } from "@/components/ui/button"
import {
  formatMediaBytes,
  mediaTypeLabelForItem,
  normalizeSubtitleLanguageCode,
  validateXMediaAttachments,
  type XAccountTier,
  type XMediaAttachmentItem,
  type XTargetPost,
} from "@/lib/xMediaLimits"

export type XMediaCardStatus =
  | "pending"
  | "uploading"
  | "posted"
  | "discarded"
  | "failed"

export interface XMediaApprovalCardProps {
  /** Feature flag gate (ships OFF by default; requires x_local_auth + x_media_upload). */
  featureEnabled: boolean
  /** True when Ditto Desktop currently holds an active local x.com session. */
  localXConnected: boolean
  status: XMediaCardStatus
  targetPost: XTargetPost
  media: readonly XMediaAttachmentItem[]
  accountTier?: XAccountTier
  errorMessage?: string
  /** Called ONLY when the user explicitly clicks Approve & Upload. */
  onApprove: () => void
  onDiscard: () => void
}

function actionLabel(action: XTargetPost["action"]): string {
  switch (action) {
    case "reply":
      return "Reply on X"
    case "quote":
      return "Quote post on X"
    case "dm":
      return "Send X DM"
    default:
      return "Post on X"
  }
}

/**
 * Approval card for attaching media (images, animated GIFs, video, alt text,
 * and Ditto Video Studio SRT caption tracks) to an X post or DM.
 *
 * Security model:
 * - Never auto-uploads or auto-posts; requires an explicit Approve click.
 * - Shows every file's name, type, size, alt text, caption track, and exact
 *   target post before anything runs.
 * - Uploads execute strictly from the user's device via Ditto Desktop's local
 *   x.com session (`XLocalAuthManager`).
 */
export const XMediaApprovalCard: Component<XMediaApprovalCardProps> = (
  props
) => {
  const validation = createMemo(() =>
    validateXMediaAttachments(
      props.media,
      props.targetPost.action,
      props.accountTier ?? "default"
    )
  )

  const canApprove = createMemo(
    () =>
      props.featureEnabled &&
      props.localXConnected &&
      props.status === "pending" &&
      validation().valid
  )

  return (
    <section
      class="rounded-xl border border-border bg-card p-4 text-card-foreground shadow-sm"
      data-testid="x-media-approval-card"
    >
      <div class="flex items-start justify-between gap-3">
        <div>
          <p class="text-sm font-semibold" data-testid="x-media-action-label">
            {actionLabel(props.targetPost.action)}
          </p>
          <Show when={props.targetPost.accountHandle}>
            {(handle) => (
              <p
                class="text-xs text-muted-foreground"
                data-testid="x-media-account-handle"
              >
                Account: {handle()}
              </p>
            )}
          </Show>
          <Show
            when={
              props.targetPost.targetPostId || props.targetPost.targetHandle
            }
          >
            <p
              class="text-xs text-muted-foreground"
              data-testid="x-media-target-ref"
            >
              Target:{" "}
              {props.targetPost.targetHandle || props.targetPost.targetPostId}
            </p>
          </Show>
        </div>

        <span
          class="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-[11px] text-muted-foreground"
          data-testid="x-media-device-badge"
        >
          <ShieldCheck size={12} aria-hidden="true" />
          Uploads from this device
        </span>
      </div>

      <div
        class="mt-3 whitespace-pre-wrap break-words rounded-md bg-muted/40 px-3 py-2 text-sm"
        data-testid="x-media-target-post-text"
      >
        {props.targetPost.text || "(No post text)"}
      </div>

      <ul class="mt-3 space-y-2" data-testid="x-media-attachment-list">
        <For each={props.media}>
          {(item) => {
            const typeLabel = mediaTypeLabelForItem(item)
            const isVideo = typeLabel === "Video"
            const cap = item.captionTrack
            const capLang = cap
              ? normalizeSubtitleLanguageCode(cap.languageCode) ||
                cap.languageCode
              : null
            return (
              <li
                class="rounded-lg border border-border/70 bg-background/60 p-2.5 text-xs"
                data-testid="x-media-attachment-item"
              >
                <div class="flex items-center justify-between gap-2">
                  <div class="flex min-w-0 items-center gap-2">
                    <Show
                      when={isVideo}
                      fallback={
                        <ImageIcon
                          size={14}
                          class="shrink-0 text-muted-foreground"
                          aria-hidden="true"
                        />
                      }
                    >
                      <Film
                        size={14}
                        class="shrink-0 text-muted-foreground"
                        aria-hidden="true"
                      />
                    </Show>
                    <span
                      class="truncate font-medium"
                      data-testid="x-media-file-name"
                    >
                      {item.fileName}
                    </span>
                  </div>
                  <div class="flex shrink-0 items-center gap-2 text-muted-foreground">
                    <span data-testid="x-media-file-type">
                      {typeLabel} ({item.mimeType})
                    </span>
                    <span data-testid="x-media-file-size">
                      {formatMediaBytes(item.sizeBytes)}
                    </span>
                  </div>
                </div>

                <Show when={item.altText && item.altText.trim().length > 0}>
                  <p
                    class="mt-1.5 text-[11px] text-muted-foreground"
                    data-testid="x-media-alt-text"
                  >
                    Alt text: {item.altText}
                  </p>
                </Show>

                <Show when={cap}>
                  {(track) => (
                    <div
                      class="mt-1.5 flex flex-wrap items-center gap-2 rounded bg-muted/50 px-2 py-1 text-[11px] text-muted-foreground"
                      data-testid="x-media-caption-track"
                    >
                      <Subtitles size={12} aria-hidden="true" />
                      <span>Captions: {track().fileName}</span>
                      <span>{formatMediaBytes(track().sizeBytes)}</span>
                      <span>
                        {capLang}
                        {track().displayName ? ` · ${track().displayName}` : ""}
                      </span>
                      <Show when={track().origin === "video_studio"}>
                        <span class="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                          Ditto Video Studio
                        </span>
                      </Show>
                    </div>
                  )}
                </Show>
              </li>
            )
          }}
        </For>
      </ul>

      <Show when={!props.featureEnabled}>
        <p
          class="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground"
          data-testid="x-media-flag-off"
        >
          <AlertTriangle size={13} aria-hidden="true" />X media upload is
          disabled by feature flag.
        </p>
      </Show>

      <Show when={props.featureEnabled && !props.localXConnected}>
        <p
          class="mt-3 flex items-center gap-1.5 text-xs text-amber-600 dark:text-amber-400"
          data-testid="x-media-disconnected"
        >
          <AlertTriangle size={13} aria-hidden="true" />
          Connect your local X session on this device before uploading.
        </p>
      </Show>

      <Show when={validation().errors.length > 0}>
        <ul
          class="mt-3 space-y-1 text-xs text-destructive"
          data-testid="x-media-validation-errors"
        >
          <For each={validation().errors}>{(err) => <li>{err}</li>}</For>
        </ul>
      </Show>

      <Show when={props.errorMessage}>
        {(msg) => (
          <p
            class="mt-3 text-xs text-destructive"
            data-testid="x-media-error-message"
          >
            {msg()}
          </p>
        )}
      </Show>

      <Show when={props.status === "failed"}>
        <div class="mt-4 flex items-center gap-2">
          <p
            class="text-xs text-destructive"
            data-testid="x-media-failed-status"
          >
            Upload failed.
          </p>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => props.onDiscard()}
            data-testid="x-media-discard-button"
          >
            <X size={14} class="mr-1" aria-hidden="true" />
            Discard
          </Button>
        </div>
      </Show>

      <Show when={props.status === "pending" || props.status === "uploading"}>
        <div class="mt-4 flex items-center gap-2">
          <Button
            size="sm"
            disabled={!canApprove()}
            onClick={() => props.onApprove()}
            data-testid="x-media-approve-button"
          >
            <Show
              when={props.status === "uploading"}
              fallback={<Check size={14} class="mr-1" aria-hidden="true" />}
            >
              <Loader2 size={14} class="mr-1 animate-spin" aria-hidden="true" />
            </Show>
            {props.status === "uploading"
              ? "Uploading from device..."
              : "Approve & Upload"}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={props.status === "uploading"}
            onClick={() => props.onDiscard()}
            data-testid="x-media-discard-button"
          >
            <X size={14} class="mr-1" aria-hidden="true" />
            Discard
          </Button>
        </div>
      </Show>

      <Show when={props.status === "posted"}>
        <p
          class="mt-3 flex items-center gap-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400"
          data-testid="x-media-posted-status"
        >
          <Check size={13} aria-hidden="true" />
          Uploaded from this device and attached to X.
        </p>
      </Show>

      <Show when={props.status === "discarded"}>
        <p
          class="mt-3 text-xs text-muted-foreground"
          data-testid="x-media-discarded-status"
        >
          Discarded. Nothing was uploaded or posted to X.
        </p>
      </Show>
    </section>
  )
}
