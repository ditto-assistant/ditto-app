import {
  AudioLines,
  Camera,
  ChevronLeft,
  ChevronRight,
  Copy,
  FileAudio,
  FileText,
  Image,
  Mic,
  Network,
  PanelBottom,
  Paperclip,
  Plus,
  Settings,
  Sparkles,
  Trash,
} from "lucide-solid"
import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import type {
  ComposerShortcutId,
  MessageActionId,
} from "@/api/devicePreferences"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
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
  normalizeMessageActionIds,
} from "@/lib/chatCustomization"
import { cn } from "@/lib/utils"

type ChatCustomizationDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
}

const shortcutMeta: Record<
  ComposerShortcutId,
  { label: string; description: string; icon: typeof PanelBottom }
> = {
  expand: {
    label: "Expand",
    description: "Open the full composer",
    icon: PanelBottom,
  },
  attachments: {
    label: "Attachments",
    description: "Photo, PDF, and audio picker",
    icon: Paperclip,
  },
  camera: {
    label: "Camera",
    description: "Open the camera directly",
    icon: Camera,
  },
  photo_library: {
    label: "Photo",
    description: "Pick from your photo library",
    icon: Image,
  },
  pdf: {
    label: "PDF",
    description: "Attach a PDF file",
    icon: FileText,
  },
  audio_file: {
    label: "Audio file",
    description: "Attach an audio recording",
    icon: FileAudio,
  },
  voice: {
    label: "Transcript",
    description: "Start inline voice transcription",
    icon: Mic,
  },
  model: {
    label: "Model",
    description: "Switch the active model",
    icon: Sparkles,
  },
  live_mode: {
    label: "Live mode",
    description: "Open live voice mode",
    icon: AudioLines,
  },
  settings: {
    label: "Settings",
    description: "Open the settings modal",
    icon: Settings,
  },
}

const messageActionMeta: Record<
  MessageActionId,
  { label: string; description: string; icon: typeof Copy }
