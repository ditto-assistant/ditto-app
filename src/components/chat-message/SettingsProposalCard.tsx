import { ArrowRight, Check, Loader2, SlidersHorizontal, X } from "lucide-solid"
import { Component, createMemo, createSignal, For, Show } from "solid-js"
import { z } from "zod"
import { User } from "@/api/getUser"
import {
  UserPreferencesUpdate,
  UserPreferencesUpdateSchema,
} from "@/api/userPreferences"
import { useAppearance } from "@/components/appearance-provider"
import { Button } from "@/components/ui/button"
import { useUiActionExecutor } from "@/hooks/useUiActionExecutor"
import { useUser, useUserPreferences } from "@/hooks/useUser"
import {
  getSettingsFocusTargetForPreferencesPatch,
  getSettingsFocusTargetLabel,
} from "@/lib/settingsTargets"

const SettingChangeSchema = z.object({
  key: z.string(),
  label: z.string(),
  from: z.string().default(""),
  to: z.string(),
})

/**
 * SettingsProposalSchema mirrors the backend settingsProposal emitted by the
 * in-chat set_* tools (pkg/api/v2/chatv2-settings-tools.go). The tool only
 * PROPOSES a change; this card applies it when the user confirms.
 */
export const SettingsProposalSchema = z.object({
  kind: z.literal("settings_proposal"),
  domain: z.string(),
  changes: z.array(SettingChangeSchema),
  patch: UserPreferencesUpdateSchema,
  status: z.string(),
})

export type SettingsProposal = z.infer<typeof SettingsProposalSchema>

export function parseSettingsProposal(value: unknown): SettingsProposal | null {
  const result = SettingsProposalSchema.safeParse(value)
  return result.success ? result.data : null
}

/**
 * patchSatisfiedBy reports whether applying the proposal's patch would be a
 * no-op against the user's current preferences. Used to render an already-applied
 * state on reload (and right after a successful apply, once the user cache
 * updates) without persisting any extra state server-side.
 */
function patchSatisfiedBy(
  patch: UserPreferencesUpdate,
  prefs: User["preferences"] | undefined
): boolean {
  if (!prefs) return false
  if (patch.theme !== undefined && patch.theme !== prefs.theme) return false
  if (
    patch.reasoningEffort !== undefined &&
    patch.reasoningEffort !== prefs.reasoningEffort
  )
    return false
  if (
    patch.enterKeyBehavior !== undefined &&
    patch.enterKeyBehavior !== prefs.enterKeyBehavior
  )
    return false
  if (
    patch.preferredModels?.mainModel !== undefined &&
    patch.preferredModels.mainModel !== prefs.preferredModels.mainModel
  )
    return false
  if (
    patch.voice?.readAloudVoice !== undefined &&
    patch.voice.readAloudVoice !== prefs.voice?.readAloudVoice
  )
    return false
  if (patch.tools) {
    const keys = [
      "imageGeneration",
      "googleSearch",
      "readLinks",
      "githubTools",
      "githubReadOnly",
    ] as const
    for (const k of keys) {
      if (patch.tools[k] !== undefined && patch.tools[k] !== prefs.tools[k])
        return false
    }
  }
  if (patch.appearance) {
    // Appearance fields include nested objects (accent, customPalette), so
    // compare structurally. Any provided key that differs from the stored
    // appearance means the patch is not yet satisfied.
    const cur = (prefs.appearance ?? {}) as Record<string, unknown>
    for (const [k, v] of Object.entries(patch.appearance)) {
      if (JSON.stringify(v) !== JSON.stringify(cur[k])) return false
    }
  }
  return true
}

/**
 * SettingsProposalCard renders a proposed app-settings change with Apply/Cancel
 * controls. Apply reuses the existing useUserPreferences mutation (cache update +
 * payment-required handling). The applied state is derived reactively from the
 * live user preferences, so it stays correct after apply and across reloads.
 */
