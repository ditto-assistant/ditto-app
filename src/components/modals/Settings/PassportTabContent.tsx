import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
  Luggage,
  RefreshCw,
  UploadCloud,
} from "lucide-solid"
import {
  createEffect,
  createMemo,
  createResource,
  createSignal,
  For,
  Match,
  onCleanup,
  Show,
  Switch,
} from "solid-js"
import { toast } from "sonner-solid"
import {
  commitPassportImport,
  exportPassportZip,
  getPassportExportEstimate,
  getPassportJob,
  listPassportVendors,
  PassportExportEstimate,
  PassportJob,
  PassportSample,
  PassportVendor,
  PassportVendorID,
  uploadPassportImport,
} from "@/api/passport"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { track } from "@/lib/analytics"
import { cn } from "@/lib/utils"

const POLL_INTERVAL_MS = 1200

/**
 * Vendor copy keyed by id. Centralised so the dropdown label, intro card, and
 * help text stay in sync — and so adding a vendor in Phase 3 only needs an
 * entry here plus a backend adapter registration.
 */
const VENDOR_DETAILS: Record<
  PassportVendorID,
  { hint: string; accept: string; instructions: string }
> = {
  chatgpt: {
    hint: "Drop your ChatGPT data export ZIP.",
    accept: ".zip,application/zip,application/x-zip-compressed",
    instructions:
      "Settings → Data Controls → Export data in ChatGPT. You'll get an email with a ZIP — drop it here.",
  },
  claude: {
    hint: "Drop your Claude project files bundle.",
    accept: ".zip,application/zip,.md,text/markdown",
    instructions: "Claude project export coming soon.",
  },
  gemini: {
    hint: "Drop your Gemini / Google Workspace Takeout archive.",
    accept: ".zip,application/zip",
    instructions: "Google Takeout export coming soon.",
  },
  paste: {
    hint: "Paste JSON with your exported memories.",
    accept: "application/json,.json",
    instructions:
      'Use shape: {"vendor":"paste","memories":[{"prompt":"...","response":"...","timestamp":"..."}]}. Save as .json or paste below.',
  },
  ditto: {
    hint: "Drop a signed Ditto passport.zip.",
    accept: ".zip,application/zip",
    instructions:
      "Export your memory from Ditto below, or use a passport.zip you downloaded earlier.",
  },
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024)
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

function formatRelative(date?: Date | null): string {
  if (!date) return ""
  const real = new Date(date)
  const diffMs = Date.now() - real.getTime()
  const mins = Math.round(diffMs / 60000)
  if (mins < 1) return "just now"
  if (mins < 60) return `${mins}m ago`
  const hours = Math.round(mins / 60)
  if (hours < 48) return `${hours}h ago`
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(real)
}

