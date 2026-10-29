import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Loading,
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
  dismissV2NotificationPeek,
  getV2NotificationContent,
  getV2NotificationPresentationId,
  isV2NotificationActionPending,
  isV2NotificationPending,
  runV2NotificationAction,
  setV2NotificationPeekPaused,
  v2NotificationPeek,
  v2NotificationsPopoverOpen,
} from "@/components/v2/v2Notifications"
import {
  V2NotificationActionLabel,
  V2NotificationApprovalActions,
  V2NotificationsPopover,
} from "@/components/v2/V2NotificationsPanel"
import WhatsNew from "@/components/WhatsNew/WhatsNew"
import {
  applyUpdate,
  updateApplyError,
  updateApplying,
} from "@/lib/updateService"
import { openWhatsNewVersion } from "@/components/WhatsNew/whatsNewState"
import {
  getTopDrawerPortalRoot,
  observeTopDrawerGeometry,
  topDrawerDialogOpen,
  topDrawerHeaderBusy,
} from "@/lib/topDrawer"
import { msg, useT } from "@/i18n"
import "@/components/v2/v2.css"
import type { JSX } from "@solidjs/web"

/** Compatibility name for the single notification host. */
export function AppToaster(_props: {
  offset?: number | string
  style?: JSX.CSSProperties
}) {
  const t = useT()
  const activeId = createMemo(() => {
    const entry = v2NotificationPeek()
    return entry ? getV2NotificationPresentationId(entry.id) : undefined
  })
  const visible = () =>
    !topDrawerDialogOpen() &&
    !topDrawerHeaderBusy() &&
    !v2NotificationsPopoverOpen()
  const [hovered, setHovered] = createSignal(false)
  const [focused, setFocused] = createSignal(false)
  const hasInteractiveFeedback = () => {
    const entry = v2NotificationPeek()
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
    }
  )
  createEffect(
    () =>
      !visible() ||
      (v2NotificationPeek()?.action === "apply_update" && updateApplying()) ||
      (hasInteractiveFeedback() && (hovered() || focused())),
    (paused) => {
      setV2NotificationPeekPaused(paused)
    }
  )
  onSettled(() => observeTopDrawerGeometry())
  onCleanup(() => setV2NotificationPeekPaused(false))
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
            const initialEntry = v2NotificationPeek()!
            // Keep one section for a notification as immutable records change.
            // Retain the initial value only during the keyed teardown.
            const entry = () => {
              const current = v2NotificationPeek()
              return current &&
                getV2NotificationPresentationId(current.id) === id
                ? current
                : initialEntry
            }
            const title = () => {
              const current = entry()
              return (
                getV2NotificationContent(current.id)?.title ?? current.title
              )
            }
            const description = () => {
              const current = entry()
              return (
                (current.action === "apply_update"
                  ? updateApplyError()
                  : undefined) ??
                getV2NotificationContent(current.id)?.description ??
                current.body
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
                  "v2-top-drawer-peek",
                  {
                    "has-actions": hasActions(),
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
                <div
                  class="v2-top-drawer-feedback-copy"
                  role={entry().severity === "critical" ? "alert" : "status"}
                  aria-atomic="true"
                >
                  <div class="v2-top-drawer-feedback-heading">
                    <span
                      class="v2-top-drawer-feedback-icon"
                      aria-hidden="true"
                    >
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
                        <LoaderCircle size={20} class="v2-feedback-spinner" />
                      </Show>
                    </span>
                    <strong class="v2-top-drawer-feedback-title">
                      {title()}
                    </strong>
                  </div>
                  <Show when={hasDescription()}>
                    {" "}
                    <div class="v2-top-drawer-feedback-description">
                      {description()}
                    </div>
                  </Show>
                  <Show when={entry().feedback?.progress !== undefined}>
                    <progress
                      class="v2-feedback-progress"
                      aria-label={entry().title}
                      max={100}
                      value={entry().feedback?.progress}
                    />
                  </Show>
                </div>
                <Show when={hasActions()}>
                  <div class="v2-top-drawer-feedback-actions">
                    <For
                      each={
                        entry().approvalId
                          ? undefined
                          : entry().feedback?.actions
                      }
                    >
                      {(action) => (
                        <button
                          type="button"
                          class={[
                            "v2-notification-action",
                            { "is-primary": action.role === "primary" },
                          ]}
                          disabled={isV2NotificationPending(entry().id)}
                          aria-busy={
                            isV2NotificationActionPending(entry().id, action.id)
                              ? "true"
                              : "false"
                          }
                          onClick={(event) =>
                            void runV2NotificationAction(
                              entry().id,
                              action.id,
                              event
                            )
                          }
                        >
                          <V2NotificationActionLabel
                            label={action.label}
                            pendingLabel={action.pendingLabel}
                            pending={isV2NotificationActionPending(
                              entry().id,
                              action.id
                            )}
                          />
                        </button>
                      )}
                    </For>
                    <Show when={entry().approvalId}>
                      <V2NotificationApprovalActions entry={entry()} />
                    </Show>
                    <Show when={entry().action === "apply_update"}>
                      <button
                        type="button"
                        class="v2-notification-action is-primary"
                        disabled={updateApplying()}
                        aria-busy={updateApplying() ? "true" : "false"}
                        onClick={() => applyUpdate()}
                      >
                        <V2NotificationActionLabel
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
                          class="v2-notification-action"
                          disabled={updateApplying()}
                          onClick={() => dismissV2NotificationPeek(entry().id)}
                        >
                          {t(msg("Later"))}
                        </button>
                      </Show>
                    </Show>
                    <Show when={entry().releaseNotesVersion}>
                      <button
                        type="button"
                        class="v2-notification-action"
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
                    class="v2-top-drawer-icon-button v2-top-drawer-dismiss"
                    disabled={
                      isV2NotificationPending(entry().id) ||
                      (entry().action === "apply_update" && updateApplying())
                    }
                    aria-label={t(msg("Dismiss: {{title}}"), {
                      title: entry().title,
                    })}
                    onClick={() => dismissV2NotificationPeek(entry().id)}
                  >
                    <X size={18} />
                  </button>
                </Show>
              </section>
            )
          }}
        </Show>
        <Show when={!topDrawerDialogOpen() && v2NotificationsPopoverOpen()}>
          <Loading
            fallback={
              <div class="v2-top-drawer-peek" role="status">
                {t(msg("Loading notifications…"))}
              </div>
            }
          >
            <V2NotificationsPopover />
          </Loading>
        </Show>
        <WhatsNew />
      </Portal>
    </>
  )
}
