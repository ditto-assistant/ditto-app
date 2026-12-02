import { queryData } from "@/lib/queryData"
import {
  ArrowRight,
  Check,
  Loader2,
  SlidersHorizontal,
  X,
} from "@/components/shell/AppIcons"
import { Component, createMemo, createSignal, For, Show } from "solid-js"
import { z } from "zod"
import { User } from "@/api/getUser"
import {
  UserPreferencesUpdate,
  UserPreferencesUpdateSchema,
} from "@/api/userPreferences"
import { useAppearance } from "@/components/appearance-provider"
import { Button } from "@/components/ui/button"
import { useUser, useUserPreferences } from "@/hooks/useUser"
import { msg, T, useT } from "@/i18n"
import { settingsStandingTargetValue } from "@/api/standingApprovals"
import { useCardOutcome } from "./cardOutcome"
import { ProposalStandingApprovalBar } from "./StandingApprovalBar"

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

/**
 * patchSatisfiedBy reports whether applying the proposal's patch would be a
 * no-op against the user's current preferences. Used to render an already-applied
 * state on reload (and right after a successful apply, once the user cache
 * updates) without persisting any extra state server-side.
 */
export function patchSatisfiedBy(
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
  if (patch.preferredModels) {
    const pmKeys = [
      "mainModel",
      "programmerModel",
      "imageModel",
      "imageModelSize",
    ] as const
    for (const k of pmKeys) {
      if (
        patch.preferredModels[k] !== undefined &&
        patch.preferredModels[k] !== prefs.preferredModels[k]
      )
        return false
    }
  }
  if (
    patch.voice?.readAloudVoice !== undefined &&
    patch.voice.readAloudVoice !== prefs.voice?.readAloudVoice
  )
    return false
  if (
    patch.voice?.realtimeModel !== undefined &&
    patch.voice.realtimeModel !== prefs.voice?.realtimeModel
  )
    return false
  if (patch.tools) {
    const effectiveTools = {
      ...prefs.tools,
      githubTools: prefs.tools.githubTools ?? true,
      githubReadOnly: prefs.tools.githubReadOnly ?? false,
    }
    const keys = [
      "imageGeneration",
      "googleSearch",
      "readLinks",
      "githubTools",
      "githubReadOnly",
      "codeMode",
    ] as const
    for (const k of keys) {
      if (patch.tools[k] !== undefined && patch.tools[k] !== effectiveTools[k])
        return false
    }
  }
  if (patch.dittoCode) {
    const cur = prefs.dittoCode
    if (
      patch.dittoCode.model !== undefined &&
      patch.dittoCode.model !== (cur?.model ?? "")
    )
      return false
    if (
      patch.dittoCode.customInstructions !== undefined &&
      patch.dittoCode.customInstructions !== (cur?.customInstructions ?? "")
    )
      return false
    if (
      patch.dittoCode.harness !== undefined &&
      patch.dittoCode.harness !== (cur?.harness ?? "")
    )
      return false
  }
  if (
    patch.remoteControlDeliveryMode !== undefined &&
    patch.remoteControlDeliveryMode !== prefs.remoteControlDeliveryMode
  )
    return false
  if (
    patch.promptAutocomplete !== undefined &&
    patch.promptAutocomplete !== (prefs.promptAutocomplete ?? true)
  )
    return false
  if (patch.teeOnly !== undefined && patch.teeOnly !== prefs.teeOnly)
    return false
  if (patch.sidebar) {
    if (
      patch.sidebar.organize !== undefined &&
      patch.sidebar.organize !== prefs.sidebar?.organize
    )
      return false
    if (
      patch.sidebar.sort !== undefined &&
      patch.sidebar.sort !== prefs.sidebar?.sort
    )
      return false
  }
  if (patch.timezone !== undefined && patch.timezone !== prefs.timezone)
    return false
  if (patch.appearance) {
    // Appearance fields include nested objects (accent, customPalette), so
    // compare structurally and key-order-independently — the backend marshals
    // map keys alphabetically while the frontend stores them in token order, so
    // a positional JSON.stringify compare would never match for customPalette.
    const cur = (prefs.appearance ?? {}) as Record<string, unknown>
    for (const [k, v] of Object.entries(patch.appearance)) {
      if (!deepEqual(v, cur[k])) return false
    }
  }
  return true
}

