import { DevicePairing } from "@/components/sovereign/DevicePairing"
import {
  Cpu,
  Database,
  Globe,
  KeyRound,
  Laptop,
  Loader2,
  ShieldCheck,
  Smartphone,
} from "lucide-solid"
import { createMemo, createSignal, createUniqueId, For, Show } from "solid-js"
import type { JSX } from "@solidjs/web"
import type { SovereignStatus } from "@/api/sovereignMemory"
import SovereignRestoreForm from "@/components/sovereign/SovereignRestoreForm"
import SovereignVaultSetupCard from "@/components/sovereign/SovereignVaultSetupCard"
import { SovereignLocalModelsCard } from "@/components/sovereign/SovereignLocalModelsCard"
import { sovereignErrorMessage } from "@/components/sovereign/sovereignErrors"
import type { SovereignInferenceMode } from "@/lib/sovereign/privateSession"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/useAuth"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { useFeaturesAnswer } from "@/hooks/useFeatures"
import {
  DEFAULT_QUORUM_THRESHOLD,
  useLocalSovereignDevice,
  useRevokeSovereignDevice,
  useSovereignMemoryEnabled,
  useSovereignRoster,
  useSovereignStatus,
} from "@/hooks/useSovereignMemory"
import { msg, T, useT } from "@/i18n"
import { queryData } from "@/lib/queryData"
import { SyncError } from "@/lib/sovereign/dse1"
import type { DevicePlatform } from "@/lib/sovereign/opfsStore"
import {
  type EnrollResult,
  type RestoreResult,
  VaultError,
} from "@/lib/sovereign/vault"
import { pinnedLaunchMeasure, shortMeasure } from "@/lib/sovereign/shamir"
import { getErrorStatus } from "@/types/errors"
import { toast } from "@/lib/toast"

function PlatformIcon(props: { platform: DevicePlatform }) {
  return (
    <Show
      when={props.platform === "web"}
      fallback={
        <Show
          when={props.platform === "desktop"}
          fallback={<Smartphone class="size-4 shrink-0" aria-hidden="true" />}
        >
          <Laptop class="size-4 shrink-0" aria-hidden="true" />
        </Show>
      }
    >
      <Globe class="size-4 shrink-0" aria-hidden="true" />
    </Show>
  )
}

/**
 * Settings › Privacy & security › Sovereign Memory (DITTO-3566). Renders
 * nothing unless the `sovereign_memory` flag is on, so Standard Protection
 * accounts see the existing encryption panel exactly as before.
 */
export function SovereignMemorySection() {
  const { user } = useAuth()
  const answer = useFeaturesAnswer()
  const enabled = useSovereignMemoryEnabled()
  // Keep an open setup form through a same-account background refresh.
  // Never carry that permission over to a different account.
  const eligibleUid = createMemo((previous?: string) => {
    const uid = user()?.uid
    if (!uid || !enabled() || answer() === "unreadable") return undefined
    return answer() === "current" || previous === uid ? uid : undefined
  })
  return (
    <Show when={eligibleUid()} keyed>
      {(_uid) => <SovereignMemoryPanel />}
    </Show>
  )
}

