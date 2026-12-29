import {
  AlertCircle,
  Coins,
  Copy,
  KeyRound,
  Loader2,
  MessageSquareWarning,
  Paperclip,
  RotateCcw,
  X,
} from "lucide-solid"
import { type Component, createMemo, createSignal, For, Show } from "solid-js"
import { toast } from "@/lib/toast"
import type { ChatSocketEvent } from "@/api/chatSocket"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardFooter } from "@/components/ui/card"
import { msg, T, useT } from "@/i18n"
import { requestSettings } from "@/hooks/useHomeScreen"
import { useOrgSpendLimitsLink } from "@/hooks/useOrgSpendLimitsLink"
import { cn } from "@/lib/utils"
import { copyTextToClipboard } from "@/lib/clipboard"
import { parseUrl } from "@/lib/parseUrl"
import {
  formatErrorDetails,
  isOrgFundingErrorCode,
  isOutOfCreditsErrorCode,
  isProviderKeyFundsErrorCode,
  isSpendLimitErrorCode,
  notifyError,
  sendErrorFeedback,
  toUserFacingError,
} from "@/lib/errors"
import { orgSpendLimitsURL } from "@/lib/orgSpendLimits"
import { openProviderKeys } from "@/lib/providerKeys"
import { failedAgainAfterRetry } from "@/lib/retryFailedTurn"
import { formatChatTimestamp } from "@/lib/time"
import { isWorkflowRunWake, workflowRunWakeError } from "@/lib/workflowRunWake"
import {
  openWorkflowTarget,
  workflowRunFromHref,
} from "@/components/workflows/workflowNavigation"
import { type MessageReplyRole, parseReplyMetadata } from "@/lib/messageReply"
import AgentMessageLabel from "./AgentMessageLabel"
import EnableDittoFallback from "./EnableDittoFallback"
import MessageReplyQuote from "./MessageReplyQuote"
import "./ChatResponsePresentation.css"

interface FailedChatPromptProps {
  message: ChatSocketEvent
  retryAvailable: boolean
  userAvatarSrc?: string
  replySpeakerLabel?: string
  onJumpToReplyTarget?: (target: {
    pairID: string
    role: MessageReplyRole
  }) => void
  /** False when the retry was held back and the card stays as it is. */
  onRetry: () => Promise<void | false>
  /**
   * Clears the card for good by cancelling the queued turn server-side, so it
   * stays cleared across reloads and devices. Without this a failed turn is
   * permanent: it can only leave the feed by succeeding, and it keeps the
   * new-chat home surface suppressed forever.
   */
  onDismiss: () => Promise<void>
}

interface FailedAttachment {
  name: string
}