/** Order-independent structural equality for plain JSON values. */
function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (a === null || b === null) return a === b
  if (typeof a !== "object" || typeof b !== "object") return false
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length)
      return false
    return a.every((x, i) => deepEqual(x, b[i]))
  }
  const ao = a as Record<string, unknown>
  const bo = b as Record<string, unknown>
  const keys = new Set([...Object.keys(ao), ...Object.keys(bo)])
  for (const k of keys) {
    if (!deepEqual(ao[k], bo[k])) return false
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
  const t = useT()
  const userQuery = useUser()
  const mutation = useUserPreferences()
  const appearance = useAppearance()
  const patch = () => props.proposal.patch

  // Local override for transient states the live cache can't express.
  const [local, setLocal] = createSignal<
    "idle" | "applying" | "cancelled" | "error"
  >("idle")
  const [errorMsg, setErrorMsg] = createSignal("")
  // The agent may be waiting on this card; the decision resumes it (DITTO-2468).
  const reportOutcome = useCardOutcome()
  const changeTitle = () =>
    props.proposal.changes.map((c) => c.label).join(", ")

  const liveSatisfied = createMemo(() => {
    if (userQuery.isPending) return false
    return patchSatisfiedBy(patch(), queryData(userQuery)?.preferences)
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
    void mutation
      .mutate(p)
      .then(() => {
        // On success the hook updates the user cache, so liveSatisfied() flips to
        // true and status() derives "applied".
        setLocal("idle")
        reportOutcome("applied", changeTitle())
      })
      .catch(() => {
        setErrorMsg(t(msg("Failed to apply settings")))
        setLocal("error")
      })
  }

  const onCancel = () => {
    setLocal("cancelled")
    reportOutcome("dismissed", changeTitle())
  }

  return (
    <div class="rounded-md border border-blue-200 bg-blue-50 dark:border-blue-800 dark:bg-blue-950/20">
      <div class="flex items-center gap-2 p-3">
        <SlidersHorizontal size={16} class="text-blue-600 dark:text-blue-400" />
        <div class="min-w-0 flex-1 text-left">
          <div class="text-sm font-medium text-blue-700 dark:text-blue-300">
            <Show
              when={status() === "applied"}
              fallback={<T>Settings change</T>}
            >
              <T>Settings updated</T>
            </Show>
          </div>
          <div class="truncate text-xs text-muted-foreground">
            <Show
              when={status() === "applied"}
              fallback={<T>Review and apply the change below</T>}
            >
              <T>These changes are now active</T>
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
            <T>Apply</T>
          </Button>
          <Button size="sm" variant="outline" onClick={onCancel}>
            <T>Cancel</T>
          </Button>
        </Show>
        <Show when={status() === "applying"}>
          <span class="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 size={14} class="animate-spin" />
            <T>Applying...</T>
          </span>
        </Show>
        <Show when={status() === "applied"}>
          <span class="flex items-center gap-1.5 text-sm text-green-700 dark:text-green-400">
            <Check size={14} />
            <T>Applied</T>
          </span>
        </Show>
        <Show when={status() === "cancelled"}>
          <span class="flex items-center gap-1.5 text-sm text-muted-foreground">
            <X size={14} />
            <T>Dismissed</T>
          </span>
        </Show>
        <Show when={status() === "error"}>
          <div class="flex items-center gap-2">
            <span class="text-sm text-red-600 dark:text-red-400">
              {errorMsg()}
            </span>
            <Button size="sm" variant="outline" onClick={onApply}>
              <T>Retry</T>
            </Button>
          </div>
        </Show>
      </div>
      <Show when={status() === "applied"}>
        <div class="px-3 pb-3">
          <ProposalStandingApprovalBar
            eligible={() => status() === "applied"}
            kind="settings_proposal"
            targetKind="setting"
            targetValue={() =>
              settingsStandingTargetValue(
                props.proposal.domain,
                props.proposal.changes.map((c) => c.key)
              )
            }
            targetLabel={changeTitle}
            actionLabel={() => t(msg("Update settings"))}
            appName="Settings"
          />
        </div>
      </Show>
    </div>
  )
}
