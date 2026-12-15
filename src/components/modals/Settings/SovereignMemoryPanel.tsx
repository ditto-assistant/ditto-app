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
import type { DevicePlatform, EnclaveStatus } from "@/api/sovereignMemory"
import SovereignRestoreForm from "@/components/sovereign/SovereignRestoreForm"
import SovereignVaultSetupCard from "@/components/sovereign/SovereignVaultSetupCard"
import { sovereignErrorMessage } from "@/components/sovereign/sovereignErrors"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/useAuth"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import {
  useLocalSovereignDevice,
  useRevokeSovereignDevice,
  useSovereignMemoryEnabled,
  useSovereignRoster,
  useSovereignStatus,
} from "@/hooks/useSovereignMemory"
import { msg, T, useT } from "@/i18n"
import { queryData } from "@/lib/queryData"
import {
  type InferenceMode,
  readInferenceMode,
  writeInferenceMode,
} from "@/lib/sovereign/inferenceMode"
import { pinnedLaunchMeasure, shortMeasure } from "@/lib/sovereign/shamir"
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
  const enabled = useSovereignMemoryEnabled()
  return (
    <Show when={enabled()}>
      <SovereignMemoryPanel />
    </Show>
  )
}

export default function SovereignMemoryPanel() {
  const t = useT()
  const { user } = useAuth()
  const status = useSovereignStatus(() => true)
  const statusData = createMemo(() => queryData(status))
  const sovereign = () => statusData()?.tier === "sovereign"
  const roster = useSovereignRoster(sovereign)
  const local = useLocalSovereignDevice(() => true)
  const localData = createMemo(() => queryData(local))
  const revoke = useRevokeSovereignDevice()
  const { showConfirmationDialog } = useConfirmationDialog()
  const headingId = createUniqueId()
  const modeName = createUniqueId()
  const [mode, setModeSignal] = createSignal<InferenceMode>(
    readInferenceMode(user()?.uid ?? "")
  )
  const setMode = (next: InferenceMode) => {
    setModeSignal(next)
    writeInferenceMode(user()?.uid ?? "", next)
  }
  const [revoking, setRevoking] = createSignal<string | null>(null)

  const localDeviceId = () => localData()?.deviceId ?? null
  const devices = createMemo(() => {
    const data = queryData(roster)
    return data ? data.devices : []
  })
  const localEnrolled = createMemo(() => {
    const id = localDeviceId()
    return (
      !!id && devices().some((d) => d.deviceId === id && d.status === "active")
    )
  })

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
          await revoke.mutate({ deviceId })
          toast.success(t(msg("Device revoked. New keys are in place.")))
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
    <section
      aria-labelledby={headingId}
      class="space-y-4 rounded-2xl border border-border bg-card p-4 text-card-foreground"
      data-testid="sovereign-memory-panel"
    >
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h3 id={headingId} class="m-0 text-base font-semibold">
          <T>Sovereign Memory and privacy</T>
        </h3>
        <Show when={statusData()}>
          <Badge
            variant={sovereign() ? "success" : "secondary"}
            data-testid="sovereign-tier"
          >
            <Show when={sovereign()} fallback={<T>Standard Protection</T>}>
              <T>Sovereign Memory · Zero Ditto Keys</T>
            </Show>
          </Badge>
        </Show>
      </div>

      <Show when={status.isError}>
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

      <Show when={statusData()}>
        <DataFlowContract sovereign={sovereign()} mode={mode()} />

        <Show when={sovereign()} fallback={<SovereignVaultSetupCard />}>
          <fieldset class="space-y-2" data-testid="sovereign-inference-mode">
            <legend class="text-sm font-semibold">
              <T>Where Ditto writes answers</T>
            </legend>
            <ModeOption
              name={modeName}
              value="local_only"
              checked={mode() === "local_only"}
              onSelect={setMode}
              title={t(msg("Local AI Mode"))}
              detail={t(
                msg(
                  "Retrieval and the answering model run on your devices. Nothing leaves them unencrypted."
                )
              )}
            />
            <ModeOption
              name={modeName}
              value="hybrid_zdr"
              checked={mode() === "hybrid_zdr"}
              onSelect={setMode}
              title={t(msg("Fail-Closed Hybrid ZDR Mode"))}
              detail={t(
                msg(
                  "Retrieval stays on your devices. Only the snippets a question needs go to a zero-data-retention AI provider. Without zero retention, the request is refused."
                )
              )}
            />
          </fieldset>

          <Show when={localData()?.platform === "web"}>
            <div
              class="rounded-xl border border-border bg-muted/30 p-3 text-xs text-muted-foreground"
              data-testid="sovereign-web-ephemeral"
            >
              <p class="m-0 font-medium text-foreground">
                <T>This browser holds a temporary copy</T>
              </p>
              <p class="m-0 mt-1">
                <T>
                  No one can export the keys here, and this browser seals your
                  memories in its private storage. Clearing site data removes
                  them. For everyday custody use Ditto Desktop or the mobile
                  app.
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
            <Show when={roster.isError}>
              <p
                role="alert"
                class="text-xs text-destructive"
                data-testid="sovereign-roster-error"
              >
                <T>
                  The device list failed its signature check, so it isn't shown.
                  Don't add devices until the list checks out again.
                </T>
              </p>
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
                  return (
                    <li
                      class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3"
                      data-testid="sovereign-roster-device"
                      data-device-id={device().deviceId}
                    >
                      <div class="flex min-w-0 items-center gap-2">
                        <PlatformIcon platform={device().platform} />
                        <div class="min-w-0">
                          <p class="m-0 truncate text-sm font-medium">
                            {platformLabel(device().platform, t)}
                            <Show when={isThis()}>
                              {" · "}
                              <T>This device</T>
                            </Show>
                          </p>
                          <p class="m-0 font-mono text-xs text-muted-foreground">
                            {`dev_${device().deviceId.slice(0, 8)}`}
                          </p>
                        </div>
                      </div>
                      <Show
                        when={device().status === "active"}
                        fallback={
                          <Badge variant="outline">
                            <T>Revoked</T>
                          </Badge>
                        }
                      >
                        <Show when={!isThis() && localEnrolled()}>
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
                      </Show>
                    </li>
                  )
                }}
              </For>
            </ul>
          </div>

          <Show when={local.isSuccess && !localEnrolled() && roster.isSuccess}>
            <div class="rounded-xl border border-border bg-muted/20 p-4">
              <p class="mb-3 text-sm text-muted-foreground">
                <T>
                  This device isn't in your vault yet. Restore it with your
                  recovery PDF to read and add memories here.
                </T>
              </p>
              <SovereignRestoreForm />
            </div>
          </Show>

          <Show when={statusData()?.enclave}>
            {(enclave) => <EnclaveStatusCard enclave={enclave()} />}
          </Show>
        </Show>
      </Show>
    </section>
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