export default function SovereignMemoryPanel() {
  const t = useT()
  const status = useSovereignStatus(() => true)
  // A cached flag can outlive access. A failed status check cannot
  // authorize a panel, even when the query retains an older response.
  const statusData = createMemo(() =>
    status.isSuccess ? status.data : undefined
  )
  const sovereign = () => statusData()?.enrolled === true
  const roster = useSovereignRoster(sovereign)
  const local = useLocalSovereignDevice(() => true)
  const localData = createMemo(() => queryData(local))
  const revoke = useRevokeSovereignDevice()
  const { showConfirmationDialog } = useConfirmationDialog()
  const headingId = createUniqueId()
  const [revoking, setRevoking] = createSignal<string | null>(null)
  const [inferenceModeOverride, setInferenceModeOverride] =
    createSignal<SovereignInferenceMode | null>(null)
  const desktopLocalAvailable = () =>
    typeof window !== "undefined" &&
    Boolean(window.dittoDesktop?.capabilities?.localModelsStatus)
  const inferenceMode = createMemo<SovereignInferenceMode | undefined>(() => {
    const override = inferenceModeOverride()
    if (override) return override
    const saved = localData()?.inferenceMode
    if (saved) return saved
    if (desktopLocalAvailable() && local.isPending) return undefined
    return "cloud_zdr"
  })

  const localDeviceId = () => localData()?.deviceId ?? null
  const devices = createMemo(() => {
    const data = queryData(roster)
    return data ? data.devices : []
  })
  // What an earlier setup left here has another root, so the list can't be checked
  // against it. Opening the real vault replaces it. A list that fails its check
  // is a different error and stays one.
  const otherRoot = () =>
    roster.isError &&
    roster.error instanceof VaultError &&
    roster.error.code === "keybag_mismatch"
  const rosterOrLeftover = () => roster.isSuccess || otherRoot()
  const localEnrolled = createMemo(() => {
    const id = localDeviceId()
    return (
      !!id && devices().some((d) => d.deviceId === id && d.status === "active")
    )
  })

  // Setup and restore finish by refreshing status, which swaps the card or
  // form for the enrolled panel before its own confirmation can render, so
  // the panel confirms them instead.
  const onEnrolled = (result: EnrollResult | null) => {
    if (!result) return
    toast.success(
      t(
        msg(
          "Your vault is ready. Your existing memories are still in the cloud, where Ditto can read them. To copy them to your devices, open About you."
        )
      )
    )
    if (result.mpcError)
      toast.error(
        sovereignErrorMessage(
          result.mpcError,
          t,
          t(msg("Couldn't turn on 24/7 access"))
        )
      )
  }
  const onRestored = (result: RestoreResult) =>
    toast.success(
      t(
        msg(
          "Vault restored on this device. Memories decrypted here: {{count}}."
        ),
        { count: result.restored }
      )
    )

  const confirmRevoke = (deviceId: string) => {
    showConfirmationDialog({
      title: t(msg("Revoke device and rotate keys?")),
      content: () => (
        <T>
          The device loses access right away. Your other devices get new keys,
          and nothing written from now on can be read by the removed device.
        </T>
      ),
      confirmLabel: t(msg("Revoke device")),
      pendingLabel: t(msg("Rotating keys…")),
      variant: "destructive",
      onConfirm: async () => {
        setRevoking(deviceId)
        try {
          const result = await revoke.mutate({ deviceId })
          toast.success(t(msg("Device revoked. New keys are in place.")))
          if (result.mpcErrors.length > 0)
            toast.error(
              sovereignErrorMessage(
                result.mpcErrors[0],
                t,
                t(msg("Couldn't turn on 24/7 access"))
              )
            )
        } catch (error) {
          toast.error(
            sovereignErrorMessage(
              error,
              t,
              t(msg("Couldn't revoke the device"))
            )
          )
        } finally {
          setRevoking(null)
        }
      },
    })
  }

  return (
    <Show
      when={statusData()}
      fallback={
        <Show
          when={
            status.isError &&
            localDeviceId() &&
            ![401, 403, 404].includes(getErrorStatus(status.error) ?? 0)
          }
        >
          <div role="alert" class="flex flex-wrap items-center gap-2">
            <p class="text-xs text-destructive">
              <T>Couldn't check your memory protection.</T>
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void status.refetch()}
            >
              <T>Try again</T>
            </Button>
          </div>
        </Show>
      }
    >
      <section
        aria-labelledby={headingId}
        class="space-y-4 rounded-2xl border border-border bg-card p-4 text-card-foreground"
        data-testid="sovereign-memory-panel"
      >
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h3 id={headingId} class="m-0 text-base font-semibold">
            <T>Sovereign Memory</T>
          </h3>
          <Badge
            variant={sovereign() ? "success" : "secondary"}
            data-testid="sovereign-tier"
          >
            <Show when={sovereign()} fallback={<T>Standard Protection</T>}>
              <T>On</T>
            </Show>
          </Badge>
        </div>

        <DataFlowContract
          sovereign={sovereign()}
          inferenceMode={inferenceMode()}
        />

        <Show
          when={sovereign()}
          fallback={<SovereignVaultSetupCard onComplete={onEnrolled} />}
        >
          <Show when={localData()?.platform === "web"}>
            <div
              class="rounded-xl border border-border bg-muted/30 p-3 text-xs text-muted-foreground"
              data-testid="sovereign-web-ephemeral"
            >
              <p class="m-0 font-medium text-foreground">
                <T>This browser can remember this device</T>
              </p>
              <p class="m-0 mt-1">
                <T>
                  Ditto encrypts the local copy of your memories. This browser
                  can use the device keys after you close the tab. Only restore
                  on a trusted profile. Clearing site data removes this copy, so
                  keep your recovery kit safe.
                </T>
              </p>
              <Show when={localData()?.tier.persisted === false}>
                <p class="m-0 mt-1">
                  <T>This browser hasn't granted persistent storage.</T>
                </p>
              </Show>
            </div>
          </Show>

          <div class="space-y-2">
            <h4 class="m-0 text-sm font-semibold">
              <T>Signed device list</T>
            </h4>
            <Show when={roster.isError && !otherRoot()}>
              <Show
                when={roster.error instanceof SyncError}
                fallback={
                  <div
                    role="alert"
                    class="flex flex-wrap items-center gap-2"
                    data-testid="sovereign-roster-unavailable"
                  >
                    <p class="text-xs text-destructive">
                      <T>Couldn't check your memory protection.</T>
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void roster.refetch()}
                    >
                      <T>Try again</T>
                    </Button>
                  </div>
                }
              >
                <p
                  role="alert"
                  class="text-xs text-destructive"
                  data-testid="sovereign-roster-error"
                >
                  <T>
                    The device list failed its signature check, so it isn't
                    shown. Don't add devices until the list checks out again.
                  </T>
                </p>
              </Show>
            </Show>
            <Show when={roster.isPending && !roster.isError}>
              <div class="h-16 w-full animate-pulse rounded-lg bg-muted/40" />
            </Show>
            <ul
              class="m-0 list-none space-y-2 p-0"
              data-testid="sovereign-roster"
            >
              <For each={devices()} keyed={(device) => device.deviceId}>
                {(device) => {
                  const isThis = () => device().deviceId === localDeviceId()
                  // A revocation this device started but did not finish
                  // rotating keys for: the same button resumes it.
                  const resumable = () =>
                    device().status !== "active" &&
                    device().deviceId === localData()?.pendingRevocation
                  return (
                    <li
                      class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3"
                      data-testid="sovereign-roster-device"
                      data-device-id={device().deviceId}
                    >
                      <div class="flex min-w-0 items-center gap-2">
                        <Show
                          when={isThis() && localData()}
                          fallback={
                            <KeyRound
                              class="size-4 shrink-0"
                              aria-hidden="true"
                            />
                          }
                        >
                          {(local) => (
                            <PlatformIcon platform={local().platform} />
                          )}
                        </Show>
                        <div class="min-w-0">
                          <Show when={isThis() && localData()}>
                            {(local) => (
                              <p class="m-0 truncate text-sm font-medium">
                                {platformLabel(local().platform, t)}
                                {" · "}
                                <T>This device</T>
                              </p>
                            )}
                          </Show>
                          <p class="m-0 font-mono text-xs text-muted-foreground">
                            {device().deviceId.slice(0, 12)}
                          </p>
                        </div>
                      </div>
                      <div class="flex flex-wrap items-center gap-2">
                        <Show when={device().status !== "active"}>
                          <Badge variant="outline">
                            <T>Revoked</T>
                          </Badge>
                        </Show>
                        <Show
                          when={
                            (device().status === "active" &&
                              !isThis() &&
                              localEnrolled()) ||
                            resumable()
                          }
                        >
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            class="min-h-11"
                            data-testid="sovereign-revoke"
                            disabled={revoking() !== null}
                            onClick={() => confirmRevoke(device().deviceId)}
                          >
                            <Show when={revoking() === device().deviceId}>
                              <Loader2
                                class="mr-1.5 size-4 animate-spin"
                                aria-hidden="true"
                              />
                            </Show>
                            <T>Revoke Device and Rotate Epoch</T>
                          </Button>
                        </Show>
                      </div>
                    </li>
                  )
                }}
              </For>
            </ul>
          </div>

          <Show
            when={
              local.isSuccess &&
              rosterOrLeftover() &&
              (localEnrolled() ||
                !localDeviceId() ||
                ((localData()?.pendingJoin || localData()?.leftover) &&
                  !devices().some((d) => d.deviceId === localDeviceId())))
            }
          >
            <DevicePairing existing={localEnrolled()} onRestored={onRestored} />
          </Show>
          <Show
            when={local.isSuccess && !localEnrolled() && rosterOrLeftover()}
          >
            <div class="rounded-xl border border-border bg-muted/20 p-4">
              <p class="mb-3 text-sm text-muted-foreground">
                <T>
                  This device isn't in your vault yet. Restore it with your
                  recovery PDF to read and add memories here.
                </T>
              </p>
              <SovereignRestoreForm onRestored={onRestored} />
            </div>
          </Show>

          <Show
            when={
              statusData() &&
              (statusData()!.mpcAvailable || statusData()!.mpcQuorums > 0)
            }
          >
            <EnclaveStatusCard status={statusData()!} />
          </Show>

          <SovereignLocalModelsCard onModeChange={setInferenceModeOverride} />
        </Show>
      </section>
    </Show>
  )
}

