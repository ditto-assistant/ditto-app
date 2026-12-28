import type { User } from "firebase/auth"
import { previewServiceURL } from "@/lib/previewEnvironment"
import {
  AlertTriangle,
  Download,
  ExternalLink,
  FileJson,
  Loader2,
  ShieldCheck,
} from "@/components/shell/AppIcons"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Show,
  untrack,
} from "solid-js"
import {
  ConfirmCancelledError,
  withConfirmationResult,
} from "@/lib/confirmIdentity"
import { toUserFacingError } from "@/lib/errors"
import { toast } from "@/lib/toast"
import {
  downloadPassportExport,
  getPassportExportEstimate,
  PassportExportEstimate,
  pollPassportJob,
  startPassportExport,
} from "@/api/passport"
import { Button } from "@/components/ui/button"
import {
  SettingsActionRow,
  SettingsGroup,
  SettingsIntro,
  SettingsPage,
  SettingsRow,
} from "@/components/shell/SettingsPrimitives"
import { Skeleton } from "@/components/ui/skeleton"
import GraphSwitcher from "@/components/GraphSwitcher"
import type { ActiveGraphTarget } from "@/hooks/useActiveGraph"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, useT, Var } from "@/i18n"
import { track } from "@/lib/analytics"
import { analyticsSizeBucket } from "@/lib/analyticsLabels"
import FullAccountExportCard from "./FullAccountExportCard"
import { formatBytes } from "./passport/formatters"
import { exportJobErrorMessage } from "./passport/jobError"

/**
 * The public "verify a passport" page lives on the marketing domain
 * (heyditto.ai), while the app is served from (staging-)assistant.heyditto.ai.
 * Resolve the verify URL from the current host so a staging session links to
 * the staging verifier instead of always pointing at production. Falls back to
 * the staging domain when running the staging build locally (host is
 * localhost), and to production everywhere else.
 */
function getPassportVerifyURL(): string {
  const preview =
    typeof window === "undefined"
      ? null
      : previewServiceURL("landing", window.location.hostname)
  if (preview) return `${preview}/passport/verify`
  const isStaging =
    (typeof window !== "undefined" &&
      window.location.hostname.includes("staging")) ||
    import.meta.env.MODE === "staging"
  const base = isStaging ? "https://staging.heyditto.ai" : "https://heyditto.ai"
  return `${base}/passport/verify`
}

// The files Ditto writes into every passport.zip, in the order they matter for
// verification: the manifest is read first, the signature proves the manifest,
// and the payload files are checked against the manifest's hashes.
const PASSPORT_CONTENTS: { file: string; desc: string }[] = [
  {
    file: "manifest.json",
    desc: msg(
      "A JSON-LD document listing every file in the bundle and its SHA-256 hash. This is the single source of truth the signature covers."
    ),
  },
  {
    file: "signature.json",
    desc: msg(
      "An Ed25519 signature computed over the exact bytes of manifest.json, plus the key id (kid) needed to fetch the matching public key."
    ),
  },
  {
    file: "memories.jsonl",
    desc: msg(
      "Your memory pairs, one JSON object per line, the same unit Ditto stores for live conversations."
    ),
  },
  {
    file: "subjects.json",
    desc: msg(
      "The subjects your knowledge graph organised your memories into."
    ),
  },
  {
    file: "subject_links.json",
    desc: msg(
      "The edges connecting memories to subjects, the structure of your graph."
    ),
  },
]

export default function PassportTabContent() {
  return (
    <SettingsPage class="settings-passport-page">
      <SettingsIntro
        title={<T>Export & backup</T>}
        description={<T>Download a portable copy of your Ditto memory.</T>}
      />

      <ExportPassportCard />

      <FullAccountExportCard />

      <PassportStructureGroup />
    </SettingsPage>
  )
}

