import {
  Activity,
  CheckCircle2,
  Clock,
  KeyRound,
  Laptop,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
} from "lucide-solid"
import { createEffect, createSignal, For, Match, Show, Switch } from "solid-js"
import type { Computer, ComputerGrant } from "@/api/computers"
import {
  computerPresenceMeta,
  formatComputerTimestamp,
  keyAlgorithmLabel,
  shortKeyFingerprint,
} from "@/components/computers/computerStatus"
import { Button } from "@/components/ui/button"
import {
  createDialogFailure,
  DialogFailure,
} from "@/components/ui/DialogFailure"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Switch as ToggleSwitch } from "@/components/ui/switch"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import {
  useComputerActions,
  useComputerGrants,
  useCreateComputerGrant,
  useRevokeComputerGrant,
  useRevokeLocalComputer,
  useSetPrimaryComputer,
  useUpdateLocalComputer,
} from "@/hooks/useComputers"
import { msg, T, useT } from "@/i18n"
import { toast } from "@/lib/toast"

export interface ComputerSettingsDialogProps {
  /** Selected local computer (or undefined when closed). */
  computer: Computer | undefined
  /** List-level account primary computer ID, when known. */
  primaryComputerId?: string
  open: boolean
  onOpenChange: (open: boolean) => void
}

type SettingsTab = "settings" | "grants" | "activity"

function formatGrantExpiry(
  iso: string,
  nowMs: number,
  t: ReturnType<typeof useT>
): string {
  const diffMs = Date.parse(iso) - nowMs
  if (!Number.isFinite(diffMs) || diffMs <= 0) return t(msg("Expired"))
  const mins = Math.ceil(diffMs / 60_000)
  if (mins <= 1) return t(msg("Expires in <1m"))
  return t(msg("Expires in {{mins}}m"), { mins })
}

function grantScopeLabel(
  grant: ComputerGrant,
  t: ReturnType<typeof useT>
): string {
  const target = grant.appName || grant.appBundleId || grant.origin
  if (grant.maxActionClass === "observe") {
    return target
      ? t(msg("Observe in {{target}}"), { target })
      : t(msg("Observe in any app"))
  }
  return target
    ? t(msg("Act in {{target}}"), { target })
    : t(msg("Act in any app"))
}

function actionBadgeTone(actionClass: string, decision: string): string {
  if (
    decision === "denied" ||
    decision === "refused_locally" ||
    decision === "cancelled"
  ) {
    return "border-destructive/40 bg-destructive/10 text-destructive"
  }
  if (actionClass === "sensitive") {
    return "border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400"
  }
  if (actionClass === "lifecycle") {
    return "border-border/70 bg-muted/60 text-muted-foreground"
  }
  return "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
}

/**
 * Per-computer settings, active scoped grants, and Activity audit log sheet
 * opened from the phone/web computer picker (DITTO-3256, DITTO-3258).
 */
