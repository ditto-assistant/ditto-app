import { hasConversationArchive } from "@/lib/chatHistoryIntent"
import {
  ChatGPTScope,
  useChatGPTScope,
} from "@/components/chat-message/ChatGPTScope"
import { extractPastedJSON } from "@/lib/extractPastedJSON"
import { toUserFacingError } from "@/lib/errors"
import {
  holdFocusWhileDropped,
  moveFocusFromPressed,
} from "@/lib/restoreFocusIfDropped"
import { isTerminalPollError } from "@/types/errors"
import { useAuth } from "@/hooks/useAuth"
import { useQuery } from "@tanstack/solid-query"
import { queryData } from "@/lib/queryData"
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  ExternalLink,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  UploadCloud,
} from "@/components/shell/AppIcons"
import {
  createEffect,
  createMemo,
  createSignal,
  deep,
  For,
  lazy,
  Loading,
  Match,
  onCleanup,
  Show,
  Switch,
} from "solid-js"
import { useSearchParams } from "@solidjs/router"
import { toast } from "@/lib/toast"
import { createStore, reconcile } from "solid-js"
import {
  commitPassportImport,
  getPassportJob,
  listPassportVendors,
  MAX_PASSPORT_UPLOAD_BYTES,
  PassportJob,
  PassportSample,
  PassportVendor,
  PassportVendorID,
  PassportVendorIDSchema,
  unlockPassport,
  uploadPassportImport,
} from "@/api/passport"
import { Button } from "@/components/ui/button"
import {
  SettingsGroup,
  SettingsIntro,
  SettingsPage,
  SettingsRow,
} from "@/components/shell/SettingsPrimitives"
import { Skeleton } from "@/components/ui/skeleton"
import GraphSwitcher from "@/components/GraphSwitcher"
import InsightReport from "@/components/InsightReport"
import { useInsightReport } from "@/hooks/useInsightReport"
import { useFeature } from "@/hooks/useFeatures"
import { FLAG_LOCAL_COMPUTERS } from "@/api/features"
import { requestMemories, requestSubjectView } from "@/hooks/useHomeScreen"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import {
  type ActiveGraphTarget,
  activeGraphTargetMatches,
  useActiveGraphState,
} from "@/hooks/useActiveGraph"
import { msg, T, useT, Var } from "@/i18n"
import { track } from "@/lib/analytics"
import { analyticsSizeBucket } from "@/lib/analyticsLabels"
import { notify } from "@/lib/notify"
import { cn } from "@/lib/utils"
import {
  filesFromDataTransfer,
  filterNoteFiles,
  zipFilesToFile,
  type ZipProgress,
} from "@/lib/zipFolder"
import {
  isVendorEnabled,
  orderVendors,
  VENDOR_DETAILS,
} from "./passport/vendorDetails"
import { fileMatchesAccept } from "./passport/accept"
import { formatBytes, formatRelative } from "./passport/formatters"
import { importJobErrorMessage } from "./passport/jobError"

const POLL_INTERVAL_MS = 1200
const DesktopLegacyImport = lazy(
  () => import("@/components/desktop/DesktopLegacyImport")
)
const DesktopBrowserImport = lazy(
  () => import("@/components/desktop/DesktopBrowserImport")
)

function isJSON(text: string): boolean {
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}

const IMPORT_DOCS_URL = "https://heyditto.ai/docs/importing-your-memory"

// Pre-made prompt users can send to any other LLM to have it export its
// memory of them in the exact JSON shape the "paste" vendor expects, so they
// don't have to write one from scratch.
const PASTE_EXPORT_PROMPT = `Export everything you know and remember about me as JSON so I can import it into another AI assistant.

Output ONLY a single JSON object, with no explanation before or after it. Use exactly this shape:

{"vendor":"paste","memories":[{"prompt":"the topic or what I asked","response":"what you know or how you answered","timestamp":"ISO 8601 date if you know it, otherwise omit this field"}]}

Rules:
- Include facts about me, my preferences, ongoing projects, people and places I mention, and any durable context you've gathered across our conversations. One entry per distinct memory.
- Only include things you actually know. Do not invent or guess. If you have no saved memory of me, return {"vendor":"paste","memories":[]}.
- The JSON must be valid: double quotes only, escape any quotes or newlines inside values, and no trailing commas.
- If your interface forces some formatting, put the JSON in a single \`\`\`json code block and nothing else.`

