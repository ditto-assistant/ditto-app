import {
  AudioLines,
  Camera,
  Copy,
  FileAudio,
  FileText,
  Grip,
  Image,
  Laptop,
  Mic,
  Monitor,
  Network,
  PanelBottom,
  Paperclip,
  Settings,
  Sparkles,
  Trash,
  WandSparkles,
} from "lucide-solid"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  JSX,
  Show,
} from "solid-js"
import type {
  ComposerShortcutId,
  MessageActionId,
} from "@/api/devicePreferences"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { useCameraAvailability } from "@/hooks/useCameraAvailability"
import { useDevicePreferences } from "@/hooks/useDevicePreferences"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import {
  COMPOSER_SHORTCUT_ORDER,
  getComposerShortcutLimit,
  getDefaultComposerShortcutIds,
  MESSAGE_ACTION_ORDER,
  normalizeMessageActionIds,
} from "@/lib/chatCustomization"
import { cn } from "@/lib/utils"

type ChatCustomizationDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
}

type DragPayload =
  | { kind: "composer"; id: ComposerShortcutId }
  | { kind: "action"; id: MessageActionId }

const shortcutMeta: Record<
  ComposerShortcutId,
  { label: string; hint: string; icon: typeof PanelBottom; tone: string }
> = {
  expand: {
    label: "Expand",
    hint: "Open the big composer",
    icon: PanelBottom,
    tone: "from-sky-500/20 to-cyan-500/5 text-sky-300 border-sky-400/30",
  },
  attachments: {
    label: "Attachments",
    hint: "Folder for media and files",
    icon: Paperclip,
    tone: "from-violet-500/20 to-fuchsia-500/5 text-violet-200 border-violet-400/30",
  },
  camera: {
    label: "Camera",
    hint: "Shoot right away",
    icon: Camera,
    tone: "from-emerald-500/20 to-teal-500/5 text-emerald-200 border-emerald-400/30",
  },
  photo_library: {
    label: "Photos",
    hint: "Pick from library",
    icon: Image,
    tone: "from-amber-500/20 to-orange-500/5 text-amber-100 border-amber-400/30",
  },
  pdf: {
    label: "PDF",
    hint: "Drop in documents",
    icon: FileText,
    tone: "from-rose-500/20 to-red-500/5 text-rose-100 border-rose-400/30",
  },
  audio_file: {
    label: "Audio file",
    hint: "Attach recordings",
    icon: FileAudio,
    tone: "from-pink-500/20 to-rose-500/5 text-pink-100 border-pink-400/30",
  },
  voice: {
    label: "Transcript",
    hint: "Inline voice input",
    icon: Mic,
    tone: "from-cyan-500/20 to-blue-500/5 text-cyan-100 border-cyan-400/30",
  },
  model: {
    label: "Model",
    hint: "Swap the model fast",
    icon: Sparkles,
    tone: "from-indigo-500/20 to-blue-500/5 text-indigo-100 border-indigo-400/30",
  },
  live_mode: {
    label: "Live mode",
    hint: "Jump into live voice",
    icon: AudioLines,
    tone: "from-green-500/20 to-lime-500/5 text-green-100 border-green-400/30",
  },
  settings: {
    label: "Settings",
    hint: "Open settings from chat",
    icon: Settings,
    tone: "from-slate-500/20 to-zinc-500/5 text-slate-100 border-slate-400/30",
  },
}

const messageActionMeta: Record<
  MessageActionId,
  { label: string; hint: string; icon: typeof Copy; tone: string }
> = {
  copy: {
    label: "Copy",
    hint: "Grab the text fast",
    icon: Copy,
    tone: "from-sky-500/20 to-cyan-500/5 text-sky-300 border-sky-400/30",
  },
  bookmark: {
    label: "Bookmark",
    hint: "Save standout replies",
    icon: Sparkles,
    tone: "from-amber-500/20 to-yellow-500/5 text-amber-100 border-amber-400/30",
  },
  show_memories: {
    label: "Memories",
    hint: "Open linked memories",
    icon: Network,
    tone: "from-violet-500/20 to-fuchsia-500/5 text-violet-200 border-violet-400/30",
  },
  delete: {
    label: "Delete",
    hint: "Remove a message pair",
    icon: Trash,
    tone: "from-rose-500/20 to-red-500/5 text-rose-100 border-rose-400/30",
  },
}