export function ComputerSettingsDialog(props: ComputerSettingsDialogProps) {
  const t = useT()
  const confirm = useConfirmationDialog()
  const updateMutation = useUpdateLocalComputer()
  const setPrimaryMutation = useSetPrimaryComputer()
  const revokeMutation = useRevokeLocalComputer()

  // Store only primitive draft text and tab state (never a live query proxy).
  const [activeTab, setActiveTab] = createSignal<SettingsTab>("settings")
  const [nameDraft, setNameDraft] = createSignal("")
  const [seededHostId, setSeededHostId] = createSignal<string | null>(null)
  const [grantAppDraft, setGrantAppDraft] = createSignal("")
  const [grantClassDraft, setGrantClassDraft] = createSignal<"observe" | "act">(
    "act"
  )
  const [grantMinutesDraft, setGrantMinutesDraft] = createSignal<number>(30)
  const [now, setNow] = createSignal(Date.now())
  let actionInFlight = false

  createEffect(
    () => props.open && activeTab() === "grants",
    (watching) => {
      if (!watching) return
      setNow(Date.now())
      const timer = setInterval(() => setNow(Date.now()), 30_000)
      return () => clearInterval(timer)
    }
  )

  const computerId = () => props.computer?.id ?? null

  const failure = createDialogFailure(() => props.open && computerId())
  createEffect(activeTab, () => {
    failure.clear()
  })

  const { query: grantsQuery, grants } = useComputerGrants(
    computerId,
    () => props.open && activeTab() === "grants"
  )
  const { query: actionsQuery, actions } = useComputerActions(
    computerId,
    () => props.open && activeTab() === "activity"
  )
  const createGrantMutation = useCreateComputerGrant(computerId)
  const revokeGrantMutation = useRevokeComputerGrant()

  createEffect(
    () => ({
      open: props.open,
      hostId: props.computer?.hostId ?? null,
      displayName: props.computer?.displayName ?? props.computer?.name ?? "",
    }),
    ({ open, hostId, displayName }) => {
      if (!open) {
        setSeededHostId(null)
        setActiveTab("settings")
        return
      }
      if (hostId && seededHostId() !== hostId) {
        setSeededHostId(hostId)
        setNameDraft(displayName)
      }
    }
  )

  const busy = () =>
    updateMutation.isPending ||
    setPrimaryMutation.isPending ||
    revokeMutation.isPending ||
    createGrantMutation.isPending ||
    revokeGrantMutation.isPending

  const currentName = () =>
    props.computer?.displayName || props.computer?.name || ""

  const canSaveName = () => {
    const trimmed = nameDraft().trim()
    return (
      !busy() &&
      !!props.computer?.hostId &&
      trimmed.length > 0 &&
      trimmed !== currentName()
    )
  }

  const handleRename = async (event: Event) => {
    event.preventDefault()
    const hostId = props.computer?.hostId
    const nextName = nameDraft().trim()
    if (!hostId || !nextName || nextName === currentName() || busy()) return
    const failed = failure.begin()
    try {
      await updateMutation.mutate({ hostId, displayName: nextName })
      toast.success(t(msg("Computer renamed.")))
    } catch (error) {
      failed(error, {
        operation: t(msg("Couldn't rename this computer")),
        where: "Computers › Settings",
      })
    }
  }

  const handleTogglePrimary = async (nextPrimary: boolean) => {
    const comp = props.computer
    if (!comp || busy() || actionInFlight) return
    const failed = failure.begin()
    actionInFlight = true
    try {
      await setPrimaryMutation.mutate(nextPrimary ? comp.id : "cloud")
      toast.success(
        nextPrimary
          ? t(msg("{{name}} set as default computer."), {
              name: currentName(),
            })
          : t(msg("Cloud computer set as default."))
      )
    } catch (error) {
      failed(error, {
        operation: t(msg("Couldn't update default computer")),
        where: "Computers › Settings",
      })
    } finally {
      actionInFlight = false
    }
  }

  const handleToggleEnabled = async (nextEnabled: boolean) => {
    const hostId = props.computer?.hostId
    if (!hostId || busy()) return
    const failed = failure.begin()
    try {
      await updateMutation.mutate({
        hostId,
        computerEnabled: nextEnabled,
      })
      toast.success(
        nextEnabled ? t(msg("Computer enabled.")) : t(msg("Computer paused."))
      )
    } catch (error) {
      failed(error, {
        operation: t(msg("Couldn't update computer settings")),
        where: "Computers › Settings",
      })
    }
  }

  const handleToggleStrictMode = async (nextStrict: boolean) => {
    const hostId = props.computer?.hostId
    if (!hostId || busy() || actionInFlight) return
    const failed = failure.begin()
    actionInFlight = true
    try {
      await updateMutation.mutate({
        hostId,
        strictApprovalMode: nextStrict,
      })
      toast.success(
        nextStrict
          ? t(msg("Strict approval mode enabled. Active grants revoked."))
          : t(msg("Strict approval mode disabled."))
      )
    } catch (error) {
      failed(error, {
        operation: t(msg("Couldn't update approval mode")),
        where: "Computers › Settings",
      })
    } finally {
      actionInFlight = false
    }
  }

  const handleToggleAuditScreenshots = async (nextEnabled: boolean) => {
    const hostId = props.computer?.hostId
    if (!hostId || busy() || actionInFlight) return
    const failed = failure.begin()
    actionInFlight = true
    try {
      await updateMutation.mutate({
        hostId,
        auditScreenshotsEnabled: nextEnabled,
      })
      toast.success(
        nextEnabled
          ? t(msg("Audit screenshots enabled for this computer."))
          : t(msg("Audit screenshots disabled."))
      )
    } catch (error) {
      failed(error, {
        operation: t(msg("Couldn't update audit screenshot setting")),
        where: "Computers › Settings",
      })
    } finally {
      actionInFlight = false
    }
  }

  const handleCreateGrant = async (event: Event) => {
    event.preventDefault()
    if (!computerId() || busy() || actionInFlight) return
    const failed = failure.begin()
    actionInFlight = true
    try {
      const appName = grantAppDraft().trim()
      await createGrantMutation.mutate({
        maxActionClass: grantClassDraft(),
        ...(appName ? { appName } : {}),
        durationMinutes: grantMinutesDraft(),
      })
      setGrantAppDraft("")
      toast.success(t(msg("Temporary grant created.")))
    } catch (error) {
      failed(error, {
        operation: t(msg("Couldn't create grant")),
        where: "Computers › Grants",
      })
    } finally {
      actionInFlight = false
    }
  }

  const handleRevokeGrant = async (grantId: string) => {
    if (busy() || actionInFlight) return
    const failed = failure.begin()
    actionInFlight = true
    try {
      await revokeGrantMutation.mutate(grantId)
      toast.success(t(msg("Grant revoked.")))
    } catch (error) {
      failed(error, {
        operation: t(msg("Couldn't revoke grant")),
        where: "Computers › Grants",
      })
    } finally {
      actionInFlight = false
    }
  }

  const handleRevoke = async () => {
    const comp = props.computer
    if (!comp?.hostId || busy()) return
    const hostId = comp.hostId
    const label = comp.displayName || comp.name
    const ok = await confirm.requestConfirmation({
      title: t(msg("Revoke {{name}}?"), { name: label }),
      content: t(
        msg(
          "This computer is disconnected immediately if online, refused if offline, all temporary grants are revoked, pending approvals are cancelled, and its device key is permanently invalidated."
        )
      ),
      confirmLabel: t(msg("Revoke computer")),
      variant: "destructive",
    })
    if (!ok) return
    const failed = failure.begin()
    try {
      await revokeMutation.mutate({
        hostId,
        reason: "Revoked from computer picker",
      })
      toast.success(t(msg("Computer revoked.")))
      props.onOpenChange(false)
    } catch (error) {
      failed(error, {
        operation: t(msg("Couldn't revoke this computer")),
        where: "Computers › Settings",
      })
    }
  }

  return (
    <Dialog
      open={props.open && !!props.computer}
      onOpenChange={props.onOpenChange}
    >
      <DialogContent
        class="z-[100] mx-auto max-h-[85vh] overflow-y-auto sm:max-w-lg"
        data-testid="computer-settings-dialog"
      >
        <Show when={props.computer}>
          {(computer) => {
            const meta = () => computerPresenceMeta(computer(), t)
            const perms = () => computer().capabilities.permissions
            const apps = () => computer().capabilities.apps ?? []
            const harnesses = () => computer().capabilities.harnesses ?? []

            return (
              <>
                <DialogHeader>
                  <DialogTitle class="flex items-center gap-2">
                    <Laptop size={18} class="shrink-0 text-muted-foreground" />
                    <span class="truncate">{currentName()}</span>
                  </DialogTitle>
                  <DialogDescription class="flex items-center gap-2">
                    <span
                      class="computer-picker__dot"
                      data-tone={meta().tone}
                      aria-hidden="true"
                    />
                    <span>{meta().label}</span>
                  </DialogDescription>
                </DialogHeader>

                <div
                  class="grid grid-cols-3 gap-1 rounded-xl border border-border/70 bg-muted/30 p-1"
                  role="tablist"
                  aria-label={t(msg("Computer sections"))}
                  onKeyDown={(e) => {
                    if (e.altKey || e.ctrlKey || e.metaKey) return
                    const order: Array<"settings" | "grants" | "activity"> = [
                      "settings",
                      "grants",
                      "activity",
                    ]
                    const idx = order.indexOf(activeTab())
                    let nextIdx = -1
                    if (e.key === "ArrowRight") {
                      nextIdx = (idx + 1) % order.length
                    } else if (e.key === "ArrowLeft") {
                      nextIdx = (idx - 1 + order.length) % order.length
                    } else if (e.key === "Home") {
                      nextIdx = 0
                    } else if (e.key === "End") {
                      nextIdx = order.length - 1
                    }
                    if (nextIdx >= 0) {
                      e.preventDefault()
                      const nextTab = order[nextIdx]!
                      setActiveTab(nextTab)
                      const targetBtn =
                        e.currentTarget.querySelector<HTMLButtonElement>(
                          `#computer-tab-${nextTab}`
                        )
                      targetBtn?.focus()
                    }
                  }}
                >
                  <button
                    id="computer-tab-settings"
                    type="button"
                    role="tab"
                    tabindex={activeTab() === "settings" ? 0 : -1}
                    aria-selected={
                      activeTab() === "settings" ? "true" : "false"
                    }
                    aria-controls="computer-tabpanel-settings"
                    data-testid="computer-tab-settings"
                    class={`flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
                      activeTab() === "settings"
                        ? "bg-background text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                    onClick={() => setActiveTab("settings")}
                  >
                    <SlidersHorizontal size={13} aria-hidden="true" />
                    <T>Settings</T>
                  </button>
                  <button
                    id="computer-tab-grants"
                    type="button"
                    role="tab"
                    tabindex={activeTab() === "grants" ? 0 : -1}
                    aria-selected={activeTab() === "grants" ? "true" : "false"}
                    aria-controls="computer-tabpanel-grants"
                    data-testid="computer-tab-grants"
                    class={`flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
                      activeTab() === "grants"
                        ? "bg-background text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                    onClick={() => setActiveTab("grants")}
                  >
                    <KeyRound size={13} aria-hidden="true" />
                    <T>Grants</T>
                    <Show when={(computer().activeGrantCount ?? 0) > 0}>
                      <span class="rounded-full bg-primary/15 px-1.5 text-[10px] text-primary">
                        {computer().activeGrantCount ?? 0}
                      </span>
                    </Show>
                  </button>
                  <button
                    id="computer-tab-activity"
                    type="button"
                    role="tab"
                    tabindex={activeTab() === "activity" ? 0 : -1}
                    aria-selected={
                      activeTab() === "activity" ? "true" : "false"
                    }
                    aria-controls="computer-tabpanel-activity"
                    data-testid="computer-tab-activity"
                    class={`flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
                      activeTab() === "activity"
                        ? "bg-background text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                    onClick={() => setActiveTab("activity")}
                  >
                    <Activity size={13} aria-hidden="true" />
                    <T>Activity</T>
                  </button>
                </div>

                <DialogFailure failure={failure.current()} />

                <Switch>
                  <Match when={activeTab() === "settings"}>
                    <div
                      id="computer-tabpanel-settings"
                      role="tabpanel"
                      aria-labelledby="computer-tab-settings"
                      class="grid gap-4"
                    >
                      <form class="grid gap-2" onSubmit={handleRename}>
                        <label
                          for="computer-settings-name"
                          class="text-xs font-medium text-muted-foreground"
                        >
                          <T>Display name</T>
                        </label>
                        <div class="flex items-center gap-2">
                          <Input
                            id="computer-settings-name"
                            value={nameDraft()}
                            onInput={(e) => setNameDraft(e.currentTarget.value)}
                            maxlength={120}
                            placeholder={t(msg("Computer name"))}
                            disabled={busy()}
                          />
                          <Button
                            type="submit"
                            size="sm"
                            disabled={!canSaveName()}
                          >
                            <T>Save</T>
                          </Button>
                        </div>
                      </form>

                      <div class="grid gap-2">
                        <div class="flex items-center justify-between gap-4 rounded-xl border border-border/70 bg-muted/30 px-3.5 py-3">
                          <div class="grid gap-0.5">
                            <span class="text-sm font-medium text-foreground">
                              <T>Default computer</T>
                            </span>
                            <span class="text-xs text-muted-foreground">
                              <T>
                                Use this Mac as your default computer for new
                                chats and CLI/MCP runs unless another computer
                                is named.
                              </T>
                            </span>
                          </div>
                          <ToggleSwitch
                            checked={
                              Boolean(computer().isPrimary) ||
                              (Boolean(props.primaryComputerId) &&
                                computer().id === props.primaryComputerId)
                            }
                            onChange={handleTogglePrimary}
                            disabled={
                              busy() ||
                              (!computer().enabled &&
                                !computer().isPrimary &&
                                computer().id !== props.primaryComputerId)
                            }
                            aria-label={t(msg("Default computer"))}
                            data-testid="computer-primary-switch"
                          />
                        </div>

                        <div class="flex items-center justify-between gap-4 rounded-xl border border-border/70 bg-muted/30 px-3.5 py-3">
                          <div class="grid gap-0.5">
                            <span class="text-sm font-medium text-foreground">
                              <T>Allow Ditto on this Mac</T>
                            </span>
                            <span class="text-xs text-muted-foreground">
                              <T>
                                Pausing revokes active grants and cancels
                                pending approvals without losing this Mac’s
                                identity.
                              </T>
                            </span>
                          </div>
                          <ToggleSwitch
                            checked={computer().enabled}
                            onChange={handleToggleEnabled}
                            disabled={busy()}
                            aria-label={t(msg("Allow Ditto on this Mac"))}
                          />
                        </div>

                        <div class="flex items-center justify-between gap-4 rounded-xl border border-border/70 bg-muted/30 px-3.5 py-3">
                          <div class="grid gap-0.5">
                            <span class="text-sm font-medium text-foreground">
                              <T>Strict approval mode</T>
                            </span>
                            <span class="text-xs text-muted-foreground">
                              <T>
                                Require explicit approval for every action and
                                disable temporary grants on this Mac.
                              </T>
                            </span>
                          </div>
                          <ToggleSwitch
                            checked={Boolean(computer().strictApprovalMode)}
                            onChange={handleToggleStrictMode}
                            disabled={busy()}
                            aria-label={t(msg("Strict approval mode"))}
                            data-testid="computer-strict-mode-switch"
                          />
                        </div>

                        <div class="flex items-center justify-between gap-4 rounded-xl border border-border/70 bg-muted/30 px-3.5 py-3">
                          <div class="grid gap-0.5">
                            <span class="text-sm font-medium text-foreground">
                              <T>Audit screenshots</T>
                            </span>
                            <span class="text-xs text-muted-foreground">
                              <T>
                                Opt in to storing sealed screenshots alongside
                                actions in this Mac’s Activity log.
                              </T>
                            </span>
                          </div>
                          <ToggleSwitch
                            checked={Boolean(
                              computer().auditScreenshotsEnabled
                            )}
                            onChange={handleToggleAuditScreenshots}
                            disabled={busy()}
                            aria-label={t(msg("Audit screenshots"))}
                            data-testid="computer-audit-screenshots-switch"
                          />
                        </div>
                      </div>

                      <div class="grid gap-2">
                        <span class="text-xs font-medium text-muted-foreground">
                          <T>macOS permissions</T>
                        </span>
                        <div class="grid gap-1.5 rounded-xl border border-border/70 px-3.5 py-2.5 text-xs">
                          <div class="flex items-center justify-between gap-2">
                            <span class="text-foreground">
                              <T>Screen Recording</T>
                            </span>
                            <span class="inline-flex items-center gap-1 font-medium">
                              <Show
                                when={perms()?.screenRecording}
                                fallback={
                                  <>
                                    <ShieldAlert
                                      size={13}
                                      class="text-amber-500"
                                      aria-hidden="true"
                                    />
                                    <span class="text-muted-foreground">
                                      {perms()
                                        ? t(msg("Off"))
                                        : t(msg("Unknown"))}
                                    </span>
                                  </>
                                }
                              >
                                <CheckCircle2
                                  size={13}
                                  class="text-emerald-500"
                                  aria-hidden="true"
                                />
                                <span class="text-foreground">
                                  <T>Granted</T>
                                </span>
                              </Show>
                            </span>
                          </div>
                          <div class="flex items-center justify-between gap-2">
                            <span class="text-foreground">
                              <T>Accessibility</T>
                            </span>
                            <span class="inline-flex items-center gap-1 font-medium">
                              <Show
                                when={perms()?.accessibility}
                                fallback={
                                  <>
                                    <ShieldAlert
                                      size={13}
                                      class="text-amber-500"
                                      aria-hidden="true"
                                    />
                                    <span class="text-muted-foreground">
                                      {perms()
                                        ? t(msg("Off"))
                                        : t(msg("Unknown"))}
                                    </span>
                                  </>
                                }
                              >
                                <CheckCircle2
                                  size={13}
                                  class="text-emerald-500"
                                  aria-hidden="true"
                                />
                                <span class="text-foreground">
                                  <T>Granted</T>
                                </span>
                              </Show>
                            </span>
                          </div>
                          <p class="mt-1 text-[11px] text-muted-foreground">
                            <T>
                              Permissions are granted directly in System
                              Settings on this Mac.
                            </T>
                          </p>
                        </div>
                      </div>

                      <Show when={apps().length > 0 || harnesses().length > 0}>
                        <div class="grid gap-1.5">
                          <span class="text-xs font-medium text-muted-foreground">
                            <T>Available on this Mac</T>
                          </span>
                          <div class="flex flex-wrap gap-1.5">
                            <For each={[...apps(), ...harnesses()]}>
                              {(item) => (
                                <span class="rounded-md border border-border/70 bg-muted/40 px-2 py-0.5 text-[11px] text-foreground">
                                  {item}
                                </span>
                              )}
                            </For>
                          </div>
                        </div>
                      </Show>

                      <dl class="grid gap-1 text-xs text-muted-foreground">
                        <Show
                          when={computer().keyAlg || computer().keyFingerprint}
                        >
                          <div class="flex items-center justify-between gap-2">
                            <dt>
                              <T>Device key</T>
                            </dt>
                            <dd class="font-mono text-[11px] text-foreground/85">
                              {keyAlgorithmLabel(computer().keyAlg, t)}
                              <Show when={computer().keyFingerprint}>
                                {" · "}
                                {shortKeyFingerprint(computer().keyFingerprint)}
                              </Show>
                            </dd>
                          </div>
                        </Show>
                        <Show when={computer().lastSeenAt}>
                          <div class="flex items-center justify-between gap-2">
                            <dt>
                              <T>Last seen</T>
                            </dt>
                            <dd>
                              {formatComputerTimestamp(computer().lastSeenAt)}
                            </dd>
                          </div>
                        </Show>
                        <Show when={computer().enrolledAt}>
                          <div class="flex items-center justify-between gap-2">
                            <dt>
                              <T>Enrolled</T>
                            </dt>
                            <dd>
                              {formatComputerTimestamp(computer().enrolledAt)}
                            </dd>
                          </div>
                        </Show>
                      </dl>

                      <div class="flex items-center justify-between gap-2 border-t border-border/70 pt-3">
                        <Button
                          type="button"
                          variant="destructive"
                          size="sm"
                          disabled={busy()}
                          onClick={handleRevoke}
                          data-testid="computer-settings-revoke"
                        >
                          <Trash2 size={14} />
                          <T>Revoke computer</T>
                        </Button>
                      </div>
                    </div>
                  </Match>

                  <Match when={activeTab() === "grants"}>
                    <div
                      id="computer-tabpanel-grants"
                      role="tabpanel"
                      aria-labelledby="computer-tab-grants"
                      class="grid gap-4"
                      data-testid="computer-grants-panel"
                    >
                      <p class="text-xs text-muted-foreground">
                        <T>
                          Temporary grants are scoped to this Mac only and
                          expire automatically (max 60 min). Sensitive actions
                          like sending messages, payments, or passwords always
                          ask.
                        </T>
                      </p>

                      <Show
                        when={!computer().strictApprovalMode}
                        fallback={
                          <div class="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-700 dark:text-amber-300">
                            <T>
                              Strict approval mode is on. Disable it in Settings
                              to create temporary grants.
                            </T>
                          </div>
                        }
                      >
                        <form
                          class="grid gap-2.5 rounded-xl border border-border/70 bg-muted/20 p-3"
                          onSubmit={handleCreateGrant}
                        >
                          <span class="text-xs font-medium text-foreground">
                            <T>Grant temporary access</T>
                          </span>
                          <div class="flex flex-wrap gap-2">
                            <div class="flex rounded-lg border border-border/70 p-0.5 text-xs">
                              <button
                                type="button"
                                class={`rounded-md px-2.5 py-1 ${
                                  grantClassDraft() === "observe"
                                    ? "bg-background font-medium text-foreground shadow-sm"
                                    : "text-muted-foreground"
                                }`}
                                onClick={() => setGrantClassDraft("observe")}
                              >
                                <T>Observe</T>
                              </button>
                              <button
                                type="button"
                                class={`rounded-md px-2.5 py-1 ${
                                  grantClassDraft() === "act"
                                    ? "bg-background font-medium text-foreground shadow-sm"
                                    : "text-muted-foreground"
                                }`}
                                onClick={() => setGrantClassDraft("act")}
                              >
                                <T>Act</T>
                              </button>
                            </div>

                            <div class="flex rounded-lg border border-border/70 p-0.5 text-xs">
                              <For each={[15, 30, 60]}>
                                {(mins) => (
                                  <button
                                    type="button"
                                    class={`rounded-md px-2 py-1 ${
                                      grantMinutesDraft() === mins
                                        ? "bg-background font-medium text-foreground shadow-sm"
                                        : "text-muted-foreground"
                                    }`}
                                    onClick={() => setGrantMinutesDraft(mins)}
                                  >
                                    {mins}m
                                  </button>
                                )}
                              </For>
                            </div>
                          </div>

                          <div class="flex items-center gap-2">
                            <Input
                              value={grantAppDraft()}
                              onInput={(e) =>
                                setGrantAppDraft(e.currentTarget.value)
                              }
                              placeholder={t(
                                msg("Optional app (e.g. Notes, Safari)")
                              )}
                              disabled={busy() || !computer().enabled}
                              data-testid="computer-grant-app-input"
                            />
                            <Button
                              type="submit"
                              size="sm"
                              disabled={busy() || !computer().enabled}
                              data-testid="computer-grant-create"
                            >
                              <T>Grant</T>
                            </Button>
                          </div>
                        </form>
                      </Show>

                      <Show
                        when={grants().length > 0}
                        fallback={
                          <div class="rounded-xl border border-dashed border-border/70 px-4 py-6 text-center text-xs text-muted-foreground">
                            {grantsQuery.isError ? (
                              <div class="grid gap-2">
                                <T>Couldn't load active grants.</T>
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  class="justify-self-center"
                                  onClick={() => void grantsQuery.refetch()}
                                >
                                  <T>Retry</T>
                                </Button>
                              </div>
                            ) : grantsQuery.isPending ? (
                              <T>Loading active grants…</T>
                            ) : (
                              <T>
                                No active grants. Ditto will ask before acting
                                on this Mac.
                              </T>
                            )}
                          </div>
                        }
                      >
                        <ul
                          class="grid gap-2"
                          data-testid="computer-grants-list"
                        >
                          <For each={grants()}>
                            {(grant) => (
                              <li class="flex items-center justify-between gap-3 rounded-xl border border-border/70 px-3.5 py-2.5">
                                <div class="grid min-w-0 gap-0.5">
                                  <span class="truncate text-xs font-medium text-foreground">
                                    {grantScopeLabel(grant, t)}
                                  </span>
                                  <span class="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
                                    <Clock size={11} aria-hidden="true" />
                                    <span>
                                      {formatGrantExpiry(
                                        grant.expiresAt,
                                        now(),
                                        t
                                      )}
                                    </span>
                                    <Show when={grant.useCount > 0}>
                                      <span>
                                        · {grant.useCount}{" "}
                                        {grant.useCount === 1
                                          ? t(msg("use"))
                                          : t(msg("uses"))}
                                      </span>
                                    </Show>
                                  </span>
                                </div>
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  disabled={busy()}
                                  data-testid={`computer-grant-revoke-${grant.id}`}
                                  onClick={() =>
                                    void handleRevokeGrant(grant.id)
                                  }
                                >
                                  <T>Revoke</T>
                                </Button>
                              </li>
                            )}
                          </For>
                        </ul>
                      </Show>
                    </div>
                  </Match>

                  <Match when={activeTab() === "activity"}>
                    <div
                      id="computer-tabpanel-activity"
                      role="tabpanel"
                      aria-labelledby="computer-tab-activity"
                      class="grid gap-3"
                      data-testid="computer-activity-panel"
                    >
                      <Show
                        when={actions().length > 0}
                        fallback={
                          <div class="rounded-xl border border-dashed border-border/70 px-4 py-6 text-center text-xs text-muted-foreground">
                            {actionsQuery.isPending ? (
                              <T>Loading activity…</T>
                            ) : (
                              <T>No recorded activity on this Mac yet.</T>
                            )}
                          </div>
                        }
                      >
                        <ul
                          class="grid max-h-[46vh] gap-2 overflow-y-auto pr-0.5"
                          data-testid="computer-activity-list"
                        >
                          <For each={actions()}>
                            {(item) => (
                              <li class="grid gap-1 rounded-xl border border-border/70 px-3.5 py-2.5">
                                <div class="flex items-start justify-between gap-2">
                                  <span class="text-xs font-medium text-foreground">
                                    {item.summary || item.toolName}
                                  </span>
                                  <span
                                    class={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium ${actionBadgeTone(
                                      item.actionClass,
                                      item.decision
                                    )}`}
                                  >
                                    {item.decision}
                                  </span>
                                </div>
                                <div class="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
                                  <Show when={item.computerName}>
                                    <span class="font-medium text-foreground/80">
                                      {item.computerName}
                                    </span>
                                    <span>·</span>
                                  </Show>
                                  <span>{item.actionClass}</span>
                                  <Show
                                    when={item.targetApp || item.targetOrigin}
                                  >
                                    <span>
                                      · {item.targetApp || item.targetOrigin}
                                    </span>
                                  </Show>
                                  <Show when={item.outcome}>
                                    <span>· {item.outcome}</span>
                                  </Show>
                                  <span>
                                    · {formatComputerTimestamp(item.createdAt)}
                                  </span>
                                </div>
                                <Show when={item.error}>
                                  <p class="text-[11px] text-destructive">
                                    {item.error}
                                  </p>
                                </Show>
                              </li>
                            )}
                          </For>
                        </ul>
                      </Show>
                    </div>
                  </Match>
                </Switch>
              </>
            )
          }}
        </Show>
      </DialogContent>
    </Dialog>
  )
}
