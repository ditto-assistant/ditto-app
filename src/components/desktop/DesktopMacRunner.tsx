import { createMemo, createSignal, For, onSettled, Show } from "solid-js"
import { FLAG_DITTO_MAC_COMPUTE } from "@/api/features"
import {
  SettingsGroup,
  SettingsRow,
} from "@/components/shell/SettingsPrimitives"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { useFeature } from "@/hooks/useFeatures"
import { msg, T, useT } from "@/i18n"
import type {
  DesktopMacRunnerManifest,
  DesktopMacRunnerPreferencesPatch,
  DesktopMacRunnerRiskId,
  DesktopMacRunnerStatus,
} from "@/types/desktop"

const MAC_RUNNER_CONSENT_VERSION = "mac-compute-v1" as const

const REQUIRED_RISK_IDS: readonly DesktopMacRunnerRiskId[] = [
  "separate_sidecar_bsl",
  "isolated_vm_workloads",
  "managed_sn118_gamma_credits",
  "hardware_power_beta_risks",
]

type RiskCheckState = Record<DesktopMacRunnerRiskId, boolean>

function emptyRiskChecks(): RiskCheckState {
  return {
    separate_sidecar_bsl: false,
    isolated_vm_workloads: false,
    managed_sn118_gamma_credits: false,
    hardware_power_beta_risks: false,
  }
}

function formatGiB(bytes: number | null): string | null {
  if (bytes === null || !Number.isFinite(bytes) || bytes <= 0) return null
  const gib = bytes / 1024 ** 3
  return `${Math.round(gib)} GB`
}

/**
 * Ditto Mac Compute (`mac-runner` Desktop Sidecar): opt-in Apple Silicon idle
 * compute sharing for Ditto Credits via managed SN118 α→γ burn. Desktop-only,
 * gated by `ditto_mac_compute`, and kept visible whenever already installed or
 * enabled so users are never stranded.
 */