export default function PassportTabContent() {
  const [vendorsResource] = createResource(async () => {
    const result = await listPassportVendors()
    if (result.err) {
      throw result.err
    }
    return result.ok
  })

  const [selectedVendor, setSelectedVendor] =
    createSignal<PassportVendorID>("chatgpt")
  const [selectedFile, setSelectedFile] = createSignal<File | null>(null)
  const [uploading, setUploading] = createSignal(false)
  const [committing, setCommitting] = createSignal(false)
  const [job, setJob] = createSignal<PassportJob | null>(null)
  const [excludedSessions, setExcludedSessions] = createSignal<Set<string>>(
    new Set<string>()
  )
  const [errorMessage, setErrorMessage] = createSignal<string | null>(null)

  /**
   * Polling effect — drives both preview (parsing → preview_ready) and commit
   * (committing → done) lifecycles. The interval clears whenever the job is
   * cleared or terminates, so no spinning when nothing is in flight.
   */
  createEffect(() => {
    const current = job()
    if (!current) return
    if (current.status === "done" || current.status === "error") return
    const id = current.id
    const handle = window.setInterval(async () => {
      const result = await getPassportJob(id)
      if (result.err || !result.ok) return
      setJob(result.ok)
    }, POLL_INTERVAL_MS)
    onCleanup(() => window.clearInterval(handle))
  })

  const vendorOptions = createMemo<PassportVendor[]>(() => {
    const fromServer = vendorsResource()
    if (fromServer && fromServer.length > 0) return fromServer
    return [{ id: "chatgpt", label: "ChatGPT export (.zip)" }]
  })

  const enabledVendor = (_id: PassportVendorID) => true

  const [pasteJSON, setPasteJSON] = createSignal("")

  const handleFileSelect = (file: File | null) => {
    if (!file) {
      setSelectedFile(null)
      return
    }
    setSelectedFile(file)
    setErrorMessage(null)
  }

  const handleUpload = async () => {
    let file = selectedFile()
    if (selectedVendor() === "paste") {
      const text = pasteJSON().trim()
      if (!text) return
      file = new File([text], "paste.json", { type: "application/json" })
    }
    if (!file) return
    setUploading(true)
    setErrorMessage(null)
    setExcludedSessions(new Set<string>())
    track("passport", {
      action: "import_started",
      vendor: selectedVendor(),
      size_bytes: file.size,
    })
    try {
      const result = await uploadPassportImport(selectedVendor(), file)
      if (result.err || !result.ok) {
        const msg = result.err?.message ?? "Unknown error"
        setErrorMessage(msg)
        toast.error("Upload failed: " + msg)
        return
      }
      setJob(result.ok)
      toast.success("Passport parsed — review the preview before committing.")
    } finally {
      setUploading(false)
    }
  }

  const handleCommit = async () => {
    const current = job()
    if (!current) return
    setCommitting(true)
    setErrorMessage(null)
    track("passport", {
      action: "commit",
      vendor: current.vendor,
      excluded: excludedSessions().size,
    })
    try {
      const include = current.sample
        .map((s) => s.session_id)
        .filter((id): id is string => !!id && !excludedSessions().has(id))
      const result = await commitPassportImport(current.id, {
        includeSessions: include,
      })
      if (result.err || !result.ok) {
        const msg = result.err?.message ?? "Unknown error"
        setErrorMessage(msg)
        toast.error("Commit failed: " + msg)
        return
      }
      setJob(result.ok)
    } finally {
      setCommitting(false)
    }
  }

  const handleReset = () => {
    setJob(null)
    setSelectedFile(null)
    setExcludedSessions(new Set<string>())
    setErrorMessage(null)
  }

  const toggleSessionExclusion = (sessionID: string) => {
    if (!sessionID) return
    const next = new Set<string>(excludedSessions())
    if (next.has(sessionID)) next.delete(sessionID)
    else next.add(sessionID)
    setExcludedSessions(next)
  }

  const currentVendorDetails = createMemo(
    () => VENDOR_DETAILS[selectedVendor()]
  )

  return (
    <div class="space-y-4 p-4 sm:p-6">
      <header class="flex items-start gap-3">
        <div class="rounded-lg bg-primary/10 p-2 text-primary">
          <Luggage class="h-5 w-5" />
        </div>
        <div class="space-y-1">
          <h2 class="text-lg font-semibold tracking-tight">Memory Passport</h2>
          <p class="text-sm text-muted-foreground">
            Bring your AI memory into Ditto. Drop a ChatGPT export and Ditto
            will index everything it remembers about you — searchable, in your
            graph, available to every agent over MCP.
          </p>
        </div>
      </header>

      <Card>
        <CardHeader>
          <CardTitle class="text-base">Bring your memory in</CardTitle>
        </CardHeader>
        <CardContent class="space-y-4">
          <div class="grid gap-3 sm:grid-cols-[180px_1fr]">
            <label class="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
              Source
              <select
                value={selectedVendor()}
                onChange={(e) =>
                  setSelectedVendor(e.currentTarget.value as PassportVendorID)
                }
                disabled={uploading() || !!job()}
                class="h-9 rounded-md border bg-background px-2 text-sm text-foreground disabled:opacity-50"
              >
                <Show
                  when={!vendorsResource.loading}
                  fallback={<option>Loading…</option>}
                >
                  <For each={vendorOptions()}>
                    {(v) => (
                      <option value={v.id} disabled={!enabledVendor(v.id)}>
                        {v.label}
                        {!enabledVendor(v.id) ? " (unavailable)" : ""}
                      </option>
                    )}
                  </For>
                </Show>
              </select>
            </label>
            <div class="flex flex-col gap-2 text-xs text-muted-foreground">
              <p class="text-foreground">{currentVendorDetails().hint}</p>
              <p>{currentVendorDetails().instructions}</p>
            </div>
          </div>

          <Show when={!job()}>
            <Show
              when={selectedVendor() !== "paste"}
              fallback={
                <div class="space-y-2">
                  <label class="text-xs font-medium text-muted-foreground">
                    Paste JSON
                  </label>
                  <textarea
                    class="min-h-32 w-full rounded-md border bg-background px-3 py-2 text-sm"
                    placeholder='{"vendor":"paste","memories":[{"prompt":"...","response":"..."}]}'
                    value={pasteJSON()}
                    onInput={(e) => setPasteJSON(e.currentTarget.value)}
                    disabled={uploading()}
                  />
                  <p class="text-xs text-muted-foreground">
                    Tip: ask your other AI to export memories in this JSON
                    shape, then paste it here.
                  </p>
                </div>
              }
            >
              <FileDropzone
                file={selectedFile()}
                accept={currentVendorDetails().accept}
                disabled={uploading()}
                onSelect={handleFileSelect}
              />
            </Show>
            <Show when={errorMessage()}>
              <p class="flex items-center gap-2 text-sm text-destructive">
                <AlertTriangle class="h-4 w-4" />
                {errorMessage()}
              </p>
            </Show>
            <div class="flex items-center justify-end gap-2">
              <Show when={selectedFile()}>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => handleFileSelect(null)}
                  disabled={uploading()}
                >
                  Clear
                </Button>
              </Show>
              <Button
                size="sm"
                onClick={handleUpload}
                disabled={
                  uploading() ||
                  (selectedVendor() === "paste"
                    ? !pasteJSON().trim()
                    : !selectedFile())
                }
              >
                <Show
                  when={uploading()}
                  fallback={
                    <span class="inline-flex items-center gap-2">
                      <UploadCloud class="h-4 w-4" />
                      Upload & preview
                    </span>
                  }
                >
                  <Loader2 class="h-4 w-4 animate-spin" />
                  Uploading…
                </Show>
              </Button>
            </div>
          </Show>

          <Show when={job()}>
            {(currentJob) => (
              <JobPanel
                job={currentJob()}
                excludedSessions={excludedSessions()}
                onToggleSession={toggleSessionExclusion}
                onCommit={handleCommit}
                onReset={handleReset}
                committing={committing()}
              />
            )}
          </Show>
        </CardContent>
      </Card>

      <ExportPassportCard />

      <Card>
        <CardHeader>
          <CardTitle class="text-base">What gets imported?</CardTitle>
        </CardHeader>
        <CardContent class="space-y-2 text-sm text-muted-foreground">
          <p>
            Ditto pairs each user→assistant turn into a memory, runs it through
            the same embedding + KG sync as your live chats, and tags every
            imported row with its source ({" "}
            <code class="rounded bg-muted px-1.5 py-0.5 text-xs">
              import:chatgpt:conversation
            </code>{" "}
            or{" "}
            <code class="rounded bg-muted px-1.5 py-0.5 text-xs">
              import:chatgpt:bio
            </code>
            ) so you can audit exactly what landed.
          </p>
          <p>
            Imports run as a background job: keep using Ditto, and your graph
            fills in. Subjects are regenerated automatically by the knowledge
            graph sync once memories are in.
          </p>
        </CardContent>
      </Card>
    </div>
  )
}

