import {
  ArrowDownToLine,
  CheckCircle2,
  Cpu,
  HardDrive,
  Loader2,
  Play,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Square,
  Trash2,
  X,
} from "lucide-solid"
import { createEffect, createSignal, For, Show } from "solid-js"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, useT } from "@/i18n"
import { createBrowserDeviceStore } from "@/lib/sovereign/opfsStore"
import { withDeviceLock } from "@/lib/sovereign/deviceLock"
import type { SovereignInferenceMode } from "@/lib/sovereign/privateSession"
import { toast } from "@/lib/toast"
import type {
  DesktopLocalModelEntry,
  DesktopLocalModelRuntimeStatus,
  DesktopLocalModelsStatus,
} from "@/types/desktopCapabilities"

function formatGb(bytesOrMb: number, isMb = false): string {
  const gb = isMb ? bytesOrMb / 1024 : bytesOrMb / 1024 ** 3
  return `${gb >= 10 ? gb.toFixed(1) : gb.toFixed(2)} GB`
}

/**
 * Sovereign Inference Mode selector + Downloadable Local 2B/9B Model Manager.
 * Rendered inside Settings -> Privacy & security -> Sovereign Memory when
 * running on Ditto Desktop.
 */
export function SovereignLocalModelsCard(props: {
  onModeChange?: (mode: SovereignInferenceMode) => void
}) {
  const t = useT()
  const { user } = useAuth()
  const store = createBrowserDeviceStore()
  const [mode, setMode] = createSignal<SovereignInferenceMode | null>(null)
  const [catalogStatus, setCatalogStatus] =
    createSignal<DesktopLocalModelsStatus | null>(null)
  const [runtimeStatus, setRuntimeStatus] =
    createSignal<DesktopLocalModelRuntimeStatus | null>(null)
  const [checkingUpdates, setCheckingUpdates] = createSignal(false)
  const [busyModelId, setBusyModelId] = createSignal<string | null>(null)
  const [runtimeBusy, setRuntimeBusy] = createSignal(false)
  const [progressByModel, setProgressByModel] = createSignal<
    Record<string, { progress: number; phase: string }>
  >({})

  const caps = () =>
    typeof window !== "undefined"
      ? window.dittoDesktop?.capabilities
      : undefined

  const available = () => Boolean(caps()?.localModelsStatus)

  async function refreshAll(explicitUid?: string) {
    const uid = explicitUid ?? user()?.uid
    const bridge = caps()
    if (!uid || !bridge?.localModelsStatus) return
    const [vaultState, modelsRes, rtRes] = await Promise.all([
      store.loadState(uid).catch(() => null),
      bridge.localModelsStatus(uid),
      bridge.localModelsRuntimeStatus?.(uid, { probe: true }),
    ])
    if (vaultState) {
      const nextMode: SovereignInferenceMode =
        vaultState.inferenceMode === "local" ? "local" : "cloud_zdr"
      setMode(nextMode)
      props.onModeChange?.(nextMode)
    }
    if (modelsRes.ok) {
      setCatalogStatus(modelsRes.value)
    }
    if (rtRes?.ok) {
      setRuntimeStatus(rtRes.value)
    }
  }

  createEffect(
    () => user()?.uid,
    (uid) => {
      if (!uid || !available()) return
      void refreshAll(uid)
      const unsub = caps()?.onEvent?.((event) => {
        if (event.scope !== "local-models") return
        if (event.type === "download-progress" && event.modelId) {
          setProgressByModel((prev) => ({
            ...prev,
            [event.modelId!]: {
              progress: event.progress ?? 0,
              phase: event.phase ?? "downloading",
            },
          }))
          return
        }
        if (
          event.type === "installed" ||
          event.type === "download-error" ||
          event.type === "activated" ||
          event.type === "rolled-back" ||
          event.type === "deleted" ||
          event.type === "catalog-updated" ||
          event.type === "runtime-status"
        ) {
          if (event.modelId) {
            setProgressByModel((prev) => {
              const next = { ...prev }
              delete next[event.modelId!]
              return next
            })
          }
          void refreshAll(uid)
        }
      })
      return () => unsub?.()
    }
  )

  async function selectInferenceMode(next: SovereignInferenceMode) {
    const uid = user()?.uid
    if (!uid) return
    try {
      await withDeviceLock(uid, async () => {
        const state = await store.loadState(uid)
        state.inferenceMode = next
        await store.saveState(uid, state)
      })
      setMode(next)
      props.onModeChange?.(next)
      toast.success(
        next === "local"
          ? t(
              msg(
                "Sovereign local mode enabled. Private chats run strictly on this device."
              )
            )
          : t(msg("Switched to Cloud Zero-Data-Retention mode."))
      )
    } catch {
      toast.error(t(msg("Couldn't save inference mode.")))
    }
  }

  async function checkUpdates() {
    const uid = user()?.uid
    const bridge = caps()
    if (!uid || !bridge?.localModelsCheckUpdates) return
    setCheckingUpdates(true)
    try {
      const res = await bridge.localModelsCheckUpdates(uid, { force: true })
      if (!res.ok) {
        toast.error(t(msg("Couldn't check for model updates.")))
        return
      }
      await refreshAll()
      const count = res.value.updates.length
      toast.success(
        count > 0
          ? t(msg("Found {{count}} model update(s)."), { count })
          : t(msg("All local models are up to date."))
      )
    } finally {
      setCheckingUpdates(false)
    }
  }

  async function downloadModel(modelId: string) {
    const uid = user()?.uid
    const bridge = caps()
    if (!uid || !bridge?.localModelsDownload) return
    setBusyModelId(modelId)
    try {
      const res = await bridge.localModelsDownload(uid, modelId, {
        activate: true,
      })
      if (!res.ok) {
        toast.error(
          t(msg("Model download failed. Check connection and retry."))
        )
      } else {
        const entry = catalogStatus()?.models.find(
          (m) => m.manifest.model_id === modelId
        )
        const role = entry?.manifest.role ?? "executor"
        let saveFailed = false
        if (role === "executor" || role === "chat") {
          try {
            await withDeviceLock(uid, async () => {
              const state = await store.loadState(uid)
              state.localModelId = modelId
              await store.saveState(uid, state)
            })
          } catch {
            saveFailed = true
          }
        }
        if (saveFailed) {
          toast.error(
            t(
              msg(
                "Model verified and installed, but couldn't save it as your selected local model."
              )
            )
          )
        } else {
          toast.success(t(msg("Model verified and installed.")))
        }
      }
      await refreshAll()
    } finally {
      setBusyModelId(null)
    }
  }

  async function cancelDownload(modelId: string) {
    const uid = user()?.uid
    const bridge = caps()
    if (!uid || !bridge?.localModelsCancelDownload) return
    await bridge.localModelsCancelDownload(uid, modelId)
    await refreshAll()
  }

  async function activateModel(modelId: string) {
    const uid = user()?.uid
    const bridge = caps()
    if (!uid || !bridge?.localModelsActivate) return
    setBusyModelId(modelId)
    try {
      const res = await bridge.localModelsActivate(uid, modelId)
      if (!res.ok) {
        toast.error(t(msg("Couldn't switch active local model.")))
      } else {
        let saveFailed = false
        try {
          await withDeviceLock(uid, async () => {
            const state = await store.loadState(uid)
            state.localModelId = modelId
            await store.saveState(uid, state)
          })
        } catch {
          saveFailed = true
        }
        if (saveFailed) {
          toast.error(
            t(
              msg(
                "Switched active local model, but couldn't save your selection."
              )
            )
          )
        } else {
          toast.success(t(msg("Switched active local model.")))
        }
      }
      await refreshAll()
    } finally {
      setBusyModelId(null)
    }
  }

  async function rollbackModel(modelId: string) {
    const uid = user()?.uid
    const bridge = caps()
    if (!uid || !bridge?.localModelsRollback) return
    setBusyModelId(modelId)
    try {
      const res = await bridge.localModelsRollback(uid, modelId)
      if (!res.ok) {
        toast.error(t(msg("Couldn't roll back to previous model version.")))
      } else {
        toast.success(
          t(msg("Rolled back to previous verified model revision."))
        )
      }
      await refreshAll()
    } finally {
      setBusyModelId(null)
    }
  }

  async function deleteModel(modelId: string) {
    const uid = user()?.uid
    const bridge = caps()
    if (!uid || !bridge?.localModelsDelete) return
    setBusyModelId(modelId)
    try {
      const res = await bridge.localModelsDelete(uid, modelId)
      if (!res.ok) {
        toast.error(t(msg("Couldn't delete local model.")))
      } else {
        let saveFailed = false
        try {
          await withDeviceLock(uid, async () => {
            const state = await store.loadState(uid)
            if (state.localModelId === modelId) {
              delete state.localModelId
              await store.saveState(uid, state)
            }
          })
        } catch {
          saveFailed = true
        }
        if (saveFailed) {
          toast.error(
            t(
              msg(
                "Local model removed, but couldn't clear your saved selection."
              )
            )
          )
        } else {
          toast.success(t(msg("Local model removed from this device.")))
        }
      }
      await refreshAll()
    } finally {
      setBusyModelId(null)
    }
  }

  async function toggleRuntime() {
    const uid = user()?.uid
    const bridge = caps()
    if (!uid || !bridge) return
    setRuntimeBusy(true)
    try {
      const running = runtimeStatus()?.status === "running"
      if (running) {
        await bridge.localModelsRuntimeStop?.(uid)
        toast.success(t(msg("Local model runtime stopped.")))
      } else {
        const res = await bridge.localModelsRuntimeStart?.(uid, {
          modelId: catalogStatus()?.activeModelId ?? undefined,
        })
        if (res && !res.ok) {
          toast.error(
            t(
              msg(
                "Couldn't start local runtime. Install a model and a local engine (MLX or llama-server)."
              )
            )
          )
        } else {
          toast.success(t(msg("Local loopback model runtime is running.")))
        }
      }
      await refreshAll()
    } finally {
      setRuntimeBusy(false)
    }
  }

  const executorModels = () =>
    (catalogStatus()?.models ?? []).filter(
      (m) => m.manifest.role === "executor" || m.manifest.role === "chat"
    )

  const companionModels = () =>
    (catalogStatus()?.models ?? []).filter(
      (m) =>
        m.manifest.role === "doc_pointer" ||
        m.manifest.role === "tools_head" ||
        m.manifest.role === "context_packet"
    )

  let localRadioRef: HTMLButtonElement | undefined
  let cloudRadioRef: HTMLButtonElement | undefined

  function onInferenceModeKeyDown(
    current: SovereignInferenceMode,
    e: KeyboardEvent
  ) {
    let next: SovereignInferenceMode | null = null
    if (
      e.key === "ArrowRight" ||
      e.key === "ArrowDown" ||
      e.key === "ArrowLeft" ||
      e.key === "ArrowUp"
    ) {
      next = current === "local" ? "cloud_zdr" : "local"
    } else if (e.key === "Home") {
      next = "local"
    } else if (e.key === "End") {
      next = "cloud_zdr"
    }
    if (!next) return
    e.preventDefault()
    if (next === "local") localRadioRef?.focus()
    else cloudRadioRef?.focus()
    if (next !== mode()) {
      void selectInferenceMode(next)
    }
  }

  return (
    <Show when={available()}>
      <div
        class="space-y-4 rounded-xl border border-border bg-muted/20 p-4"
        data-testid="sovereign-local-models-card"
      >
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2">
            <Cpu class="size-4 shrink-0" aria-hidden="true" />
            <h4 class="m-0 text-sm font-semibold">
              <T>Sovereign Inference Mode & Local Models</T>
            </h4>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            class="min-h-11"
            data-testid="sovereign-check-model-updates"
            disabled={checkingUpdates()}
            onClick={() => void checkUpdates()}
          >
            <Show
              when={checkingUpdates()}
              fallback={
                <RefreshCw class="mr-1.5 size-3.5" aria-hidden="true" />
              }
            >
              <Loader2
                class="mr-1.5 size-3.5 animate-spin"
                aria-hidden="true"
              />
            </Show>
            <T>Check for model updates</T>
          </Button>
        </div>

        {/* Sovereign Inference Mode Selector */}
        <div
          role="radiogroup"
          aria-label={t(msg("Sovereign Inference Mode"))}
          class="grid gap-2 sm:grid-cols-2"
          data-testid="sovereign-inference-mode-group"
        >
          <button
            ref={localRadioRef}
            type="button"
            role="radio"
            aria-checked={mode() === "local" ? "true" : "false"}
            tabindex={mode() === "cloud_zdr" ? -1 : 0}
            data-testid="sovereign-mode-local"
            class={`min-h-11 rounded-lg border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
              mode() === "local"
                ? "border-primary bg-primary/10"
                : "border-border bg-card hover:bg-muted/40"
            }`}
            onClick={() => void selectInferenceMode("local")}
            onKeyDown={(e) => onInferenceModeKeyDown("local", e)}
          >
            <div class="flex items-center justify-between gap-2">
              <span class="text-sm font-medium">
                <T>Local model (Zero cloud LLM)</T>
              </span>
              <Show when={mode() === "local"}>
                <Badge variant="success">
                  <T>Active</T>
                </Badge>
              </Show>
            </div>
            <p class="m-0 mt-1 text-xs text-muted-foreground">
              <T>
                Runs strictly on your computer over loopback with zero cloud LLM
                calls. Never silently falls back to cloud models.
              </T>
            </p>
          </button>

          <button
            ref={cloudRadioRef}
            type="button"
            role="radio"
            aria-checked={mode() === "cloud_zdr" ? "true" : "false"}
            tabindex={mode() === "cloud_zdr" ? 0 : -1}
            data-testid="sovereign-mode-cloud"
            class={`min-h-11 rounded-lg border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
              mode() === "cloud_zdr"
                ? "border-primary bg-primary/10"
                : "border-border bg-card hover:bg-muted/40"
            }`}
            onClick={() => void selectInferenceMode("cloud_zdr")}
            onKeyDown={(e) => onInferenceModeKeyDown("cloud_zdr", e)}
          >
            <div class="flex items-center justify-between gap-2">
              <span class="text-sm font-medium">
                <T>Cloud Zero-Data-Retention</T>
              </span>
              <Show when={mode() === "cloud_zdr"}>
                <Badge variant="secondary">
                  <T>Active</T>
                </Badge>
              </Show>
            </div>
            <p class="m-0 mt-1 text-xs text-muted-foreground">
              <T>
                Sends your message and relevant excerpts to a zero data
                retention cloud model provider.
              </T>
            </p>
          </button>
        </div>

        {/* Live Loopback Runtime Health */}
        <Show when={runtimeStatus()}>
          {(rt) => (
            <div
              class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card p-3"
              data-testid="sovereign-local-runtime-health"
            >
              <div class="min-w-0 space-y-0.5">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="text-xs font-medium">
                    <T>Loopback runtime</T>
                  </span>
                  <Badge
                    variant={rt().healthy ? "success" : "secondary"}
                    data-testid="sovereign-runtime-badge"
                  >
                    <Show when={rt().healthy} fallback={<T>Stopped</T>}>
                      <T>Healthy</T>
                    </Show>
                  </Badge>
                  <Show when={rt().engine}>
                    <span class="font-mono text-xs text-muted-foreground">
                      {rt().engine}
                    </span>
                  </Show>
                </div>
                <p class="m-0 truncate font-mono text-xs text-muted-foreground">
                  {rt().baseUrl}
                  <Show when={rt().maxModelLen}>
                    {" · "}
                    {rt().maxModelLen?.toLocaleString()} ctx
                  </Show>
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                class="min-h-11"
                data-testid="sovereign-runtime-toggle"
                disabled={runtimeBusy()}
                onClick={() => void toggleRuntime()}
              >
                <Show when={runtimeBusy()}>
                  <Loader2
                    class="mr-1.5 size-3.5 animate-spin"
                    aria-hidden="true"
                  />
                </Show>
                <Show
                  when={rt().status === "running"}
                  fallback={
                    <>
                      <Play class="mr-1.5 size-3.5" aria-hidden="true" />
                      <T>Start runtime</T>
                    </>
                  }
                >
                  <Square class="mr-1.5 size-3.5" aria-hidden="true" />
                  <T>Stop runtime</T>
                </Show>
              </Button>
            </div>
          )}
        </Show>

        {/* Hardware Recommendation Banner */}
        <Show when={catalogStatus()?.hardware}>
          {(hw) => (
            <div
              class="flex items-start gap-2 rounded-lg border border-border bg-card/60 p-3 text-xs"
              data-testid="sovereign-hardware-recommendation"
            >
              <Sparkles
                class="mt-0.5 size-4 shrink-0 text-primary"
                aria-hidden="true"
              />
              <div class="space-y-0.5">
                <p class="m-0 font-medium">
                  {t(msg("Hardware profile: {{ram}} GB · {{format}}"), {
                    ram: hw().totalRamGb,
                    format: hw().preferredFormat.toUpperCase(),
                  })}
                </p>
                <p class="m-0 text-muted-foreground">{hw().rationale}</p>
              </div>
            </div>
          )}
        </Show>

        {/* Executor Models (2B & 9B, 6-bit/8-bit floor) */}
        <Show when={executorModels().length > 0}>
          <div class="space-y-2">
            <h5 class="m-0 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              <T>Downloadable Local Models (2B & 9B)</T>
            </h5>
            <ul class="m-0 list-none space-y-2 p-0">
              <For each={executorModels()} keyed={(e) => e.manifest.model_id}>
                {(entry) => (
                  <ModelRow
                    entry={entry()}
                    liveProgress={progressByModel()[entry().manifest.model_id]}
                    busy={busyModelId() === entry().manifest.model_id}
                    onDownload={() =>
                      void downloadModel(entry().manifest.model_id)
                    }
                    onCancel={() =>
                      void cancelDownload(entry().manifest.model_id)
                    }
                    onActivate={() =>
                      void activateModel(entry().manifest.model_id)
                    }
                    onRollback={() =>
                      void rollbackModel(entry().manifest.model_id)
                    }
                    onDelete={() => void deleteModel(entry().manifest.model_id)}
                  />
                )}
              </For>
            </ul>
          </div>
        </Show>

        {/* Companion Retrieval Stack (DocPointer v3, Tools Head v2, CPM v3) */}
        <Show when={companionModels().length > 0}>
          <div class="space-y-2">
            <h5 class="m-0 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              <T>Optional Local Retrieval & Context Packing Models</T>
            </h5>
            <ul class="m-0 list-none space-y-2 p-0">
              <For each={companionModels()} keyed={(e) => e.manifest.model_id}>
                {(entry) => (
                  <ModelRow
                    entry={entry()}
                    liveProgress={progressByModel()[entry().manifest.model_id]}
                    busy={busyModelId() === entry().manifest.model_id}
                    onDownload={() =>
                      void downloadModel(entry().manifest.model_id)
                    }
                    onCancel={() =>
                      void cancelDownload(entry().manifest.model_id)
                    }
                    onActivate={() =>
                      void activateModel(entry().manifest.model_id)
                    }
                    onRollback={() =>
                      void rollbackModel(entry().manifest.model_id)
                    }
                    onDelete={() => void deleteModel(entry().manifest.model_id)}
                  />
                )}
              </For>
            </ul>
          </div>
        </Show>
      </div>
    </Show>
  )
}