export default function DesktopMacRunner() {
  const t = useT()
  const api = window.dittoDesktop?.macRunner
  const flag = useFeature(FLAG_DITTO_MAC_COMPUTE)

  const [status, setStatus] = createSignal<DesktopMacRunnerStatus>()
  const [manifest, setManifest] = createSignal<DesktopMacRunnerManifest>()
  const [setupOpen, setSetupOpen] = createSignal(false)
  const [risks, setRisks] = createSignal<RiskCheckState>(emptyRiskChecks())
  const [busy, setBusy] = createSignal(false)
  const [errorCode, setErrorCode] = createSignal<string | null>(null)
  const [loadFailed, setLoadFailed] = createSignal(false)

  onSettled(() => {
    if (!api) return
    const markUnreadable = () => {
      if (!status()) setLoadFailed(true)
    }
    void api.status().then((result) => {
      if (result?.ok) setStatus(result.value)
      else markUnreadable()
    }, markUnreadable)
    void api.getManifest().then(
      (result) => {
        if (result?.ok) setManifest(result.value)
      },
      () => {}
    )
    return api.onStatus((next) => {
      setLoadFailed(false)
      setStatus(next)
    })
  })

  const visible = createMemo(
    () =>
      Boolean(api) &&
      (flag() || status()?.installed === true || status()?.enabled === true)
  )

  const allRisksChecked = createMemo(() =>
    REQUIRED_RISK_IDS.every((id) => risks()[id] === true)
  )

  const toggleRisk = (id: DesktopMacRunnerRiskId, checked: boolean) => {
    setRisks((prev) => ({ ...prev, [id]: checked }))
  }

  const errorMessage = createMemo(() => {
    switch (errorCode()) {
      case null:
        return null
      case "unsupported_platform":
        return t(
          msg(
            "Ditto Mac Compute requires macOS on Apple Silicon (M1 or newer)."
          )
        )
      case "consent_required":
        return t(
          msg(
            "Confirm all four risk acknowledgments before installing or enabling Mac Compute."
          )
        )
      case "unpinned_release":
        return t(
          msg(
            "No signed Mac Compute sidecar release checksum is pinned in this build yet."
          )
        )
      case "untrusted_url":
        return t(msg("Blocked an untrusted sidecar download URL."))
      case "checksum_mismatch":
        return t(
          msg(
            "Sidecar SHA-256 verification failed and the binary was refused. Reinstall to try again."
          )
        )
      case "size_limit_exceeded":
        return t(msg("Sidecar download exceeded the safety size limit."))
      case "download_failed":
        return t(
          msg(
            "Could not download the Mac Compute sidecar. Check your connection and try again."
          )
        )
      case "start_failed":
        return t(
          msg("Could not start the Mac Compute sidecar. Try again in a moment.")
        )
      case "not_installed":
        return t(msg("Install the Mac Compute sidecar before enabling it."))
      case "invalid_preferences":
        return t(msg("Could not save those Mac Compute preferences."))
      default:
        return t(msg("Couldn't update Ditto Mac Compute. Try again."))
    }
  })

  const riskItems = createMemo(() => [
    {
      id: "separate_sidecar_bsl" as const,
      title: t(msg("Separate BSL-1.1 sidecar binary")),
      detail: t(
        msg(
          "Downloads the standalone mac-runner binary on demand from pinned releases and verifies its SHA-256 checksum before execution. It is not bundled inside Ditto Desktop."
        )
      ),
    },
    {
      id: "isolated_vm_workloads" as const,
      title: t(msg("Isolated ephemeral macOS VM workloads")),
      detail: t(
        msg(
          "Runs ephemeral isolated Apple Silicon macOS VMs using your idle CPU, memory, disk, and bandwidth with Tier 2 host isolation and instant pause or stop controls."
        )
      ),
    },
    {
      id: "managed_sn118_gamma_credits" as const,
      title: t(msg("Ditto Credits only (not cash or fiat)")),
      detail: t(
        msg(
          "Ditto manages SN118 Bittensor registration and weight-setting on your behalf, converts α→γ burn, and pays Ditto Credits for frontier model spend — not cash, USD, or fiat payouts."
        )
      ),
    },
    {
      id: "hardware_power_beta_risks" as const,
      title: t(msg("Power, thermal, network, and beta software risks")),
      detail: t(
        msg(
          "Background compute increases power, thermal, and network usage and runs beta software. You can pause, disable, or uninstall the sidecar at any time."
        )
      ),
    },
  ])

  const stateLabel = createMemo(() => {
    switch (status()?.state) {
      case "running":
        return t(msg("Running"))
      case "paused":
        return t(msg("Paused"))
      case "starting":
        return t(msg("Starting"))
      case "stopped":
        return t(msg("Stopped"))
      case "error":
        return t(msg("Attention needed"))
      case "not_installed":
        return t(msg("Not installed"))
      case "unsupported_platform":
        return t(msg("Apple Silicon Mac required"))
      default:
        return ""
    }
  })

  const stateBadgeVariant = createMemo(() => {
    switch (status()?.state) {
      case "running":
        return "success" as const
      case "paused":
      case "starting":
        return "warning" as const
      case "error":
        return "destructive" as const
      default:
        return "secondary" as const
    }
  })

  const handleInstall = async () => {
    if (!api || busy() || !allRisksChecked()) return
    setBusy(true)
    setErrorCode(null)
    try {
      const result = await api.install({
        consentVersion: MAC_RUNNER_CONSENT_VERSION,
        acknowledgedRiskIds: [...REQUIRED_RISK_IDS],
      })
      if (result?.ok) {
        setStatus(result.value)
        setSetupOpen(false)
        setRisks(emptyRiskChecks())
      } else {
        setErrorCode(result?.code ?? "mac_runner_failed")
      }
    } catch {
      setErrorCode("mac_runner_failed")
    } finally {
      setBusy(false)
    }
  }

  const handleSetEnabled = async (enabled: boolean) => {
    if (!api || busy()) return
    setBusy(true)
    setErrorCode(null)
    try {
      const result = await api.setEnabled(enabled)
      if (result?.ok) setStatus(result.value)
      else setErrorCode(result?.code ?? "mac_runner_failed")
    } catch {
      setErrorCode("mac_runner_failed")
    } finally {
      setBusy(false)
    }
  }

  const handleTogglePause = async () => {
    const current = status()
    if (!api || busy() || !current) return
    setBusy(true)
    setErrorCode(null)
    try {
      const result = await api.setPaused(!current.paused)
      if (result?.ok) setStatus(result.value)
      else setErrorCode(result?.code ?? "mac_runner_failed")
    } catch {
      setErrorCode("mac_runner_failed")
    } finally {
      setBusy(false)
    }
  }

  const handleUpdatePreferences = async (
    patch: DesktopMacRunnerPreferencesPatch
  ) => {
    if (!api || busy()) return
    setBusy(true)
    setErrorCode(null)
    try {
      const result = await api.updatePreferences(patch)
      if (result?.ok) setStatus(result.value)
      else setErrorCode(result?.code ?? "mac_runner_failed")
    } catch {
      setErrorCode("mac_runner_failed")
    } finally {
      setBusy(false)
    }
  }

  const handleUninstall = async () => {
    if (!api || busy()) return
    setBusy(true)
    setErrorCode(null)
    try {
      const result = await api.uninstall()
      if (result?.ok) {
        setStatus(result.value)
        setSetupOpen(false)
        setRisks(emptyRiskChecks())
      } else {
        setErrorCode(result?.code ?? "mac_runner_failed")
      }
    } catch {
      setErrorCode("mac_runner_failed")
    } finally {
      setBusy(false)
    }
  }

  const isInstalledAndOptedIn = createMemo(() => {
    const current = status()
    return Boolean(
      current?.supported && current.installed && current.consentValid
    )
  })

  const vmSlotsText = createMemo(() => {
    const current = status()
    if (!current) return ""
    const active = current.hardware?.activeVmSlots ?? 0
    const max = current.hardware?.maxVmSlots ?? current.preferences.maxVmSlots
    return `${active}/${max}`
  })

  return (
    <Show when={visible()}>
      <SettingsGroup title={t(msg("Ditto Mac Compute"))}>
        <div class="space-y-3" data-testid="desktop-mac-runner">
          <Show when={status() && !status()!.supported}>
            <div
              class="rounded-xl border border-border/70 bg-card/60 p-3.5 text-sm text-muted-foreground"
              data-testid="desktop-mac-runner-unsupported"
            >
              <p class="font-medium text-foreground">
                <T>Apple Silicon Mac required</T>
              </p>
              <p class="mt-1 text-xs">
                <T>
                  Ditto Mac Compute runs only on macOS Apple Silicon (M1 or
                  newer) Macs. No sidecar is installed on this computer.
                </T>
              </p>
            </div>
          </Show>

          <Show when={status()?.supported && !isInstalledAndOptedIn()}>
            <div
              class="space-y-3 rounded-xl border border-border/70 bg-card/60 p-4"
              data-testid="desktop-mac-runner-not-installed"
            >
              <div class="space-y-1">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="text-sm font-medium text-foreground">
                    <T>Rent idle Apple Silicon compute</T>
                  </span>
                  <Badge variant="secondary">
                    <T>Opt-in sidecar</T>
                  </Badge>
                </div>
                <p class="text-xs text-muted-foreground">
                  <T>
                    Share idle Apple Silicon compute to earn Ditto Credits for
                    frontier model spend (powered by SN118 α→γ burn; no
                    Bittensor wallet required).
                  </T>
                </p>
              </div>

              <Show
                when={setupOpen()}
                fallback={
                  <Button
                    variant="default"
                    class="min-h-11"
                    disabled={busy()}
                    data-testid="desktop-mac-runner-setup-button"
                    onClick={() => {
                      setErrorCode(null)
                      setRisks(emptyRiskChecks())
                      setSetupOpen(true)
                    }}
                  >
                    <T>Set up Mac Compute Sidecar…</T>
                  </Button>
                }
              >
                <div
                  class="space-y-3 rounded-lg border border-border bg-background/80 p-3.5"
                  data-testid="desktop-mac-runner-consent-panel"
                >
                  <div class="space-y-1">
                    <h4 class="text-sm font-semibold text-foreground">
                      <T>Opt-In Consent &amp; Risk Acknowledgment</T>
                    </h4>
                    <p class="text-xs text-muted-foreground">
                      <T>
                        Review and confirm each disclosure below before Ditto
                        downloads and starts the standalone mac-runner sidecar.
                      </T>
                    </p>
                  </div>

                  <Show when={manifest()}>
                    {(m) => (
                      <div
                        class="rounded-md border border-border/70 bg-muted/40 p-2.5 text-xs text-muted-foreground"
                        data-testid="desktop-mac-runner-manifest-info"
                      >
                        <div>
                          <span class="font-medium text-foreground">
                            <T>Sidecar:</T>
                          </span>{" "}
                          <code class="font-mono">
                            {m().repo}@{m().version}
                          </code>{" "}
                          ({m().license})
                        </div>
                        <div class="mt-0.5">
                          <span class="font-medium text-foreground">
                            <T>Integrity:</T>
                          </span>{" "}
                          <Show
                            when={m().sha256Pinned && m().sha256}
                            fallback={
                              <T>
                                Strict SHA-256 verification required before
                                execution (release checksum pending pin)
                              </T>
                            }
                          >
                            {(digest) => (
                              <code class="font-mono">
                                sha256:{digest().slice(0, 16)}…
                              </code>
                            )}
                          </Show>
                        </div>
                      </div>
                    )}
                  </Show>

                  <fieldset class="space-y-2.5">
                    <legend class="sr-only">
                      <T>Required Mac Compute risk acknowledgments</T>
                    </legend>
                    <For each={riskItems()} keyed={(item) => item.id}>
                      {(item) => (
                        <label
                          class="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border border-border/70 p-2.5 text-xs transition-colors hover:bg-accent/40 focus-within:ring-2 focus-within:ring-ring"
                          data-testid={`desktop-mac-runner-risk-${item().id}`}
                        >
                          <input
                            type="checkbox"
                            class="mt-0.5 size-4 shrink-0 accent-primary"
                            checked={risks()[item().id]}
                            disabled={busy()}
                            onChange={(event) =>
                              toggleRisk(item().id, event.currentTarget.checked)
                            }
                          />
                          <span class="space-y-0.5">
                            <span class="block font-medium text-foreground">
                              {item().title}
                            </span>
                            <span class="block text-muted-foreground">
                              {item().detail}
                            </span>
                          </span>
                        </label>
                      )}
                    </For>
                  </fieldset>

                  <div class="flex flex-wrap items-center gap-2 pt-1">
                    <Button
                      variant="default"
                      class="min-h-11"
                      disabled={busy() || !allRisksChecked()}
                      data-testid="desktop-mac-runner-install-button"
                      onClick={() => void handleInstall()}
                    >
                      <T>Install &amp; Enable Sidecar</T>
                    </Button>
                    <Button
                      variant="outline"
                      class="min-h-11"
                      disabled={busy()}
                      onClick={() => {
                        setSetupOpen(false)
                        setRisks(emptyRiskChecks())
                        setErrorCode(null)
                      }}
                    >
                      <T>Cancel</T>
                    </Button>
                  </div>
                </div>
              </Show>
            </div>
          </Show>

          <Show when={isInstalledAndOptedIn()}>
            <div
              class="space-y-3 rounded-xl border border-border/70 bg-card/60 p-4"
              data-testid="desktop-mac-runner-active"
            >
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex flex-wrap items-center gap-2">
                  <Badge
                    variant={stateBadgeVariant()}
                    data-testid="desktop-mac-runner-state-badge"
                  >
                    {stateLabel()}
                  </Badge>
                  <Show when={status()?.securityPosture}>
                    {(posture) => (
                      <Badge
                        variant={
                          posture().tier2Eligible ? "success" : "warning"
                        }
                        data-testid="desktop-mac-runner-tier2-badge"
                      >
                        <Show
                          when={posture().tier2Eligible}
                          fallback={<T>Tier 2 Blocked</T>}
                        >
                          <T>Tier 2 Ready</T>
                        </Show>
                      </Badge>
                    )}
                  </Show>
                </div>

                <div class="flex flex-wrap items-center gap-2">
                  <Show when={status()?.enabled}>
                    <Button
                      variant="outline"
                      size="sm"
                      class="min-h-11"
                      disabled={busy()}
                      data-testid="desktop-mac-runner-pause-button"
                      onClick={() => void handleTogglePause()}
                    >
                      <Show when={status()?.paused} fallback={<T>Pause</T>}>
                        <T>Resume</T>
                      </Show>
                    </Button>
                  </Show>
                  <Switch
                    aria-label={t(msg("Enable Ditto Mac Compute"))}
                    checked={status()?.enabled ?? false}
                    disabled={busy()}
                    class="min-h-11 min-w-11 justify-center"
                    onChange={(enabled) => void handleSetEnabled(enabled)}
                  />
                </div>
              </div>

              <div
                class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground"
                data-testid="desktop-mac-runner-hardware"
              >
                <Show when={status()?.hardware?.chipModel}>
                  {(chip) => (
                    <span>
                      <strong class="font-medium text-foreground">
                        {chip()}
                      </strong>
                      <Show
                        when={formatGiB(
                          status()?.hardware?.unifiedMemoryBytes ?? null
                        )}
                      >
                        {(mem) => <> · {mem()}</>}
                      </Show>
                    </span>
                  )}
                </Show>
                <span data-testid="desktop-mac-runner-vm-slots">
                  {t(msg("VM slots: {{slots}}"), { slots: vmSlotsText() })}
                </span>
                <Show when={status()?.installedVersion}>
                  {(version) => (
                    <span>
                      <code class="font-mono">{version()}</code>
                    </span>
                  )}
                </Show>
              </div>

              <Show
                when={
                  status()?.securityPosture &&
                  !status()!.securityPosture!.tier2Eligible &&
                  status()!.securityPosture!.blockingReasons.length > 0
                }
              >
                <div
                  class="rounded-lg border border-border bg-muted/40 p-3 text-xs"
                  data-testid="desktop-mac-runner-tier2-reasons"
                >
                  <p class="font-medium text-foreground">
                    <T>Tier 2 isolation checks blocking confidential leases:</T>
                  </p>
                  <ul class="mt-1 list-disc space-y-0.5 pl-4 text-muted-foreground">
                    <For
                      each={status()?.securityPosture?.blockingReasons ?? []}
                      keyed={(reason) => reason}
                    >
                      {(reason) => (
                        <li>
                          <code class="font-mono">{reason()}</code>
                        </li>
                      )}
                    </For>
                  </ul>
                </div>
              </Show>

              <div class="space-y-1 border-t border-border/60 pt-2">
                <SettingsRow
                  title={t(msg("Idle-only scheduling"))}
                  description={t(
                    msg("Only accept compute leases while this Mac is idle.")
                  )}
                  action={
                    <Switch
                      aria-label={t(msg("Idle-only scheduling"))}
                      checked={status()?.preferences.idleOnly ?? true}
                      disabled={busy()}
                      class="min-h-11 min-w-11 justify-center"
                      onChange={(idleOnly) =>
                        void handleUpdatePreferences({ idleOnly })
                      }
                    />
                  }
                />
                <SettingsRow
                  title={t(msg("Pause on battery"))}
                  description={t(
                    msg(
                      "Pause compute leases automatically when running on battery power."
                    )
                  )}
                  action={
                    <Switch
                      aria-label={t(msg("Pause on battery"))}
                      checked={status()?.preferences.pauseOnBattery ?? true}
                      disabled={busy()}
                      class="min-h-11 min-w-11 justify-center"
                      onChange={(pauseOnBattery) =>
                        void handleUpdatePreferences({ pauseOnBattery })
                      }
                    />
                  }
                />
                <SettingsRow
                  title={t(msg("Maximum VM slots"))}
                  description={t(
                    msg("Concurrent isolated macOS VMs allowed on this Mac.")
                  )}
                  action={
                    <div
                      class="flex items-center gap-1.5"
                      role="group"
                      aria-label={t(msg("Maximum VM slots"))}
                    >
                      <Button
                        variant={
                          status()?.preferences.maxVmSlots === 1
                            ? "default"
                            : "outline"
                        }
                        size="sm"
                        class="min-h-11 min-w-11"
                        disabled={busy()}
                        aria-pressed={
                          status()?.preferences.maxVmSlots === 1
                            ? "true"
                            : "false"
                        }
                        data-testid="desktop-mac-runner-slots-1"
                        onClick={() =>
                          void handleUpdatePreferences({ maxVmSlots: 1 })
                        }
                      >
                        1
                      </Button>
                      <Button
                        variant={
                          status()?.preferences.maxVmSlots === 2
                            ? "default"
                            : "outline"
                        }
                        size="sm"
                        class="min-h-11 min-w-11"
                        disabled={busy()}
                        aria-pressed={
                          status()?.preferences.maxVmSlots === 2
                            ? "true"
                            : "false"
                        }
                        data-testid="desktop-mac-runner-slots-2"
                        onClick={() =>
                          void handleUpdatePreferences({ maxVmSlots: 2 })
                        }
                      >
                        2
                      </Button>
                    </div>
                  }
                />
              </div>

              <div
                class="rounded-lg border border-border/70 bg-muted/30 p-3 text-xs"
                data-testid="desktop-mac-runner-credits-card"
              >
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <span class="font-medium text-foreground">
                    <T>Ditto Credits Settlement (SN118)</T>
                  </span>
                  <Badge variant="outline">
                    <T>Ditto Credits only · No cash payout</T>
                  </Badge>
                </div>
                <p class="mt-1 text-muted-foreground">
                  <T>
                    Managed SN118 registration → α burned to γ → Ditto Credits
                    applied toward frontier model spend. No Bittensor wallet
                    required.
                  </T>
                </p>
                <div class="mt-2 flex flex-wrap gap-4 text-muted-foreground">
                  <span>
                    {t(msg("Pending: ${{amount}}"), {
                      amount: status()?.credits.pendingCreditsUsd ?? "0.00",
                    })}
                  </span>
                  <span>
                    {t(msg("Lifetime: ${{amount}}"), {
                      amount: status()?.credits.lifetimeCreditsUsd ?? "0.00",
                    })}
                  </span>
                </div>
              </div>

              <div class="flex justify-end pt-1">
                <Button
                  variant="outline"
                  size="sm"
                  class="min-h-11"
                  disabled={busy()}
                  data-testid="desktop-mac-runner-uninstall-button"
                  onClick={() => void handleUninstall()}
                >
                  <T>Uninstall Sidecar</T>
                </Button>
              </div>
            </div>
          </Show>

          <Show when={loadFailed()}>
            <p role="alert" class="text-sm text-muted-foreground">
              <T>Couldn't load this setting. Reopen Settings to try again.</T>
            </p>
          </Show>
          <Show when={errorMessage()}>
            {(message) => (
              <p role="alert" class="text-sm text-destructive">
                {message()}
              </p>
            )}
          </Show>
        </div>
      </SettingsGroup>
    </Show>
  )
}