export function ChatCustomizationDialog(props: ChatCustomizationDialogProps) {
  const preferences = useDevicePreferences()
  const { info: cameraInfo } = useCameraAvailability()
  const isDesktop = useMediaQuery("(min-width: 1024px)")

  const options = () => ({
    hasCamera: cameraInfo().hasCamera,
    isDesktop: isDesktop() ?? false,
  })

  const [draftComposer, setDraftComposer] = createSignal<ComposerShortcutId[]>(
    []
  )
  const [draftActions, setDraftActions] = createSignal<MessageActionId[]>([])
  const [applyScope, setApplyScope] = createSignal<"device" | "all">("device")
  const [selectedComposer, setSelectedComposer] =
    createSignal<ComposerShortcutId | null>(null)
  const [selectedAction, setSelectedAction] =
    createSignal<MessageActionId | null>(null)
  const [dragging, setDragging] = createSignal<DragPayload | null>(null)

  createEffect(() => {
    if (!props.open) return
    setDraftComposer(preferences.getComposerShortcutIds(options()))
    setDraftActions(preferences.getInlineMessageActionIds())
    setApplyScope("device")
    setSelectedComposer(null)
    setSelectedAction(null)
    setDragging(null)
  })

  const composerLimit = createMemo(() => getComposerShortcutLimit(options()))
  const viewportLabel = createMemo(() =>
    options().isDesktop ? "Desktop" : "Mobile"
  )

  const availableShortcuts = createMemo(() =>
    COMPOSER_SHORTCUT_ORDER.filter((shortcutId) => {
      if (draftComposer().includes(shortcutId)) return false
      if (shortcutId === "camera" && !options().hasCamera) return false
      return true
    })
  )

  const availableMessageActions = createMemo(() =>
    MESSAGE_ACTION_ORDER.filter(
      (actionId) => !draftActions().includes(actionId)
    )
  )

  const save = () => {
    preferences.savePreferences({
      composerShortcutIds: draftComposer(),
      inlineMessageActionIds: normalizeMessageActionIds(draftActions()),
      applyToAllDevices: applyScope() === "all",
    })
    props.onOpenChange(false)
  }

  const resetComposer = () => {
    setDraftComposer(getDefaultComposerShortcutIds(options()))
    setSelectedComposer(null)
  }

  const resetActions = () => {
    setDraftActions(["copy"])
    setSelectedAction(null)
  }

  const insertComposerAt = (shortcutId: ComposerShortcutId, index: number) => {
    setDraftComposer((current) => {
      const without = current.filter((id) => id !== shortcutId)
      const next = [...without]
      const boundedIndex = Math.max(0, Math.min(index, next.length))
      next.splice(boundedIndex, 0, shortcutId)
      return next.slice(0, composerLimit())
    })
    setSelectedComposer(null)
  }

  const removeComposer = (shortcutId: ComposerShortcutId) => {
    setDraftComposer((current) => current.filter((id) => id !== shortcutId))
    if (selectedComposer() === shortcutId) setSelectedComposer(null)
  }

  const insertActionAt = (actionId: MessageActionId, index: number) => {
    setDraftActions((current) => {
      const without = current.filter((id) => id !== actionId)
      const next = [...without]
      const boundedIndex = Math.max(0, Math.min(index, next.length))
      next.splice(boundedIndex, 0, actionId)
      return normalizeMessageActionIds(next)
    })
    setSelectedAction(null)
  }

  const removeAction = (actionId: MessageActionId) => {
    setDraftActions((current) =>
      current.length <= 1 ? current : current.filter((id) => id !== actionId)
    )
    if (selectedAction() === actionId) setSelectedAction(null)
  }

  const handleComposerSlotClick = (index: number) => {
    const selected = selectedComposer()
    if (selected) {
      insertComposerAt(selected, index)
      return
    }
    const dragged = dragging()
    if (dragged?.kind === "composer") insertComposerAt(dragged.id, index)
  }

  const handleActionSlotClick = (index: number) => {
    const selected = selectedAction()
    if (selected) {
      insertActionAt(selected, index)
      return
    }
    const dragged = dragging()
    if (dragged?.kind === "action") insertActionAt(dragged.id, index)
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent
        hideCloseButton
        class="inset-0 top-0 left-0 h-dvh max-w-none translate-x-0 translate-y-0 rounded-none border-0 p-0"
      >
        <div class="relative flex h-full flex-col overflow-hidden bg-[radial-gradient(circle_at_top,_rgba(34,197,94,0.16),_transparent_28%),radial-gradient(circle_at_85%_10%,_rgba(59,130,246,0.18),_transparent_24%),linear-gradient(180deg,_rgba(7,10,18,0.98),_rgba(12,16,24,0.98))] text-white">
          <div class="pointer-events-none absolute inset-0 opacity-40 [background-image:linear-gradient(rgba(148,163,184,0.08)_1px,transparent_1px),linear-gradient(90deg,rgba(148,163,184,0.08)_1px,transparent_1px)] [background-size:28px_28px]" />

          <DialogHeader class="relative border-b border-white/10 px-5 pb-4 pt-[max(1.25rem,env(safe-area-inset-top))] text-left md:px-8">
            <div class="flex items-start justify-between gap-4">
              <div class="space-y-3">
                <div class="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs font-medium uppercase tracking-[0.22em] text-white/70">
                  <WandSparkles class="h-3.5 w-3.5" />
                  Edit Chat Controls
                </div>
                <div class="space-y-2">
                  <DialogTitle class="text-2xl font-semibold text-white md:text-3xl">
                    Build your {viewportLabel().toLowerCase()} chat dock
                  </DialogTitle>
                  <DialogDescription class="max-w-2xl text-sm leading-6 text-white/70 md:text-base">
                    Drag actions into the bar, pull them back out, or tap once
                    to pick up and tap again to drop. This is the foundation for
                    the more homescreen-style editor flow.
                  </DialogDescription>
                </div>
              </div>

              <Button
                type="button"
                variant="ghost"
                class="shrink-0 border border-white/10 bg-white/5 text-white hover:bg-white/10"
                onClick={() => props.onOpenChange(false)}
              >
                Close
              </Button>
            </div>
          </DialogHeader>

          <div class="relative flex-1 overflow-y-auto px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-4 md:px-8 md:pt-6">
            <div class="grid gap-6 xl:grid-cols-[1.2fr_0.8fr]">
              <section class="space-y-6 rounded-[2rem] border border-white/10 bg-white/6 p-4 shadow-2xl backdrop-blur-xl md:p-6">
                <div class="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div class="text-sm font-medium uppercase tracking-[0.2em] text-white/45">
                      Composer Layout
                    </div>
                    <div class="mt-1 flex items-center gap-2 text-lg font-semibold">
                      <Show
                        when={options().isDesktop}
                        fallback={<Laptop class="h-5 w-5 text-cyan-300" />}
                      >
                        <Monitor class="h-5 w-5 text-cyan-300" />
                      </Show>
                      {viewportLabel()} bar preview
                    </div>
                  </div>

                  <div class="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant={
                        applyScope() === "device" ? "secondary" : "ghost"
                      }
                      class="border border-white/10 bg-white/8 text-white hover:bg-white/12"
                      onClick={() => setApplyScope("device")}
                    >
                      This device
                    </Button>
                    <Button
                      type="button"
                      variant={applyScope() === "all" ? "secondary" : "ghost"}
                      class="border border-white/10 bg-white/8 text-white hover:bg-white/12"
                      onClick={() => setApplyScope("all")}
                    >
                      All devices
                    </Button>
                  </div>
                </div>

                <div class="rounded-[1.75rem] border border-white/10 bg-black/20 p-4 md:p-6">
                  <div class="mb-4 flex items-center justify-between gap-3 text-sm text-white/60">
                    <div>
                      Drag into any slot. Tap a tile first if you are on touch.
                    </div>
                    <div>
                      {draftComposer().length}/{composerLimit()} pinned
                    </div>
                  </div>

                  <div class="rounded-[1.5rem] border border-white/10 bg-white/5 p-3 shadow-inner shadow-black/20">
                    <div class="grid grid-cols-3 gap-3 sm:grid-cols-5 xl:grid-cols-6">
                      <For each={Array.from({ length: composerLimit() })}>
                        {(_, index) => {
                          const shortcutId = () => draftComposer()[index()]
                          return (
                            <DockSlot
                              active={selectedComposer() === shortcutId()}
                              filled={!!shortcutId()}
                              label={
                                shortcutId()
                                  ? shortcutMeta[shortcutId()!].label
                                  : "Drop here"
                              }
                              icon={
                                shortcutId()
                                  ? shortcutMeta[shortcutId()!].icon
                                  : PlusGhost
                              }
                              tone={
                                shortcutId()
                                  ? shortcutMeta[shortcutId()!].tone
                                  : "border-dashed border-white/15 bg-white/3 text-white/35"
                              }
                              onClick={() => handleComposerSlotClick(index())}
                              onRemove={
                                shortcutId()
                                  ? () => removeComposer(shortcutId()!)
                                  : undefined
                              }
                              onPickUp={
                                shortcutId()
                                  ? () => setSelectedComposer(shortcutId()!)
                                  : undefined
                              }
                              onDragOver={(event) => {
                                event.preventDefault()
                              }}
                              onDrop={(event) => {
                                event.preventDefault()
                                const payload = dragging()
                                if (payload?.kind === "composer") {
                                  insertComposerAt(payload.id, index())
                                }
                                setDragging(null)
                              }}
                            />
                          )
                        }}
                      </For>
                    </div>
                  </div>
                </div>

                <div class="grid gap-4 lg:grid-cols-[1.1fr_0.9fr]">
                  <PaletteSection
                    title="Shortcut tray"
                    subtitle="Everything you can drag into the bar"
                    action={
                      <Button
                        type="button"
                        variant="ghost"
                        class="border border-white/10 bg-white/5 text-white hover:bg-white/10"
                        onClick={resetComposer}
                      >
                        Reset
                      </Button>
                    }
                  >
                    <div class="grid gap-3 sm:grid-cols-2">
                      <For each={availableShortcuts()}>
                        {(shortcutId) => (
                          <PaletteCard
                            label={shortcutMeta[shortcutId].label}
                            hint={shortcutMeta[shortcutId].hint}
                            icon={shortcutMeta[shortcutId].icon}
                            tone={shortcutMeta[shortcutId].tone}
                            active={selectedComposer() === shortcutId}
                            draggable
                            onClick={() =>
                              setSelectedComposer(
                                selectedComposer() === shortcutId
                                  ? null
                                  : shortcutId
                              )
                            }
                            onDragStart={(event) => {
                              event.dataTransfer?.setData(
                                "text/plain",
                                shortcutId
                              )
                              setDragging({ kind: "composer", id: shortcutId })
                            }}
                            onDragEnd={() => setDragging(null)}
                          />
                        )}
                      </For>
                    </div>
                  </PaletteSection>

                  <PaletteSection
                    title="Remove from dock"
                    subtitle="Drag a shortcut here or pick it up and tap to pull it out"
                  >
                    <button
                      type="button"
                      class="flex h-full min-h-44 w-full flex-col items-center justify-center rounded-[1.5rem] border border-dashed border-white/15 bg-black/15 px-4 text-center transition hover:border-rose-400/40 hover:bg-rose-500/10"
                      onClick={() => {
                        const selected = selectedComposer()
                        if (selected) removeComposer(selected)
                      }}
                      onDragOver={(event) => event.preventDefault()}
                      onDrop={(event) => {
                        event.preventDefault()
                        const payload = dragging()
                        if (payload?.kind === "composer")
                          removeComposer(payload.id)
                        setDragging(null)
                      }}
                    >
                      <Trash class="mb-3 h-8 w-8 text-rose-300" />
                      <div class="font-medium">Drag here to remove</div>
                      <div class="mt-2 max-w-xs text-sm text-white/55">
                        Great for keeping the bar tight while still leaving
                        tools in the tray.
                      </div>
                    </button>
                  </PaletteSection>
                </div>
              </section>

              <section class="space-y-6 rounded-[2rem] border border-white/10 bg-white/6 p-4 shadow-2xl backdrop-blur-xl md:p-6">
                <div>
                  <div class="text-sm font-medium uppercase tracking-[0.2em] text-white/45">
                    Message Actions
                  </div>
                  <div class="mt-1 text-lg font-semibold">
                    Shape the inline actions row
                  </div>
                  <p class="mt-2 text-sm leading-6 text-white/65">
                    Put your most-used actions directly beside a message and let
                    everything else live behind the more menu.
                  </p>
                </div>

                <div class="rounded-[1.5rem] border border-white/10 bg-black/20 p-4">
                  <div class="mb-4 text-sm text-white/60">
                    Action rail preview
                  </div>
                  <div class="flex flex-wrap items-center gap-3 rounded-[1.25rem] border border-white/10 bg-white/5 p-3">
                    <For each={draftActions()}>
                      {(actionId, index) => (
                        <ActionPill
                          label={messageActionMeta[actionId].label}
                          icon={messageActionMeta[actionId].icon}
                          tone={messageActionMeta[actionId].tone}
                          active={selectedAction() === actionId}
                          onClick={() => handleActionSlotClick(index())}
                          onPickUp={() => setSelectedAction(actionId)}
                          onRemove={() => removeAction(actionId)}
                          onDragStart={(event) => {
                            event.dataTransfer?.setData("text/plain", actionId)
                            setDragging({ kind: "action", id: actionId })
                          }}
                          onDragEnd={() => setDragging(null)}
                          onDragOver={(event) => event.preventDefault()}
                          onDrop={(event) => {
                            event.preventDefault()
                            const payload = dragging()
                            if (payload?.kind === "action") {
                              insertActionAt(payload.id, index())
                            }
                            setDragging(null)
                          }}
                        />
                      )}
                    </For>
                    <div class="rounded-full border border-dashed border-white/15 px-4 py-2 text-sm text-white/45">
                      More
                    </div>
                  </div>
                </div>

                <PaletteSection
                  title="Action tray"
                  subtitle="Tap to pick up, then tap a slot to place"
                  action={
                    <Button
                      type="button"
                      variant="ghost"
                      class="border border-white/10 bg-white/5 text-white hover:bg-white/10"
                      onClick={resetActions}
                    >
                      Reset
                    </Button>
                  }
                >
                  <div class="grid gap-3 sm:grid-cols-2">
                    <For each={availableMessageActions()}>
                      {(actionId) => (
                        <PaletteCard
                          label={messageActionMeta[actionId].label}
                          hint={messageActionMeta[actionId].hint}
                          icon={messageActionMeta[actionId].icon}
                          tone={messageActionMeta[actionId].tone}
                          active={selectedAction() === actionId}
                          draggable
                          onClick={() =>
                            setSelectedAction(
                              selectedAction() === actionId ? null : actionId
                            )
                          }
                          onDragStart={(event) => {
                            event.dataTransfer?.setData("text/plain", actionId)
                            setDragging({ kind: "action", id: actionId })
                          }}
                          onDragEnd={() => setDragging(null)}
                        />
                      )}
                    </For>
                  </div>
                </PaletteSection>

                <div class="rounded-[1.5rem] border border-white/10 bg-black/20 p-4 text-sm text-white/65">
                  <div class="font-medium text-white">Save scope</div>
                  <div class="mt-2 leading-6">
                    Keep the edit local to this device, or push the same setup
                    to every signed-in device. Distinct mobile and desktop
                    persistence can layer on top of this model next.
                  </div>
                </div>
              </section>
            </div>
          </div>

          <div class="relative border-t border-white/10 bg-black/20 px-4 py-4 backdrop-blur-xl md:px-8">
            <div class="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
              <div class="text-sm text-white/60">
                Current focus: {viewportLabel().toLowerCase()} layout,{" "}
                {applyScope() === "all"
                  ? " syncing to all devices"
                  : " saving to this device"}
                .
              </div>
              <div class="flex flex-col gap-2 sm:flex-row">
                <Button
                  type="button"
                  variant="ghost"
                  class="border border-white/10 bg-white/5 text-white hover:bg-white/10"
                  onClick={() => props.onOpenChange(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  class="bg-white text-black hover:bg-white/90"
                  onClick={save}
                  disabled={preferences.isPending}
                >
                  Save chat dock
                </Button>
              </div>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function PaletteSection(props: {
  title: string
  subtitle: string
  action?: JSX.Element
  children: JSX.Element
}) {
  return (
    <div class="space-y-4 rounded-[1.5rem] border border-white/10 bg-black/15 p-4">
      <div class="flex items-start justify-between gap-3">
        <div>
          <div class="font-medium text-white">{props.title}</div>
          <div class="mt-1 text-sm text-white/55">{props.subtitle}</div>
        </div>
        {props.action}
      </div>
      {props.children}
    </div>
  )
}

function PaletteCard(props: {
  label: string
  hint: string
  icon: typeof PanelBottom
  tone: string
  active?: boolean
  draggable?: boolean
  onClick: () => void
  onDragStart?: (event: DragEvent) => void
  onDragEnd?: () => void
}) {
  const Icon = props.icon

  return (
    <button
      type="button"
      draggable={props.draggable}
      class={cn(
        "group flex items-center gap-3 rounded-[1.25rem] border bg-linear-to-br p-4 text-left transition hover:-translate-y-0.5 hover:bg-white/10",
        props.tone,
        props.active ? "ring-2 ring-white/50" : ""
      )}
      onClick={props.onClick}
      onDragStart={props.onDragStart}
      onDragEnd={props.onDragEnd}
    >
      <div class="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-white/10 bg-black/15">
        <Icon class="h-5 w-5" />
      </div>
      <div class="min-w-0 flex-1">
        <div class="flex items-center gap-2 font-medium text-white">
          {props.label}
          <Grip class="h-3.5 w-3.5 text-white/40" />
        </div>
        <div class="mt-1 text-sm text-white/60">{props.hint}</div>
      </div>
    </button>
  )
}

function DockSlot(props: {
  label: string
  icon: typeof PanelBottom
  tone: string
  filled: boolean
  active?: boolean
  onClick: () => void
  onPickUp?: () => void
  onRemove?: () => void
  onDragOver: (event: DragEvent) => void
  onDrop: (event: DragEvent) => void
}) {
  const Icon = props.icon

  return (
    <div
      role="button"
      tabindex={0}
      class={cn(
        "relative flex min-h-28 flex-col items-center justify-center rounded-[1.25rem] border bg-linear-to-br px-3 py-4 text-center transition",
        props.tone,
        props.active ? "ring-2 ring-white/55" : ""
      )}
      onClick={props.onClick}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault()
          props.onClick()
        }
      }}
      onDragOver={props.onDragOver}
      onDrop={props.onDrop}
    >
      <Show when={props.filled}>
        <div class="absolute right-2 top-2 flex gap-1">
          <button
            type="button"
            class="rounded-full border border-white/10 bg-black/20 p-1 text-white/60 hover:bg-black/30 hover:text-white"
            onClick={(event) => {
              event.stopPropagation()
              props.onPickUp?.()
            }}
            aria-label={`Pick up ${props.label}`}
          >
            <Grip class="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            class="rounded-full border border-white/10 bg-black/20 p-1 text-white/60 hover:bg-black/30 hover:text-white"
            onClick={(event) => {
              event.stopPropagation()
              props.onRemove?.()
            }}
            aria-label={`Remove ${props.label}`}
          >
            <Trash class="h-3.5 w-3.5" />
          </button>
        </div>
      </Show>

      <div class="flex h-12 w-12 items-center justify-center rounded-2xl border border-white/10 bg-black/15">
        <Icon class="h-5 w-5" />
      </div>
      <div class="mt-3 text-sm font-medium text-white">{props.label}</div>
      <div class="mt-1 text-xs text-white/50">
        {props.filled ? "Tap grip to move" : "Tap or drop here"}
      </div>
    </div>
  )
}

