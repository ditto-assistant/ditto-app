import { queryData } from "@/lib/queryData"
import type { JSX } from "@solidjs/web"
import {
  Check,
  ClipboardCopy,
  Cloud,
  HardDrive,
  Loader2,
  Lock,
  RefreshCw,
  Rocket,
  ShieldCheck,
  Trash2,
} from "lucide-solid"
import { useNavigate } from "@solidjs/router"
import {
  type Component,
  createMemo,
  createSignal,
  For,
  lazy,
  Loading,
  Show,
  snapshot,
} from "solid-js"
import {
  formatTeleportBytes,
  isMirrorVerified,
  TELEPORT_CLI_SNIPPETS,
  TELEPORT_TIER,
  type TeleportCapsule,
  type TeleportCloudSession,
  type TeleportHarness,
  type TeleportMirror,
  teleportMirrorLabel,
  teleportSessionGraphAlias,
  teleportTargetLabel,
} from "@/api/teleport"
import { FLAG_TELEPORT_SESSION_HANDOFF } from "@/api/features"
import { ViewPlansButton } from "@/components/billing/ViewPlansButton"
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
import { Textarea } from "@/components/ui/textarea"
import { ThemedSelect } from "@/components/ui/themed-select"
import { SettingsPage } from "@/components/shell/SettingsPrimitives"
import { activeGraphAlias, graphAliasMatches } from "@/hooks/activeGraphParam"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { useFeature } from "@/hooks/useFeatures"
import {
  mainSurface,
  returnFromSettings,
  setMainSurface,
} from "@/hooks/useHomeScreen"
import { useInferenceEndpoints } from "@/hooks/useInferenceEndpoints"
import { ModalId, useModal } from "@/hooks/useModal"
import { usePlanTierName } from "@/hooks/usePlanTierName"
import {
  useDeleteTeleportCapsule,
  useLaunchTeleportCloudSession,
  useTeleportCapsules,
  useTeleportCapsuleStatus,
  useTeleportTargets,
  useVerifyTeleportCapsule,
} from "@/hooks/useTeleport"
import { useThreads } from "@/hooks/useThreads"
import { useUser } from "@/hooks/useUser"
import { msg, T, useT, Var } from "@/i18n"
import { copyTextToClipboard } from "@/lib/clipboard"
import { cn } from "@/lib/utils"

// Desktop-only; never downloaded unless the Electron bridge exposes identity.
const DesktopTeleport = lazy(
  () => import("@/components/desktop/DesktopTeleport")
)

const BASE_HARNESSES: { value: TeleportHarness; label: string }[] = [
  { value: "claude-code", label: "Claude Code" },
  { value: "codex", label: "Codex" },
]

const HANDOFF_HARNESSES: { value: TeleportHarness; label: string }[] = [
  ...BASE_HARNESSES,
  { value: "pi", label: "Ditto Code (Pi)" },
]

function formatDate(value: Date | string | null | undefined): string {
  if (!value) return "never"
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return "never"
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date)
}

/** One mirror's badge: verified, still copying, stale, or failed. */
const MirrorBadge: Component<{ mirror: TeleportMirror }> = (props) => {
  const t = useT()
  const tone = () => {
    if (isMirrorVerified(props.mirror)) return "success" as const
    if (props.mirror.status === "failed") return "destructive" as const
    return "secondary" as const
  }
  const state = () => {
    if (isMirrorVerified(props.mirror)) return t(msg("verified"))
    switch (props.mirror.status) {
      case "complete":
        return t(msg("copied, verifying"))
      case "copying":
        return t(msg("copying"))
      case "failed":
        return t(msg("failed"))
      case "stale":
        return t(msg("behind"))
      default:
        return t(msg("pending"))
    }
  }
  return (
    <Badge
      variant={tone()}
      class="gap-1"
      title={props.mirror.error || undefined}
      aria-label={`${teleportMirrorLabel(props.mirror.target)}: ${state()}`}
    >
      <Show when={isMirrorVerified(props.mirror)}>
        <ShieldCheck class="h-3 w-3" />
      </Show>
      {teleportMirrorLabel(props.mirror.target)} · {state()}
    </Badge>
  )
}