const FailedChatPrompt: Component<FailedChatPromptProps> = (props) => {
  const t = useT()
  const [retrying, setRetrying] = createSignal(false)
  const [dismissing, setDismissing] = createSignal(false)
  const promptText = createMemo(() =>
    props.message.content.replaceAll("\u200b", "").trim()
  )
  const replyQuote = createMemo(() =>
    parseReplyMetadata(props.message.metadata as Record<string, unknown>)
  )
  const attachments = createMemo<FailedAttachment[]>(() => {
    const value = props.message.metadata?.attachments
    if (!Array.isArray(value)) return []
    return value.flatMap((item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return []
      const name = (item as Record<string, unknown>).name
      return typeof name === "string" && name.trim() ? [{ name }] : []
    })
  })
  const timestamp = createMemo(() => {
    const raw = props.message.createdAt || props.message.updatedAt
    if (!raw) return ""
    const date = new Date(raw)
    return Number.isNaN(date.getTime()) ? "" : formatChatTimestamp(date)
  })
  const isOutOfCreditsFailure = createMemo(() =>
    isOutOfCreditsErrorCode(props.message.code)
  )
  // The org's monthly spending limit is used up: its funding owner raises it in
  // the Admin console, so the card opens that rather than asking for feedback.
  const isSpendLimitFailure = createMemo(() =>
    isSpendLimitErrorCode(props.message.code)
  )
  const canOpenSpendLimits = useOrgSpendLimitsLink()
  const isProviderCreditFailure = createMemo(() =>
    isProviderKeyFundsErrorCode(props.message.code)
  )
  // Ditto's own turn about a workflow run. The person wrote nothing, so the
  // card is not drawn as theirs and offers the run instead of a retry.
  const workflowWake = createMemo(() => isWorkflowRunWake(props.message))
  const workflowRun = createMemo(() => {
    const href = props.message.metadata?.href
    if (!workflowWake() || typeof href !== "string") return undefined
    const url = parseUrl(href, window.location.href)
    return url && workflowRunFromHref(url)
  })
  // Out-of-credits and spend-limit turns can always be retried once credits,
  // a BYOK key or a raised limit are in place, even when a row omits the
  // optional retryable flag. So can a turn the organization couldn't fund, once
  // an owner or admin fixes it, and one that failed on the person's own key: a
  // fixed key or Ditto Fallback answers it.
  const canRetry = createMemo(
    () =>
      !workflowWake() &&
      (props.message.retryable ||
        isOutOfCreditsFailure() ||
        isSpendLimitFailure() ||
        isOrgFundingErrorCode(props.message.code) ||
        props.message.byokFallback === true)
  )
  const providerAuthFailure = createMemo(() => {
    if (
      isOutOfCreditsFailure() ||
      isSpendLimitFailure() ||
      isProviderCreditFailure()
    )
      return false
    const error =
      `${props.message.code ?? ""} ${props.message.error}`.toLowerCase()
    return /\b401\b|invalid[_ ]api[_ ]key|invalid_api_key|provider_auth|unauthorized/.test(
      error
    )
  })
  const providerName = createMemo(() =>
    /openrouter/i.test(props.message.error)
      ? "OpenRouter"
      : t(msg("AI provider"))
  )
  // The card's copy comes from the failure CODE, never the stored error text:
  // rows written before the backend sanitized stream failures still hold raw
  // provider output there.
  const failure = createMemo(() => {
    const cause = toUserFacingError(
      {
        code: props.message.code ?? "generation_failed",
        ref: props.message.ref,
      },
      t
    )
    return workflowWake()
      ? workflowRunWakeError(cause, props.message.code, t)
      : cause
  })
  // A plain retry did not clear it, so stop suggesting that waiting will.
  const failedAgain = createMemo(
    () =>
      failure().retryable &&
      failure().reportable &&
      failedAgainAfterRetry(props.message)
  )
  // A failed card stays in the thread until it is retried or dismissed, so it
  // can be reported weeks later. The report carries when the turn failed, not
  // when someone clicked (DITTO-3130). failedAt is absent on older rows.
  const failedWhen = () =>
    [props.message.failedAt, props.message.createdAt]
      .map((raw) => new Date(raw ?? ""))
      .find((date) => !Number.isNaN(date.getTime()))
  const copyDetails = async () => {
    const copied = await copyTextToClipboard(
      formatErrorDetails(failure(), { where: "Chat", when: failedWhen() })
    )
    if (copied) toast.success(t(msg("Error details copied")))
  }
  const isBillingSettingsFailure = createMemo(
    () =>
      props.message.code === "resource_payment_hold" ||
      props.message.code === "resource_subscription_expired" ||
      props.message.code === "resource_subscription_required" ||
      props.message.code === "saved_workflow_limit_reached" ||
      props.message.code === "active_workflow_limit_reached"
  )
  const failureTitle = createMemo(() => {
    if (workflowWake()) return failure().title
    if (isOutOfCreditsFailure()) return t(msg("You're out of credits"))
    if (isSpendLimitFailure()) return failure().title
    if (isProviderCreditFailure()) return failure().title
    if (providerAuthFailure())
      return t(msg("Provider connection needs attention"))
    if (props.message.code === "generation_failed")
      return t(msg("Response failed"))
    if (props.message.code) return failure().title
    return t(msg("Message needs attention"))
  })
  const openBillingSettings = () => {
    requestSettings("usage")
  }
  const manageProviderKeys = () => {
    openProviderKeys(undefined, { allowDuringSetup: true })
  }

  const retry = async () => {
    if (retrying() || !props.retryAvailable || !canRetry()) return
    setRetrying(true)
    try {
      if ((await props.onRetry()) === false) return
      toast.success(t(msg("Message queued")))
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't retry this message")),
        where: "Chat › failed message",
      })
    } finally {
      setRetrying(false)
    }
  }

  const dismiss = async () => {
    if (dismissing()) return
    setDismissing(true)
    try {
      await props.onDismiss()
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't dismiss this message.")),
        where: "Chat › failed message",
      })
      setDismissing(false)
    }
    // On success the row leaves the feed, so the component unmounts — leaving
    // `dismissing` true keeps the button inert during that gap.
  }

  return (
    <article
      class={cn(
        "chat-failed-turn flex w-full flex-col",
        workflowWake() ? "items-start" : "items-end"
      )}
      data-testid="failed-chat-prompt"
      aria-label={workflowWake() ? failure().title : t(msg("Failed message"))}
    >
      <div
        class={cn(
          "flex w-full max-w-[95%] items-end gap-2 pt-2 sm:max-w-[85%]",
          !workflowWake() && "justify-end"
        )}
      >
        <div class="min-w-0 max-w-full">
          <Card class="chat-failed-turn-card gap-0 overflow-hidden rounded-2xl rounded-br-sm border-border bg-background py-0 shadow-none">
            <Show when={props.message.messageOrigin === "mcp"}>
              <AgentMessageLabel
                messageContext={props.message.messageContext}
              />
            </Show>
            <CardContent class="space-y-3 p-3 sm:p-4">
              <div class="flex items-center gap-2 text-sm font-semibold text-destructive">
                <AlertCircle aria-hidden="true" class="size-4 shrink-0" />
                {failureTitle()}
                <Show when={timestamp()}>
                  <span class="ml-auto text-xs font-normal text-muted-foreground">
                    {timestamp()}
                  </span>
                </Show>
              </div>

              <Show when={replyQuote()}>
                {(reply) => (
                  <MessageReplyQuote
                    reply={reply()}
                    speakerLabel={props.replySpeakerLabel}
                    onJump={props.onJumpToReplyTarget}
                  />
                )}
              </Show>

              <Show when={promptText()}>
                <p class="whitespace-pre-wrap break-words text-base leading-relaxed text-foreground">
                  {promptText()}
                </p>
              </Show>

              <Show when={attachments().length > 0}>
                <div class="flex flex-wrap gap-2">
                  <For each={attachments()}>
                    {(attachment) => (
                      <span class="inline-flex max-w-full items-center gap-1.5 rounded-md border bg-background/80 px-2 py-1 text-xs text-muted-foreground">
                        <Paperclip
                          aria-hidden="true"
                          class="size-3.5 shrink-0"
                        />
                        <span class="truncate">{attachment.name}</span>
                      </span>
                    )}
                  </For>
                </div>
              </Show>

              <p class="chat-failed-turn-explanation text-sm leading-relaxed text-muted-foreground">
                {workflowWake()
                  ? failure().message
                  : isOutOfCreditsFailure()
                    ? t(
                        msg(
                          "Add credits, upgrade your plan, or connect your own API key to keep going. Your message is saved and ready to retry."
                        )
                      )
                    : providerAuthFailure()
                      ? t(
                          msg(
                            "{{provider}} rejected the API key. Your message is saved. Review the key or choose another model before retrying."
                          ),
                          { provider: providerName() }
                        )
                      : failedAgain()
                        ? t(
                            msg(
                              "It failed again, so this may not be temporary. Try a different model, or send feedback. Your message is saved."
                            )
                          )
                        : failure().message}
              </p>
            </CardContent>

            <CardFooter class="chat-failed-turn-actions flex-wrap items-center justify-start gap-2 border-t border-border bg-background px-3 py-2.5 sm:px-4">
              <Show when={isOutOfCreditsFailure()}>
                <Button
                  variant="default"
                  class="h-11"
                  data-testid="failed-prompt-add-credits"
                  onClick={openBillingSettings}
                >
                  <Coins aria-hidden="true" class="size-4" />
                  <T>Add credits</T>
                </Button>
                <Button
                  variant="outline"
                  class="h-11"
                  data-testid="failed-prompt-connect-api-key"
                  onClick={manageProviderKeys}
                >
                  <KeyRound aria-hidden="true" class="size-4" />
                  <T>Connect API key</T>
                </Button>
              </Show>
              <Show when={isSpendLimitFailure() && canOpenSpendLimits()}>
                <Button
                  as="a"
                  variant="default"
                  class="h-11"
                  data-testid="failed-prompt-spend-limit"
                  href={orgSpendLimitsURL(props.message.spendLimitCompanyId)}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <Coins aria-hidden="true" class="size-4" />
                  <T>Review spending limits</T>
                </Button>
              </Show>
              <Show when={isBillingSettingsFailure()}>
                <Button
                  variant="default"
                  class="h-11"
                  data-testid="failed-prompt-billing-settings"
                  onClick={openBillingSettings}
                >
                  <Coins aria-hidden="true" class="size-4" />
                  <T>Usage settings</T>
                </Button>
              </Show>
              <Show when={workflowRun()}>
                {(run) => (
                  <Button
                    variant="outline"
                    class="h-11"
                    onClick={() => openWorkflowTarget(run())}
                  >
                    <T>Open run</T>
                  </Button>
                )}
              </Show>
              {/* The turn failed on the person's own API key: offer to let
                  Ditto answer on Ditto credits next time (and retry now). */}
              <Show when={props.message.byokFallback}>
                <EnableDittoFallback
                  onEnabled={() =>
                    props.retryAvailable && canRetry() ? retry() : undefined
                  }
                />
              </Show>
              <Show when={isProviderCreditFailure() || providerAuthFailure()}>
                <Button
                  variant="outline"
                  class="h-11"
                  onClick={manageProviderKeys}
                >
                  <T>Manage API keys</T>
                </Button>
              </Show>
              <Show
                when={
                  !isOutOfCreditsFailure() &&
                  !isSpendLimitFailure() &&
                  !isBillingSettingsFailure() &&
                  !isProviderCreditFailure() &&
                  !providerAuthFailure() &&
                  failure().reportable
                }
              >
                <Button
                  variant="outline"
                  class="h-11"
                  onClick={() =>
                    sendErrorFeedback(
                      failure(),
                      t,
                      "Chat › failed message",
                      failedWhen()
                    )
                  }
                >
                  <MessageSquareWarning aria-hidden="true" class="size-4" />
                  <T>Send feedback</T>
                </Button>
              </Show>
              <Show when={props.message.code || props.message.ref}>
                <details class="chat-failed-turn-diagnostics text-xs text-muted-foreground">
                  <summary>{t(msg("Error details"))}</summary>
                  <Show when={props.message.ref}>
                    <p>
                      {t(msg("Reference"))}: {props.message.ref}
                    </p>
                  </Show>
                  <Show when={props.message.code}>
                    <p>
                      {t(msg("Error code"))}: {props.message.code}
                    </p>
                  </Show>
                  <Show when={providerAuthFailure()}>
                    <p>{t(msg("Provider authentication rejected"))}</p>
                  </Show>
                  <button
                    type="button"
                    class="mt-1 inline-flex items-center gap-1 underline-offset-2 underline hover:decoration-2"
                    onClick={() => void copyDetails()}
                  >
                    <Copy aria-hidden="true" class="size-3" />
                    {t(msg("Copy details"))}
                  </button>
                </details>
              </Show>
              {/* Dismiss is always offered — a turn that cannot be retried is
                  exactly the one a user most needs to be able to clear. */}
              <Button
                variant="ghost"
                class="h-11 min-w-24 text-muted-foreground hover:text-foreground"
                disabled={dismissing()}
                aria-label={
                  workflowWake() ? undefined : t(msg("Dismiss failed message"))
                }
                onClick={() => void dismiss()}
              >
                <Show
                  when={!dismissing()}
                  fallback={
                    <Loader2 aria-hidden="true" class="size-4 animate-spin" />
                  }
                >
                  <X aria-hidden="true" class="size-4" />
                </Show>
                {dismissing() ? t(msg("Dismissing…")) : t(msg("Dismiss"))}
              </Button>
              <Show
                when={canRetry()}
                fallback={
                  <Show when={!workflowWake()}>
                    <span class="text-xs text-muted-foreground">
                      <T>Retry unavailable</T>
                    </span>
                  </Show>
                }
              >
                <Button
                  variant="outline"
                  class="h-11 min-w-24 border-destructive/40 bg-background text-destructive hover:bg-destructive/10 hover:text-destructive"
                  disabled={!props.retryAvailable || retrying()}
                  aria-label={t(msg("Retry failed message"))}
                  title={
                    props.retryAvailable
                      ? undefined
                      : t(msg("Retry is available after chat reconnects."))
                  }
                  onClick={() => void retry()}
                >
                  <Show
                    when={!retrying()}
                    fallback={
                      <Loader2 aria-hidden="true" class="size-4 animate-spin" />
                    }
                  >
                    <RotateCcw aria-hidden="true" class="size-4" />
                  </Show>
                  {retrying() ? t(msg("Retrying…")) : t(msg("Retry"))}
                </Button>
              </Show>
            </CardFooter>
          </Card>
        </div>

        <Show when={!workflowWake()}>
          <Avatar class="size-8 shrink-0">
            <AvatarImage src={props.userAvatarSrc} />
            <AvatarFallback aria-hidden="true">U</AvatarFallback>
          </Avatar>
        </Show>
      </div>
    </article>
  )
}

export default FailedChatPrompt