export const SettingsProposalCard: Component<{ proposal: SettingsProposal }> = (
  props
) => {
  const userQuery = useUser()
  const mutation = useUserPreferences()
  const appearance = useAppearance()
  const uiActions = useUiActionExecutor()
  const patch = () => props.proposal.patch

  // Local override for transient states the live cache can't express.
  const [local, setLocal] = createSignal<
    "idle" | "applying" | "cancelled" | "error"
  >("idle")
  const [openingSettings, setOpeningSettings] = createSignal(false)
  const [errorMsg, setErrorMsg] = createSignal("")

  const liveSatisfied = createMemo(() => {
    if (userQuery.isLoading) return false
    return patchSatisfiedBy(patch(), userQuery.data?.preferences)
  })

  const status = createMemo<
    "pending" | "applying" | "applied" | "cancelled" | "error"
  >(() => {
    const l = local()
    if (l === "applying") return "applying"
    if (l === "cancelled") return "cancelled"
    if (l === "error") return "error"
    return liveSatisfied() ? "applied" : "pending"
  })

  const onApply = () => {
    setLocal("applying")
    setErrorMsg("")
    const p = patch()
    // Appearance lives in AppearanceProvider's signal (seeded from localStorage,
    // not the user query), so the mutation alone wouldn't update the live DOM.
    // Route it through the provider for the instant visual/localStorage update;
    // the mutation below still persists the full patch to the backend.
    if (p.appearance) appearance.setAppearance(p.appearance)
    mutation.mutate(p, {
      // On success the hook updates the user cache, so liveSatisfied() flips to
      // true and status() derives "applied".
      onSuccess: () => setLocal("idle"),
      onError: (err) => {
        setErrorMsg(err?.message || "Failed to apply settings")
        setLocal("error")
      },
    })
  }

  const onCancel = () => setLocal("cancelled")

  const settingsTarget = createMemo(() =>
    getSettingsFocusTargetForPreferencesPatch(patch())
  )

  const settingsTargetLabel = createMemo(() => {
    const target = settingsTarget()
    return target ? getSettingsFocusTargetLabel(target) : "Settings"
  })

  const openInSettings = async () => {
    const target = settingsTarget()
    if (!target) return
    setOpeningSettings(true)
    try {
      await uiActions.executeUiAction({ type: "open_setting", target })
    } finally {
      setOpeningSettings(false)
    }
  }

  return (
    <div class="rounded-md border border-blue-200 bg-blue-50 dark:border-blue-800 dark:bg-blue-950/20">
      <div class="flex items-center gap-2 p-3">
        <SlidersHorizontal size={16} class="text-blue-600 dark:text-blue-400" />
        <div class="min-w-0 flex-1 text-left">
          <div class="text-sm font-medium text-blue-700 dark:text-blue-300">
            <Show when={status() === "applied"} fallback="Settings change">
              Settings updated
            </Show>
          </div>
          <div class="truncate text-xs text-muted-foreground">
            <Show
              when={status() === "applied"}
              fallback="Review and apply the change below"
            >
              These changes are now active
            </Show>
          </div>
        </div>
        <Show when={status() === "applied"}>
          <Check size={16} class="text-green-600 dark:text-green-400" />
        </Show>
      </div>

      <div class="space-y-1.5 px-3 pb-2">
        <For each={props.proposal.changes}>
          {(change) => (
            <div class="flex items-center gap-2 text-sm">
              <span class="text-muted-foreground">{change.label}:</span>
              <Show when={change.from}>
                <span class="text-muted-foreground/80 line-through">
                  {change.from}
                </span>
                <ArrowRight size={12} class="text-muted-foreground" />
              </Show>
              <span class="font-medium text-foreground">{change.to}</span>
            </div>
          )}
        </For>
      </div>

      <div class="flex items-center gap-2 px-3 pb-3">
        <Show when={status() === "pending"}>
          <Button size="sm" onClick={onApply}>
            Apply
          </Button>
          <Button size="sm" variant="outline" onClick={onCancel}>
            Cancel
          </Button>
        </Show>
        <Show
          when={
            settingsTarget() &&
            (status() === "pending" || status() === "applied")
          }
        >
          <Button
            size="sm"
            variant="ghost"
            onClick={openInSettings}
            disabled={openingSettings()}
            title={`Open ${settingsTargetLabel()} in Settings`}
          >
            <Show
              when={!openingSettings()}
              fallback={<Loader2 size={14} class="animate-spin" />}
            >
              Open in Settings
            </Show>
          </Button>
        </Show>
        <Show when={status() === "applying"}>
          <span class="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 size={14} class="animate-spin" />
            Applying...
          </span>
        </Show>
        <Show when={status() === "applied"}>
          <span class="flex items-center gap-1.5 text-sm text-green-700 dark:text-green-400">
            <Check size={14} />
            Applied
          </span>
        </Show>
        <Show when={status() === "cancelled"}>
          <span class="flex items-center gap-1.5 text-sm text-muted-foreground">
            <X size={14} />
            Dismissed
          </span>
        </Show>
        <Show when={status() === "error"}>
          <div class="flex items-center gap-2">
            <span class="text-sm text-red-600 dark:text-red-400">
              {errorMsg()}
            </span>
            <Button size="sm" variant="outline" onClick={onApply}>
              Retry
            </Button>
          </div>
        </Show>
      </div>
    </div>
  )
}
