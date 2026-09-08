import { previewServiceURL } from "@/lib/previewEnvironment"
import {
  AlertTriangle,
  Download,
  ExternalLink,
  FileJson,
  Loader2,
  ShieldCheck,
} from "@/components/v2/V2AppIcons"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  Show,
  untrack,
} from "solid-js"
import { toast } from "sonner-solid"
import {
  downloadPassportExport,
  getPassportExportEstimate,
  PassportExportEstimate,
  pollPassportJob,
  startPassportExport,
} from "@/api/passport"
import { Button } from "@/components/ui/button"
import {
  V2SettingsActionRow,
  V2SettingsGroup,
  V2SettingsIntro,
  V2SettingsPage,
  V2SettingsRow,
} from "@/components/v2/V2SettingsPrimitives"
import { Skeleton } from "@/components/ui/skeleton"
import GraphSwitcher from "@/components/GraphSwitcher"
import type { ActiveGraphTarget } from "@/hooks/useActiveGraph"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, useT, Var } from "@/i18n"
import { track } from "@/lib/analytics"
import { formatBytes } from "./passport/formatters"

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
    <V2SettingsPage class="v2-settings-passport-page">
      <V2SettingsIntro
        title={<T>Memory Passport</T>}
        description={
          <T>
            A Memory Passport is a signed, portable copy of your entire Ditto
            memory graph. Download it, verify it independently, and carry it to
            another account. It's proof you own your memory and aren't locked
            in.
          </T>
        }
      />

      <ExportPassportCard />

      <PassportStructureGroup />
    </V2SettingsPage>
  )
}