export function ExportPassportCard() {
  const t = useT()
  const [estimate, setEstimate] = createSignal<PassportExportEstimate | null>(
    null
  )
  const [loadingEstimate, setLoadingEstimate] = createSignal(true)
  // Only a settled request that failed may say the estimate is unavailable.
  // Waiting for the signed-in user or the workspace is still loading.
  const [estimateFailed, setEstimateFailed] = createSignal(false)
  const [exporting, setExporting] = createSignal(false)
  const [estimateTarget, setEstimateTarget] =
    createSignal<ActiveGraphTarget | null>(null)
  const [exportTarget, setExportTarget] =
    createSignal<ActiveGraphTarget | null>(null)
  const [exportStatus, setExportStatus] = createSignal("")
  const [exportError, setExportError] = createSignal<string | null>(null)

  // The passport API needs the full kgID. Keep the active target tri-state so a
  // loading or stale non-main alias can never collapse to the main-memory "".
  const activeGraph = useActiveGraphState()
  const { user } = useAuth()
  const exportBlockedReason = () => {
    const graph = activeGraph()
    if (graph.status === "loading") {
      return t(
        msg(
          "Loading workspace details. Export stays disabled until the source is confirmed."
        )
      )
    }
    if (graph.status === "missing") {
      return t(
        msg(
          "This workspace is unavailable or you no longer have access. Choose another workspace before exporting."
        )
      )
    }
    return null
  }

  const estimateScope = createMemo(() => {
    const graph = activeGraph()
    return JSON.stringify([
      user()?.uid ?? "",
      graph.ready,
      graph.alias,
      graph.kgID,
    ])
  })

  createEffect(estimateScope, () => {
    // Read the full state synchronously so slow responses from the previous
    // workspace are cancelled when the alias changes.
    const graph = untrack(activeGraph)
    const uid = untrack(() => user()?.uid)
    let cancelled = false
    setEstimateTarget(null)
    setEstimate(null)
    setEstimateFailed(false)
    if (!uid || !graph.ready) {
      setExportError(null)
      // Auth restore and workspace resolution show skeletons, not an error.
      // A missing workspace has its own "Workspace unavailable" row.
      setLoadingEstimate(graph.status !== "missing")
      return
    }
    void (async () => {
      setLoadingEstimate(true)
      const result = await getPassportExportEstimate(graph.kgID)
      if (cancelled) return
      if (result.err || !result.ok) {
        setEstimate(null)
        setEstimateFailed(true)
        setExportError(toUserFacingError(result.err, t).message)
      } else {
        setEstimate(result.ok)
        setEstimateTarget({
          alias: graph.alias,
          kgID: graph.kgID,
          label: graph.label,
        })
        setExportError(null)
      }
      setLoadingEstimate(false)
    })()
    return () => {
      cancelled = true
    }
  })

  const handleExport = async () => {
    const graph = activeGraph()
    if (!graph.ready) {
      toast.error(
        exportBlockedReason() ?? t(msg("Choose an available workspace first."))
      )
      return
    }
    const estimatedFor = estimateTarget()
    if (
      !estimatedFor ||
      estimatedFor.alias !== graph.alias ||
      estimatedFor.kgID !== graph.kgID
    ) {
      toast.error(
        t(msg("Workspace changed. Wait for the export estimate to refresh."))
      )
      return
    }
    const target = {
      alias: graph.alias,
      kgID: graph.kgID,
      label: graph.label,
    }
    const est = estimate()
    setExporting(true)
    setExportTarget(target)
    setExportError(null)
    const fail = (message: string) => {
      setExportError(message)
      toast.error(t(msg("Export failed: {{message}}"), { message }))
    }
    try {
      // The backend runs the build + sign + upload as an observable job. Start
      // it, poll its state, then download the finished artifact.
      setExportStatus(t(msg("Starting export…")))
      // All three steps act for the account that starts the export.
      let account: User | undefined
      const started = await withConfirmationResult(
        "account:export",
        (user, passkeyProof) => {
          account = user
          return startPassportExport(target.kgID, user, passkeyProof)
        }
      )
      if (started.err instanceof ConfirmCancelledError) return
      if (started.err || !started.ok)
        return fail(toUserFacingError(started.err, t).message)

      setExportStatus(t(msg("Building your signed passport…")))
      const polled = await pollPassportJob(started.ok.id, {
        request: account && { user: account },
      })
      if (polled.err) return fail(toUserFacingError(polled.err, t).message)
      if (polled.ok.status !== "done") {
        // A non-terminal status here means pollPassportJob hit its timeout while
        // the job was still running — the build never finished. That's almost
        // always the export worker not draining the passport queue, so give an
        // actionable message instead of a bare "Export failed."
        if (polled.ok.status === "error") {
          return fail(exportJobErrorMessage(polled.ok.error, t))
        }
        return fail(
          t(
            msg(
              "Export is taking longer than expected and may be temporarily unavailable. Please try again in a few minutes."
            )
          )
        )
      }

      setExportStatus(t(msg("Downloading…")))
      const dl = await downloadPassportExport(started.ok.id, account)
      if (dl.err) return fail(toUserFacingError(dl.err, t).message)

      track("passport", {
        action: "export_downloaded",
        memories: est?.memories ?? 0,
        size_bucket: analyticsSizeBucket(
          polled.ok.output_bytes ?? est?.approx_bytes
        ),
      })
      toast.success(t(msg("Passport downloaded.")))
    } finally {
      setExporting(false)
      setExportStatus("")
      setExportTarget(null)
    }
  }

  return (
    <SettingsGroup
      title={<T>Download your data</T>}
      description={<T>A signed export of the selected workspace.</T>}
    >
      <SettingsRow
        title={<T>Workspace scope</T>}
        description={<T>Choose what to include.</T>}
        action={
          <Show
            when={!exporting()}
            fallback={
              <span class="text-sm font-medium text-foreground">
                {exportTarget()?.label ?? t(msg("Selected workspace"))}
              </span>
            }
          >
            <GraphSwitcher />
          </Show>
        }
      />
      <Show when={exportTarget()}>
        {(target) => (
          <SettingsRow
            title={<T>Export scope locked</T>}
            description={
              <T>
                This export remains scoped to <Var>{target().label}</Var>, even
                if you switch workspaces elsewhere.
              </T>
            }
            role="status"
            ariaLive="polite"
          />
        )}
      </Show>
      <Show when={exportBlockedReason()}>
        {(reason) => (
          <SettingsRow
            title={<T>Workspace unavailable</T>}
            description={reason()}
            icon={<AlertTriangle class="h-4 w-4" aria-hidden="true" />}
            iconStyle="bare"
            tone="warning"
            role="status"
            ariaLive="polite"
          />
        )}
      </Show>
      <Show when={estimateFailed()}>
        <SettingsRow
          title={<T>Estimate unavailable</T>}
          description={
            exportError() ??
            t(msg("Export is not available right now. Try again later."))
          }
          icon={<AlertTriangle class="h-4 w-4" aria-hidden="true" />}
          iconStyle="bare"
          tone={exportError() ? "danger" : "neutral"}
          role={exportError() ? "alert" : "status"}
          ariaLive="polite"
        />
      </Show>
      <Show when={exportError() && estimate()}>
        <SettingsRow
          title={<T>Export failed</T>}
          description={exportError()}
          icon={<AlertTriangle class="h-4 w-4" aria-hidden="true" />}
          iconStyle="bare"
          tone="danger"
          role="alert"
          ariaLive="polite"
        />
      </Show>
      <Show when={estimate()?.encrypted}>
        <SettingsRow
          title={<T>Encrypted passport</T>}
          description={
            <T>
              Your download is encrypted. Keep your vault password or recovery
              kit: you will need the one that was valid when you downloaded this
              passport to restore it.
            </T>
          }
          icon={<ShieldCheck class="h-4 w-4" aria-hidden="true" />}
          role="status"
          ariaLive="polite"
        />
      </Show>
      <PassportExportSummary
        estimate={estimate() ?? undefined}
        loading={loadingEstimate()}
        blocked={!activeGraph().ready || !estimate() || exporting()}
        exporting={exporting()}
        status={exportStatus()}
        onExport={handleExport}
      />
      <SettingsActionRow
        title={<T>Check an export file without signing in</T>}
        description={<T>Open the public browser verifier.</T>}
        icon={<ExternalLink class="h-4 w-4" aria-hidden="true" />}
        iconStyle="bare"
        href={getPassportVerifyURL()}
        target="_blank"
        rel="noopener noreferrer"
        ariaLabel={t(msg("Check an export file without signing in"))}
      />
    </SettingsGroup>
  )
}

