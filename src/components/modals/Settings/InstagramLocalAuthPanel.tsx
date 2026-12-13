import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  Show,
} from "solid-js"
import {
  AlertTriangle,
  CalendarClock,
  Check,
  ExternalLink,
  Loader2,
  Lock,
  Send,
  Shield,
  Unlink,
  X,
} from "@/components/shell/AppIcons"
import {
  FLAG_INSTAGRAM_LOCAL_AUTH,
  FLAG_INSTAGRAM_WRITE_TOOLS,
} from "@/api/features"
import { useFeature } from "@/hooks/useFeatures"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { T, type TranslateFn, useT } from "@/i18n"
import { SiInstagram } from "@/lib/brand-icons"
import {
  describeInstagramCapabilities,
  describeInstagramStorageBackend,
  instagramLocalAuthClient,
  type InstagramLocalDisconnectOutcome,
  type InstagramLocalStatus,
  type InstagramWriteApprovalMode,
} from "@/lib/instagramLocalAuth"
import {
  defaultDesktopInstagramWriteAdapter,
  isSafeInstagramWebUrl,
} from "@/lib/instagramWriteClient"
import type { DesktopInstagramScheduledPost } from "@/types/desktop"

export interface InstagramLocalAuthPanelProps {
  readonly onStatusChange?: (status: InstagramLocalStatus | null) => void
  readonly onScheduledPostsChange?: (
    posts: readonly DesktopInstagramScheduledPost[]
  ) => void
}

function errorMessageForCode(code: string, t: TranslateFn): string {
  switch (code) {
    case "unavailable":
      return t(
        "Google Chrome or a Chromium-based browser is required to connect Instagram locally in Ditto Desktop."
      )
    case "cancelled":
      return t("Instagram sign-in was cancelled.")
    case "timeout":
      return t(
        "Instagram sign-in timed out. Finish signing in inside Ditto Desktop Chrome and try again."
      )
    case "requires_desktop":
      return t(
        "Connecting Instagram requires Ditto Desktop so your instagram.com session stays inside your local Chrome profile and never leaves your computer."
      )
    case "approval_required":
      return t("Instagram approval is required before this action can run.")
    case "user_presence_unavailable":
      return t(
        "Hardware-backed user presence (Touch ID) is not available on this computer."
      )
    case "user_presence_denied":
      return t("Confirmation was cancelled.")
    case "already_in_progress":
      return t(
        "An Instagram sign-in tab is already open in Ditto Desktop Chrome. Finish or cancel it first."
      )
    case "not_connected":
      return t(
        "Your local Instagram session is not connected. Connect Instagram and try again."
      )
    case "stopped":
      return t(
        "Ditto Desktop is shutting down, so local Instagram actions are stopped."
      )
    case "unauthorized":
      return t("Ditto Desktop refused this local Instagram action.")
    default:
      return t("Could not complete this Instagram action. Try again.")
  }
}

function formatScheduledTime(iso: string, timezone?: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  try {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
      ...(timezone ? { timeZone: timezone } : {}),
    }).format(date)
  } catch {
    return date.toLocaleString()
  }
}

export const InstagramLocalAuthPanel: Component<
  InstagramLocalAuthPanelProps
