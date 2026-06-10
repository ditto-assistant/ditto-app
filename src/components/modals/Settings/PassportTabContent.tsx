import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  Luggage,
  RefreshCw,
  Sparkles,
  UploadCloud,
} from "lucide-solid"
import {
  createEffect,
  createMemo,
  createResource,
  createSignal,
  For,
  Match,
  on,
  onCleanup,
  Show,
  Switch,
} from "solid-js"
import { toast } from "sonner-solid"
import {
  commitPassportImport,
  downloadPassportExport,
  getPassportExportEstimate,
  getPassportJob,
  listPassportVendors,
  PassportExportEstimate,
  PassportJob,
  PassportSample,
  PassportVendor,
  PassportVendorID,
  pollPassportJob,
  startPassportExport,
  uploadPassportImport,
} from "@/api/passport"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import InsightReport from "@/components/InsightReport"
import { useInsightReport } from "@/hooks/useInsightReport"
import { requestMemories, requestSubjectView } from "@/hooks/useHomeScreen"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { track } from "@/lib/analytics"
import { cn } from "@/lib/utils"
import {
  filesFromDataTransfer,
  filterNoteFiles,
  zipFilesToFile,
  type ZipProgress,
} from "@/lib/zipFolder"
import { isVendorEnabled, VENDOR_DETAILS } from "./passport/vendorDetails"
import { fileMatchesAccept } from "./passport/accept"
import { formatBytes, formatRelative } from "./passport/formatters"

const POLL_INTERVAL_MS = 1200

// Mirrors the backend's MaxUploadBytes (200 MiB). Enforced client-side so an
// oversized upload is rejected before the multipart round-trip — and, for the
// folder/zip path, before zipFilesToFile reads every file into memory (which
// could OOM the tab on a multi-GB vault).
const MAX_UPLOAD_BYTES = 200 * 1024 * 1024

// Pre-made prompt users can send to any other LLM to have it export its
// memory of them in the exact JSON shape the "paste" vendor expects, so they
// don't have to write one from scratch.
const PASTE_EXPORT_PROMPT = `Export everything you know and remember about me as JSON so I can import it into another assistant.

Respond with ONLY a JSON object in exactly this shape, no extra commentary or code fences:

{"vendor":"paste","memories":[{"prompt":"what I asked or the topic","response":"what you know or replied","timestamp":"ISO 8601 date if known, otherwise omit"}]}

Include facts, preferences, ongoing projects, and context you've gathered about me across our conversations. One entry per distinct memory.`

