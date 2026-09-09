import { previewServiceURL } from "@/lib/previewEnvironment"
import {
  AlertTriangle,
  Download,
  ExternalLink,
  FileJson,
  Loader2,
  Luggage,
  ShieldCheck,
} from "lucide-solid"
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
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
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
    <div class="space-y-4 p-4 sm:p-6">
      <header class="flex items-start gap-3">
        <div class="rounded-lg bg-primary/10 p-2 text-primary">
          <Luggage class="h-5 w-5" aria-hidden="true" />
        </div>
        <div class="space-y-1">
          <h2 class="text-lg font-semibold tracking-tight">
            <T>Passport</T>
          </h2>
          <p class="text-sm text-muted-foreground">
            <T>
              A Memory Passport is a signed, portable copy of your entire Ditto
              memory graph. Download it, verify it independently, and carry it
              to another account. It's proof you own your memory and aren't
              locked in.
            </T>
          </p>
        </div>
      </header>

      <ExportPassportCard />

      <PassportStructureCard />
    </div>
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
    <Card>
      <CardHeader>
        <CardTitle class="text-base">
          <T>Download your passport</T>
        </CardTitle>
      </CardHeader>
      <CardContent class="space-y-4">
        <p class="text-sm text-muted-foreground">
          <T>Download a signed</T>{" "}
          <code class="rounded bg-muted px-1 py-0.5 text-xs">passport.zip</code>{" "}
          <T>
            of the graph below. Verify it independently, or re-import it into
            another Ditto account from the Import tab.
          </T>
        </p>
        <div class="flex flex-wrap items-center gap-2">
          <span class="text-xs text-muted-foreground">
            <T>Exporting from</T>
          </span>
          <Show
            when={!exporting()}
            fallback={
              <span class="rounded-md border border-border bg-background px-2.5 py-2 text-sm font-medium text-foreground">
                {exportTarget()?.label ?? t(msg("Selected workspace"))}
              </span>
            }
          >
            <GraphSwitcher />
          </Show>
        </div>
        <Show when={exportTarget()}>
          {(target) => (
            <p class="text-xs text-muted-foreground" role="status">
              <T>
                This export remains scoped to <Var>{target().label}</Var>, even
                if you switch workspaces elsewhere.
              </T>
            </p>
          )}
        </Show>
        <Show when={exportBlockedReason()}>
          {(reason) => (
            <p
              class="flex items-start gap-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm text-foreground"
              role="status"
              aria-live="polite"
            >
              <AlertTriangle
                class="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
              {reason()}
            </p>
          )}
        </Show>
        <Show
          when={!loadingEstimate()}
          fallback={<Skeleton class="h-16 w-full" />}
        >
          <Show
            when={estimate()}
            fallback={
              <p class="text-sm text-muted-foreground">
                {exportError() ??
                  t(msg("Export is not available right now. Try again later."))}
              </p>
            }
          >
            {(est) => (
              <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Stat label={t(msg("Memories"))} value={est().memories} />
                <Stat label={t(msg("Subjects"))} value={est().subjects} />
                <Stat label={t(msg("Links"))} value={est().subject_links} />
                <Stat
                  label={t(msg("Approx. size"))}
                  value={formatBytes(est().approx_bytes)}
                />
              </div>
            )}
          </Show>
        </Show>
        <Show when={exportError() && estimate()}>
          <p
            class="flex items-center gap-2 text-sm text-destructive"
            role="alert"
          >
            <AlertTriangle class="h-4 w-4" aria-hidden="true" />
            {exportError()}
          </p>
        </Show>
        <div class="flex justify-end">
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
        </div>
        <a
          href={getPassportVerifyURL()}
          target="_blank"
          rel="noopener noreferrer"
          class="inline-flex items-center gap-1.5 text-sm text-primary underline-offset-2 hover:underline"
        >
          <T>Verify a passport without signing in</T>
          <ExternalLink class="h-3.5 w-3.5" aria-hidden="true" />
        </a>
      </CardContent>
    </Card>
  )
}

function PassportStructureCard() {
  const t = useT()
  return (
    <Card>
      <CardHeader>
        <CardTitle class="text-base">
          <T>How your passport is built</T>
        </CardTitle>
      </CardHeader>
      <CardContent class="space-y-4 text-sm text-muted-foreground">
        <p>
          <T>A passport is a plain</T>{" "}
          <code class="rounded bg-muted px-1 py-0.5 text-xs">.zip</code>
          <T>
            . No proprietary format, nothing to install. Ditto builds it, signs
            it, and streams it straight to you. We don't keep a copy. Inside:
          </T>
        </p>
        <ul class="space-y-2">
          <For each={PASSPORT_CONTENTS}>
            {(item) => (
              <li class="flex flex-col gap-0.5">
                <code class="w-fit rounded bg-muted px-1.5 py-0.5 text-xs text-foreground">
                  {item.file}
                </code>
                <span>{t(item.desc)}</span>
              </li>
            )}
          </For>
        </ul>

        <div class="space-y-2 rounded-md border bg-muted/40 p-3">
          <p class="flex items-center gap-2 font-medium text-foreground">
            <ShieldCheck class="h-4 w-4 text-primary" aria-hidden="true" />
            <T>Tamper-evident by design</T>
          </p>
          <p>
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
          </p>
        </div>

        <p class="flex items-start gap-2">
          <FileJson
            class="mt-0.5 h-4 w-4 shrink-0 text-primary"
            aria-hidden="true"
          />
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
        </p>
      </CardContent>
    </Card>
  )
}

function Stat(props: { label: string; value: string | number }) {
  return (
    <div class="rounded-md border bg-muted/40 p-3">
      <div class="text-xs text-muted-foreground">{props.label}</div>
      <div class="text-lg font-semibold tabular-nums">{props.value}</div>
    </div>
  )
}