function ExportPassportCard() {
  const [estimate, setEstimate] = createSignal<PassportExportEstimate | null>(
    null
  )
  const [loadingEstimate, setLoadingEstimate] = createSignal(true)
  const [exporting, setExporting] = createSignal(false)
  const [exportError, setExportError] = createSignal<string | null>(null)

  createEffect(() => {
    let cancelled = false
    void (async () => {
      setLoadingEstimate(true)
      const result = await getPassportExportEstimate()
      if (cancelled) return
      if (result.err || !result.ok) {
        setEstimate(null)
        setExportError(
          result.err?.message ?? "Export is temporarily unavailable."
        )
      } else {
        setEstimate(result.ok)
        setExportError(null)
      }
      setLoadingEstimate(false)
    })()
    onCleanup(() => {
      cancelled = true
    })
  })

  const handleExport = async () => {
    const est = estimate()
    setExporting(true)
    setExportError(null)
    track("passport", {
      action: "export_downloaded",
      memories: est?.memories ?? 0,
      size_bytes: est?.approx_bytes ?? 0,
    })
    try {
      const result = await exportPassportZip()
      if (result.err) {
        const msg = result.err.message
        setExportError(msg)
        toast.error("Export failed: " + msg)
        return
      }
      toast.success("Passport downloaded.")
    } finally {
      setExporting(false)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle class="text-base">Export your memory</CardTitle>
      </CardHeader>
      <CardContent class="space-y-4">
        <p class="text-sm text-muted-foreground">
          Download a signed, portable copy of your Ditto memory graph. You can
          verify it independently or re-import it into another Ditto account.
        </p>
        <Show
          when={!loadingEstimate()}
          fallback={<Skeleton class="h-16 w-full" />}
        >
          <Show
            when={estimate()}
            fallback={
              <p class="text-sm text-muted-foreground">
                {exportError() ??
                  "Export is not available right now. Try again later."}
              </p>
            }
          >
            {(est) => (
              <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Stat label="Memories" value={est().memories} />
                <Stat label="Subjects" value={est().subjects} />
                <Stat label="Links" value={est().subject_links} />
                <Stat
                  label="Approx. size"
                  value={formatBytes(est().approx_bytes)}
                />
              </div>
            )}
          </Show>
        </Show>
        <Show when={exportError() && estimate()}>
          <p class="flex items-center gap-2 text-sm text-destructive">
            <AlertTriangle class="h-4 w-4" />
            {exportError()}
          </p>
        </Show>
        <div class="flex justify-end">
          <Button
            size="sm"
            disabled={!estimate() || exporting()}
            onClick={handleExport}
          >
            <Show
              when={exporting()}
              fallback={
                <span class="inline-flex items-center gap-2">
                  <Download class="h-4 w-4" />
                  Download passport.zip
                </span>
              }
            >
              <Loader2 class="h-4 w-4 animate-spin" />
              Preparing download…
            </Show>
          </Button>
        </div>
        <a
          href="https://heyditto.ai/passport/verify"
          target="_blank"
          rel="noopener noreferrer"
          class="inline-flex items-center gap-1.5 text-sm text-primary underline-offset-2 hover:underline"
        >
          Verify a passport without signing in
          <ExternalLink class="h-3.5 w-3.5" />
        </a>
      </CardContent>
    </Card>
  )
}

function FileDropzone(props: {
  file: File | null
  accept: string
  disabled: boolean
  onSelect: (file: File | null) => void
}) {
  const [inputRef, setInputRef] = createSignal<HTMLInputElement | undefined>()
  const [dragOver, setDragOver] = createSignal(false)

  return (
    <div
      class={cn(
        "flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-6 text-center transition-colors",
        dragOver()
          ? "border-primary bg-primary/5"
          : "border-border bg-muted/20",
        props.disabled && "opacity-50"
      )}
      onDragOver={(e) => {
        e.preventDefault()
        if (!props.disabled) setDragOver(true)
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setDragOver(false)
        if (props.disabled) return
        const file = e.dataTransfer?.files?.[0]
        if (file) props.onSelect(file)
      }}
    >
      <UploadCloud class="h-8 w-8 text-muted-foreground" />
      <Show
        when={props.file}
        fallback={
          <>
            <p class="text-sm font-medium">
              Drop your export file here, or{" "}
              <button
                type="button"
                class="text-primary underline-offset-2 hover:underline"
                disabled={props.disabled}
                onClick={() => inputRef()?.click()}
              >
                choose a file
              </button>
            </p>
            <p class="text-xs text-muted-foreground">
              Files stay on Ditto's servers only during the import.
            </p>
          </>
        }
      >
        {(file) => (
          <>
            <p class="text-sm font-medium">{file().name}</p>
            <p class="text-xs text-muted-foreground">
              {formatBytes(file().size)}
            </p>
          </>
        )}
      </Show>
      <input
        ref={setInputRef}
        type="file"
        accept={props.accept}
        class="hidden"
        disabled={props.disabled}
        onChange={(e) => {
          const file = e.currentTarget.files?.[0] ?? null
          props.onSelect(file)
        }}
      />
    </div>
  )
}

function JobPanel(props: {
  job: PassportJob
  excludedSessions: Set<string>
  onToggleSession: (id: string) => void
  onCommit: () => void
  onReset: () => void
  committing: boolean
}) {
  const includedCount = createMemo(() => {
    if (!props.job.sample) return 0
    return props.job.sample.filter(
      (s) => !s.session_id || !props.excludedSessions.has(s.session_id)
    ).length
  })

  return (
    <div class="space-y-4">
      <Switch>
        <Match when={props.job.status === "parsing"}>
          <div class="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 class="h-4 w-4 animate-spin" />
            Parsing your export…
          </div>
          <Skeleton class="h-24 w-full" />
        </Match>

        <Match when={props.job.status === "preview_ready"}>
          <PreviewSummary job={props.job} />
          <SessionList
            samples={props.job.sample}
            excluded={props.excludedSessions}
            onToggle={props.onToggleSession}
          />
          <div class="flex items-center justify-between border-t pt-3 text-sm">
            <span class="text-muted-foreground">
              {includedCount()} of {props.job.sample.length} sessions selected
            </span>
            <div class="flex gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={props.onReset}
                disabled={props.committing}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                onClick={props.onCommit}
                disabled={props.committing}
              >
                <Show
                  when={props.committing}
                  fallback={
                    <span class="inline-flex items-center gap-2">
                      <UploadCloud class="h-4 w-4" />
                      Import {props.job.counts.memories} memories
                    </span>
                  }
                >
                  <Loader2 class="h-4 w-4 animate-spin" />
                  Starting…
                </Show>
              </Button>
            </div>
          </div>
        </Match>

        <Match when={props.job.status === "committing"}>
          <CommittingSummary job={props.job} />
        </Match>

        <Match when={props.job.status === "done"}>
          <DoneSummary job={props.job} onReset={props.onReset} />
        </Match>

        <Match when={props.job.status === "error"}>
          <div class="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
            <div class="flex items-center gap-2 font-medium">
              <AlertTriangle class="h-4 w-4" />
              Import failed
            </div>
            <p class="mt-1 text-sm">{props.job.error || "Unknown error"}</p>
            <Button
              variant="outline"
              size="sm"
              class="mt-3"
              onClick={props.onReset}
            >
              <RefreshCw class="mr-2 h-4 w-4" />
              Start over
            </Button>
          </div>
        </Match>
      </Switch>
    </div>
  )
}

function PreviewSummary(props: { job: PassportJob }) {
  return (
    <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
      <Stat label="Memories" value={props.job.counts.memories} />
      <Stat label="Sessions" value={props.job.counts.sessions} />
      <Stat label="Subjects" value={props.job.counts.subjects} />
      <Stat label="Source" value={props.job.vendor} />
    </div>
  )
}

function CommittingSummary(props: { job: PassportJob }) {
  const total = () => props.job.counts.memories || 1
  const pct = () =>
    Math.min(
      100,
      Math.round(((props.job.imported + props.job.errors) / total()) * 100)
    )
  return (
    <div class="space-y-2">
      <div class="flex items-center justify-between text-sm">
        <span class="inline-flex items-center gap-2 text-muted-foreground">
          <Loader2 class="h-4 w-4 animate-spin" />
          Importing into your memory graph…
        </span>
        <span class="font-mono text-xs">{pct()}%</span>
      </div>
      <div class="h-2 overflow-hidden rounded-full bg-muted">
        <div
          class="h-full bg-primary transition-[width] duration-300"
          style={{ width: `${pct()}%` }}
        />
      </div>
      <p class="text-xs text-muted-foreground">
        {props.job.imported} imported · {props.job.errors} errors · started{" "}
        {formatRelative(props.job.created_at)}
      </p>
    </div>
  )
}

function DoneSummary(props: { job: PassportJob; onReset: () => void }) {
  return (
    <div class="space-y-3">
      <div class="flex items-center gap-2 text-sm text-emerald-600 dark:text-emerald-400">
        <CheckCircle2 class="h-5 w-5" />
        Imported {props.job.imported} memories from {props.job.vendor}.
      </div>
      <p class="text-xs text-muted-foreground">
        Your knowledge graph is regenerating in the background. New subjects
        will appear over the next few minutes as Ditto reorganises.
      </p>
      <Show when={props.job.errors > 0}>
        <p class="text-xs text-amber-600 dark:text-amber-400">
          {props.job.errors} records were skipped (most likely empty turns or
          unsupported content types).
        </p>
      </Show>
      <Button variant="outline" size="sm" onClick={props.onReset}>
        <RefreshCw class="mr-2 h-4 w-4" />
        Import another passport
      </Button>
    </div>
  )
}

function Stat(props: { label: string; value: string | number }) {
  return (
    <div class="rounded-md border bg-muted/20 p-3">
      <p class="text-[10px] uppercase tracking-wide text-muted-foreground">
        {props.label}
      </p>
      <p class="text-base font-semibold">{props.value}</p>
    </div>
  )
}

function SessionList(props: {
  samples: PassportSample[]
  excluded: Set<string>
  onToggle: (id: string) => void
}) {
  return (
    <div class="space-y-2">
      <p class="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        Sessions in this import
      </p>
      <For each={props.samples}>
        {(sample) => {
          const included = () =>
            !sample.session_id || !props.excluded.has(sample.session_id)
          return (
            <label
              class={cn(
                "flex cursor-pointer items-start gap-3 rounded-md border bg-card px-3 py-2 text-sm transition-colors",
                !included() && "opacity-60"
              )}
            >
              <input
                type="checkbox"
                checked={included()}
                disabled={!sample.session_id}
                onChange={() => props.onToggle(sample.session_id)}
                class="mt-1 h-4 w-4 rounded border-border accent-primary"
              />
              <div class="min-w-0 flex-1">
                <div class="flex items-center justify-between gap-2">
                  <p class="truncate font-medium">
                    {sample.title || sample.session_id || "Unnamed session"}
                  </p>
                  <span class="shrink-0 text-xs text-muted-foreground">
                    {sample.memories} {sample.memories === 1 ? "turn" : "turns"}
                  </span>
                </div>
                <Show when={sample.snippet}>
                  <p class="truncate text-xs text-muted-foreground">
                    {sample.snippet}
                  </p>
                </Show>
              </div>
            </label>
          )
        }}
      </For>
    </div>
  )
}