function ModelRow(props: {
  entry: DesktopLocalModelEntry
  liveProgress?: { progress: number; phase: string }
  busy: boolean
  onDownload: () => void
  onCancel: () => void
  onActivate: () => void
  onRollback: () => void
  onDelete: () => void
}) {
  const m = () => props.entry.manifest
  const activeDownload = () =>
    props.liveProgress ??
    (props.entry.downloading
      ? {
          progress: props.entry.downloading.progress,
          phase: props.entry.downloading.phase,
        }
      : null)

  return (
    <li
      class="space-y-2 rounded-lg border border-border bg-card p-3"
      data-testid="sovereign-local-model-row"
      data-model-id={m().model_id}
    >
      <div class="flex flex-wrap items-start justify-between gap-2">
        <div class="min-w-0 space-y-1">
          <div class="flex flex-wrap items-center gap-1.5">
            <span class="text-sm font-medium">
              {m().display_name || m().model_id}
            </span>
            <Show when={props.entry.recommendedPrimary}>
              <Badge variant="default" data-testid="model-recommended-badge">
                <T>Recommended</T>
              </Badge>
            </Show>
            <Show when={props.entry.active}>
              <Badge variant="success" data-testid="model-active-badge">
                <CheckCircle2 class="mr-1 size-3" aria-hidden="true" />
                <T>Active</T>
              </Badge>
            </Show>
            <Show when={props.entry.updateAvailable}>
              <Badge variant="outline" data-testid="model-update-badge">
                <T>Update available</T>
              </Badge>
            </Show>
          </div>
          <p class="m-0 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span class="font-mono">{m().quantization}</span>
            <span>·</span>
            <span class="inline-flex items-center gap-1">
              <HardDrive class="size-3" aria-hidden="true" />
              {m().size_bytes
                ? formatGb(m().size_bytes!)
                : formatGb(m().memory_mb_estimate, true)}
            </span>
            <span>·</span>
            <span>{m().license}</span>
            <Show when={m().runtime?.supports_vision}>
              <span>·</span>
              <span>
                <T>Vision</T>
              </span>
            </Show>
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-1.5">
          <Show when={activeDownload()}>
            <Button
              type="button"
              variant="outline"
              size="sm"
              class="min-h-11"
              onClick={props.onCancel}
            >
              <X class="mr-1 size-3.5" aria-hidden="true" />
              <T>Cancel</T>
            </Button>
          </Show>

          <Show
            when={
              !activeDownload() &&
              (!props.entry.installed || props.entry.updateAvailable)
            }
          >
            <Button
              type="button"
              variant={props.entry.updateAvailable ? "default" : "outline"}
              size="sm"
              class="min-h-11"
              disabled={props.busy}
              data-testid="model-download-button"
              onClick={props.onDownload}
            >
              <Show
                when={props.busy}
                fallback={
                  <ArrowDownToLine class="mr-1.5 size-3.5" aria-hidden="true" />
                }
              >
                <Loader2
                  class="mr-1.5 size-3.5 animate-spin"
                  aria-hidden="true"
                />
              </Show>
              <Show
                when={props.entry.updateAvailable}
                fallback={<T>Install</T>}
              >
                <T>Update</T>
              </Show>
            </Button>
          </Show>

          <Show
            when={
              !activeDownload() &&
              props.entry.installed &&
              !props.entry.active &&
              (m().role === "executor" || m().role === "chat")
            }
          >
            <Button
              type="button"
              variant="outline"
              size="sm"
              class="min-h-11"
              disabled={props.busy}
              data-testid="model-activate-button"
              onClick={props.onActivate}
            >
              <T>Use model</T>
            </Button>
          </Show>

          <Show when={!activeDownload() && props.entry.canRollback}>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              class="min-h-11"
              disabled={props.busy}
              data-testid="model-rollback-button"
              onClick={props.onRollback}
            >
              <RotateCcw class="mr-1 size-3.5" aria-hidden="true" />
              <T>Rollback</T>
            </Button>
          </Show>

          <Show when={!activeDownload() && props.entry.installed}>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              class="min-h-11 text-destructive"
              disabled={props.busy}
              data-testid="model-delete-button"
              onClick={props.onDelete}
            >
              <Trash2 class="mr-1 size-3.5" aria-hidden="true" />
              <T>Delete</T>
            </Button>
          </Show>
        </div>
      </div>

      <Show when={activeDownload()}>
        {(dl) => (
          <div class="space-y-1" data-testid="model-download-progress">
            <div class="flex items-center justify-between text-xs text-muted-foreground">
              <span>
                {dl().phase === "verifying" ? (
                  <T>Verifying SHA-256…</T>
                ) : (
                  <T>Downloading…</T>
                )}
              </span>
              <span class="font-mono">
                {Math.round(Math.max(0, Math.min(1, dl().progress)) * 100)}%
              </span>
            </div>
            <div class="h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <div
                class="h-full bg-primary transition-all"
                style={{
                  width: `${Math.round(Math.max(0, Math.min(1, dl().progress)) * 100)}%`,
                }}
              />
            </div>
          </div>
        )}
      </Show>
    </li>
  )
}