function ActionPill(props: {
  label: string
  icon: typeof Copy
  tone: string
  active?: boolean
  onClick: () => void
  onPickUp: () => void
  onRemove: () => void
  onDragStart: (event: DragEvent) => void
  onDragEnd: () => void
  onDragOver: (event: DragEvent) => void
  onDrop: (event: DragEvent) => void
}) {
  const Icon = props.icon

  return (
    <div
      role="button"
      tabindex={0}
      draggable
      class={cn(
        "group flex items-center gap-2 rounded-full border bg-linear-to-r px-3 py-2 text-sm transition hover:-translate-y-0.5",
        props.tone,
        props.active ? "ring-2 ring-white/50" : ""
      )}
      onClick={props.onClick}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault()
          props.onClick()
        }
      }}
      onDragStart={props.onDragStart}
      onDragEnd={props.onDragEnd}
      onDragOver={props.onDragOver}
      onDrop={props.onDrop}
    >
      <Icon class="h-4 w-4" />
      <span class="font-medium text-white">{props.label}</span>
      <button
        type="button"
        class="rounded-full bg-black/20 p-1 text-white/60 hover:bg-black/30 hover:text-white"
        onClick={(event) => {
          event.stopPropagation()
          props.onPickUp()
        }}
        aria-label={`Pick up ${props.label}`}
      >
        <Grip class="h-3 w-3" />
      </button>
      <button
        type="button"
        class="rounded-full bg-black/20 p-1 text-white/60 hover:bg-black/30 hover:text-white"
        onClick={(event) => {
          event.stopPropagation()
          props.onRemove()
        }}
        aria-label={`Remove ${props.label}`}
      >
        <Trash class="h-3 w-3" />
      </button>
    </div>
  )
}

function PlusGhost(props: { class?: string }) {
  return <div class={cn("text-lg font-light", props.class)}>+</div>
}