const CapsuleCard: Component<{
  capsule: TeleportCapsule
  locked: boolean
  busy: boolean
  onOpenCloud: () => void
  onVerify: () => void
  onDelete: () => void
}> = (props) => {
  const t = useT()
  // Mirrors live on the status endpoint, not the list, and settle in the
  // background; the status hook polls while the card is mounted and unlocked.
  const status = useTeleportCapsuleStatus(() => props.capsule.id, {
    enabled: () => !props.locked,
  })
  const mirrors = createMemo(() =>
    status.isSuccess ? (queryData(status)?.mirrors ?? []) : []
  )
  const offloadReady = createMemo(
    () => status.isSuccess && queryData(status)?.offloadReady
  )
  return (
    <div
      class="rounded-lg border border-border/60 bg-card/40 p-4"
      data-testid={`teleport-capsule-${props.capsule.id}`}
    >
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div class="min-w-0">
          <div class="flex items-center gap-2">
            <HardDrive class="h-4 w-4 shrink-0 text-primary/80" />
            <span class="truncate text-sm font-medium">
              {props.capsule.name || props.capsule.id}
            </span>
            <Badge variant="outline">
              {props.capsule.rootKind === "folder" ? (
                <T>Folder of repos</T>
              ) : (
                <T>Repo</T>
              )}
            </Badge>
            <Show when={props.capsule.status === "offloaded"}>
              <Badge variant="secondary">
                <T>Offloaded</T>
              </Badge>
            </Show>
          </div>
          <div class="mt-1 text-xs text-muted-foreground">
            <T>
              Generation <Var>{props.capsule.headGeneration}</Var> ·{" "}
              <Var>{formatTeleportBytes(props.capsule.bytesTotal)}</Var> ·{" "}
              <Var>{props.capsule.chunkCount}</Var> chunks
            </T>
            <Show when={props.capsule.machine.hostname}>
              {" · "}
              <T>
                from <Var>{props.capsule.machine.hostname}</Var>
              </T>
            </Show>
            {" · "}
            <T>
              pushed <Var>{formatDate(props.capsule.lastPushedAt)}</Var>
            </T>
          </div>
          <Show when={props.capsule.harnessKind}>
            <div class="mt-1 text-xs text-muted-foreground">
              <T>
                Session: <Var>{props.capsule.harnessKind}</Var>{" "}
                <Var>{props.capsule.harnessSessionId.slice(0, 8)}</Var>
              </T>
            </div>
          </Show>
        </div>
        <div class="flex shrink-0 flex-wrap gap-2">
          <Button
            size="sm"
            onClick={props.onOpenCloud}
            disabled={
              props.locked || props.busy || props.capsule.headGeneration <= 0
            }
            aria-label={t(msg("Open {{name}} in Ditto Code"), {
              name: props.capsule.name || props.capsule.id,
            })}
          >
            <Cloud class="h-4 w-4" />
            <T>Open in Ditto Code</T>
          </Button>
          <Show when={props.capsule.headGeneration <= 0}>
            <span
              class="self-center text-xs text-muted-foreground"
              role="status"
            >
              <T>Push a generation before launching a cloud session</T>
            </span>
          </Show>
          <Button
            size="sm"
            variant="outline"
            onClick={props.onVerify}
            disabled={props.locked || props.busy}
            aria-label={t(msg("Verify {{name}}"), {
              name: props.capsule.name || props.capsule.id,
            })}
          >
            <RefreshCw class="h-4 w-4" />
            <T>Verify</T>
          </Button>
          <Button
            size="sm"
            variant="ghost"
            class="text-destructive hover:text-destructive"
            onClick={props.onDelete}
            disabled={props.locked || props.busy}
            aria-label={t(msg("Delete {{name}}"), {
              name: props.capsule.name || props.capsule.id,
            })}
          >
            <Trash2 class="h-4 w-4" />
            <T>Delete</T>
          </Button>
        </div>
      </div>
      <div class="mt-3 flex flex-wrap items-center gap-2">
        <Show
          when={mirrors().length > 0}
          fallback={
            <span class="text-xs text-muted-foreground">
              <Show
                when={props.locked}
                fallback={
                  <Show
                    when={status.isSuccess}
                    fallback={
                      <Show
                        when={status.isError}
                        fallback={<T>Checking mirrors…</T>}
                      >
                        <T>Mirror status unavailable.</T>{" "}
                        <button
                          class="underline"
                          type="button"
                          onClick={() => void status.refetch()}
                        >
                          <T>Try again</T>
                        </button>
                      </Show>
                    }
                  >
                    <T>No mirrors recorded yet.</T>
                  </Show>
                }
              >
                <T>Mirror status unavailable while locked.</T>
              </Show>
            </span>
          }
        >
          <For each={mirrors()}>
            {(mirror) => <MirrorBadge mirror={mirror} />}
          </For>
        </Show>
        <Show when={offloadReady()}>
          <span class="text-xs text-[var(--app-positive,var(--status-positive))]">
            <T>Safe to offload</T>
          </span>
        </Show>
      </div>
    </div>
  )
}