function PassportExportSummary(props: {
  estimate?: PassportExportEstimate
  loading?: boolean
  blocked: boolean
  exporting: boolean
  status: string
  onExport: () => void
}) {
  const t = useT()
  return (
    <SettingsRow
      title={<T>Contents</T>}
      description={
        <div class="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-4">
          <PassportEstimate
            label={t(msg("Memories"))}
            value={props.estimate?.memories}
            loading={props.loading}
          />
          <PassportEstimate
            label={t(msg("Subjects"))}
            value={props.estimate?.subjects}
            loading={props.loading}
          />
          <PassportEstimate
            label={t(msg("Links"))}
            value={props.estimate?.subject_links}
            loading={props.loading}
          />
          <PassportEstimate
            label={t(msg("Approx. size"))}
            value={
              props.estimate
                ? formatBytes(props.estimate.approx_bytes)
                : undefined
            }
            loading={props.loading}
          />
        </div>
      }
      action={
        <Button
          size="sm"
          class="min-h-11 sm:min-h-8"
          disabled={props.blocked || props.loading || !props.estimate}
          onClick={props.onExport}
          aria-label={
            props.exporting
              ? props.status || t(msg("Preparing download…"))
              : t(msg("Download your data"))
          }
          aria-busy={props.exporting ? "true" : "false"}
        >
          <Show
            when={props.exporting}
            fallback={
              <span class="inline-flex items-center gap-2">
                <Download class="h-4 w-4" aria-hidden="true" />
                <T>Download</T>
              </span>
            }
          >
            <Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" />
            {props.status || t(msg("Preparing download…"))}
          </Show>
        </Button>
      }
      class="settings-row-compact-action"
    />
  )
}