export default function ImportTabContent() {
  const t = useT()
  const { user: passportUser } = useAuth()
  const [passportCredential, setPassportCredential] = createSignal("")
  const { showConfirmationDialog } = useConfirmationDialog()
  // The v5 passport backend resolves ?kg as a FULL kg_id, not the short alias.
  // ActiveGraphState keeps main distinct from a loading or invalid non-main
  // alias, so neither upload nor commit can collapse an unknown target to main.
  const activeGraph = useActiveGraphState()
  const importBlockedReason = createMemo(() => {
    const graph = activeGraph()
    if (graph.status === "loading") {
      return t(
        msg(
          "Loading workspace details. Import stays disabled until the destination is confirmed."
        )
      )
    }
    if (graph.status === "missing") {
      return t(
        msg(
          "This workspace is unavailable or you no longer have access. Choose another workspace before importing."
        )
      )
    }
    if (!graph.canWrite) {
      return t(
        msg(
          "You have read-only access to {{label}}. Choose a writable workspace before importing."
        ),
        { label: graph.label }
      )
    }
    return null
  })
  const vendorsQuery = useQuery(() => ({
    queryKey: ["passportVendors"],
    queryFn: async (): Promise<{
      vendors: PassportVendor[]
      error: string | null
    }> => {
      const result = await listPassportVendors()
      if (result.err) {
        return {
          vendors: [],
          error: toUserFacingError(result.err, t).message,
        }
      }
      return {
        vendors: result.ok,
        error: null,
      }
    },
  }))
  const vendorsResource = () => queryData(vendorsQuery)
  const refetchVendors = () => vendorsQuery.refetch()

  // Import source (the vendor) is kept in the URL as `?source=` so it survives a
  // tab refresh — a user who picked "ChatGPT" and reloaded shouldn't be bounced
  // back to "paste". The param is the single source of truth; reading falls back
  // to "paste" when absent.
  const [params, setParams] = useSearchParams()
  // safeParse so a garbage/stale ?source= (deep link, manual edit) can't yield a
  // vendor id that isn't in VENDOR_DETAILS — which would crash on .hint/.instructions.
  const selectedVendor = (): PassportVendorID => {
    const parsed = PassportVendorIDSchema.safeParse(params.source)
    return parsed.success
      ? parsed.data === "claude_code"
        ? "claude"
        : parsed.data
      : "paste"
  }
  const setSelectedVendor = (id: PassportVendorID): void =>
    setParams({ source: id === "paste" ? undefined : id }, { replace: true })
  const [selectedFile, setSelectedFile] = createSignal<File | null>(null)
  const local = useChatGPTScope()
  const [uploading, setUploading] = createSignal(false)
  const [committing, setCommitting] = createSignal(false)
  const [job, setJob] = createSignal<PassportJob | null>(null)
  const [jobTarget, setJobTarget] = createSignal<ActiveGraphTarget | null>(null)
  const [errorMessage, setErrorMessage] = createSignal<string | null>(null)
  const [pasteJSON, setPasteJSON] = createSignal("")
  const [pasteInvalid, setPasteInvalid] = createSignal(false)
  const [promptCopied, setPromptCopied] = createSignal(false)
  let promptCopiedTimeout: ReturnType<typeof setTimeout> | undefined

  const copyExportPrompt = async () => {
    try {
      await navigator.clipboard.writeText(PASTE_EXPORT_PROMPT)
      setPromptCopied(true)
      clearTimeout(promptCopiedTimeout)
      promptCopiedTimeout = setTimeout(() => setPromptCopied(false), 2000)
    } catch {
      toast.error(
        t(msg("Couldn't copy the prompt — copy it manually instead."))
      )
    }
  }
  onCleanup(() => clearTimeout(promptCopiedTimeout))

  /** The server's job, with its error rewritten for the person. */
  const showJob = (next: PassportJob) =>
    setJob(
      next.status === "error"
        ? {
            ...next,
            error: importJobErrorMessage(next.error, next.vendor, t),
          }
        : next
    )

  // The form, the job panel and the panel's own steps replace each other, so
  // the pressed button goes away each time. Keep focus on what took its place.
  let sourceSelect: HTMLSelectElement | undefined
  let pasteField: HTMLTextAreaElement | undefined
  let jobPanel: HTMLDivElement | undefined
  let retryButton: HTMLButtonElement | undefined
  let releaseFocus: (() => void) | undefined
  onCleanup(() => releaseFocus?.())
  const jobStatus = createMemo(() => job()?.status ?? null)
  createEffect(jobStatus, (status) => {
    if (!status) return
    releaseFocus?.()
    releaseFocus = holdFocusWhileDropped(
      () => (status === "error" ? retryButton : jobPanel),
      {
        // A failure moves on from the panel to its button.
        extraDropped: (active) => status === "error" && active === jobPanel,
      }
    )
  })
  const holdFocusOnForm = (event: MouseEvent) => {
    // Enter and Space fire a click with no pointer click count. A tap must not
    // focus the text field, or the on-screen keyboard opens.
    const isKeyboard = event.detail === 0
    releaseFocus?.()
    releaseFocus = holdFocusWhileDropped(() =>
      isKeyboard && selectedVendor() === "paste" ? pasteField : sourceSelect
    )
  }

  // Track in-flight poll requests so we don't pile up requests when the
  // server is slow — the previous setInterval implementation could stack
  // 3+ concurrent /jobs/:id reads if the backend ever took >1.2s.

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

  // Passport jobs can finish after a long parse or commit. Keep the milestones
  // in the notification drawer so the result is still available if the user
  // has moved to another surface by the time polling sees it.
  let previewNotifiedJobId: string | null = null
  let completionNotifiedJobId: string | null = null
  createEffect(job, (current) => {
    if (!current) return

    if (
      current.status === "preview_ready" &&
      previewNotifiedJobId !== current.id
    ) {
      previewNotifiedJobId = current.id
      notify({
        id: `passport-preview-${current.id}`,
        kind: "system",
        surface: "notification",
        title: t(msg("Import preview ready")),
        body: t(msg("Your {{vendor}} export is ready to review."), {
          vendor: current.vendor,
        }),
      })
    }

    if (current.status === "done" && completionNotifiedJobId !== current.id) {
      completionNotifiedJobId = current.id
      notify({
        id: `passport-import-${current.id}`,
        kind: "system",
        surface: "notification",
        title: t(msg("Memory import finished")),
        body: current.skipped
          ? t(msg("Imported {{n}} memories ({{skipped}} already present)."), {
              n: current.imported,
              skipped: current.skipped,
            })
          : t(msg("Imported {{n}} memories."), { n: current.imported }),
      })
    }
  })

  /**
   * Polling effect — drives both preview (parsing → preview_ready) and commit
   * (committing → done) lifecycles. The interval starts when a non-terminal job
   * appears and clears when it terminates or is cleared. Polling errors are
   * surfaced as a toast so a flaky connection doesn't leave the UI silently
   * stuck on "Parsing…".
   */
  createEffect(activePollId, (id) => {
    if (!id) return
    let cancelled = false
    let pollInFlight = false
    let consecutiveFailures = 0
    const pollOnce = async () => {
      if (cancelled || pollInFlight) return
      if (
        typeof document !== "undefined" &&
        document.visibilityState === "hidden"
      )
        return
      pollInFlight = true
      try {
        const result = await getPassportJob(id)
        if (cancelled) return
        if (result.err) {
          if (isTerminalPollError(result.err)) {
            cancelled = true
            window.clearInterval(handle)
            const message = toUserFacingError(result.err, t).message
            toast.error(message)
            setJob((current) =>
              current && current.id === id
                ? {
                    ...current,
                    status: "error",
                    error: message,
                  }
                : current
            )
            return
          }
          consecutiveFailures++
          if (consecutiveFailures === 3) {
            // Surface only once per streak so we don't spam.
            toast.error(
              t(msg("Lost connection to passport job — still trying.")) +
                " " +
                result.err.message
            )
          }
          return
        }
        consecutiveFailures = 0
        if (!cancelled && activePollId() === id) showJob(result.ok)
      } finally {
        pollInFlight = false
      }
    }
    const handle = window.setInterval(() => void pollOnce(), POLL_INTERVAL_MS)
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void pollOnce()
    }
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibilityChange)
    }
    return () => {
      cancelled = true
      window.clearInterval(handle)
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibilityChange)
      }
    }
  })

  const vendorOptions = createMemo<PassportVendor[]>(() => {
    const fromServer = vendorsResource()?.vendors
    // Default selection is "paste", so the pre-load fallback must include it —
    // otherwise the <select> shows a value with no matching <option>.
    const base =
      fromServer && fromServer.length > 0
        ? fromServer
        : [
            { id: "paste" as const, label: t(msg("Paste into any LLM")) },
            { id: "chatgpt" as const, label: t(msg("ChatGPT export (.zip)")) },
          ]
    return orderVendors(base)
  })
  const vendorLoadError = (): string | null => vendorsResource()?.error ?? null

  const handleFileSelect = (file: File | null) => {
    if (!file) {
      setSelectedFile(null)
      return
    }
    setSelectedFile(file)
    setErrorMessage(null)
  }

  let disposed = false
  onCleanup(() => {
    disposed = true
  })
  const handleUpload = async (event: MouseEvent) => {
    if (uploading()) return
    const actorUID = passportUser()?.uid
    const graph = activeGraph()
    if (!graph.ready || !graph.canWrite) {
      toast.error(
        importBlockedReason() ?? t(msg("Choose a writable workspace first."))
      )
      return
    }
    const vendor = selectedVendor()
    if (!isVendorEnabled(vendor)) {
      toast.error(
        t(
          msg(
            "{{vendor}} import is not available yet. Check back soon — the adapter is in QA."
          ),
          { vendor }
        )
      )
      return
    }
    let file = selectedFile()
    if (vendor === "paste") {
      const text = extractPastedJSON(pasteJSON())
      if (!text) return
      if (!isJSON(text)) {
        setPasteInvalid(true)
        moveFocusFromPressed(event, { field: pasteField })
        return
      }
      file = new File([text], "paste.json", { type: "application/json" })
    }
    if (!file) return
    if (file.size > MAX_PASSPORT_UPLOAD_BYTES) {
      toast.error(
        t(
          msg(
            "That file is {{size}} — the limit is {{limit}}. Split the export and try again."
          ),
          {
            size: formatBytes(file.size),
            limit: formatBytes(MAX_PASSPORT_UPLOAD_BYTES),
          }
        )
      )
      return
    }
    setUploading(true)
    setErrorMessage(null)
    try {
      const target = {
        alias: graph.alias,
        kgID: graph.kgID,
        companyID: graph.companyID,
        companySlug: graph.companySlug,
        companyName: graph.companyName,
        label:
          graph.status === "main" ? t(msg("your personal Space")) : graph.label,
      }
      if (vendor === "ditto" && passportCredential()) {
        const credential = passportCredential()
        setPassportCredential("")
        const unlocked = await unlockPassport(file, credential)
        if (unlocked.err) {
          setErrorMessage(toUserFacingError(unlocked.err, t).message)
          return
        }
        file = unlocked.ok
        if (
          passportUser()?.uid !== actorUID ||
          !activeGraphTargetMatches(target, activeGraph())
        ) {
          setErrorMessage(
            t(
              msg(
                "Your account or workspace changed. Choose the passport again to restore it."
              )
            )
          )
          return
        }
      }
      const stillCurrent = () =>
        !disposed &&
        passportUser()?.uid === actorUID &&
        selectedVendor() === vendor &&
        activeGraphTargetMatches(target, activeGraph())
      const needsReview =
        vendor === "chatgpt" || (await hasConversationArchive(file))
      if (!stillCurrent()) return
      if (needsReview) {
        const subset = await local.choose(file, vendor).catch(() => {
          if (!stillCurrent()) return
          setErrorMessage(
            t(
              msg(
                "Can’t preview this ZIP. Check the source and choose an export with up to 64 MiB of uncompressed conversations."
              )
            )
          )
        })
        if (!subset || !stillCurrent()) return
        file = subset
      }
      track("passport", {
        action: "import_started",
        vendor,
        size_bucket: analyticsSizeBucket(file.size),
      })
      const result = await uploadPassportImport(vendor, file, target.kgID)
      if (result.err || !result.ok) {
        const errText = toUserFacingError(result.err, t).message
        setErrorMessage(errText)
        toast.error(t(msg("Upload failed: {{error}}"), { error: errText }))
        return
      }
      setJobTarget(target)
      showJob(result.ok)
      // The job panel shows parsing progress and its preview-ready transition
      // becomes a drawer notification from the polling effect above.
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
    const target = jobTarget()
    if (!target) {
      toast.error(
        t(msg("The import destination was lost. Start the preview again."))
      )
      return
    }
    if (!activeGraphTargetMatches(target, activeGraph())) {
      toast.error(
        t(
          msg(
            "This preview belongs to {{label}}. Switch back to that workspace before importing."
          ),
          { label: target.label }
        )
      )
      return
    }
    setCommitting(true)
    setErrorMessage(null)
    track("passport", {
      action: "commit",
      vendor: current.vendor,
      memories: current.counts.memories,
    })
    try {
      const result = await commitPassportImport(current.id, {}, target.kgID)
      if (result.err || !result.ok) {
        const errText = toUserFacingError(result.err, t).message
        setErrorMessage(errText)
        toast.error(t(msg("Import failed: {{error}}"), { error: errText }))
        return
      }
      showJob(result.ok)
    } finally {
      setCommitting(false)
    }
  }

  const handleCommit = () => {
    const current = job()
    const target = jobTarget()
    if (!current || !target) return
    const graph = activeGraph()
    if (!activeGraphTargetMatches(target, graph)) {
      toast.error(
        t(
          msg(
            "This preview belongs to {{label}}. Switch back to that workspace or cancel and preview again."
          ),
          { label: target.label }
        )
      )
      return
    }
    const total = current.counts.memories
    const graphName = target.label
    showConfirmationDialog({
      title: t(msg("Import into {{graph}}?"), { graph: graphName }),
      content: t(
        msg(
          "Ditto will write {{total}} memories from this {{vendor}} export into {{graph}}. Duplicate memories from a previous import of the same export are skipped automatically. This action cannot be undone — your workspace keeps a permanent copy."
        ),
        { total, vendor: current.vendor, graph: graphName }
      ),
      confirmLabel: t(msg("Import {{total}} memories"), { total }),
      cancelLabel: t(msg("Cancel")),
      onConfirm: () => {
        void runCommit(current)
      },
    })
  }

  /** Back to the form after a failure, with the source and input kept. */
  const handleRetry = (event: MouseEvent) => {
    holdFocusOnForm(event)
    setJob(null)
    setJobTarget(null)
    setErrorMessage(null)
  }

  const handleReset = (event: MouseEvent) => {
    holdFocusOnForm(event)
    setJob(null)
    setJobTarget(null)
    setSelectedFile(null)
    setErrorMessage(null)
    setPasteJSON("")
    setSelectedVendor("paste")
  }

  const credentialScope = createMemo(() =>
    JSON.stringify([
      selectedVendor(),
      activeGraph().alias,
      activeGraph().kgID,
      activeGraph().companyID,
      passportUser()?.uid,
    ])
  )
  createEffect(credentialScope, () => {
    local.cancel()
    setPassportCredential("")
  })
  createEffect(selectedFile, () => {
    setPassportCredential("")
  })

  const currentVendorDetails = createMemo(
    () => VENDOR_DETAILS[selectedVendor()]
  )
  const localComputersFlag = useFeature(FLAG_LOCAL_COMPUTERS)

  return (
    <SettingsPage class="settings-import-page">
      <Loading fallback={null}>
        <Show when={window.dittoDesktop?.legacyImport}>
          <DesktopLegacyImport />
        </Show>
        <Show
          when={
            localComputersFlag() &&
            window.dittoDesktop?.localBrowser?.discoverImportProfiles
          }
        >
          <DesktopBrowserImport />
        </Show>
      </Loading>
      <SettingsIntro
        title={<T>Import memory</T>}
        description={
          <>
            <T>Choose a source, then add its export or files.</T>{" "}
            <a
              href={IMPORT_DOCS_URL}
              target="_blank"
              rel="noopener noreferrer"
              class="inline-flex items-center gap-1 font-medium text-primary underline underline-offset-4 hover:text-primary/80"
            >
              <T>Import guide</T>
              <ExternalLink class="size-3.5" aria-hidden="true" />
            </a>
          </>
        }
      />

      <SettingsGroup
        title={<T>Import your memory</T>}
        bodyClass="min-w-0 max-w-full space-y-4 p-4"
      >
        <div class="flex flex-wrap items-center gap-2">
          <span class="text-xs text-muted-foreground" role="status">
            <T>Importing into</T>
          </span>
          <GraphSwitcher />
        </div>
        <Show when={importBlockedReason()}>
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
        <Show when={vendorLoadError()}>
          {(error) => (
            <div
              class="flex flex-col gap-3 rounded-md border border-destructive/35 bg-destructive/10 px-3 py-3 text-sm text-foreground sm:flex-row sm:items-center sm:justify-between"
              role="alert"
            >
              <span>
                <T>Import sources could not be loaded.</T> {error()}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                class="min-h-11 shrink-0"
                onClick={() => void refetchVendors()}
              >
                <RefreshCw class="size-4" aria-hidden="true" />
                <T>Try again</T>
              </Button>
            </div>
          )}
        </Show>
        <div class="grid min-w-0 max-w-full gap-3 sm:grid-cols-[minmax(220px,260px)_1fr]">
          <label class="flex min-w-0 max-w-full flex-col gap-1 text-xs font-medium text-muted-foreground">
            <T>Source</T>
            <select
              ref={(el) => {
                sourceSelect = el
              }}
              value={selectedVendor()}
              onChange={(e) =>
                setSelectedVendor(e.currentTarget.value as PassportVendorID)
              }
              disabled={
                vendorsQuery.isPending ||
                uploading() ||
                !!job() ||
                !!importBlockedReason()
              }
              aria-label={t(msg("Import source"))}
              class="h-11 w-full min-w-0 max-w-full rounded-md border bg-background px-3 text-sm text-foreground disabled:opacity-50"
            >
              <Show
                when={!vendorsQuery.isPending}
                fallback={<option>{t(msg("Loading…"))}</option>}
              >
                <For each={vendorOptions()}>
                  {(v) => (
                    <option value={v.id} disabled={!isVendorEnabled(v.id)}>
                      {v.label}
                      {!isVendorEnabled(v.id)
                        ? ` ${t(msg("(coming soon)"))}`
                        : ""}
                    </option>
                  )}
                </For>
              </Show>
            </select>
          </label>
          <div class="flex min-w-0 max-w-full flex-col gap-2 text-xs text-muted-foreground [overflow-wrap:anywhere]">
            <p class="text-foreground">{currentVendorDetails().hint}</p>
            <p>
              {currentVendorDetails().settingsInstructions ??
                currentVendorDetails().instructions}
            </p>
          </div>
        </div>

        <Show when={!job()}>
          <Show when={selectedVendor() === "ditto"}>
            <div class="space-y-2">
              <label for="passport-credential" class="text-sm font-medium">
                <T>Vault password or recovery code</T>
              </label>
              <input
                id="passport-credential"
                type="password"
                autocomplete="off"
                class="min-h-11 w-full rounded-md border bg-background px-3 py-2 text-sm"
                value={passportCredential()}
                onInput={(e) => setPassportCredential(e.currentTarget.value)}
                disabled={uploading()}
                aria-describedby="passport-credential-hint"
              />
              <p
                id="passport-credential-hint"
                class="text-xs text-muted-foreground"
              >
                <T>
                  For an encrypted passport, use the vault password or recovery
                  code from when it was downloaded. Leave blank for an
                  unencrypted passport.
                </T>
              </p>
            </div>
          </Show>

          <Show
            when={selectedVendor() !== "paste"}
            fallback={
              <div class="space-y-3">
                <label
                  for="passport-paste-json"
                  class="text-xs font-medium text-muted-foreground"
                >
                  <T>Paste JSON</T>
                </label>
                <textarea
                  ref={(el) => {
                    pasteField = el
                  }}
                  id="passport-paste-json"
                  aria-invalid={pasteInvalid() ? "true" : undefined}
                  aria-describedby={
                    pasteInvalid() ? "passport-paste-error" : undefined
                  }
                  class="min-h-32 w-full rounded-md border bg-background px-3 py-2 text-sm placeholder:text-muted-foreground placeholder:opacity-100"
                  placeholder='{"vendor":"paste","memories":[{"prompt":"...","response":"..."}]}'
                  value={pasteJSON()}
                  onInput={(e) => {
                    setPasteJSON(e.currentTarget.value)
                    setPasteInvalid(false)
                  }}
                  disabled={uploading() || !!importBlockedReason()}
                />
                <Show when={pasteInvalid()}>
                  <p
                    id="passport-paste-error"
                    class="flex items-center gap-2 text-sm text-destructive"
                    role="alert"
                  >
                    <AlertTriangle
                      class="h-4 w-4 shrink-0"
                      aria-hidden="true"
                    />
                    <T>
                      This isn’t valid JSON. Check for missing quotes, commas or
                      brackets, then try again.
                    </T>
                  </p>
                </Show>
                <details class="group rounded-md border bg-muted/20">
                  <summary class="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-3 py-2 text-sm marker:hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <span>
                      <T>Need an export prompt?</T>
                    </span>
                    <span
                      aria-hidden="true"
                      class="text-muted-foreground transition-transform group-open:rotate-180"
                    >
                      <ChevronDown class="size-4" />
                    </span>
                  </summary>
                  <div class="space-y-2 border-t p-3">
                    <div class="flex flex-wrap items-center justify-between gap-2">
                      <p class="text-xs text-muted-foreground">
                        <T>Ask your other AI to export your memory as JSON.</T>
                      </p>
                      <Button
                        type="button"
                        variant="outline"
                        class="min-h-11 gap-1.5"
                        onClick={copyExportPrompt}
                        aria-label={t(msg("Copy export prompt"))}
                      >
                        <Show
                          when={promptCopied()}
                          fallback={
                            <>
                              <Copy class="size-3.5" />
                              <T>Copy prompt</T>
                            </>
                          }
                        >
                          <Check class="size-3.5" />
                          <T>Copied</T>
                        </Show>
                      </Button>
                    </div>
                    <pre class="max-h-40 overflow-auto whitespace-pre-wrap rounded bg-background px-3 py-2 text-xs text-muted-foreground">
                      {PASTE_EXPORT_PROMPT}
                    </pre>
                  </div>
                </details>
              </div>
            }
          >
            <FileDropzone
              file={selectedFile()}
              accept={currentVendorDetails().accept}
              disabled={
                uploading() ||
                !!importBlockedReason() ||
                !isVendorEnabled(selectedVendor())
              }
              allowFolder={currentVendorDetails().supportsFolder}
              folderExtensions={currentVendorDetails().folderExtensions}
              zipName={`${selectedVendor()}-folder.zip`}
              onSelect={handleFileSelect}
            />
          </Show>
          <Show when={!isVendorEnabled(selectedVendor())}>
            <p
              class="rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs text-amber-700 dark:text-amber-300"
              role="status"
            >
              <T>
                The <Var>{selectedVendor()}</Var> adapter is still in QA. Pick
                ChatGPT, Ditto, or Paste for now.
              </T>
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
          <Show when={local.choice()}>
            {(choice) => <ChatGPTScope choice={choice()} />}
          </Show>
          <Show when={!local.choice()}>
            <div class="flex items-center justify-end gap-2">
              <Show when={selectedFile()}>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => handleFileSelect(null)}
                  disabled={uploading()}
                >
                  <T>Clear</T>
                </Button>
              </Show>
              <Button
                size="sm"
                onClick={handleUpload}
                disabled={
                  uploading() ||
                  !!importBlockedReason() ||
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
                      <Show
                        when={selectedVendor() === "chatgpt"}
                        fallback={<T>Upload &amp; preview</T>}
                      >
                        <T>Choose conversations</T>
                      </Show>
                    </span>
                  }
                >
                  <Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" />
                  <T>Preparing preview…</T>
                </Show>
              </Button>
            </div>
          </Show>
        </Show>

        <Show when={job()}>
          {(currentJob) => (
            <JobPanel
              job={currentJob()}
              onCommit={handleCommit}
              onReset={handleReset}
              onRetry={handleRetry}
              panelRef={(el) => {
                jobPanel = el
              }}
              retryRef={(el) => {
                retryButton = el
              }}
              committing={committing()}
              commitDisabled={
                !!importBlockedReason() ||
                !jobTarget() ||
                !activeGraphTargetMatches(jobTarget()!, activeGraph())
              }
              commitDisabledReason={
                jobTarget() &&
                !activeGraphTargetMatches(jobTarget()!, activeGraph())
                  ? t(
                      msg(
                        "This preview is locked to {{label}}. Switch back to continue."
                      ),
                      { label: jobTarget()?.label ?? "" }
                    )
                  : (importBlockedReason() ?? undefined)
              }
            />
          )}
        </Show>
      </SettingsGroup>

      <SettingsGroup title={<T>What gets imported?</T>}>
        <SettingsRow class="items-start">
          <div class="space-y-2 text-sm text-muted-foreground">
            <p>
              <T>
                Ditto pairs each user→assistant turn into a memory, runs it
                through the same embedding + KG sync as your live chats, and
                tags every imported row with its source (
              </T>{" "}
              <code class="rounded bg-muted px-1.5 py-0.5 text-xs">
                import:chatgpt:conversation
              </code>{" "}
              <T>or</T>{" "}
              <code class="rounded bg-muted px-1.5 py-0.5 text-xs">
                import:chatgpt:bio
              </code>
              <T>
                ) so you can audit exactly what landed. Re-importing the same
                export is safe: each memory carries a stable vendor id and
                duplicates are skipped, not duplicated.
              </T>
            </p>
            <p>
              <T>
                Imports run as a background job: keep using Ditto, and your
                workspace fills in. Subjects are regenerated automatically by
                the knowledge graph sync once memories are in.
              </T>
            </p>
          </div>
        </SettingsRow>
      </SettingsGroup>
    </SettingsPage>
  )
}