export function ExportPassportCard() {
  const t = useT()
  const [estimate, setEstimate] = createSignal<PassportExportEstimate | null>(
    null
  )
  const [loadingEstimate, setLoadingEstimate] = createSignal(true)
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

  createEffect(() => {
    estimateScope()
    // Read the full state synchronously so slow responses from the previous
    // workspace are cancelled when the alias changes.
    const graph = untrack(activeGraph)
    const uid = untrack(() => user()?.uid)
    let cancelled = false
    setEstimateTarget(null)
    setEstimate(null)
    if (!uid || !graph.ready) {
      setEstimate(null)
      setExportError(null)
      setLoadingEstimate(false)
      return
    }
    void (async () => {
      setLoadingEstimate(true)
      const result = await getPassportExportEstimate(graph.kgID)
      if (cancelled) return
      if (result.err || !result.ok) {
        setEstimate(null)
        setExportError(
          result.err?.message ?? t(msg("Export is temporarily unavailable."))
        )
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
    onCleanup(() => {
      cancelled = true
    })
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
      const started = await startPassportExport(target.kgID)
      if (started.err) return fail(started.err.message)

      setExportStatus(t(msg("Building your signed passport…")))
      const polled = await pollPassportJob(started.ok.id)
      if (polled.err) return fail(polled.err.message)
      if (polled.ok.status !== "done") {
        // A non-terminal status here means pollPassportJob hit its timeout while
        // the job was still running — the build never finished. That's almost
        // always the export worker not draining the passport queue, so give an
        // actionable message instead of a bare "Export failed."
        if (polled.ok.status === "error") {
          return fail(polled.ok.error || t(msg("Export failed.")))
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
      const dl = await downloadPassportExport(started.ok.id)
      if (dl.err) return fail(dl.err.message)

      track("passport", {
        action: "export_downloaded",
        memories: est?.memories ?? 0,
        size_bytes: polled.ok.output_bytes || est?.approx_bytes || 0,
      })
      toast.success(t(msg("Passport downloaded.")))
    } finally {
      setExporting(false)
      setExportStatus("")
      setExportTarget(null)
    }
  }

  return (
    <V2SettingsGroup
      title={<T>Download your passport</T>}
      description={
        <span>
          <T>Download a signed</T>{" "}
          <code class="rounded bg-muted px-1 py-0.5 text-xs">passport.zip</code>{" "}
          <T>
            of the graph below. Verify it independently, or re-import it into
            another Ditto account from the Import tab.
          </T>
        </span>
      }
    >
      <V2SettingsRow
        title={<T>Workspace scope</T>}
        description={<T>Choose the graph included in this passport.</T>}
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
          <V2SettingsRow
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
          <V2SettingsRow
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
      <Show
        when={!loadingEstimate()}
        fallback={
          <>
            <V2SettingsRow
              title={<T>Memories</T>}
              action={<Skeleton class="h-5 w-12" />}
            />
            <V2SettingsRow
              title={<T>Subjects</T>}
              action={<Skeleton class="h-5 w-12" />}
            />
            <V2SettingsRow
              title={<T>Links</T>}
              action={<Skeleton class="h-5 w-12" />}
            />
            <V2SettingsRow
              title={<T>Approx. size</T>}
              action={<Skeleton class="h-5 w-16" />}
            />
          </>
        }
      >
        <Show
          when={estimate()}
          fallback={
            <V2SettingsRow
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
          }
        >
          {(est) => (
            <>
              <V2SettingsRow
                title={<T>Memories</T>}
                action={
                  <output class="text-sm font-medium tabular-nums">
                    {est().memories}
                  </output>
                }
              />
              <V2SettingsRow
                title={<T>Subjects</T>}
                action={
                  <output class="text-sm font-medium tabular-nums">
                    {est().subjects}
                  </output>
                }
              />
              <V2SettingsRow
                title={<T>Links</T>}
                action={
                  <output class="text-sm font-medium tabular-nums">
                    {est().subject_links}
                  </output>
                }
              />
              <V2SettingsRow
                title={<T>Approx. size</T>}
                action={
                  <output class="text-sm font-medium tabular-nums">
                    {formatBytes(est().approx_bytes)}
                  </output>
                }
              />
            </>
          )}
        </Show>
      </Show>
      <Show when={exportError() && estimate()}>
        <V2SettingsRow
          title={<T>Export failed</T>}
          description={exportError()}
          icon={<AlertTriangle class="h-4 w-4" aria-hidden="true" />}
          iconStyle="bare"
          tone="danger"
          role="alert"
          ariaLive="polite"
        />
      </Show>
      <V2SettingsRow
        title={<T>Create passport.zip</T>}
        description={<T>Build, sign, and download the selected graph.</T>}
        action={
          <Button
            size="sm"
            disabled={!activeGraph().ready || !estimate() || exporting()}
            onClick={handleExport}
          >
            <Show
              when={exporting()}
              fallback={
                <span class="inline-flex items-center gap-2">
                  <Download class="h-4 w-4" aria-hidden="true" />
                  <T>Download passport.zip</T>
                </span>
              }
            >
              <Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" />
              {exportStatus() || t(msg("Preparing download…"))}
            </Show>
          </Button>
        }
      />
      <V2SettingsActionRow
        title={<T>Verify a passport without signing in</T>}
        description={<T>Open the public browser verifier.</T>}
        icon={<ExternalLink class="h-4 w-4" aria-hidden="true" />}
        iconStyle="bare"
        href={getPassportVerifyURL()}
        target="_blank"
        rel="noopener noreferrer"
        ariaLabel={t(msg("Verify a passport without signing in"))}
      />
    </V2SettingsGroup>
  )
}

function PassportStructureGroup() {
  const t = useT()
  return (
    <V2SettingsGroup
      title={<T>How your passport is built</T>}
      description={
        <span>
          <T>A passport is a plain</T>{" "}
          <code class="rounded bg-muted px-1 py-0.5 text-xs">.zip</code>
          <T>
            . No proprietary format, nothing to install. Ditto builds it, signs
            it, and streams it straight to you. We don't keep a copy. Inside:
          </T>
        </span>
      }
      bodyClass="[overflow-wrap:anywhere]"
    >
      <ul class="m-0 list-none p-0" aria-label={t(msg("Passport contents"))}>
        <For each={PASSPORT_CONTENTS}>
          {(item) => (
            <V2SettingsRow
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

      <V2SettingsRow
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
              SHA-256 no longer matches the manifest. Alter the manifest and the
              signature fails. The bundle either verifies whole or it doesn't.
            </T>
          </span>
        }
        icon={<ShieldCheck class="h-4 w-4" aria-hidden="true" />}
        iconStyle="bare"
      />

      <V2SettingsRow
        title={<T>Verify in your browser</T>}
        description={
          <span>
            <T>
              Anyone can check it without trusting us. The public verifier reads
              the manifest, fetches the signing public key at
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
    </V2SettingsGroup>
  )
}