function PassportEstimate(props: {
  label: string
  value?: number | string
  loading?: boolean
}) {
  return (
    <span class="flex min-w-0 flex-wrap items-baseline justify-between gap-x-2 text-xs">
      <span class="min-w-0 text-muted-foreground">{props.label}</span>
      <Show when={!props.loading} fallback={<Skeleton class="h-4 w-10" />}>
        <Show
          when={props.value != null}
          fallback={<span class="font-medium text-foreground">—</span>}
        >
          <output class="font-medium tabular-nums text-foreground">
            {props.value}
          </output>
        </Show>
      </Show>
    </span>
  )
}

function PassportStructureGroup() {
  const t = useT()
  return (
    <SettingsGroup
      title={<T>About your export file</T>}
      description={<T>Technical details about the files and signature.</T>}
      bodyClass="[overflow-wrap:anywhere]"
    >
      <details class="border-t border-border px-4 py-3">
        <summary class="min-h-11 cursor-pointer py-2 text-sm font-medium text-foreground">
          <T>Show technical details</T>
        </summary>
        <p class="mb-3 mt-1 text-sm text-muted-foreground">
          <T>
            A passport is a plain .zip with no proprietary format. Ditto builds
            and signs it, then streams it to you without keeping a copy.
          </T>
        </p>
        <ul class="m-0 list-none p-0" aria-label={t(msg("Passport contents"))}>
          <For each={PASSPORT_CONTENTS}>
            {(item) => (
              <SettingsRow
                as="li"
                title={
                  <code class="rounded bg-muted px-1.5 py-0.5 text-xs text-foreground">
                    {item.file}
                  </code>
                }
                description={t(item.desc)}
                icon={<FileJson class="h-4 w-4" aria-hidden="true" />}
                iconStyle="bare"
              />
            )}
          </For>
        </ul>

        <SettingsRow
          title={<T>Tamper-evident by design</T>}
          description={
            <span>
              <T>The Ed25519 signature is computed over the</T>{" "}
              <strong>
                <T>exact bytes</T>
              </strong>{" "}
              <T>of</T>{" "}
              <code class="rounded bg-muted px-1 py-0.5 text-xs">
                manifest.json
              </code>
              <T>
                , with no canonicalisation games. Alter a single memory and its
                SHA-256 no longer matches the manifest. Alter the manifest and
                the signature fails. The bundle either verifies whole or it
                doesn't.
              </T>
            </span>
          }
          icon={<ShieldCheck class="h-4 w-4" aria-hidden="true" />}
          iconStyle="bare"
        />

        <SettingsRow
          title={<T>Verify in your browser</T>}
          description={
            <span>
              <T>
                Anyone can check it without trusting us. The public verifier
                reads the manifest, fetches the signing public key at
              </T>{" "}
              <code class="rounded bg-muted px-1 py-0.5 text-xs">
                /api/v5/passport/verification-key/&#123;kid&#125;
              </code>
              <T>
                , confirms the Ed25519 signature via WebCrypto, and re-hashes
                every file, all in your browser. Your passport never leaves your
                machine.
              </T>
            </span>
          }
          icon={<FileJson class="h-4 w-4" aria-hidden="true" />}
          iconStyle="bare"
        />
      </details>
    </SettingsGroup>
  )
}