function FileDropzone(props: {
  file: File | null
  accept: string
  disabled: boolean
  /** When true, a folder (e.g. an Obsidian vault) can be picked or dropped; it
   * is zipped client-side before upload. */
  allowFolder?: boolean
  folderExtensions?: readonly string[]
  /** Name for the client-side zip produced from a picked folder. */
  zipName?: string
  onSelect: (file: File | null) => void
}) {
  const t = useT()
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
    const notes = filterNoteFiles(files, props.folderExtensions)
    if (notes.length === 0) {
      toast.error(t(msg("No supported import files found in that folder.")))
      return
    }
    // Guard before zipFilesToFile reads every note into memory: a vault whose
    // raw notes already exceed the upload cap can only OOM the tab and then 413.
    const totalBytes = notes.reduce((sum, f) => sum + f.size, 0)
    if (totalBytes > MAX_PASSPORT_UPLOAD_BYTES) {
      toast.error(
        t(
          msg(
            "That folder is {{size}} of notes — the limit is {{limit}}. Import a subset of the vault."
          ),
          {
            size: formatBytes(totalBytes),
            limit: formatBytes(MAX_PASSPORT_UPLOAD_BYTES),
          }
        )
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
        t(msg("Could not zip that folder: {{error}}"), {
          error: err instanceof Error ? err.message : t(msg("unknown error")),
        })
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
              t(
                msg(
                  "That file isn't a supported type. Drop a folder of notes or a {{accept}} file."
                ),
                { accept: props.accept }
              )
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
      aria-label={t(msg("Passport file dropzone"))}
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
            <T>
              Zipping <Var>{zipProgress()?.filesRead ?? 0}</Var> of{" "}
              <Var>{zipProgress()?.totalFiles ?? 0}</Var> notes…
            </T>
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
                  <T>Drop your export file here, or</T>{" "}
                  <button
                    type="button"
                    class="text-primary underline-offset-2 underline hover:decoration-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 rounded-sm"
                    disabled={busy()}
                    onClick={openPicker}
                  >
                    <T>choose a file</T>
                  </button>
                </>
              }
            >
              <T>Drop your folder or export here, or</T>{" "}
              <button
                type="button"
                class="text-primary underline-offset-2 underline hover:decoration-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 rounded-sm"
                disabled={busy()}
                onClick={openFolderPicker}
              >
                <T>choose a folder</T>
              </button>{" "}
              <T>or</T>{" "}
              <button
                type="button"
                class="text-primary underline-offset-2 underline hover:decoration-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 rounded-sm"
                disabled={busy()}
                onClick={openPicker}
              >
                <T>choose a file</T>
              </button>
            </Show>
          </p>
          <p class="text-xs text-muted-foreground">
            <T>
              Uploading for preview does not save memories. Importing is
              permanent.
            </T>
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
  onReset: (event: MouseEvent) => void
  onRetry: (event: MouseEvent) => void
  panelRef: (el: HTMLDivElement) => void
  retryRef: (el: HTMLButtonElement) => void
  committing: boolean
  commitDisabled: boolean
  commitDisabledReason?: string
}) {
  return (
    <div
      ref={props.panelRef}
      class="space-y-4 focus:outline-none"
      tabindex="-1"
    >
      <Switch>
        <Match when={props.job.status === "parsing"}>
          <div class="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" />
            <T>Parsing your export…</T>
          </div>
          <Skeleton class="h-24 w-full" />
        </Match>

        <Match when={props.job.status === "preview_ready"}>
          <PreviewSummary job={props.job} />
          <SecretFindingsNotice job={props.job} />
          <SessionSampleList samples={props.job.sample} />
          <Show when={props.commitDisabledReason}>
            {(reason) => (
              <p class="text-sm text-foreground" role="status">
                {reason()}
              </p>
            )}
          </Show>
          <div class="flex flex-col gap-2 border-t pt-3 text-sm sm:flex-row sm:items-center sm:justify-between">
            <span class="text-xs text-muted-foreground">
              <T>
                The full import covers <Var>{props.job.counts.memories}</Var>{" "}
                memories across <Var>{props.job.counts.sessions}</Var> sessions.
                Sample shows <Var>{props.job.sample.length}</Var> for context.
                Cancel closes this preview without importing. It does not delete
                the upload.
              </T>
            </span>
            <div class="flex gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={props.onReset}
                disabled={props.committing}
              >
                <T>Cancel</T>
              </Button>
              <Button
                size="sm"
                onClick={props.onCommit}
                disabled={props.committing || props.commitDisabled}
              >
                <Show
                  when={props.committing}
                  fallback={
                    <span class="inline-flex items-center gap-2">
                      <UploadCloud class="h-4 w-4" aria-hidden="true" />
                      <T>
                        Import <Var>{props.job.counts.memories}</Var> memories
                      </T>
                    </span>
                  }
                >
                  <Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" />
                  <T>Starting…</T>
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
              <T>Import failed</T>
            </div>
            <p class="mt-1 text-sm">
              {props.job.error || <T>Unknown error</T>}
            </p>
            <Button
              ref={props.retryRef}
              variant="outline"
              size="sm"
              class="mt-3"
              onClick={props.onRetry}
            >
              <RefreshCw class="mr-2 h-4 w-4" aria-hidden="true" />
              <T>Try again</T>
            </Button>
          </div>
        </Match>
      </Switch>
    </div>
  )
}