> = (props) => {
  const t = useT()
  const flagEnabled = useFeature(FLAG_INSTAGRAM_LOCAL_AUTH)
  const writeToolsEnabled = useFeature(FLAG_INSTAGRAM_WRITE_TOOLS)
  const schedulerEnabled = createMemo(
    () => flagEnabled() && writeToolsEnabled()
  )
  const writeAdapter = defaultDesktopInstagramWriteAdapter()

  const [status, setStatus] = createSignal<InstagramLocalStatus | null>(null)
  const [scheduledPosts, setScheduledPosts] = createSignal<
    DesktopInstagramScheduledPost[]
  >([])
  const [loading, setLoading] = createSignal(false)
  const [connecting, setConnecting] = createSignal(false)
  const [disconnecting, setDisconnecting] = createSignal(false)
  const [savingPolicy, setSavingPolicy] = createSignal(false)
  const [busyScheduleId, setBusyScheduleId] = createSignal<string | null>(null)
  const [errorMessage, setErrorMessage] = createSignal<string | null>(null)
  const [noticeMessage, setNoticeMessage] = createSignal<string | null>(null)

  const refreshScheduled = async () => {
    if (!writeAdapter.listScheduled) return
    try {
      const res = await writeAdapter.listScheduled()
      if (res.ok) {
        setScheduledPosts(res.posts)
        props.onScheduledPostsChange?.(res.posts)
      }
    } catch {
      // Best-effort.
    }
  }

  const refreshStatus = async (enabled: boolean) => {
    if (!enabled) {
      setStatus(null)
      props.onStatusChange?.(null)
      await refreshScheduled()
      return
    }
    setLoading(true)
    setErrorMessage(null)
    try {
      const res = await instagramLocalAuthClient.status()
      if (res.ok) {
        setStatus(res.value)
        props.onStatusChange?.(res.value)
      } else {
        setErrorMessage(errorMessageForCode(res.code, t))
      }
      await refreshScheduled()
    } catch {
      setErrorMessage(errorMessageForCode("failed", t))
    } finally {
      setLoading(false)
    }
  }

  createEffect(flagEnabled, (enabled) => {
    if (!enabled) {
      setStatus(null)
      setErrorMessage(null)
      setNoticeMessage(null)
      props.onStatusChange?.(null)
      void refreshScheduled()
    } else {
      void refreshStatus(true)
    }
    const unsub = writeAdapter.onScheduleChange?.((posts) => {
      setScheduledPosts(posts)
      props.onScheduledPostsChange?.(posts)
    })
    return () => {
      unsub?.()
    }
  })

  const capabilities = createMemo(() =>
    describeInstagramCapabilities(status()?.policy, t)
  )

  const [connectAttempt, setConnectAttempt] = createSignal(0)

  const handleConnect = async () => {
    const attempt = connectAttempt() + 1
    setConnectAttempt(attempt)
    setConnecting(true)
    setErrorMessage(null)
    setNoticeMessage(null)
    try {
      const res = await instagramLocalAuthClient.connect()
      if (attempt !== connectAttempt()) return
      if (res.ok) {
        setStatus(res.value)
        props.onStatusChange?.(res.value)
      } else {
        setErrorMessage(errorMessageForCode(res.code, t))
      }
    } catch {
      if (attempt === connectAttempt()) {
        setErrorMessage(errorMessageForCode("failed", t))
      }
    } finally {
      if (attempt === connectAttempt()) {
        setConnecting(false)
      }
    }
  }

  const handleCancel = async () => {
    setConnectAttempt((n) => n + 1)
    try {
      const res = await instagramLocalAuthClient.cancel()
      if (!res.ok) {
        setErrorMessage(errorMessageForCode(res.code, t))
      }
    } catch {
      setErrorMessage(errorMessageForCode("failed", t))
    } finally {
      setConnecting(false)
    }
  }

  const handleOpenSession = async () => {
    setErrorMessage(null)
    const res = await instagramLocalAuthClient.openSession()
    if (!res.ok) {
      setErrorMessage(errorMessageForCode(res.code, t))
    }
  }

  const handleDisconnect = async () => {
    setDisconnecting(true)
    setErrorMessage(null)
    setNoticeMessage(null)
    try {
      const res = await instagramLocalAuthClient.disconnect()
      if (res.ok) {
        const outcome: InstagramLocalDisconnectOutcome = res.value
        setNoticeMessage(
          outcome.clearedBrowserSession
            ? t(
                "Disconnected Instagram and cleared instagram.com session data from Ditto Desktop's local Chrome profile."
              )
            : t(
                "Disconnected Instagram on this computer and stopped local Instagram actions."
              )
        )
        await refreshStatus(true)
      } else {
        setErrorMessage(errorMessageForCode(res.code, t))
      }
    } catch {
      setErrorMessage(errorMessageForCode("failed", t))
    } finally {
      setDisconnecting(false)
    }
  }

  const handleUpdatePolicy = async (patch: {
    requireUserPresence?: boolean
    writeApprovalMode?: InstagramWriteApprovalMode
  }) => {
    setSavingPolicy(true)
    setErrorMessage(null)
    try {
      const res = await instagramLocalAuthClient.updatePolicy(patch)
      if (res.ok) {
        setStatus(res.value)
        props.onStatusChange?.(res.value)
      } else {
        setErrorMessage(errorMessageForCode(res.code, t))
      }
    } catch {
      setErrorMessage(errorMessageForCode("failed", t))
    } finally {
      setSavingPolicy(false)
    }
  }

  const handleCancelSchedule = async (id: string) => {
    if (!writeAdapter.cancelScheduled) return
    setBusyScheduleId(id)
    setErrorMessage(null)
    try {
      const res = await writeAdapter.cancelScheduled(id)
      if (!res.ok) {
        setErrorMessage(res.message || errorMessageForCode(res.code, t))
      } else {
        await refreshScheduled()
      }
    } finally {
      setBusyScheduleId(null)
    }
  }

  const handlePublishScheduledNow = async (id: string) => {
    if (!writeAdapter.publishScheduledNow) return
    setBusyScheduleId(id)
    setErrorMessage(null)
    try {
      const res = await writeAdapter.publishScheduledNow(id)
      if (!res.ok) {
        setErrorMessage(res.message || errorMessageForCode(res.code, t))
      } else {
        await refreshScheduled()
      }
    } finally {
      setBusyScheduleId(null)
    }
  }

  const hasVisibleScheduled = createMemo(() => scheduledPosts().length > 0)

  return (
    <Show when={flagEnabled() || hasVisibleScheduled()}>
      <div class="space-y-4" data-testid="instagram-local-auth-panel">
        <Show when={!schedulerEnabled() && hasVisibleScheduled()}>
          <div class="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200">
            <T>
              Local Instagram posting is currently disabled. Queued posts are
              paused and will not publish; you can cancel them below.
            </T>
          </div>
        </Show>
        <div class="flex items-start gap-3 rounded-xl border border-border bg-muted/30 p-3.5">
          <Lock class="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
          <div class="space-y-1 text-xs text-muted-foreground">
            <p class="font-medium text-foreground">
              <T>Local Ditto Desktop Chrome session</T>
            </p>
            <p>
              <T>
                Sign in yourself to instagram.com inside Ditto Desktop&apos;s
                dedicated Chrome profile. Your Instagram password and cookies
                never leave the local Chrome profile and never reach Ditto
                servers.
              </T>
            </p>
            <Show when={status()}>
              {(current) => (
                <p class="text-[11px] text-muted-foreground/90">
                  {t("Storage: {{backend}}", {
                    backend: describeInstagramStorageBackend(
                      current().storageBackend,
                      t
                    ),
                  })}
                </p>
              )}
            </Show>
          </div>
        </div>

        <Show when={loading() && !status()}>
          <div class="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 class="h-4 w-4 animate-spin" />
            <span>
              <T>Checking local Instagram session…</T>
            </span>
          </div>
        </Show>

        <Show when={errorMessage()}>
          {(err) => (
            <div
              class="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive"
              role="alert"
            >
              <AlertTriangle class="mt-0.5 h-4 w-4 shrink-0" />
              <span>{err()}</span>
            </div>
          )}
        </Show>

        <Show when={noticeMessage()}>
          {(notice) => (
            <div
              class="flex items-start gap-2 rounded-lg border border-border bg-muted/40 p-3 text-xs text-foreground"
              role="status"
            >
              <Check class="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
              <span>{notice()}</span>
            </div>
          )}
        </Show>

        <Show when={status()}>
          {(current) => (
            <>
              <Show
                when={current().connected && current().account}
                fallback={
                  <div class="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="default"
                      size="sm"
                      class="gap-2"
                      disabled={
                        connecting() ||
                        !current().supported ||
                        !current().browserAvailable
                      }
                      onClick={() => void handleConnect()}
                    >
                      <Show
                        when={connecting()}
                        fallback={<SiInstagram class="h-3.5 w-3.5" />}
                      >
                        <Loader2 class="h-3.5 w-3.5 animate-spin" />
                      </Show>
                      {connecting()
                        ? t("Waiting for instagram.com sign-in…")
                        : t("Connect Instagram on this computer")}
                    </Button>
                    <Show when={connecting()}>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void handleCancel()}
                      >
                        <T>Cancel</T>
                      </Button>
                    </Show>
                    <Show when={!current().supported}>
                      <p class="w-full text-xs text-muted-foreground">
                        <T>
                          Open Ditto Desktop to sign in to instagram.com inside
                          Ditto&apos;s dedicated local Chrome profile.
                        </T>
                      </p>
                    </Show>
                    <Show
                      when={current().supported && !current().browserAvailable}
                    >
                      <p class="w-full text-xs text-destructive">
                        <T>
                          Install Google Chrome or another Chromium-based
                          browser on this computer to connect Instagram locally.
                        </T>
                      </p>
                    </Show>
                  </div>
                }
              >
                <div class="space-y-3">
                  <div class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-3.5">
                    <div class="flex items-center gap-3">
                      <span class="flex h-9 w-9 items-center justify-center rounded-full border bg-muted text-foreground">
                        <SiInstagram class="h-4 w-4" />
                      </span>
                      <div>
                        <div class="flex items-center gap-2">
                          <span class="text-sm font-medium text-foreground">
                            @{current().account!.username}
                          </span>
                          <Badge variant="secondary" class="text-[11px]">
                            <T>Local Chrome Profile</T>
                          </Badge>
                        </div>
                        <p class="text-xs text-muted-foreground">
                          {current().account!.name}
                        </p>
                      </div>
                    </div>
                    <div class="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        class="gap-1.5"
                        onClick={() => void handleOpenSession()}
                      >
                        <ExternalLink class="h-3.5 w-3.5" />
                        <T>Open Instagram</T>
                      </Button>
                      <Button
                        type="button"
                        variant="destructive"
                        size="sm"
                        class="gap-1.5"
                        disabled={disconnecting()}
                        onClick={() => void handleDisconnect()}
                      >
                        <Show
                          when={disconnecting()}
                          fallback={<Unlink class="h-3.5 w-3.5" />}
                        >
                          <Loader2 class="h-3.5 w-3.5 animate-spin" />
                        </Show>
                        {disconnecting()
                          ? t("Disconnecting…")
                          : t("Disconnect Instagram")}
                      </Button>
                    </div>
                  </div>

                  <div class="space-y-3 rounded-xl border border-border p-3.5 text-xs">
                    <div class="flex items-center justify-between gap-3">
                      <div class="space-y-0.5">
                        <p class="font-medium text-foreground">
                          <T>Allow autonomous Instagram actions</T>
                        </p>
                        <p class="text-muted-foreground">
                          <T>
                            Off by default (approval card shown for every post
                            and schedule). Turn on if you want an agent to
                            publish or schedule unattended while Ditto Desktop
                            is open.
                          </T>
                        </p>
                      </div>
                      <Switch
                        aria-label={t("Allow autonomous Instagram actions")}
                        checked={
                          current().policy.writeApprovalMode ===
                          "allow_autonomous"
                        }
                        disabled={savingPolicy()}
                        onChange={(checked) =>
                          void handleUpdatePolicy({
                            writeApprovalMode: checked
                              ? "allow_autonomous"
                              : "always_ask",
                          })
                        }
                      />
                    </div>

                    <div class="flex items-center justify-between gap-3 border-t border-border/60 pt-3">
                      <div class="space-y-0.5">
                        <p class="font-medium text-foreground">
                          <T>Require Touch ID before posting (optional)</T>
                        </p>
                        <p class="text-muted-foreground">
                          {current().userPresenceSupported
                            ? t(
                                "Prompt hardware-backed user presence before mutating Instagram actions. Scheduled posts also require Touch ID at publish time — unattended posts will wait or fail if you are away from this computer."
                              )
                            : t(
                                "Touch ID hardware presence is not available on this device."
                              )}
                        </p>
                      </div>
                      <Switch
                        aria-label={t("Require Touch ID before posting")}
                        checked={current().policy.requireUserPresence}
                        disabled={
                          savingPolicy() || !current().userPresenceSupported
                        }
                        onChange={(checked) =>
                          void handleUpdatePolicy({
                            requireUserPresence: checked,
                          })
                        }
                      />
                    </div>
                  </div>
                </div>
              </Show>

              <div class="space-y-2">
                <div class="flex items-center gap-1.5 text-xs font-medium text-foreground">
                  <Shield class="h-3.5 w-3.5 text-muted-foreground" />
                  <span>
                    <T>What this connection can do</T>
                  </span>
                </div>
                <ul class="space-y-2">
                  <For each={capabilities()}>
                    {(cap) => (
                      <li class="rounded-lg border border-border/80 bg-background p-2.5 text-xs">
                        <div class="flex flex-wrap items-center justify-between gap-2">
                          <span class="font-medium text-foreground">
                            {cap.label}
                          </span>
                          <Show when={cap.writeAction}>
                            <Badge variant="outline" class="text-[10px]">
                              {current().policy.writeApprovalMode ===
                              "allow_autonomous"
                                ? t("Autonomous allowed")
                                : t("Approval card required")}
                            </Badge>
                          </Show>
                        </div>
                        <p class="mt-1 text-muted-foreground">{cap.detail}</p>
                      </li>
                    )}
                  </For>
                </ul>
              </div>
            </>
          )}
        </Show>

        <Show when={scheduledPosts().length > 0}>
          <div class="space-y-2" data-testid="instagram-scheduled-posts-list">
            <div class="flex items-center gap-1.5 text-xs font-medium text-foreground">
              <CalendarClock class="h-3.5 w-3.5 text-muted-foreground" />
              <span>
                <T>Scheduled Instagram posts</T>
              </span>
            </div>
            <ul class="space-y-2">
              <For each={scheduledPosts()}>
                {(post) => (
                  <li class="rounded-lg border border-border/80 bg-background p-3 text-xs">
                    <div class="flex flex-wrap items-center justify-between gap-2">
                      <div class="flex flex-wrap items-center gap-1.5">
                        <Badge variant="secondary" class="text-[10px]">
                          {post.isCarousel
                            ? t("Carousel ({{count}} images)", {
                                count: post.mediaCount,
                              })
                            : t("Single image")}
                        </Badge>
                        <Badge variant="outline" class="text-[10px]">
                          {post.status === "scheduled_on_instagram"
                            ? t("held by Instagram")
                            : post.status}
                        </Badge>
                        <span class="text-muted-foreground">
                          {formatScheduledTime(
                            post.scheduledFor,
                            post.timezone
                          )}
                        </span>
                      </div>
                      <Show
                        when={
                          post.status === "scheduled" ||
                          post.status === "missed" ||
                          post.status === "failed" ||
                          post.status === "uncertain"
                        }
                      >
                        <div class="flex items-center gap-1.5">
                          <Show
                            when={
                              schedulerEnabled() &&
                              (post.status === "scheduled" ||
                                post.status === "missed" ||
                                post.status === "failed")
                            }
                          >
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              class="h-6 gap-1 px-2 text-[11px]"
                              disabled={busyScheduleId() === post.id}
                              onClick={() =>
                                void handlePublishScheduledNow(post.id)
                              }
                            >
                              <Send class="h-3 w-3" />
                              <T>Publish now</T>
                            </Button>
                          </Show>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            class="h-6 gap-1 px-2 text-[11px] text-muted-foreground hover:text-destructive"
                            disabled={busyScheduleId() === post.id}
                            onClick={() => void handleCancelSchedule(post.id)}
                          >
                            <X class="h-3 w-3" />
                            {post.status === "uncertain" ? (
                              <T>Dismiss</T>
                            ) : (
                              <T>Cancel</T>
                            )}
                          </Button>
                        </div>
                      </Show>
                    </div>
                    <Show when={post.caption}>
                      <p class="mt-1.5 line-clamp-2 text-foreground">
                        {post.caption}
                      </p>
                    </Show>
                    <Show when={post.errorMessage}>
                      <p class="mt-1 text-destructive">{post.errorMessage}</p>
                    </Show>
                    <Show when={post.status === "scheduled_on_instagram"}>
                      <p class="mt-1 text-muted-foreground">
                        <T>
                          Instagram publishes this even if this computer is off.
                          To cancel it, open your scheduled content in the
                          Instagram app.
                        </T>
                      </p>
                    </Show>
                    <Show
                      when={
                        post.status === "published" &&
                        isSafeInstagramWebUrl(post.postUrl)
                      }
                    >
                      <a
                        href={post.postUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        class="mt-1.5 inline-flex items-center gap-1 font-medium text-primary hover:underline"
                      >
                        <ExternalLink class="h-3 w-3" />
                        <T>Open on Instagram</T>
                      </a>
                    </Show>
                  </li>
                )}
              </For>
            </ul>
          </div>
        </Show>
      </div>
    </Show>
  )
}
