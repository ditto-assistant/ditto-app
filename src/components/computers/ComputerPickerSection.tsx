import {
  Activity,
  Check,
  ChevronDown,
  ChevronUp,
  Laptop,
  Monitor,
  OctagonX,
  RefreshCw,
  SlidersHorizontal,
} from "lucide-solid"
import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  Show,
} from "solid-js"
import type { Computer } from "@/api/computers"
import { FLAG_LOCAL_COMPUTERS } from "@/api/features"
import { CloudComputerPrice } from "@/components/computers/CloudComputerPrice"
import { ComputerSettingsDialog } from "@/components/computers/ComputerSettingsDialog"
import {
  computerPresenceMeta,
  computerSubtitle,
  formatComputerTimestamp,
} from "@/components/computers/computerStatus"
import "@/components/computers/ComputerPicker.css"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import {
  useChatComputerActions,
  useComputers,
  useSelectChatComputer,
  useSetPrimaryComputer,
  useStopAllComputers,
} from "@/hooks/useComputers"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { useCachedFeature } from "@/hooks/useFeatures"
import {
  browserOpen,
  requestBrowser,
  requestLocalComputerLiveView,
} from "@/hooks/useHomeScreen"
import { useThreads } from "@/hooks/useThreads"
import { msg, T, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"
import { toast } from "@/lib/toast"

export interface ComputerPickerSectionProps {
  onOpen?: () => void
  threadId?: string
  kgId?: string
}

/**
 * Unified computer picker for chat details (DITTO-3256). Lists the chat's
 * cloud computer alongside every enrolled, non-revoked Mac with live presence,
 * server-persisted per-chat selection, per-Mac settings, and a Stop-all
 * safety switch. Gated behind `local_computers` by its caller.
 */
export function ComputerPickerSection(props: ComputerPickerSectionProps) {
  const t = useT()
  const titleId = createUniqueId()
  const confirm = useConfirmationDialog()
  const localComputersEnabled = useCachedFeature(FLAG_LOCAL_COMPUTERS)
  const { activeThreadId } = useThreads()
  const activeKgId = useActiveGraphKgID()

  const threadId = () => props.threadId ?? activeThreadId() ?? "main"
  const kgId = () => props.kgId ?? activeKgId() ?? ""

  const {
    query,
    computers,
    selectedComputerId,
    primaryComputerId,
    defaultComputerId,
    selectedComputer,
  } = useComputers(threadId, kgId)
  const selectMutation = useSelectChatComputer(threadId, kgId)
  const setPrimaryMutation = useSetPrimaryComputer()
  const stopAllMutation = useStopAllComputers(threadId, kgId)

  // Track only the primitive ID so we never stash a live query proxy in a signal.
  const [settingsComputerId, setSettingsComputerId] = createSignal<
    string | null
  >(null)
  const [activityOpen, setActivityOpen] = createSignal(false)

  const {
    query: taskActionsQuery,
    actions: taskActions,
    nextBefore: taskActionsNextBefore,
    loadingOlder: taskActionsLoadingOlder,
    loadOlder: loadOlderTaskActions,
  } = useChatComputerActions(threadId, () => activityOpen())

  const handleLoadOlderActions = async () => {
    try {
      await loadOlderTaskActions()
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't load older activity")),
        where: "Chat details › Computers",
      })
    }
  }

  const isPrimaryCloud = createMemo(() => {
    const primary = primaryComputerId()
    const def = defaultComputerId()
    return !primary || !def || primary === def
  })

  const handleResetCloudPrimary = async () => {
    if (setPrimaryMutation.isPending) return
    try {
      await setPrimaryMutation.mutate("cloud")
      toast.success(t(msg("Cloud computer set as default.")))
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't update default computer")),
        where: "Chat details › Computers",
      })
    }
  }

  const settingsComputer = createMemo<Computer | undefined>(() => {
    const id = settingsComputerId()
    if (!id) return undefined
    return computers().find((item) => item.id === id)
  })

  // Clear the stored settings ID if the computer disappears on refetch (e.g.
  // revoked from another device) so the dialog cannot silently pop back open
  // if that ID ever returns later.
  createEffect(
    () => ({ id: settingsComputerId(), found: !!settingsComputer() }),
    ({ id, found }) => {
      if (id !== null && !found) {
        setSettingsComputerId(null)
      }
    }
  )

  const hasLocalComputers = createMemo(() =>
    computers().some((item) => item.kind === "local")
  )

  const handleSelect = async (computer: Computer) => {
    if (selectMutation.isPending) return
    if (computer.id === selectedComputerId()) return
    const computerId = computer.id
    const label = computer.displayName || computer.name
    try {
      await selectMutation.mutate(computerId)
      toast.success(t(msg("Using {{name}} for this chat"), { name: label }))
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't switch computer")),
        where: "Chat details › Computers",
      })
    }
  }

  const handleStopAll = async () => {
    if (stopAllMutation.isPending) return
    const ok = await confirm.requestConfirmation({
      title: t(msg("Stop all computers?")),
      content: t(
        msg(
          "This pauses Ditto on every enrolled Mac, revokes all temporary grants, cancels pending computer approvals, and checkpoints your cloud computer."
        )
      ),
      confirmLabel: t(msg("Stop all computers")),
      variant: "destructive",
    })
    if (!ok) return
    try {
      const result = await stopAllMutation.mutate()
      const parts: string[] = []
      if (result.disabledCount > 0) {
        parts.push(
          result.disabledCount === 1
            ? t(msg("1 Mac paused"))
            : t(msg("{{count}} Macs paused"), { count: result.disabledCount })
        )
      }
      if (result.revokedGrantsCount > 0) {
        parts.push(
          result.revokedGrantsCount === 1
            ? t(msg("1 grant revoked"))
            : t(msg("{{count}} grants revoked"), {
                count: result.revokedGrantsCount,
              })
        )
      }
      if (result.cancelledApprovalsCount > 0) {
        parts.push(
          result.cancelledApprovalsCount === 1
            ? t(msg("1 approval cancelled"))
            : t(msg("{{count}} approvals cancelled"), {
                count: result.cancelledApprovalsCount,
              })
        )
      }
      if (result.cloudPaused) {
        parts.push(t(msg("cloud computer stopped")))
      }
      toast.success(
        parts.length > 0
          ? parts.join(" · ")
          : t(msg("All computers are already stopped."))
      )
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't stop all computers")),
        where: "Chat details › Computers",
      })
    }
  }

  return (
    <>
      <section
        class="computer-picker"
        aria-labelledby={titleId}
        data-testid="computer-picker"
      >
        <header class="computer-picker__header">
          <h3 id={titleId} class="computer-picker__title">
            <T>Computers</T>
          </h3>
          <Show when={selectedComputer()}>
            {(current) => (
              <span
                class="computer-picker__active-pill"
                data-testid="computer-picker-selected-pill"
              >
                <span
                  class="computer-picker__dot"
                  data-tone={computerPresenceMeta(current(), t).tone}
                  aria-hidden="true"
                />
                <span class="truncate">
                  {t(msg("This chat: {{name}}"), {
                    name: current().displayName || current().name,
                  })}
                </span>
              </span>
            )}
          </Show>
        </header>

        <Show
          when={computers().length > 0}
          fallback={
            <Show
              when={query.isError}
              fallback={
                <Show
                  when={query.isPending}
                  fallback={
                    <div class="computer-picker__error" role="status">
                      <span>
                        <T>No computers available.</T>
                      </span>
                      <button
                        type="button"
                        class="computer-picker__action"
                        onClick={() => void query.refetch()}
                      >
                        <RefreshCw size={12} aria-hidden="true" />{" "}
                        <T>Refresh</T>
                      </button>
                    </div>
                  }
                >
                  <div class="computer-picker__error" role="status">
                    <span>
                      <T>Checking computers…</T>
                    </span>
                  </div>
                </Show>
              }
            >
              <div class="computer-picker__error" role="alert">
                <span>
                  <T>Couldn’t load computers.</T>
                </span>
                <button
                  type="button"
                  class="computer-picker__action"
                  onClick={() => void query.refetch()}
                >
                  <RefreshCw size={12} aria-hidden="true" /> <T>Retry</T>
                </button>
              </div>
            </Show>
          }
        >
          <ul class="computer-picker__list" aria-label={t(msg("Computers"))}>
            <For each={computers()}>
              {(computer) => {
                const isSelected = () => computer.id === selectedComputerId()
                const isPrimary = () =>
                  Boolean(computer.isPrimary) ||
                  computer.id === primaryComputerId()
                const meta = () => computerPresenceMeta(computer, t)
                const label = () => computer.displayName || computer.name
                const sub = () =>
                  computerSubtitle(computer, t, {
                    browserIsOpen: browserOpen(),
                  })

                return (
                  <li
                    class="computer-picker__item"
                    data-selected={isSelected() ? "true" : "false"}
                    data-computer-kind={computer.kind}
                    data-computer-id={computer.id}
                    data-testid={
                      computer.kind === "cloud"
                        ? "computer-row-cloud"
                        : `computer-row-local-${computer.hostId ?? computer.id}`
                    }
                  >
                    <button
                      type="button"
                      class="computer-picker__select"
                      aria-pressed={isSelected() ? "true" : "false"}
                      disabled={selectMutation.isPending}
                      onClick={() => void handleSelect(computer)}
                    >
                      <span
                        class="computer-picker__icon-wrap"
                        aria-hidden="true"
                      >
                        <Show
                          when={computer.kind === "cloud"}
                          fallback={<Laptop size={17} />}
                        >
                          <Monitor size={17} />
                        </Show>
                        <span
                          class="computer-picker__dot"
                          data-tone={meta().tone}
                        />
                      </span>

                      <span class="computer-picker__copy">
                        <span class="computer-picker__name-row">
                          <span class="computer-picker__name">{label()}</span>
                          <Show when={isPrimary()}>
                            <span
                              class="computer-picker__default-pill"
                              data-testid={
                                computer.kind === "cloud"
                                  ? "computer-primary-badge-cloud"
                                  : `computer-primary-badge-${computer.hostId ?? computer.id}`
                              }
                            >
                              <T>Default</T>
                            </span>
                          </Show>
                          <Show when={isSelected()}>
                            <span
                              class="computer-picker__check"
                              aria-label={t(msg("Selected for this chat"))}
                            >
                              <Check size={14} aria-hidden="true" />
                            </span>
                          </Show>
                        </span>
                        <span
                          class="computer-picker__sub"
                          data-tone={meta().tone}
                        >
                          {sub()}
                        </span>
                        <Show when={computer.kind === "cloud"}>
                          <CloudComputerPrice
                            kgId={props.kgId ?? activeKgId()}
                          />
                        </Show>
                      </span>
                    </button>

                    <Show
                      when={computer.kind === "cloud"}
                      fallback={
                        <div class="flex shrink-0 items-center gap-1">
                          <Show when={localComputersEnabled()}>
                            <button
                              type="button"
                              class="computer-picker__action"
                              data-testid={`computer-row-view-${computer.hostId ?? computer.id}`}
                              aria-label={t(msg("View {{name}} live"), {
                                name: label(),
                              })}
                              onClick={() => {
                                if (!localComputersEnabled()) return
                                requestLocalComputerLiveView({
                                  computerId: computer.id,
                                  computerName: label(),
                                })
                                props.onOpen?.()
                              }}
                            >
                              <T>View</T>
                            </button>
                          </Show>
                          <button
                            type="button"
                            class="computer-picker__icon-btn"
                            aria-label={t(msg("Settings for {{name}}"), {
                              name: label(),
                            })}
                            title={t(msg("Computer settings"))}
                            data-testid={`computer-row-settings-${computer.hostId ?? computer.id}`}
                            onClick={() => setSettingsComputerId(computer.id)}
                          >
                            <SlidersHorizontal size={15} aria-hidden="true" />
                          </button>
                        </div>
                      }
                    >
                      <button
                        type="button"
                        class="computer-picker__action"
                        onClick={() => {
                          requestBrowser()
                          props.onOpen?.()
                        }}
                      >
                        {browserOpen() ? t(msg("Show")) : t(msg("Open"))}
                      </button>
                    </Show>
                  </li>
                )
              }}
            </For>
          </ul>

          <Show when={activityOpen()}>
            <div
              class="computer-picker__activity-panel"
              data-testid="computer-task-activity-panel"
            >
              <Show
                when={taskActions().length > 0}
                fallback={
                  <Show
                    when={taskActionsQuery.isError}
                    fallback={
                      <p class="computer-picker__activity-empty">
                        {taskActionsQuery.isPending ? (
                          <T>Loading task activity…</T>
                        ) : (
                          <T>No computer actions recorded in this chat yet.</T>
                        )}
                      </p>
                    }
                  >
                    <div class="computer-picker__error" role="alert">
                      <span>
                        <T>Couldn’t load task activity.</T>
                      </span>
                      <button
                        type="button"
                        class="computer-picker__action"
                        onClick={() => void taskActionsQuery.refetch()}
                      >
                        <RefreshCw size={12} aria-hidden="true" /> <T>Retry</T>
                      </button>
                    </div>
                  </Show>
                }
              >
                <ul
                  class="computer-picker__activity-list"
                  data-testid="computer-task-activity-list"
                >
                  <For each={taskActions()}>
                    {(item) => {
                      const compLabel = () =>
                        item.computerName ||
                        (item.computerKind === "cloud"
                          ? t(msg("Cloud computer"))
                          : item.computerId)
                      return (
                        <li
                          class="computer-picker__activity-row"
                          data-testid={`computer-task-activity-item-${item.id}`}
                        >
                          <div class="computer-picker__activity-top">
                            <span
                              class="computer-picker__activity-computer"
                              data-computer-kind={item.computerKind ?? "local"}
                            >
                              <Show
                                when={item.computerKind === "cloud"}
                                fallback={
                                  <Laptop size={11} aria-hidden="true" />
                                }
                              >
                                <Monitor size={11} aria-hidden="true" />
                              </Show>
                              <span>{compLabel()}</span>
                            </span>
                            <span class="computer-picker__activity-time">
                              {formatComputerTimestamp(item.createdAt)}
                            </span>
                          </div>
                          <p class="computer-picker__activity-summary">
                            {item.summary || item.toolName}
                          </p>
                          <div class="computer-picker__activity-meta">
                            <span>{item.decision}</span>
                            <Show when={item.outcome}>
                              <span>· {item.outcome}</span>
                            </Show>
                          </div>
                        </li>
                      )
                    }}
                  </For>
                </ul>
                <Show when={taskActionsNextBefore()}>
                  <div class="mt-2 flex justify-center">
                    <button
                      type="button"
                      class="computer-picker__action"
                      disabled={taskActionsLoadingOlder()}
                      onClick={() => void handleLoadOlderActions()}
                      data-testid="computer-task-activity-load-older"
                    >
                      {taskActionsLoadingOlder() ? (
                        <T>Loading…</T>
                      ) : (
                        <T>Load older</T>
                      )}
                    </button>
                  </div>
                </Show>
              </Show>
            </div>
          </Show>

          <footer class="computer-picker__footer">
            <div class="computer-picker__footer-left">
              <button
                type="button"
                class="computer-picker__activity-toggle"
                aria-expanded={activityOpen() ? "true" : "false"}
                onClick={() => setActivityOpen((prev) => !prev)}
                data-testid="computer-task-activity-toggle"
              >
                <Activity size={12} aria-hidden="true" />
                <T>Task activity</T>
                <Show
                  when={activityOpen()}
                  fallback={<ChevronDown size={12} aria-hidden="true" />}
                >
                  <ChevronUp size={12} aria-hidden="true" />
                </Show>
              </button>
              <Show when={!isPrimaryCloud()}>
                <button
                  type="button"
                  class="computer-picker__activity-toggle"
                  disabled={setPrimaryMutation.isPending}
                  onClick={() => void handleResetCloudPrimary()}
                  data-testid="computer-reset-cloud-primary"
                >
                  <T>Use Cloud as default</T>
                </button>
              </Show>
              <Show when={!hasLocalComputers()}>
                <p class="computer-picker__hint">
                  <T>Enroll a Mac in Ditto Desktop to list it here.</T>
                </p>
              </Show>
            </div>

            <button
              type="button"
              class="computer-picker__stop"
              disabled={stopAllMutation.isPending}
              onClick={() => void handleStopAll()}
              data-testid="computer-stop-all"
            >
              <OctagonX size={13} aria-hidden="true" />
              <T>Stop all</T>
            </button>
          </footer>
        </Show>
      </section>

      <ComputerSettingsDialog
        computer={settingsComputer()}
        primaryComputerId={primaryComputerId()}
        open={settingsComputerId() !== null}
        onOpenChange={(open) => {
          if (!open) setSettingsComputerId(null)
        }}
      />
    </>
  )
}