> = {
  copy: {
    label: "Copy",
    description: "Copy message text",
    icon: Copy,
  },
  bookmark: {
    label: "Bookmark",
    description: "Save a message to your library",
    icon: Sparkles,
  },
  show_memories: {
    label: "Show memories",
    description: "Open related memories",
    icon: Network,
  },
  delete: {
    label: "Delete",
    description: "Delete a message pair",
    icon: Trash,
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

  createEffect(() => {
    if (!props.open) return
    setDraftComposer(preferences.getComposerShortcutIds(options()))
    setDraftActions(preferences.getInlineMessageActionIds())
    setApplyScope("device")
  })

  const composerLimit = createMemo(() => getComposerShortcutLimit(options()))
  const availableShortcuts = createMemo(() =>
    COMPOSER_SHORTCUT_ORDER.filter((shortcutId) => {
      if (draftComposer().includes(shortcutId)) return false
      if (shortcutId === "camera" && !options().hasCamera) return false
      return true
    })
  )

  const availableMessageActions = createMemo(() =>
    (Object.keys(messageActionMeta) as MessageActionId[]).filter(
      (actionId) => !draftActions().includes(actionId)
    )
  )

  const moveComposerShortcut = (
    shortcutId: ComposerShortcutId,
    delta: number
  ) => {
    const current = [...draftComposer()]
    const index = current.indexOf(shortcutId)
    const nextIndex = index + delta
    if (index === -1 || nextIndex < 0 || nextIndex >= current.length) return
    ;[current[index], current[nextIndex]] = [current[nextIndex], current[index]]
    setDraftComposer(current)
  }

  const moveMessageAction = (actionId: MessageActionId, delta: number) => {
    const current = [...draftActions()]
    const index = current.indexOf(actionId)
    const nextIndex = index + delta
    if (index === -1 || nextIndex < 0 || nextIndex >= current.length) return
    ;[current[index], current[nextIndex]] = [current[nextIndex], current[index]]
    setDraftActions(current)
  }

  const save = () => {
    preferences.savePreferences({
      composerShortcutIds: draftComposer(),
      inlineMessageActionIds: normalizeMessageActionIds(draftActions()),
      applyToAllDevices: applyScope() === "all",
    })
    props.onOpenChange(false)
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent class="max-w-3xl max-h-[85vh] overflow-y-auto p-0">
        <DialogHeader class="px-6 pt-6">
          <DialogTitle>Customize your chat controls</DialogTitle>
          <DialogDescription>
            Pin the tools you use most and choose which message actions stay one
            tap away.
          </DialogDescription>
        </DialogHeader>

        <div class="space-y-6 px-6 pb-2">
          <div class="rounded-xl border bg-muted/20 p-4 space-y-3">
            <div class="flex items-center justify-between gap-3">
              <div>
                <div class="font-medium">Apply changes to</div>
                <div class="text-sm text-muted-foreground">
                  Save only for this device, or push the same layout to every
                  signed-in device.
                </div>
              </div>
              <div class="grid grid-cols-2 gap-2">
                <Button
                  type="button"
                  variant={applyScope() === "device" ? "default" : "outline"}
                  onClick={() => setApplyScope("device")}
                >
                  This device
                </Button>
                <Button
                  type="button"
                  variant={applyScope() === "all" ? "default" : "outline"}
                  onClick={() => setApplyScope("all")}
                >
                  All devices
                </Button>
              </div>
            </div>
          </div>

          <div class="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
            <section class="space-y-4 rounded-xl border p-4">
              <div class="flex items-center justify-between gap-3">
                <div>
                  <div class="font-medium">Composer shortcuts</div>
                  <div class="text-sm text-muted-foreground">
                    Pin up to {composerLimit()} actions for this layout.
                  </div>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    setDraftComposer(getDefaultComposerShortcutIds(options()))
                  }
                >
                  Reset
                </Button>
              </div>

              <div class="rounded-xl border bg-muted/20 p-4 space-y-3">
                <div class="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  Live preview
                </div>
                <div class="flex flex-wrap items-center gap-2">
                  <For each={draftComposer()}>
                    {(shortcutId) => (
                      <PreviewBadge
                        label={shortcutMeta[shortcutId].label}
                        icon={shortcutMeta[shortcutId].icon}
                      />
                    )}
                  </For>
                  <Badge variant="secondary">Send</Badge>
                </div>
              </div>

              <div class="space-y-3">
                <For each={draftComposer()}>
                  {(shortcutId, index) => {
                    const meta = shortcutMeta[shortcutId]
                    return (
                      <CustomizationRow
                        label={meta.label}
                        description={meta.description}
                        icon={meta.icon}
                        controls={
                          <>
                            <Button
                              type="button"
                              variant="outline"
                              size="icon"
                              class="h-8 w-8"
                              disabled={index() === 0}
                              onClick={() =>
                                moveComposerShortcut(shortcutId, -1)
                              }
                              aria-label={`Move ${meta.label} left`}
                            >
                              <ChevronLeft class="h-4 w-4" />
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              size="icon"
                              class="h-8 w-8"
                              disabled={index() === draftComposer().length - 1}
                              onClick={() =>
                                moveComposerShortcut(shortcutId, 1)
                              }
                              aria-label={`Move ${meta.label} right`}
                            >
                              <ChevronRight class="h-4 w-4" />
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() =>
                                setDraftComposer((current) =>
                                  current.filter((id) => id !== shortcutId)
                                )
                              }
                            >
                              Remove
                            </Button>
                          </>
                        }
                      />
                    )
                  }}
                </For>
              </div>

              <Show when={availableShortcuts().length > 0}>
                <div class="space-y-3 rounded-xl border border-dashed p-4">
                  <div class="text-sm font-medium">Available shortcuts</div>
                  <For each={availableShortcuts()}>
                    {(shortcutId) => {
                      const meta = shortcutMeta[shortcutId]
                      return (
                        <CustomizationRow
                          label={meta.label}
                          description={meta.description}
                          icon={meta.icon}
                          controls={
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={
                                draftComposer().length >= composerLimit()
                              }
                              onClick={() =>
                                setDraftComposer((current) => [
                                  ...current,
                                  shortcutId,
                                ])
                              }
                            >
                              <Plus class="h-4 w-4" />
                              Add
                            </Button>
                          }
                        />
                      )
                    }}
                  </For>
                </div>
              </Show>
            </section>

            <section class="space-y-4 rounded-xl border p-4">
              <div class="flex items-center justify-between gap-3">
                <div>
                  <div class="font-medium">Message actions</div>
                  <div class="text-sm text-muted-foreground">
                    Choose which actions show inline before the overflow menu.
                  </div>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setDraftActions(["copy"])}
                >
                  Reset
                </Button>
              </div>

              <div class="rounded-xl border bg-muted/20 p-4 space-y-3">
                <div class="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  Inline actions
                </div>
                <div class="flex flex-wrap items-center gap-2">
                  <For each={draftActions()}>
                    {(actionId) => (
                      <PreviewBadge
                        label={messageActionMeta[actionId].label}
                        icon={messageActionMeta[actionId].icon}
                      />
                    )}
                  </For>
                  <Badge variant="secondary">More</Badge>
                </div>
              </div>

              <div class="space-y-3">
                <For each={draftActions()}>
                  {(actionId, index) => {
                    const meta = messageActionMeta[actionId]
                    return (
                      <CustomizationRow
                        label={meta.label}
                        description={meta.description}
                        icon={meta.icon}
                        controls={
                          <>
                            <Button
                              type="button"
                              variant="outline"
                              size="icon"
                              class="h-8 w-8"
                              disabled={index() === 0}
                              onClick={() => moveMessageAction(actionId, -1)}
                              aria-label={`Move ${meta.label} left`}
                            >
                              <ChevronLeft class="h-4 w-4" />
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              size="icon"
                              class="h-8 w-8"
                              disabled={index() === draftActions().length - 1}
                              onClick={() => moveMessageAction(actionId, 1)}
                              aria-label={`Move ${meta.label} right`}
                            >
                              <ChevronRight class="h-4 w-4" />
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={draftActions().length <= 1}
                              onClick={() =>
                                setDraftActions((current) =>
                                  current.filter((id) => id !== actionId)
                                )
                              }
                            >
                              Remove
                            </Button>
                          </>
                        }
                      />
                    )
                  }}
                </For>
              </div>

              <Show when={availableMessageActions().length > 0}>
                <div class="space-y-3 rounded-xl border border-dashed p-4">
                  <div class="text-sm font-medium">More actions</div>
                  <For each={availableMessageActions()}>
                    {(actionId) => {
                      const meta = messageActionMeta[actionId]
                      return (
                        <CustomizationRow
                          label={meta.label}
                          description={meta.description}
                          icon={meta.icon}
                          controls={
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() =>
                                setDraftActions((current) => [
                                  ...current,
                                  actionId,
                                ])
                              }
                            >
                              <Plus class="h-4 w-4" />
                              Add
                            </Button>
                          }
                        />
                      )
                    }}
                  </For>
                </div>
              </Show>
            </section>
          </div>
        </div>

        <DialogFooter class="px-6 pb-6 pt-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => props.onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button type="button" onClick={save} disabled={preferences.isPending}>
            Save layout
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function CustomizationRow(props: {
  label: string
  description: string
  icon: typeof PanelBottom
  controls: any
}) {
  const Icon = props.icon

  return (
    <div class="flex items-center justify-between gap-3 rounded-xl border p-3">
      <div class="flex min-w-0 items-center gap-3">
        <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-blue-500/10 text-blue-500">
          <Icon class="h-4 w-4" />
        </div>
        <div class="min-w-0">
          <div class="font-medium">{props.label}</div>
          <div class="text-sm text-muted-foreground">{props.description}</div>
        </div>
      </div>
      <div class="flex shrink-0 items-center gap-2">{props.controls}</div>
    </div>
  )
}

function PreviewBadge(props: { label: string; icon: typeof PanelBottom }) {
  const Icon = props.icon
  return (
    <Badge variant="secondary" class={cn("gap-1.5 px-2.5 py-1")}>
      <Icon class="h-3.5 w-3.5" />
      {props.label}
    </Badge>
  )
}