export default function PassportTabContent() {
  const { showConfirmationDialog } = useConfirmationDialog()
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
  const [errorMessage, setErrorMessage] = createSignal<string | null>(null)
  const [pasteJSON, setPasteJSON] = createSignal("")
  const [promptCopied, setPromptCopied] = createSignal(false)
  let promptCopiedTimeout: ReturnType<typeof setTimeout> | undefined

  const copyExportPrompt = async () => {
    try {
      await navigator.clipboard.writeText(PASTE_EXPORT_PROMPT)
      setPromptCopied(true)
      clearTimeout(promptCopiedTimeout)
      promptCopiedTimeout = setTimeout(() => setPromptCopied(false), 2000)
    } catch {
      toast.error("Couldn't copy the prompt — copy it manually instead.")
    }
  }
  onCleanup(() => clearTimeout(promptCopiedTimeout))
  // Track in-flight poll requests so we don't pile up requests when the
  // server is slow — the previous setInterval implementation could stack
  // 3+ concurrent /jobs/:id reads if the backend ever took >1.2s.
  let pollInFlight = false

  // The id of the job we should actively poll: null when there is no job or it
  // has reached a terminal state. Keying the polling effect on THIS (not the
  // whole job object) means an in-interval setJob — which changes counts but
  // not the id — does not tear down and recreate the interval, so the failure
  // streak counter and the fixed cadence survive across polls.
  const activePollId = createMemo(() => {
    const current = job()
    if (!current) return null
    if (current.status === "done" || current.status === "error") return null
    return current.id
  })

  // One-shot completion toast, guarded by job id so a late/duplicate setJob for
  // an already-finished job cannot re-fire it.
  let toastedJobId: string | null = null
  createEffect(() => {
    const current = job()
    if (!current || current.status !== "done") return
    if (toastedJobId === current.id) return
    toastedJobId = current.id
    const skippedSuffix = current.skipped
      ? ` (${current.skipped} already present)`
      : ""
    toast.success(`Imported ${current.imported} memories${skippedSuffix}.`)
  })

  /**
   * Polling effect — drives both preview (parsing → preview_ready) and commit
   * (committing → done) lifecycles. The interval starts when a non-terminal job
   * appears and clears when it terminates or is cleared. Polling errors are
   * surfaced as a toast so a flaky connection doesn't leave the UI silently
   * stuck on "Parsing…".
   */
  createEffect(
    on(activePollId, (id) => {
      if (!id) return
      let consecutiveFailures = 0
      const handle = window.setInterval(async () => {
        if (pollInFlight) return
        pollInFlight = true
        try {
          const result = await getPassportJob(id)
          if (result.err) {
            consecutiveFailures++
            if (consecutiveFailures === 3) {
              // Surface only once per streak so we don't spam.
              toast.error(
                "Lost connection to passport job — still trying. " +
                  result.err.message
              )
            }
            return
          }
          consecutiveFailures = 0
          setJob(result.ok)
        } finally {
          pollInFlight = false
        }
      }, POLL_INTERVAL_MS)
      onCleanup(() => window.clearInterval(handle))
    })
  )

  const vendorOptions = createMemo<PassportVendor[]>(() => {
    const fromServer = vendorsResource()
    if (fromServer && fromServer.length > 0) return fromServer
    return [{ id: "chatgpt", label: "ChatGPT export (.zip)" }]
  })

  const handleFileSelect = (file: File | null) => {
    if (!file) {
      setSelectedFile(null)
      return
    }
    setSelectedFile(file)
    setErrorMessage(null)
  }

  const handleUpload = async () => {
    const vendor = selectedVendor()
    if (!isVendorEnabled(vendor)) {
      toast.error(
        `${vendor} import is not available yet. Check back soon — the adapter is in QA.`
      )
      return
    }
    let file = selectedFile()
    if (vendor === "paste") {
      const text = pasteJSON().trim()
      if (!text) return
      file = new File([text], "paste.json", { type: "application/json" })
    }
    if (!file) return
    if (file.size > MAX_UPLOAD_BYTES) {
      toast.error(
        `That file is ${formatBytes(file.size)} — the limit is ${formatBytes(MAX_UPLOAD_BYTES)}. Split the export and try again.`
      )
      return
    }
    setUploading(true)
    setErrorMessage(null)
    track("passport", {
      action: "import_started",
      vendor,
      size_bytes: file.size,
    })
    try {
      const result = await uploadPassportImport(vendor, file)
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

  // Shipping the commit. We deliberately DO NOT thread the 5-session sample
  // into `includeSessions`: the backend treats a non-empty list as a strict
  // allowlist, so sending the sample would silently drop everything except
  // the preview's ≤5 sessions. Phase 2 introduces a full session listing
  // endpoint + excludeSessions semantics; until then, commit imports
  // everything the user previewed.
  const runCommit = async (current: PassportJob) => {
    setCommitting(true)
    setErrorMessage(null)
    track("passport", {
      action: "commit",
      vendor: current.vendor,
      memories: current.counts.memories,
    })
    try {
      const result = await commitPassportImport(current.id, {})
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

  const handleCommit = () => {
    const current = job()
    if (!current) return
    const total = current.counts.memories
    showConfirmationDialog({
      title: "Import into your memory graph?",
      content: `Ditto will write ${total} memories from this ${current.vendor} export into your live memory graph. Duplicate memories from a previous import of the same export are skipped automatically. This action cannot be undone — your graph keeps a permanent copy.`,
      confirmLabel: `Import ${total} memories`,
      cancelLabel: "Cancel",
      onConfirm: () => {
        void runCommit(current)
      },
    })
  }

  const handleReset = () => {
    setJob(null)
    setSelectedFile(null)
    setErrorMessage(null)
    setPasteJSON("")
    setSelectedVendor("chatgpt")
  }

  const currentVendorDetails = createMemo(
    () => VENDOR_DETAILS[selectedVendor()]
  )

  return (
    <div class="space-y-4 p-4 sm:p-6">
      <header class="flex items-start gap-3">
        <div class="rounded-lg bg-primary/10 p-2 text-primary">
          <Luggage class="h-5 w-5" aria-hidden="true" />
        </div>
        <div class="space-y-1">
          <h2 class="text-lg font-semibold tracking-tight">Memory Passport</h2>
          <p class="text-sm text-muted-foreground">
            Bring your AI memory into Ditto. Drop a ChatGPT export, an Obsidian
            vault folder, a Joplin export, or any folder of notes, and Ditto
            will index everything — searchable, in your graph, available to
            every agent over MCP.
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
                aria-label="Passport source vendor"
                class="h-9 rounded-md border bg-background px-2 text-sm text-foreground disabled:opacity-50"
              >
                <Show
                  when={!vendorsResource.loading}
                  fallback={<option>Loading…</option>}
                >
                  <For each={vendorOptions()}>
                    {(v) => (
                      <option value={v.id} disabled={!isVendorEnabled(v.id)}>
                        {v.label}
                        {!isVendorEnabled(v.id) ? " (coming soon)" : ""}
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
                  <div class="space-y-2 rounded-md border bg-muted/40 p-3">
                    <div class="flex items-center justify-between gap-2">
                      <p class="text-xs font-medium text-foreground">
                        Don't have an export yet? Send this prompt to your other
                        AI, then paste its reply below.
                      </p>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        class="shrink-0 gap-1.5"
                        onClick={copyExportPrompt}
                        aria-label="Copy export prompt"
                      >
                        <Show
                          when={promptCopied()}
                          fallback={
                            <>
                              <Copy class="size-3.5" />
                              Copy prompt
                            </>
                          }
                        >
                          <Check class="size-3.5" />
                          Copied
                        </Show>
                      </Button>
                    </div>
                    <pre class="max-h-40 overflow-auto whitespace-pre-wrap rounded bg-background px-3 py-2 text-xs text-muted-foreground">
                      {PASTE_EXPORT_PROMPT}
                    </pre>
                  </div>
                  <label
                    for="passport-paste-json"
                    class="text-xs font-medium text-muted-foreground"
                  >
                    Paste JSON
                  </label>
                  <textarea
                    id="passport-paste-json"
                    class="min-h-32 w-full rounded-md border bg-background px-3 py-2 text-sm"
                    placeholder='{"vendor":"paste","memories":[{"prompt":"...","response":"..."}]}'
                    value={pasteJSON()}
                    onInput={(e) => setPasteJSON(e.currentTarget.value)}
                    disabled={uploading()}
                  />
                </div>
              }
            >
              <FileDropzone
                file={selectedFile()}
                accept={currentVendorDetails().accept}
                disabled={uploading() || !isVendorEnabled(selectedVendor())}
                allowFolder={currentVendorDetails().supportsFolder}
                zipName={`${selectedVendor()}-folder.zip`}
                onSelect={handleFileSelect}
              />
            </Show>
            <Show when={!isVendorEnabled(selectedVendor())}>
              <p
                class="rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs text-amber-700 dark:text-amber-300"
                role="status"
              >
                The {selectedVendor()} adapter is still in QA — pick ChatGPT,
                Ditto, or Paste for now.
              </p>
            </Show>
            <Show when={errorMessage()}>
              <p
                class="flex items-center gap-2 text-sm text-destructive"
                role="alert"
              >
                <AlertTriangle class="h-4 w-4" aria-hidden="true" />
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
                  !isVendorEnabled(selectedVendor()) ||
                  (selectedVendor() === "paste"
                    ? !pasteJSON().trim()
                    : !selectedFile())
                }
              >
                <Show
                  when={uploading()}
                  fallback={
                    <span class="inline-flex items-center gap-2">
                      <UploadCloud class="h-4 w-4" aria-hidden="true" />
                      Upload &amp; preview
                    </span>
                  }
                >
                  <Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" />
                  Uploading…
                </Show>
              </Button>
            </div>
          </Show>

          <Show when={job()}>
            {(currentJob) => (
              <JobPanel
                job={currentJob()}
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
            ) so you can audit exactly what landed. Re-importing the same export
            is safe: each memory carries a stable vendor id and duplicates are
            skipped, not duplicated.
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
  const [exportStatus, setExportStatus] = createSignal("")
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
    const fail = (msg: string) => {
      setExportError(msg)
      toast.error("Export failed: " + msg)
    }
    try {
      // The backend runs the build + sign + upload as an observable job. Start
      // it, poll its state, then download the finished artifact.
      setExportStatus("Starting export…")
      const started = await startPassportExport()
      if (started.err) return fail(started.err.message)

      setExportStatus("Building your signed passport…")
      const polled = await pollPassportJob(started.ok.id)
      if (polled.err) return fail(polled.err.message)
      if (polled.ok.status !== "done") {
        return fail(polled.ok.error || "Export failed.")
      }

      setExportStatus("Downloading…")
      const dl = await downloadPassportExport(started.ok.id)
      if (dl.err) return fail(dl.err.message)

      track("passport", {
        action: "export_downloaded",
        memories: est?.memories ?? 0,
        size_bytes: polled.ok.output_bytes || est?.approx_bytes || 0,
      })
      toast.success("Passport downloaded.")
    } finally {
      setExporting(false)
      setExportStatus("")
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
            disabled={!estimate() || exporting()}
            onClick={handleExport}
          >
            <Show
              when={exporting()}
              fallback={
                <span class="inline-flex items-center gap-2">
                  <Download class="h-4 w-4" aria-hidden="true" />
                  Download passport.zip
                </span>
              }
            >
              <Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" />
              {exportStatus() || "Preparing download…"}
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
          <ExternalLink class="h-3.5 w-3.5" aria-hidden="true" />
        </a>
      </CardContent>
    </Card>
  )
}

function FileDropzone(props: {
  file: File | null
  accept: string
  disabled: boolean
  /** When true, a folder (e.g. an Obsidian vault) can be picked or dropped; it
   * is zipped client-side before upload. */
  allowFolder?: boolean
  /** Name for the client-side zip produced from a picked folder. */
  zipName?: string
  onSelect: (file: File | null) => void
}) {
  const [inputRef, setInputRef] = createSignal<HTMLInputElement | undefined>()
  const [folderRef, setFolderRef] = createSignal<HTMLInputElement | undefined>()
  const [dragOver, setDragOver] = createSignal(false)
  const [zipping, setZipping] = createSignal(false)
  const [zipProgress, setZipProgress] = createSignal<ZipProgress | null>(null)

  const busy = () => props.disabled || zipping()

  const openPicker = () => {
    if (busy()) return
    inputRef()?.click()
  }
  const openFolderPicker = () => {
    if (busy()) return
    folderRef()?.click()
  }

  const relPath = (f: File) =>
    (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name

  const zipFolder = async (files: File[]) => {
    const notes = filterNoteFiles(files)
    if (notes.length === 0) {
      toast.error("No .md or .txt notes found in that folder.")
      return
    }
    // Guard before zipFilesToFile reads every note into memory: a vault whose
    // raw notes already exceed the upload cap can only OOM the tab and then 413.
    const totalBytes = notes.reduce((sum, f) => sum + f.size, 0)
    if (totalBytes > MAX_UPLOAD_BYTES) {
      toast.error(
        `That folder is ${formatBytes(totalBytes)} of notes — the limit is ${formatBytes(MAX_UPLOAD_BYTES)}. Import a subset of the vault.`
      )
      return
    }
    setZipping(true)
    setZipProgress({ filesRead: 0, totalFiles: notes.length })
    try {
      const zipped = await zipFilesToFile(
        notes,
        props.zipName ?? "notes.zip",
        (p) => setZipProgress(p)
      )
      props.onSelect(zipped)
    } catch (err) {
      toast.error(
        "Could not zip that folder: " +
          (err instanceof Error ? err.message : "unknown error")
      )
    } finally {
      setZipping(false)
      setZipProgress(null)
    }
  }

  const handleDrop = (e: DragEvent) => {
    e.preventDefault()
    setDragOver(false)
    if (busy()) return
    const dt = e.dataTransfer
    if (!dt) return
    if (props.allowFolder) {
      // filesFromDataTransfer reads the directory entries synchronously before
      // the event's DataTransfer is invalidated.
      void filesFromDataTransfer(dt).then((files) => {
        if (files.length === 0) return
        const isFolder = files.some((f) => relPath(f).includes("/"))
        if (files.length === 1 && !isFolder) {
          const single = files[0]
          if (!fileMatchesAccept(single, props.accept)) {
            toast.error(
              `That file isn't a supported type. Drop a folder of notes or a ${props.accept} file.`
            )
            return
          }
          props.onSelect(single) // a single accepted archive — upload as-is
        } else {
          void zipFolder(files)
        }
      })
      return
    }
    const file = dt.files?.[0]
    if (file) props.onSelect(file)
  }

  return (
    <div
      role="region"
      aria-label="Passport file dropzone"
      class={cn(
        "flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-6 text-center transition-colors",
        dragOver()
          ? "border-primary bg-primary/5"
          : "border-border bg-muted/20",
        busy() && "opacity-50"
      )}
      onDragOver={(e) => {
        e.preventDefault()
        if (!busy()) setDragOver(true)
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={handleDrop}
    >
      <Switch>
        <Match when={zipping()}>
          <Loader2
            class="h-8 w-8 animate-spin text-primary"
            aria-hidden="true"
          />
          <p class="text-sm font-medium" role="status">
            Zipping {zipProgress()?.filesRead ?? 0} of{" "}
            {zipProgress()?.totalFiles ?? 0} notes…
          </p>
        </Match>
        <Match when={props.file}>
          {(file) => (
            <>
              <UploadCloud
                class="h-8 w-8 text-muted-foreground"
                aria-hidden="true"
              />
              <p class="text-sm font-medium">{file().name}</p>
              <p class="text-xs text-muted-foreground">
                {formatBytes(file().size)}
              </p>
            </>
          )}
        </Match>
        <Match when={!props.file}>
          <UploadCloud
            class="h-8 w-8 text-muted-foreground"
            aria-hidden="true"
          />
          <p class="text-sm font-medium">
            <Show
              when={props.allowFolder}
              fallback={
                <>
                  Drop your export file here, or{" "}
                  <button
                    type="button"
                    class="text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 rounded-sm"
                    disabled={busy()}
                    onClick={openPicker}
                  >
                    choose a file
                  </button>
                </>
              }
            >
              Drop your folder or export here, or{" "}
              <button
                type="button"
                class="text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 rounded-sm"
                disabled={busy()}
                onClick={openFolderPicker}
              >
                choose a folder
              </button>{" "}
              or{" "}
              <button
                type="button"
                class="text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 rounded-sm"
                disabled={busy()}
                onClick={openPicker}
              >
                a .zip
              </button>
            </Show>
          </p>
          <p class="text-xs text-muted-foreground">
            Files stay on Ditto's servers only during the import.
          </p>
        </Match>
      </Switch>
      <input
        ref={setInputRef}
        type="file"
        accept={props.accept}
        class="hidden"
        disabled={busy()}
        aria-hidden="true"
        tabindex="-1"
        onChange={(e) => {
          const file = e.currentTarget.files?.[0] ?? null
          props.onSelect(file)
        }}
      />
      <Show when={props.allowFolder}>
        <input
          ref={(el) => {
            setFolderRef(el)
            // webkitdirectory isn't a typed prop; set it on the element so the
            // picker selects a whole folder.
            ;(
              el as HTMLInputElement & { webkitdirectory: boolean }
            ).webkitdirectory = true
          }}
          type="file"
          multiple
          class="hidden"
          disabled={busy()}
          aria-hidden="true"
          tabindex="-1"
          onChange={(e) => {
            const files = Array.from(e.currentTarget.files ?? [])
            e.currentTarget.value = "" // allow re-picking the same folder
            if (files.length > 0) void zipFolder(files)
          }}
        />
      </Show>
    </div>
  )
}

function JobPanel(props: {
  job: PassportJob
  onCommit: () => void
  onReset: () => void
  committing: boolean
}) {
  return (
    <div class="space-y-4">
      <Switch>
        <Match when={props.job.status === "parsing"}>
          <div class="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" />
            Parsing your export…
          </div>
          <Skeleton class="h-24 w-full" />
        </Match>

        <Match when={props.job.status === "preview_ready"}>
          <PreviewSummary job={props.job} />
          <SessionSampleList samples={props.job.sample} />
          <div class="flex flex-col gap-2 border-t pt-3 text-sm sm:flex-row sm:items-center sm:justify-between">
            <span class="text-xs text-muted-foreground">
              The full import covers {props.job.counts.memories} memories across{" "}
              {props.job.counts.sessions} sessions. Sample shows{" "}
              {props.job.sample.length} for context.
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
                      <UploadCloud class="h-4 w-4" aria-hidden="true" />
                      Import {props.job.counts.memories} memories
                    </span>
                  }
                >
                  <Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" />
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
          <div
            class="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
            role="alert"
          >
            <div class="flex items-center gap-2 font-medium">
              <AlertTriangle class="h-4 w-4" aria-hidden="true" />
              Import failed
            </div>
            <p class="mt-1 text-sm">{props.job.error || "Unknown error"}</p>
            <Button
              variant="outline"
              size="sm"
              class="mt-3"
              onClick={props.onReset}
            >
              <RefreshCw class="mr-2 h-4 w-4" aria-hidden="true" />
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
  const processed = () =>
    props.job.imported + props.job.errors + props.job.skipped
  const pct = () => Math.min(100, Math.round((processed() / total()) * 100))
  return (
    <div class="space-y-2">
      <div class="flex items-center justify-between text-sm">
        <span class="inline-flex items-center gap-2 text-muted-foreground">
          <Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" />
          Importing into your memory graph…
        </span>
        <span class="font-mono text-xs" aria-live="polite">
          {pct()}%
        </span>
      </div>
      <div
        class="h-2 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct()}
      >
        <div
          class="h-full bg-primary transition-[width] duration-300"
          style={{ width: `${pct()}%` }}
        />
      </div>
      <p class="text-xs text-muted-foreground">
        {props.job.imported} imported · {props.job.skipped} already present ·{" "}
        {props.job.errors} errors · started{" "}
        {formatRelative(props.job.created_at)}
      </p>
    </div>
  )
}

function DoneSummary(props: { job: PassportJob; onReset: () => void }) {
  return (
    <div class="space-y-4">
      <div class="flex items-center gap-2 text-sm text-emerald-600 dark:text-emerald-400">
        <CheckCircle2 class="h-5 w-5" aria-hidden="true" />
        Imported {props.job.imported} memories from {props.job.vendor}.
      </div>
      <Show when={props.job.skipped > 0}>
        <p class="text-xs text-muted-foreground">
          {props.job.skipped}{" "}
          {props.job.skipped === 1 ? "memory was" : "memories were"} already in
          your graph from a previous import and skipped automatically.
        </p>
      </Show>
      <Show when={props.job.errors > 0}>
        <p class="text-xs text-amber-600 dark:text-amber-400">
          {props.job.errors} records were skipped due to errors (most likely
          empty turns or unsupported content types).
        </p>
      </Show>

      <ImportInsightPanel />

      <Button variant="outline" size="sm" onClick={props.onReset}>
        <RefreshCw class="mr-2 h-4 w-4" aria-hidden="true" />
        Import another passport
      </Button>
    </div>
  )
}

/**
 * Shows the synthesized insight digest for a just-finished import. The report is
 * produced asynchronously by the import worker once subjects + the insight graph
 * are built, so we poll for it; a "Generate now" fallback covers deployments
 * where auto-generation didn't run (e.g. local/in-process commits).
 */
function ImportInsightPanel() {
  const insight = useInsightReport({ poll: true })
  return (
    <div class="rounded-lg border border-border bg-muted/10 p-3">
      <Show
        when={insight.report()}
        fallback={
          <div class="space-y-2">
            <div class="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" />
              Analyzing your memories to build an insight report…
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void insight.generate()}
              disabled={insight.generating()}
            >
              <Show
                when={insight.generating()}
                fallback={
                  <>
                    <Sparkles class="mr-2 h-4 w-4" aria-hidden="true" />
                    Generate now
                  </>
                }
              >
                <Loader2 class="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                Generating…
              </Show>
            </Button>
          </div>
        }
      >
        {(report) => (
          <div class="space-y-3">
            <InsightReport
              report={report()}
              compact
              onOpenSubject={(id, name) => requestSubjectView({ id, name })}
            />
            <Button size="sm" onClick={requestMemories}>
              <Sparkles class="mr-2 h-4 w-4" aria-hidden="true" />
              Open Insights
            </Button>
          </div>
        )}
      </Show>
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

/**
 * Read-only preview of the first few sessions in the import. We deliberately
 * dropped the per-session opt-out checkboxes (Phase 1 limitation): the
 * server-side sample is capped at 5 sessions and includeSessions is a
 * strict allowlist, so any "deselect this session" toggle either omitted
 * silently or imported everything depending on whether the user touched
 * any checkbox. Phase 2 will reintroduce session filtering once the
 * backend exposes either a full session list or `excludeSessions` semantics.
 */
function SessionSampleList(props: { samples: PassportSample[] }) {
  return (
    <div class="space-y-2">
      <p class="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        Preview ({props.samples.length}{" "}
        {props.samples.length === 1 ? "session" : "sessions"})
      </p>
      <For each={props.samples}>
        {(sample) => (
          <div
            class={cn(
              "flex items-start gap-3 rounded-md border bg-card px-3 py-2 text-sm"
            )}
          >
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
          </div>
        )}
      </For>
    </div>
  )
}
