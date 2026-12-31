import {
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  onSettled,
  Show,
} from "solid-js"
import {
  Portal,
  registerDelegatedContainer,
  unregisterDelegatedContainer,
} from "@solidjs/web"
import { Check, Info, LoaderCircle, TriangleAlert, X } from "lucide-solid"
import {
  dismissNotificationPeek,
  getNotificationContent,
  getNotificationPresentationId,
  isNotificationActionPending,
  isNotificationPending,
  notificationPeek,
  notificationPreviewText,
  notificationsPopoverOpen,
  runNotificationAction,
  setNotificationPeekPaused,
} from "@/components/notifications/notificationList"
import {
  ApprovalCardLink,
  NotificationActionLabel,
  NotificationApprovalActions,
  NotificationsPopover,
} from "@/components/notifications/NotificationsPanel"
import { NotificationPreview } from "@/components/notifications/NotificationPreview"
import { NotificationApprovalCard } from "@/components/notifications/NotificationApprovalCard"
import WhatsNew from "@/components/WhatsNew/WhatsNew"
import {
  applyUpdate,
  updateApplyError,
  updateApplying,
} from "@/lib/updateService"
import { openWhatsNewVersion } from "@/components/WhatsNew/whatsNewState"
import { welcomeOnScreen } from "@/components/onboarding/conversationalOnboardingState"
import {
  getTopDrawerPortalRoot,
  observeTopDrawerGeometry,
  topDrawerDialogOpen,
  topDrawerHeaderBusy,
} from "@/lib/topDrawer"
import { msg, useT } from "@/i18n"
import { replyNotificationText } from "@/components/notifications/replyNotificationText"
import "@/components/shell/app.css"
import type { JSX } from "@solidjs/web"

/** The app's own update notices (UpdateNotification). */
const UPDATE_NOTICE = /^(app-update:|app-updated:|release-notes-ready:)/