function platformLabel(
  platform: DevicePlatform,
  t: ReturnType<typeof useT>
): string {
  switch (platform) {
    case "desktop":
      return t(msg("Ditto Desktop"))
    case "android":
      return t(msg("Android"))
    case "ios":
      return t(msg("iPhone or iPad"))
    default:
      return t(msg("Web browser"))
  }
}

function ContractLine(props: {
  icon: JSX.Element
  label: string
  text: string
  testId: string
}) {
  return (
    <div class="flex items-start gap-2" data-testid={props.testId}>
      <span class="mt-0.5 shrink-0">{props.icon}</span>
      <p class="m-0 text-sm">
        <span class="font-medium">{props.label}</span>
        {": "}
        <span class="text-muted-foreground">{props.text}</span>
      </p>
    </div>
  )
}

/** The three-line Data Flow Contract: what holds keys, data and the model. */
function DataFlowContract(props: {
  sovereign: boolean
  inferenceMode?: SovereignInferenceMode
}) {
  const t = useT()
  return (
    <div
      class="space-y-2 rounded-xl border border-border bg-muted/20 p-3"
      data-testid="sovereign-data-flow"
    >
      <ContractLine
        testId="sovereign-flow-credentials"
        icon={<KeyRound class="size-4" aria-hidden="true" />}
        label={t(msg("Credentials"))}
        text={
          props.sovereign
            ? t(msg("Your devices hold the keys to your Sovereign vault."))
            : t(
                msg(
                  "Ditto keeps a recovery copy of your encryption key so it can help you get back in."
                )
              )
        }
      />
      <ContractLine
        testId="sovereign-flow-storage"
        icon={<Database class="size-4" aria-hidden="true" />}
        label={t(msg("Storage"))}
        text={
          props.sovereign
            ? t(
                msg(
                  "Your devices encrypt new About you edits before syncing. Existing cloud memories stay on Ditto's servers, and Ditto can still read them. Connected apps keep saving new memories there."
                )
              )
            : t(
                msg(
                  "Encrypted at rest on Ditto's servers, which can read it to run search and cloud features."
                )
              )
        }
      />
      <ContractLine
        testId="sovereign-flow-inference"
        icon={<Cpu class="size-4" aria-hidden="true" />}
        label={t(msg("Inference"))}
        text={
          props.sovereign
            ? props.inferenceMode === "local"
              ? t(
                  msg(
                    "Local model mode is on. Private chats run strictly on this computer over loopback with zero cloud model calls."
                  )
                )
              : props.inferenceMode === "cloud_zdr"
                ? t(
                    msg(
                      "Open About you to copy and verify personal memories. Your device finds memories automatically. Ditto and the zero data retention model see your message, recent turns and relevant excerpts. If you turn on better matches, Ditto's server also sees up to 20 excerpts to choose from."
                    )
                  )
                : t(msg("Checking inference mode…"))
            : t(msg("Ditto's servers read your memories to answer you."))
        }
      />
    </div>
  )
}

