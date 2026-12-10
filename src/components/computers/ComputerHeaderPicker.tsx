import {
  Check,
  ChevronDown,
  Laptop,
  Monitor,
  OctagonX,
  RefreshCw,
  SlidersHorizontal,
} from "lucide-solid"
import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import type { Computer } from "@/api/computers"
import { FLAG_LOCAL_COMPUTERS } from "@/api/features"
import { ComputerSettingsDialog } from "@/components/computers/ComputerSettingsDialog"
import {
  computerPresenceMeta,
  computerSubtitle,
} from "@/components/computers/computerStatus"
import "@/components/computers/ComputerPicker.css"
import {
  Popover,
  PopoverContent,
  PopoverPortal,
  PopoverTrigger,
} from "@/components/ui/popover"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import {
  useComputers,
  useSelectChatComputer,
  useStopAllComputers,
} from "@/hooks/useComputers"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { useCachedFeature } from "@/hooks/useFeatures"
import {
  requestBrowser,
  requestedLocalComputer,
  requestLocalComputerLiveView,
  setBrowserMinimized,
} from "@/hooks/useHomeScreen"
import { useThreads } from "@/hooks/useThreads"
import { msg, T, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"
import { toast } from "@/lib/toast"

export interface ComputerHeaderPickerProps {
  /** Fallback dot class from the live stream when computers haven't loaded yet. */
  streamStatusDotClass?: string
}

/**
 * Compact computer picker in the live-computer window header (`BrowserSurface`)
 * when `local_computers` is ON (DITTO-3256). Selecting a computer updates the
 * active chat's server-side choice without closing the live window.
 */
export function ComputerHeaderPicker(props: ComputerHeaderPickerProps) {
  const t = useT()
  const confirm = useConfirmationDialog()
  const localComputersEnabled = useCachedFeature(FLAG_LOCAL_COMPUTERS)
  const { activeThreadId } = useThreads()
  const activeKgId = useActiveGraphKgID()

  const threadId = () => activeThreadId() ?? "main"
  const kgId = () => activeKgId() ?? ""

  const {
    query,
    computers,
    selectedComputerId,
    primaryComputerId,
    selectedComputer,
  } = useComputers(threadId, kgId)
  const selectMutation = useSelectChatComputer(threadId, kgId)
  const stopAllMutation = useStopAllComputers(threadId, kgId)

  const [popoverOpen, setPopoverOpen] = createSignal(false)
  const [settingsComputerId, setSettingsComputerId] = createSignal<
    string | null
  >(null)
  const [minimizedForSettings, setMinimizedForSettings] = createSignal(false)

  const settingsComputer = createMemo<Computer | undefined>(() => {
    const id = settingsComputerId()
    if (!id) return undefined
    return computers().find((item) => item.id === id)
  })

  createEffect(
    () => ({ id: settingsComputerId(), found: !!settingsComputer() }),
    ({ id, found }) => {
      if (id !== null && !found) {
        setSettingsComputerId(null)
        if (minimizedForSettings()) {
          setMinimizedForSettings(false)
          if (typeof setBrowserMinimized === "function") {
            setBrowserMinimized(false)
          }
        }
      }
    }
  )

  const viewedComputer = () => {
    const localReq = requestedLocalComputer?.()
    if (localReq) {
      return computers().find((item) => item.id === localReq.computerId)
    }
    return selectedComputer()
  }

  const activeLabel = () => {
    const localReq = requestedLocalComputer?.()
    const current = viewedComputer()
    if (current) return current.displayName || current.name
    if (localReq?.computerName) return localReq.computerName
    return t(msg("Live computer"))
  }

  const activeTone = () => {
    const current = viewedComputer()
    return current ? computerPresenceMeta(current, t).tone : undefined
  }

  const switchLiveViewTo = (computer: Computer, label: string) => {
    if (computer.kind === "local") {
      if (!localComputersEnabled()) return
      requestLocalComputerLiveView({
        computerId: computer.id,
        computerName: label,
      })
    } else {
      requestBrowser()
    }
  }

  const handleSelect = async (computer: Computer) => {
    if (selectMutation.isPending) return
    const computerId = computer.id
    const label = computer.displayName || computer.name
    if (computerId === selectedComputerId()) {
      switchLiveViewTo(computer, label)
      setPopoverOpen(false)
      return
    }
    try {
      await selectMutation.mutate(computerId)
      switchLiveViewTo(computer, label)
      setPopoverOpen(false)
      toast.success(t(msg("Using {{name}} for this chat"), { name: label }))
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't switch computer")),
        where: "Live computer › Computers",
      })
    }
  }

  const handleOpenSettings = (computerId: string) => {
    setPopoverOpen(false)
    // Minimize the z-[90] live window so the settings dialog and its backdrop
    // stay unobstructed without dropping the live session.
    if (typeof setBrowserMinimized === "function") {
      setBrowserMinimized(true)
      setMinimizedForSettings(true)
    }
    setSettingsComputerId(computerId)
  }

  const handleStopAll = async () => {
    if (stopAllMutation.isPending) return
    setPopoverOpen(false)
    const ok = await confirm.requestConfirmation({
      title: t(msg("Stop all computers?")),
      content: t(
        msg(
          "This pauses Ditto on every enrolled Mac and checkpoints your cloud computer. You can re-enable any Mac from its settings at any time."
        )
      ),
      confirmLabel: t(msg("Stop all computers")),
      variant: "destructive",
    })
    if (!ok) return
    try {
      await stopAllMutation.mutate()
      toast.success(t(msg("All computers stopped.")))
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't stop all computers")),
        where: "Live computer › Computers",
      })
    }
  }

  return (
    <>
      <Popover open={popoverOpen()} onOpenChange={setPopoverOpen}>
        <PopoverTrigger
          as="button"
          type="button"
          data-computer-picker="true"
          data-testid="browser-computer-picker"
          aria-label={t(msg("Choose computer: {{name}}"), {
            name: activeLabel(),
          })}
          class="inline-flex h-7 max-w-52 items-center gap-1.5 rounded-md px-1.5 text-xs font-medium text-foreground/90 transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring motion-reduce:transition-none"
        >
          <Show
            when={activeTone()}
            fallback={
              <span
                class={
                  props.streamStatusDotClass ??
                  "size-2 shrink-0 rounded-full bg-emerald-500"
                }
                aria-hidden="true"
              />
            }
          >
            {(tone) => (
              <span
                class="computer-picker__dot"
                data-tone={tone()}
                aria-hidden="true"
              />
            )}
          </Show>
          <span class="truncate">{activeLabel()}</span>
          <ChevronDown
            size={13}
            class="shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
        </PopoverTrigger>

        <PopoverPortal>
          <PopoverContent
            class="z-[95] w-80 p-2.5"
            data-computer-picker="true"
            data-testid="browser-computer-picker-popover"
          >
            <div class="mb-2 flex items-center justify-between gap-2 px-1">
              <span class="text-xs font-semibold text-foreground">
                <T>Computers</T>
              </span>
              <span class="text-[11px] text-muted-foreground">
                <T>This chat</T>
              </span>
            </div>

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
                      <p class="px-1 py-2 text-xs text-muted-foreground">
                        <T>Checking computers…</T>
                      </p>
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
              <ul class="computer-picker__list">
                <For each={computers()}>
                  {(computer) => {
                    const isSelected = () =>
                      computer.id === selectedComputerId()
                    const meta = () => computerPresenceMeta(computer, t)
                    const label = () => computer.displayName || computer.name

                    return (
                      <li
                        class="computer-picker__item"
                        data-selected={isSelected() ? "true" : "false"}
                        data-computer-kind={computer.kind}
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
                              fallback={<Laptop size={16} />}
                            >
                              <Monitor size={16} />
                            </Show>
                            <span
                              class="computer-picker__dot"
                              data-tone={meta().tone}
                            />
                          </span>
                          <span class="computer-picker__copy">
                            <span class="computer-picker__name-row">
                              <span class="computer-picker__name">
                                {label()}
                              </span>
                              <Show when={isSelected()}>
                                <span class="computer-picker__check">
                                  <Check size={13} aria-hidden="true" />
                                </span>
                              </Show>
                            </span>
                            <span
                              class="computer-picker__sub"
                              data-tone={meta().tone}
                            >
                              {computerSubtitle(computer, t)}
                            </span>
                          </span>
                        </button>

                        <Show when={computer.kind === "local"}>
                          <button
                            type="button"
                            class="computer-picker__icon-btn"
                            aria-label={t(msg("Settings for {{name}}"), {
                              name: label(),
                            })}
                            onClick={() => handleOpenSettings(computer.id)}
                          >
                            <SlidersHorizontal size={14} aria-hidden="true" />
                          </button>
                        </Show>
                      </li>
                    )
                  }}
                </For>
              </ul>

              <div class="mt-2 flex items-center justify-end border-t border-border/70 pt-2">
                <button
                  type="button"
                  class="computer-picker__stop"
                  disabled={stopAllMutation.isPending}
                  onClick={() => void handleStopAll()}
                >
                  <OctagonX size={13} aria-hidden="true" />
                  <T>Stop all computers</T>
                </button>
              </div>
            </Show>
          </PopoverContent>
        </PopoverPortal>
      </Popover>

      <ComputerSettingsDialog
        computer={settingsComputer()}
        primaryComputerId={primaryComputerId()}
        open={settingsComputerId() !== null}
        onOpenChange={(open) => {
          if (!open) {
            setSettingsComputerId(null)
            if (minimizedForSettings()) {
              setMinimizedForSettings(false)
              if (typeof setBrowserMinimized === "function") {
                setBrowserMinimized(false)
              }
            }
          }
        }}
      />
    </>
  )
}