/**
 * Teleport renders as a section of the Ditto Code page (DITTO-2124); the
 * standalone page frame is kept for direct renders.
 */
const TeleportFrame: Component<{
  embedded?: boolean
  children: JSX.Element
}> = (props) =>
  props.embedded ? (
    <div class="teleport-settings-section grid grid-cols-1 gap-4">
      {props.children}
    </div>
  ) : (
    <SettingsPage class="teleport-settings-page grid-cols-1">
      {props.children}
    </SettingsPage>
  )

const TeleportTabContent: Component<{ embedded?: boolean }> = (props) => {
  const t = useT()
  const capsulesQuery = useTeleportCapsules()
  const targetsQuery = useTeleportTargets()
  const userQuery = useUser()
  const handoffEnabled = useFeature(FLAG_TELEPORT_SESSION_HANDOFF)
  const tierName = usePlanTierName(TELEPORT_TIER)
  const verifyMutation = useVerifyTeleportCapsule()
  const deleteMutation = useDeleteTeleportCapsule()
  const launchMutation = useLaunchTeleportCloudSession()
  const { showConfirmationDialog } = useConfirmationDialog()
  const { setActiveThreadId } = useThreads()
  const navigate = useNavigate()
  const modal = useModal()
  const closeSettingsModal = modal.createCloseHandler(ModalId.settings)

  const capsules = createMemo(() =>
    capsulesQuery.isSuccess ? (queryData(capsulesQuery)?.capsules ?? []) : []
  )
  const userTier = createMemo(() =>
    userQuery.isSuccess ? (queryData(userQuery)?.planTier ?? 0) : 0
  )
  // Authoritative lock state comes from the server's capsuleLimit (Plus/Pro
  // usage-billing plans grant capsule slots at tiers below the legacy Hero
  // tier). Fall back to the legacy tier gate only while targets are loading.
  // An API without the teleport routes (targets fails) disables every action
  // instead of surfacing raw request errors.
  const unavailable = createMemo(() => targetsQuery.isError)
  const locked = createMemo(() => {
    if (unavailable()) return true
    if (targetsQuery.isSuccess) {
      return (queryData(targetsQuery)?.capsuleLimit ?? 0) === 0
    }
    return userQuery.isSuccess && userTier() < TELEPORT_TIER
  })
  // How to push a first capsule only helps someone whose plan allows it, so an
  // empty list stays hidden while locked. Capsules pushed before leaving the
  // plan still show.
  const showCapsules = createMemo(() => capsules().length > 0 || !locked())
  const targets = createMemo(() =>
    targetsQuery.isSuccess ? (queryData(targetsQuery)?.targets ?? []) : []
  )
  const quotaGb = createMemo(() =>
    targetsQuery.isSuccess ? (queryData(targetsQuery)?.quotaGb ?? 0) : 0
  )
  const endpointsQuery = useInferenceEndpoints(
    undefined,
    () =>
      targetsQuery.isSuccess &&
      !locked() &&
      capsules().some((c) => c.headGeneration > 0)
  )
  const [pageSize, setPageSize] = createSignal(8)
  const endpoints = createMemo(() =>
    endpointsQuery.isSuccess ? (queryData(endpointsQuery)?.endpoints ?? []) : []
  )
  const busy = () =>
    verifyMutation.isPending ||
    deleteMutation.isPending ||
    launchMutation.isPending

  // Cloud session dialog state.
  const [cloudCapsule, setCloudCapsule] = createSignal<TeleportCapsule | null>(
    null
  )
  const harnesses = createMemo(() =>
    handoffEnabled() || cloudCapsule()?.harnessKind === "pi"
      ? HANDOFF_HARNESSES
      : BASE_HARNESSES
  )
  const [harness, setHarness] = createSignal<TeleportHarness>("claude-code")
  const [chosenEndpoint, setEndpointId] = createSignal("")
  const endpointId = () => chosenEndpoint() || endpoints()[0]?.id || ""
  const validEndpoint = () =>
    endpoints().some((endpoint) => endpoint.id === endpointId())
  const [prompt, setPrompt] = createSignal("")
  const [copied, setCopied] = createSignal(false)

  const openCloudDialog = (capsule: TeleportCapsule) => {
    setHarness(
      capsule.harnessKind === "codex"
        ? "codex"
        : capsule.harnessKind === "pi"
          ? "pi"
          : ("claude-code" as const)
    )
    setEndpointId(endpoints()[0]?.id ?? "")
    setPrompt("")
    setCloudCapsule(snapshot(capsule))
  }

  const openThread = (session: TeleportCloudSession) => {
    if (modal.getModalState(ModalId.settings)) closeSettingsModal()
    const graph = teleportSessionGraphAlias(session)
    if (graph && !graphAliasMatches(activeGraphAlias(), graph)) {
      // The thread is only readable in the graph that holds it. Navigating to
      // its URL switches graph, surface and thread in one transaction; setting
      // the thread under the current graph asks that graph for a thread it
      // does not have ("You don't have access to that conversation").
      navigate(
        `/chat/${encodeURIComponent(session.threadId)}${graph === "main" ? "" : `?graph=${encodeURIComponent(graph)}`}`
      )
      return
    }
    if (mainSurface() === "settings") returnFromSettings()
    setMainSurface("chat")
    setActiveThreadId(session.threadId)
  }

  const launch = async () => {
    const capsule = cloudCapsule()
    if (!capsule || !validEndpoint()) return
    try {
      const selectedHarness =
        harness() === "pi" && !handoffEnabled() && capsule.harnessKind !== "pi"
          ? "claude-code"
          : harness()
      const session = await launchMutation.mutate({
        id: capsule.id,
        session: {
          harness: selectedHarness,
          endpointId: endpointId(),
          prompt: prompt(),
        },
      })
      setCloudCapsule(null)
      if (session.threadId) openThread(session)
    } catch {
      // The mutation already toasted the error.
    }
  }

  const confirmDelete = (capsule: TeleportCapsule) => {
    showConfirmationDialog({
      title: t(msg("Delete capsule")),
      content: t(
        msg(
          'Delete "{{name}}" from Ditto Cloud and every mirror? Local copies are not touched. This cannot be undone.'
        ),
        { name: capsule.name || capsule.id }
      ),
      confirmLabel: t(msg("Delete")),
      cancelLabel: t(msg("Cancel")),
      variant: "destructive",
      onConfirm: () => deleteMutation.mutate(capsule.id),
    })
  }

  const copySnippets = async () => {
    await copyTextToClipboard(TELEPORT_CLI_SNIPPETS.join("\n"))
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <TeleportFrame embedded={props.embedded}>
      <Show when={window.dittoDesktop?.identity}>
        <Loading fallback={null}>
          <DesktopTeleport />
        </Loading>
      </Show>
      <section class="space-y-2">
        <div class="flex flex-wrap items-center gap-2">
          <Rocket class="h-5 w-5 text-primary" />
          <h2 class="text-lg font-semibold">
            <T>Teleport</T>
          </h2>
          <Show when={locked() && !unavailable()}>
            <span
              class="flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium"
              style={{
                color: "var(--app-warning, var(--status-warning))",
                "border-color":
                  "color-mix(in oklch, var(--app-warning, var(--status-warning)) 30%, transparent)",
                "background-color":
                  "color-mix(in oklch, var(--app-warning, var(--status-warning)) 8%, var(--app-surface, var(--card)))",
              }}
            >
              <Lock class="h-3 w-3" /> {tierName()}
            </span>
          </Show>
        </div>
        <p class="text-sm text-muted-foreground">
          <T>
            Move a coding session and its repos between your machines and Ditto
            Cloud. Each push is an immutable generation of content-addressed
            chunks, mirrored to Ditto's backup store and to any bucket you
            connect under Storage. Verified mirrors are what make offloading a
            project from your disk safe.
          </T>
        </p>
        <Show when={unavailable()}>
          <p
            class="text-sm text-muted-foreground"
            data-testid="teleport-unavailable-notice"
          >
            <T>Teleport isn't available on this server yet.</T>
          </p>
        </Show>
        <Show when={locked() && !unavailable()}>
          <p
            class="text-sm text-muted-foreground"
            data-testid="teleport-locked-notice"
          >
            <T>
              Teleport is included with the <Var>{tierName()}</Var> plan.
              Upgrade to push capsules, launch cloud sessions and offload
              projects.
            </T>
          </p>
          <ViewPlansButton
            leave={(open) => {
              if (modal.getModalState(ModalId.settings)) closeSettingsModal()
              open()
            }}
          />
        </Show>
      </section>

      <Show when={capsulesQuery.isError && !unavailable()}>
        <p class="text-sm text-destructive" role="alert">
          {capsulesQuery.error?.message || t(msg("Could not load capsules."))}
        </p>
      </Show>

      <Show when={showCapsules()}>
        <section class="space-y-3">
          <Show
            when={
              capsules().length > 0 ||
              (!capsulesQuery.isPending && !targetsQuery.isPending)
            }
            fallback={
              <div class="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 class="h-4 w-4 animate-spin" />
                <T>Loading capsules…</T>
              </div>
            }
          >
            <Show
              when={capsules().length > 0}
              fallback={
                <div
                  class="rounded-lg border border-dashed border-border/70 p-4"
                  data-testid="teleport-empty"
                >
                  <p class="text-sm font-medium">
                    <T>No capsules yet</T>
                  </p>
                  <p class="mt-1 text-sm text-muted-foreground">
                    <T>
                      Push your first one from the terminal. The CLI snapshots
                      the repo (or every repo in a folder), your uncommitted
                      work, and the Claude Code or Codex session, then it shows
                      up here.
                    </T>
                  </p>
                  <pre class="mt-3 whitespace-pre-wrap wrap-anywhere rounded-md bg-muted/50 p-3 text-xs leading-5">
                    {TELEPORT_CLI_SNIPPETS.join("\n")}
                  </pre>
                  <Button
                    size="sm"
                    variant="outline"
                    class="mt-2"
                    onClick={copySnippets}
                    aria-label={t(msg("Copy commands"))}
                  >
                    <Show
                      when={copied()}
                      fallback={<ClipboardCopy class="h-3.5 w-3.5" />}
                    >
                      <Check class="h-3.5 w-3.5" />
                    </Show>
                    <T>Copy commands</T>
                  </Button>
                </div>
              }
            >
              <For each={capsules().slice(0, pageSize())}>
                {(capsule) => (
                  <CapsuleCard
                    capsule={capsule}
                    locked={locked()}
                    busy={busy()}
                    onOpenCloud={() => openCloudDialog(capsule)}
                    onVerify={() => verifyMutation.mutate(capsule.id)}
                    onDelete={() => confirmDelete(capsule)}
                  />
                )}
              </For>
              <Show when={capsules().length > pageSize()}>
                <Button
                  variant="outline"
                  onClick={() => setPageSize((n) => n + 8)}
                >
                  <T>Show more capsules</T>
                </Button>
              </Show>
            </Show>
          </Show>
        </section>
      </Show>

      <section class="space-y-2">
        <h3 class="text-sm font-semibold">
          <T>Mirror targets</T>
        </h3>
        <p class="text-xs text-muted-foreground">
          <T>
            Every capsule lands in Ditto storage and Ditto's backup store.
            Buckets marked as teleport mirrors under Storage also receive a
            copy; the CLI's <Var>--mirror</Var> flag narrows this per push.
          </T>
        </p>
        <Show
          when={targetsQuery.isSuccess && targets().length > 0}
          fallback={
            <Show when={targetsQuery.isSuccess}>
              <span class="text-xs text-muted-foreground">
                <T>No mirror targets reported.</T>
              </span>
            </Show>
          }
        >
          <ul class="flex flex-wrap gap-2">
            <For each={targets()}>
              {(target) => (
                <li>
                  <Badge
                    variant={target.required ? "secondary" : "outline"}
                    class={cn(!target.available && "opacity-60")}
                    title={
                      target.available
                        ? undefined
                        : t(msg("Not reachable right now"))
                    }
                  >
                    {teleportTargetLabel(target)}
                    <Show when={target.required}>
                      {" · "}
                      <T>required</T>
                    </Show>
                    <Show when={!target.available}>
                      {" · "}
                      <T>unavailable</T>
                    </Show>
                  </Badge>
                </li>
              )}
            </For>
          </ul>
        </Show>
        <Show when={targetsQuery.isSuccess && quotaGb() > 0}>
          <p class="text-xs text-muted-foreground">
            <T>
              Plan allowance: <Var>{quotaGb()}</Var> GB of capsule storage.
            </T>
          </p>
        </Show>
      </section>

      <Dialog
        open={cloudCapsule() !== null}
        onOpenChange={(open) => {
          if (!open) setCloudCapsule(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              <T>Open in Ditto Code</T>
            </DialogTitle>
            <DialogDescription>
              <T>
                Restores the capsule inside a cloud job and resumes the coding
                session with Ditto inference. The session appears as a thread
                under the endpoint's agent, where you can steer it.
              </T>
            </DialogDescription>
          </DialogHeader>
          <div class="space-y-4">
            <div>
              <span class="text-sm font-medium">
                <T>Harness</T>
              </span>
              <div class="mt-2 flex gap-2" role="radiogroup">
                <For each={harnesses()}>
                  {(option) => (
                    <button
                      type="button"
                      role="radio"
                      aria-checked={
                        harness() === option.value ? "true" : "false"
                      }
                      class={cn(
                        "rounded-full border px-3 py-1 text-sm",
                        harness() === option.value
                          ? "border-primary bg-primary/10 text-foreground"
                          : "border-border/60 text-muted-foreground"
                      )}
                      onClick={() => setHarness(option.value)}
                    >
                      {option.label}
                    </button>
                  )}
                </For>
              </div>
            </div>
            <div>
              <label class="text-sm font-medium" for="teleport-endpoint">
                <T>Inference endpoint</T>
              </label>
              <div class="mt-2">
                <Show
                  when={endpoints().length > 0}
                  fallback={
                    <span class="text-xs text-muted-foreground">
                      <Show
                        when={endpointsQuery.isError}
                        fallback={
                          <Show
                            when={endpointsQuery.isPending}
                            fallback={
                              <T>
                                Create an inference endpoint before launching a
                                cloud session.
                              </T>
                            }
                          >
                            <T>Loading inference endpoints…</T>
                          </Show>
                        }
                      >
                        <T>Could not load inference endpoints.</T>
                      </Show>
                    </span>
                  }
                >
                  <ThemedSelect
                    id="teleport-endpoint"
                    value={validEndpoint() ? endpointId() : ""}
                    placeholder={t(msg("Choose another inference endpoint"))}
                    aria-invalid={!validEndpoint()}
                    aria-describedby={
                      validEndpoint()
                        ? undefined
                        : "teleport-endpoint-unavailable"
                    }
                    options={endpoints().map((endpoint) => ({
                      value: endpoint.id,
                      label: `${endpoint.slug} · ${endpoint.model}`,
                    }))}
                    onChange={setEndpointId}
                    aria-label={t(msg("Inference endpoint"))}
                  />
                  <Show when={!validEndpoint()}>
                    <p
                      role="alert"
                      id="teleport-endpoint-unavailable"
                      class="mt-2 text-sm text-destructive"
                    >
                      <T>
                        The selected endpoint is no longer available. Choose
                        another to launch.
                      </T>
                    </p>
                  </Show>
                </Show>
              </div>
            </div>
            <div>
              <label class="text-sm font-medium" for="teleport-prompt">
                <T>First message (optional)</T>
              </label>
              <Textarea
                id="teleport-prompt"
                class="mt-2"
                rows={3}
                value={prompt()}
                placeholder={t(
                  msg("Pick up where I left off and run the tests.")
                )}
                onInput={(event) => setPrompt(event.currentTarget.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCloudCapsule(null)}>
              <T>Cancel</T>
            </Button>
            <Button
              onClick={launch}
              disabled={launchMutation.isPending || !validEndpoint()}
              aria-label={t(msg("Launch cloud session"))}
            >
              <Show
                when={!launchMutation.isPending}
                fallback={<Loader2 class="h-4 w-4 animate-spin" />}
              >
                <Cloud class="h-4 w-4" />
              </Show>
              <T>Launch</T>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </TeleportFrame>
  )
}

export default TeleportTabContent