/** Compatibility name for the single notification host. */
export function AppToaster(_props: {
  offset?: number | string
  style?: JSX.CSSProperties
}) {
  const t = useT()
  const activeId = createMemo(() => {
    const entry = notificationPeek()
    return entry ? getNotificationPresentationId(entry.id) : undefined
  })
  // Nothing about updates covers Ditto's welcome or consent card
  // (DITTO-2769). The notice stays where it is, in the shared history and at
  // the head of the queue, paused like any peek that cannot show, and appears
  // once the card is gone. A required update, or one already applying or
  // failed, still shows.
  const updateHeld = () => {
    const entry = notificationPeek()
    return (
      welcomeOnScreen() &&
      !!entry &&
      UPDATE_NOTICE.test(entry.id) &&
      entry.severity !== "critical" &&
      entry.feedback?.status !== "loading" &&
      entry.feedback?.status !== "error"
    )
  }
  const visible = () =>
    !topDrawerDialogOpen() &&
    !topDrawerHeaderBusy() &&
    !notificationsPopoverOpen() &&
    !updateHeld()
  const [hovered, setHovered] = createSignal(false)
  const [focused, setFocused] = createSignal(false)
  // Touch has no hover, and a tap may not focus: an opened card stays.
  const [reviewing, setReviewing] = createSignal(false)
  const hasInteractiveFeedback = () => {
    const entry = notificationPeek()
    return (
      entry?.feedback?.retention !== "transient" ||
      Boolean(entry?.feedback?.actions?.length)
    )
  }
  createEffect(
    () => [visible(), activeId()],
    () => {
      setHovered(false)
      setFocused(false)
      setReviewing(false)
    }
  )
  createEffect(
    () =>
      !visible() ||
      (notificationPeek()?.action === "apply_update" && updateApplying()) ||
      (hasInteractiveFeedback() && (hovered() || focused() || reviewing())),
    (paused) => {
      setNotificationPeekPaused(paused)
    }
  )
  onSettled(() => observeTopDrawerGeometry())
  onCleanup(() => setNotificationPeekPaused(false))
  // Solid dispatches delegated events (onClick…) only inside registered
  // containers, finding the owner by walking from the target through each
  // portal's host. This host is itself portalled (#toast-root, outside the app
  // root), so Portal never registered the drawer root and every peek button —
  // Dismiss, actions — was inert. Register it with the portal's host as owner.
  let anchor: HTMLSpanElement | undefined
  onSettled(() => {
    const root = getTopDrawerPortalRoot()
    const host = anchor?.parentNode
    if (!host || host.contains(root)) return
    registerDelegatedContainer(root, host as Element)
    return () => unregisterDelegatedContainer(root, host as Element)
  })
  return (
    <>
      <span ref={(element) => (anchor = element)} hidden />
      <Portal mount={getTopDrawerPortalRoot()}>
        <Show when={visible() && activeId()} keyed>
          {(id) => {
            const initialEntry = notificationPeek()!
            // Keep one section for a notification as immutable records change.
            // Retain the initial value only during the keyed teardown.
            const entry = () => {
              const current = notificationPeek()
              return current && getNotificationPresentationId(current.id) === id
                ? current
                : initialEntry
            }
            const title = () => {
              const current = entry()
              return (
                getNotificationContent(current.id)?.title ??
                replyNotificationText(current, current.title, t)
              )
            }
            const description = () => {
              const current = entry()
              return (
                (current.action === "apply_update"
                  ? updateApplyError()
                  : undefined) ??
                getNotificationContent(current.id)?.description ??
                replyNotificationText(
                  current,
                  notificationPreviewText(current),
                  t
                )
              )
            }
            const hasDescription = () => {
              const value = description()
              return typeof value === "string"
                ? value.trim().length > 0
                : Boolean(value)
            }
            const hasActions = () =>
              Boolean(
                entry().feedback?.actions?.length ||
                entry().approvalId ||
                entry().action === "apply_update" ||
                entry().releaseNotesVersion
              )
            const hasDismiss = () =>
              entry().feedback?.retention !== "transient" &&
              entry().feedback?.dismissible !== false &&
              !(
                entry().action === "apply_update" &&
                entry().severity === "critical"
              )
            const isCompact = () =>
              entry().feedback?.retention === "transient" &&
              !hasActions() &&
              !hasDescription() &&
              entry().feedback?.progress === undefined
            return (
              <section
                class={[
                  "top-drawer-peek",
                  {
                    "is-approval": !!entry().approvalId,
                    "has-actions": hasActions() && !entry().approvalId,
                    "has-dismiss": hasDismiss(),
                    "is-compact": isCompact(),
                  },
                ]}
                data-feedback-status={
                  entry().feedback?.status ?? entry().severity ?? "info"
                }
                aria-label={t(msg("Notification"))}
                onPointerEnter={() => setHovered(true)}
                onPointerLeave={() => setHovered(false)}
                onFocusIn={() => setFocused(true)}
                onFocusOut={(event) => {
                  if (
                    !event.currentTarget.contains(event.relatedTarget as Node)
                  )
                    setFocused(false)
                }}
              >
                <Show when={entry().approvalId}>
                  <span
                    class="sr-only"
                    role={entry().severity === "critical" ? "alert" : "status"}
                    aria-atomic="true"
                  >
                    {title()}
                    <Show when={hasDescription()}>
                      {" "}
                      <NotificationPreview text={description()} />
                    </Show>
                  </span>
                  <NotificationApprovalCard
                    entry={entry()}
                    time={t(msg("now"))}
                    hideChevron
                    onOpen={() => setReviewing(true)}
                    link={<ApprovalCardLink entry={entry()} />}
                    actions={
                      <NotificationApprovalActions entry={entry()} peek />
                    }
                  />
                </Show>
                <Show when={!entry().approvalId}>
                  <div
                    class="top-drawer-feedback-copy"
                    role={entry().severity === "critical" ? "alert" : "status"}
                    aria-atomic="true"
                  >
                    <div class="top-drawer-feedback-heading">
                      <span class="top-drawer-feedback-icon" aria-hidden="true">
                        <Show
                          when={entry().feedback?.status === "loading"}
                          fallback={
                            <Show
                              when={
                                entry().feedback?.status === "error" ||
                                entry().severity === "critical" ||
                                entry().severity === "warning"
                              }
                              fallback={
                                <Show
                                  when={entry().feedback?.status === "success"}
                                  fallback={<Info size={20} />}
                                >
                                  <Check size={20} />
                                </Show>
                              }
                            >
                              <TriangleAlert size={20} />
                            </Show>
                          }
                        >
                          <LoaderCircle size={20} class="feedback-spinner" />
                        </Show>
                      </span>
                      <strong class="top-drawer-feedback-title">
                        {title()}
                      </strong>
                    </div>
                    <Show when={hasDescription()}>
                      {" "}
                      <div class="top-drawer-feedback-description">
                        <NotificationPreview text={description()} />
                      </div>
                    </Show>
                    <Show when={entry().feedback?.progress !== undefined}>
                      <progress
                        class="feedback-progress"
                        aria-label={entry().title}
                        max={100}
                        value={entry().feedback?.progress}
                      />
                    </Show>
                  </div>
                </Show>
                <Show when={hasActions() && !entry().approvalId}>
                  <div class="top-drawer-feedback-actions">
                    <For each={entry().feedback?.actions}>
                      {(action) => (
                        <button
                          type="button"
                          class={[
                            "notification-action",
                            { "is-primary": action.role === "primary" },
                          ]}
                          disabled={isNotificationPending(entry().id)}
                          aria-busy={
                            isNotificationActionPending(entry().id, action.id)
                              ? "true"
                              : "false"
                          }
                          onClick={(event) =>
                            void runNotificationAction(
                              entry().id,
                              action.id,
                              event
                            )
                          }
                        >
                          <NotificationActionLabel
                            label={action.label}
                            pendingLabel={action.pendingLabel}
                            pending={isNotificationActionPending(
                              entry().id,
                              action.id
                            )}
                          />
                        </button>
                      )}
                    </For>
                    <Show when={entry().action === "apply_update"}>
                      <button
                        type="button"
                        class="notification-action is-primary"
                        disabled={updateApplying()}
                        aria-busy={updateApplying() ? "true" : "false"}
                        onClick={() => applyUpdate()}
                      >
                        <NotificationActionLabel
                          label={
                            updateApplyError()
                              ? t(msg("Retry update"))
                              : t(msg("Update now"))
                          }
                          pendingLabel={t(msg("Updating…"))}
                          pending={updateApplying()}
                        />
                      </button>
                      <Show when={entry().severity !== "critical"}>
                        <button
                          type="button"
                          class="notification-action"
                          disabled={updateApplying()}
                          onClick={() => dismissNotificationPeek(entry().id)}
                        >
                          {t(msg("Later"))}
                        </button>
                      </Show>
                    </Show>
                    <Show when={entry().releaseNotesVersion}>
                      <button
                        type="button"
                        class="notification-action"
                        onClick={() =>
                          openWhatsNewVersion(entry().releaseNotesVersion!)
                        }
                      >
                        {t(msg("See what changed"))}
                      </button>
                    </Show>
                  </div>
                </Show>
                <Show when={hasDismiss()}>
                  <button
                    type="button"
                    class="top-drawer-icon-button top-drawer-dismiss"
                    disabled={
                      isNotificationPending(entry().id) ||
                      (entry().action === "apply_update" && updateApplying())
                    }
                    aria-label={t(msg("Dismiss: {{title}}"), {
                      title: replyNotificationText(entry(), entry().title, t),
                    })}
                    onClick={() => dismissNotificationPeek(entry().id)}
                  >
                    <X size={18} />
                  </button>
                </Show>
              </section>
            )
          }}
        </Show>
        {/* Always mounted: the drawer hides itself while closed so opening
            it renders nothing new (its body warms up while the app is idle). */}
        <NotificationsPopover suppressed={topDrawerDialogOpen()} />
        <WhatsNew />
      </Portal>
    </>
  )
}