function PreviewSummary(props: { job: PassportJob }) {
  const t = useT()
  return (
    <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
      <Stat label={t(msg("Memories"))} value={props.job.counts.memories} />
      <Stat label={t(msg("Sessions"))} value={props.job.counts.sessions} />
      <Stat label={t(msg("Subjects"))} value={props.job.counts.subjects} />
      <Stat label={t(msg("Source"))} value={props.job.vendor} />
    </div>
  )
}

/**
 * Reports what the parse redacted.
 *
 * This matters most for agent session transcripts (Claude Code), which
 * routinely capture `.env` reads and printed tokens the user never intended to
 * store.
 *
 * The backend redacts during the parse, before the bundle is staged, so by the
 * time this renders the matched spans are already `[REDACTED:<rule>]` in both
 * the text and what gets embedded. So this is a NOTICE, not a decision point —
 * worded to say what happened rather than to ask a question the UI cannot act
 * on. It uses a neutral tone rather than a warning colour for the same reason:
 * the risky state has already been handled.
 *
 * The rules are heuristics and do overfire (a security writeup full of example
 * keys will match), which is why the copy names the escape hatch: the source
 * file is untouched, so scrub and re-import if a redaction was wrong.
 */
function SecretFindingsNotice(props: { job: PassportJob }) {
  const redacted = () => props.job.counts.flagged
  return (
    <Show when={redacted() > 0}>
      <div
        class="flex gap-3 rounded-md border bg-muted/50 p-3 text-sm"
        role="status"
      >
        <ShieldCheck
          class="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground"
          aria-hidden="true"
        />
        <div class="space-y-1">
          <p class="font-medium text-foreground">
            {redacted() === 1 ? (
              <T>Redacted possible secrets from 1 memory</T>
            ) : (
              <T>
                Redacted possible secrets from <Var>{redacted()}</Var> memories
              </T>
            )}
          </p>
          <p class="text-muted-foreground">
            <T>
              Ditto found text that looks like API keys, tokens, passwords, or
              private keys and replaced it before storing anything. Agent
              transcripts often capture these from
            </T>{" "}
            <code class="rounded bg-muted px-1 py-0.5 text-xs">.env</code>{" "}
            <T>
              files or command output without meaning to. The rest of each
              memory is kept.
            </T>
          </p>
          <p class="text-muted-foreground">
            <T>
              Ditto errs toward redacting, so it sometimes catches an example
              key that was worth keeping. Your original file is untouched if you
              want to edit it and import again.
            </T>
          </p>
        </div>
      </div>
    </Show>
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
          <T>Importing into your workspace…</T>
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
        <T>
          <Var>{props.job.imported}</Var> imported ·{" "}
          <Var>{props.job.skipped}</Var> already present ·{" "}
          <Var>{props.job.errors}</Var> errors · started{" "}
          <Var>{formatRelative(props.job.created_at)}</Var>
        </T>
      </p>
    </div>
  )
}