function ModeOption(props: {
  name: string
  value: InferenceMode
  checked: boolean
  onSelect: (mode: InferenceMode) => void
  title: string
  detail: string
}) {
  const id = createUniqueId()
  return (
    <label
      for={id}
      class="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border border-border p-3 has-[:checked]:border-primary"
    >
      <input
        id={id}
        type="radio"
        name={props.name}
        value={props.value}
        class="mt-1 size-4"
        checked={props.checked}
        onChange={() => props.onSelect(props.value)}
      />
      <span>
        <span class="block text-sm font-medium">{props.title}</span>
        <span class="block text-xs text-muted-foreground">{props.detail}</span>
      </span>
    </label>
  )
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
function DataFlowContract(props: { sovereign: boolean; mode: InferenceMode }) {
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
            ? t(msg("Keys live on your devices. Ditto holds none of them."))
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
                  "Encrypted on your devices. Ditto keeps ciphertext-only sync it can't read."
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
          !props.sovereign
            ? t(msg("Ditto's servers read your memories to answer you."))
            : props.mode === "local_only"
              ? t(msg("Runs on your devices. Prompts and memories stay there."))
              : t(
                  msg(
                    "Only the snippets a question needs go to a zero-retention provider. No zero retention, no request."
                  )
                )
        }
      />
    </div>
  )
}

/** Path B: hardware-attested confidential memory and its key-broker quorum. */
function EnclaveStatusCard(props: { enclave: EnclaveStatus }) {
  const t = useT()
  const pinned = pinnedLaunchMeasure()
  const healthy = () =>
    props.enclave.quorum.brokers.filter((broker) => broker.status === "healthy")
      .length
  const measureState = () =>
    !pinned
      ? "unpinned"
      : props.enclave.launchMeasure === pinned
        ? "match"
        : "mismatch"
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
          variant={props.enclave.mpcEnrolled ? "success" : "secondary"}
          data-testid="sovereign-enclave-enrolled"
        >
          <Show when={props.enclave.mpcEnrolled} fallback={<T>Off</T>}>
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
        <dd class="m-0 font-mono" data-testid="sovereign-launch-measure">
          {shortMeasure(props.enclave.launchMeasure)}
        </dd>
        <dt class="text-muted-foreground">
          <T>Build check</T>
        </dt>
        <dd class="m-0" data-testid="sovereign-measure-state">
          {measureState() === "match"
            ? t(msg("Matches the open-source build this app pins"))
            : measureState() === "mismatch"
              ? t(msg("Doesn't match the build this app pins"))
              : t(msg("This app version pins no enclave build"))}
        </dd>
        <dt class="text-muted-foreground">
          <T>Broker quorum</T>
        </dt>
        <dd class="m-0" data-testid="sovereign-quorum-health">
          {t(msg("{{threshold}} of {{total}} needed · {{healthy}} healthy"), {
            threshold: props.enclave.quorum.threshold,
            total: props.enclave.quorum.total,
            healthy: healthy(),
          })}
        </dd>
      </dl>
      <Show when={props.enclave.sourceUrl.startsWith("https://")}>
        <a
          class="text-xs underline underline-offset-2"
          href={props.enclave.sourceUrl}
          target="_blank"
          rel="noopener noreferrer"
        >
          <T>View the enclave source</T>
        </a>
      </Show>
    </div>
  )
}