/**
 * Path B: hardware-attested confidential memory and its key-broker quorum.
 * The relay reports its brokers and how many quorums this account holds; the
 * enclave image is the one this build pins, never one the relay names.
 */
function EnclaveStatusCard(props: { status: SovereignStatus }) {
  const t = useT()
  const pinned = pinnedLaunchMeasure()
  const enrolled = () => props.status.mpcQuorums > 0
  return (
    <div
      class="space-y-2 rounded-xl border border-border p-3"
      data-testid="sovereign-enclave"
    >
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h4 class="m-0 flex items-center gap-1.5 text-sm font-semibold">
          <ShieldCheck class="size-4" aria-hidden="true" />
          <T>24/7 attested enclave</T>
        </h4>
        <Badge
          variant={enrolled() ? "success" : "secondary"}
          data-testid="sovereign-enclave-enrolled"
        >
          <Show when={enrolled()} fallback={<T>Off</T>}>
            <T>On</T>
          </Show>
        </Badge>
      </div>
      <p class="m-0 text-xs text-muted-foreground">
        <T>
          Hardware-attested confidential memory: your key is split across
          enclave brokers, and no single broker or Ditto server can rebuild it.
        </T>
      </p>
      <dl class="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
        <dt class="text-muted-foreground">
          <T>Launch measurement</T>
        </dt>
        <dd class="m-0" data-testid="sovereign-launch-measure">
          <Show
            when={pinned}
            fallback={t(msg("This app version pins no enclave build"))}
          >
            <span class="font-mono">{shortMeasure(pinned)}</span>
          </Show>
        </dd>
        <dt class="text-muted-foreground">
          <T>Broker quorum</T>
        </dt>
        <dd class="m-0" data-testid="sovereign-quorum-health">
          {t(msg("{{threshold}} of {{total}} brokers needed"), {
            threshold: DEFAULT_QUORUM_THRESHOLD,
            total: props.status.mpcBrokers.length,
          })}
        </dd>
      </dl>
    </div>
  )
}