function DoneSummary(props: {
  job: PassportJob
  onReset: (event: MouseEvent) => void
}) {
  return (
    <div class="space-y-4">
      <div class="flex items-center gap-2 text-sm text-emerald-600 dark:text-emerald-400">
        <CheckCircle2 class="h-5 w-5" aria-hidden="true" />
        <T>
          Imported <Var>{props.job.imported}</Var> memories from{" "}
          <Var>{props.job.vendor}</Var>.
        </T>
      </div>
      <Show when={props.job.skipped > 0}>
        <p class="text-xs text-muted-foreground">
          {props.job.skipped === 1 ? (
            <T>
              1 memory was already in your workspace from a previous import and
              skipped automatically.
            </T>
          ) : (
            <T>
              <Var>{props.job.skipped}</Var> memories were already in your
              workspace from a previous import and skipped automatically.
            </T>
          )}
        </p>
      </Show>
      <Show when={props.job.errors > 0}>
        <p class="text-xs text-amber-600 dark:text-amber-400">
          <T>
            <Var>{props.job.errors}</Var> records were skipped due to errors
            (most likely empty turns or unsupported content types).
          </T>
        </p>
      </Show>

      <ImportInsightPanel />

      <Button variant="outline" size="sm" onClick={props.onReset}>
        <RefreshCw class="mr-2 h-4 w-4" aria-hidden="true" />
        <T>Import another passport</T>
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
              <T>Analyzing your memories to build an insight report…</T>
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
                    <T>Generate now</T>
                  </>
                }
              >
                <Loader2 class="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                <T>Generating…</T>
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
              <T>Open Insights</T>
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
export function SessionSampleList(props: { samples: PassportSample[] }) {
  const t = useT()
  const [sampleStore, setSampleStore] = createStore<{
    items: PassportSample[]
  }>({ items: [] })
  createEffect(
    () => deep(props.samples),
    (samples) => {
      setSampleStore((state) => {
        reconcile(samples, "session_id")(state.items)
      })
    }
  )
  return (
    <div class="space-y-2">
      <p class="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {props.samples.length === 1 ? (
          <T>Preview (1 session)</T>
        ) : (
          <T>
            Preview (<Var>{props.samples.length}</Var> sessions)
          </T>
        )}
      </p>
      <For each={sampleStore.items}>
        {(sample) => (
          <div
            data-session-id={sample.session_id}
            class={cn(
              "flex items-start gap-3 rounded-md border bg-card px-3 py-2 text-sm"
            )}
          >
            <div class="min-w-0 flex-1">
              <div class="flex items-center justify-between gap-2">
                <p class="truncate font-medium">
                  {sample.title ||
                    sample.session_id ||
                    t(msg("Unnamed session"))}
                </p>
                <span class="shrink-0 text-xs text-muted-foreground">
                  {sample.memories === 1 ? (
                    <T>1 turn</T>
                  ) : (
                    <T>
                      <Var>{sample.memories}</Var> turns
                    </T>
                  )}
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
