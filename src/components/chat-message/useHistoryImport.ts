import { hasConversationArchive } from "@/lib/chatHistoryIntent"
import { useChatGPTScope } from "./ChatGPTScope"
import { createEffect, createSignal, untrack } from "solid-js"
import {
  commitPassportImport,
  listPassportVendors,
  MAX_PASSPORT_UPLOAD_BYTES,
  type PassportJob,
  type PassportVendor,
  type PassportVendorID,
  pollPassportJob,
  unlockPassport,
  uploadPassportImport,
} from "@/api/passport"
import { fileMatchesAccept } from "@/components/modals/Settings/passport/accept"
import { formatBytes } from "@/components/modals/Settings/passport/formatters"
import {
  isVendorEnabled,
  orderVendors,
  VENDOR_DETAILS,
} from "@/components/modals/Settings/passport/vendorDetails"
import {
  activeGraphTargetMatches,
  useActiveGraphState,
  writableActiveGraphTarget,
} from "@/hooks/useActiveGraph"
import { useAIDataConsent } from "@/hooks/useAIDataConsent"
import { useAuth } from "@/hooks/useAuth"
import { msg, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { analyticsSizeBucket } from "@/lib/analyticsLabels"
import {
  detectHistoryFile,
  historyImportIntent,
  isSkillFile,
  mentionsSkillImport,
  prepareHistoryImportFile,
} from "@/lib/chatHistoryIntent"
import { toUserFacingError } from "@/lib/errors"
import { extractPastedJSON } from "@/lib/extractPastedJSON"
import {
  filterNoteFiles,
  zipFilesToFile,
  type ZipProgress,
} from "@/lib/zipFolder"
import { isTerminalPollError } from "@/types/errors"
import {
  readHistoryImport,
  rememberHistoryImport,
} from "./historyImportSession"

export interface HistoryImportProps {
  /** Parent keys the card by authenticated user, Space and private thread. */
  scope: string
  initialFile?: File
  initialVendor?: PassportVendorID
  autoPreview?: boolean
  isCurrent: () => boolean
  onDismiss: () => void
  onFileConsumed?: () => void
  onNewChat: (vendor: PassportVendorID | "") => void
}

type Phase =
  | "loading"
  | "pick"
  | "packing"
  | "choosing"
  | "uploading"
  | "checking"
  | "parsing"
  | "preview_ready"
  | "committing"
  | "done"
  | "error"
  | "cancelled"
  | "retry"

export function useHistoryImport(props: HistoryImportProps) {
  const t = useT()
  const local = useChatGPTScope()
  const auth = useAuth()
  const consent = useAIDataConsent()
  const graph = useActiveGraphState()
  // Freeze the principal, destination and initial file for this keyed mount.
  // Every operation also checks the live actor and destination below.
  const actor = untrack(auth.user)
  const target = writableActiveGraphTarget(untrack(graph))
  const scope = untrack(() => props.scope)
  const initialVendor = untrack(() => props.initialVendor)
  const current = () =>
    !!actor &&
    !!target &&
    props.scope === scope &&
    props.isCurrent() &&
    auth.user()?.uid === actor.uid &&
    auth.isCurrentPrincipal() &&
    graph().status === "main" &&
    activeGraphTargetMatches(target, graph())

  // Keep private inputs out of the global mutation/query caches. Only one
  // operation may own the card. Cancel and scope changes retire its callbacks.
  let operation: AbortController | undefined
  let jobID: string | undefined
  // Ambiguous sources need a deliberate selection. An encrypted Ditto
  // passport also needs a chance to supply its credential before upload.
  let attemptedAutoPreview = !initialVendor || initialVendor === "ditto"
  // Solid batches signal writes. Claim the action synchronously so even a
  // second click inside the same flush cannot dispatch a second POST.
  let stage: Phase = "loading"
  const [phase, publishPhase] = createSignal<Phase>("loading")
  function setPhase(next: Phase) {
    stage = next
    publishPhase(next)
  }
  const [vendors, setVendors] = createSignal<PassportVendor[]>([])
  const [file, setFile] = createSignal(untrack(() => props.initialFile))
  const [vendor, setVendor] = createSignal<PassportVendorID | undefined>(
    initialVendor ?? (untrack(file) ? undefined : "chatgpt")
  )
  const [packing, setPacking] = createSignal<ZipProgress>()
  const [paste, setPaste] = createSignal("")
  const [credential, setCredential] = createSignal("")
  const [job, setJob] = createSignal<PassportJob>()
  const [message, setMessage] = createSignal("")
  const available = (id: PassportVendorID) => vendors().some((v) => v.id === id)
  const valid = (signal: AbortSignal) => !signal.aborted && current()
  function begin(next: Phase) {
    operation?.abort()
    operation = new AbortController()
    setMessage("")
    setPhase(next)
    return operation.signal
  }
  function failed(error: unknown, next: "retry" | "pick" | "error") {
    const safe = toUserFacingError(error, t)
    // A rejection is definitive. A dropped connection (whether thrown or
    // returned) or a lost server response might have left an upload behind.
    if (
      next === "pick" &&
      !jobID &&
      safe.status &&
      safe.status >= 400 &&
      safe.status < 500 &&
      safe.status !== 408
    )
      rememberHistoryImport(scope, null)
    const explanation =
      safe.status === 429
        ? t(
            msg("Please wait up to 15 minutes before uploading another export.")
          )
        : safe.message
    setMessage(
      safe.referenceId
        ? t(msg("{{message}} Reference {{ref}}"), {
            message: explanation,
            ref: safe.referenceId,
          })
        : explanation
    )
    setPhase(next)
  }

  function applyJob(value: PassportJob) {
    if (
      !value.id ||
      value.id !== jobID ||
      value.kind !== "import" ||
      !value.vendor ||
      !available(value.vendor) ||
      value.status === "running"
    ) {
      operation?.abort()
      setMessage(t(msg("This import is unavailable. Choose another export.")))
      setPhase("error")
      return
    }
    // Passport can correct a ChatGPT/Claude mismatch after parsing.
    setVendor(value.vendor)
    setJob(value)
    // Parser errors can contain filenames or private input. Translate
    // server categories, never echo nested errors or untrusted excerpts.
    if (value.status === "error") {
      const reason = value.error ?? ""
      setMessage(
        reason === "job timed out"
          ? t(msg("This import timed out."))
          : reason.includes("This export is too large")
            ? t(
                msg(
                  "The expanded archive is too large. Split it into smaller exports."
                )
              )
            : reason.includes("parse failed")
              ? t(
                  msg(
                    "Ditto couldn’t read this export. Check the source and use an unchanged export."
                  )
                )
              : t(msg("Ditto couldn’t finish this import."))
      )
    }
    setPhase(value.status)
  }

  // A lost commit response is ambiguous. Even on reload or retry, only
  // observe the job. Never replay the write or upload.
  async function check(id: string, signal: AbortSignal) {
    if (!actor || !valid(signal)) return
    const result = await pollPassportJob(id, {
      request: { user: actor, signal },
      onProgress: (snapshot) => {
        if (valid(signal)) applyJob(snapshot)
      },
      until: (snapshot) => snapshot.status === "preview_ready",
    })
    if (!valid(signal)) return
    if (result.err) {
      failed(result.err, isTerminalPollError(result.err) ? "error" : "retry")
    } else if (
      result.ok.status === "parsing" ||
      result.ok.status === "committing"
    ) {
      setMessage(
        t(msg("This is taking longer than usual. Check progress again."))
      )
      setPhase("retry")
    }
  }

  function observe(value: PassportJob, signal: AbortSignal) {
    jobID ??= value.id
    applyJob(value)
    if (!valid(signal)) return
    rememberHistoryImport(scope, { jobID })
    if (value.status === "parsing" || value.status === "committing") {
      void check(value.id, signal)
    }
  }

  async function load() {
    if (!current() || !actor) return
    const signal = begin("loading")
    const result = await listPassportVendors({ user: actor, signal })
    if (!valid(signal)) return
    if (result.err) return failed(result.err, "retry")
    const sources = orderVendors(result.ok ?? []).filter((v) =>
      isVendorEnabled(v.id)
    )
    setVendors(sources)
    if (!sources.length) {
      setMessage(t(msg("No history sources are available right now.")))
      setPhase("retry")
      return
    }
    const saved = readHistoryImport(scope)
    jobID = saved?.jobID
    if (jobID) {
      if (saved?.cancelled) setPhase("cancelled")
      else {
        setPhase("checking")
        await check(jobID, signal)
      }
      return
    }
    const id = vendor()
    if (id && !sources.some((v) => v.id === id)) {
      attemptedAutoPreview = true
      setVendor(undefined)
      setMessage(t(msg("This source is unavailable. Choose another source.")))
    } else if (saved) {
      attemptedAutoPreview = true
      setMessage(t(msg("The upload was interrupted. Choose the export again.")))
    }
    setPhase("pick")
  }

  function select(id: PassportVendorID) {
    if (!available(id) || stage !== "pick") return
    setMessage("")
    setVendor(id)
    setCredential("")
    setPaste("")
  }

  function chooseFile(next: File) {
    if (!current() || stage !== "pick") return
    setFile(next)
    setPaste("")
    setMessage("")
  }

  const uploadLimit = formatBytes(MAX_PASSPORT_UPLOAD_BYTES)

  function withinUploadLimit(payload: File) {
    if (payload.size <= MAX_PASSPORT_UPLOAD_BYTES) return true
    setMessage(
      t(msg("Choose a smaller export. The upload limit is {{limit}}."), {
        limit: uploadLimit,
      })
    )
    setPhase("pick")
    return false
  }

  async function chooseFolder(files: File[]) {
    const provider = vendor()
    if (!current() || stage !== "pick" || !provider || !available(provider))
      return
    const details = VENDOR_DETAILS[provider]
    if (!details.supportsFolder || !files.length) return
    attemptedAutoPreview = true
    setFile(undefined)
    const notes = filterNoteFiles(files, details.folderExtensions)
    if (!notes.length) {
      setMessage(t(msg("No supported import files found in that folder.")))
      return
    }
    if (
      notes.reduce((sum, note) => sum + note.size, 0) >
      MAX_PASSPORT_UPLOAD_BYTES
    ) {
      setMessage(
        t(msg("Choose a smaller folder. The upload limit is {{limit}}."), {
          limit: uploadLimit,
        })
      )
      return
    }

    const signal = begin("packing")
    setPacking({ filesRead: 0, totalFiles: notes.length })
    try {
      const archive = await zipFilesToFile(notes, "history.zip", (progress) => {
        // Break out between file reads if this card lost its authority.
        if (!valid(signal)) throw new DOMException("Cancelled", "AbortError")
        setPacking(progress)
      })
      if (valid(signal)) setFile(archive)
    } catch {
      // Zipping errors can include private paths.
      if (valid(signal))
        setMessage(t(msg("Choose a different folder or a ZIP export.")))
    } finally {
      if (valid(signal)) setPhase("pick")
    }
  }

  function choosePaste(text: string) {
    if (!current() || stage !== "pick") return
    setFile(undefined)
    setPaste(text)
    setMessage("")
  }

  async function preview() {
    if (
      !actor ||
      !target ||
      !current() ||
      stage !== "pick" ||
      operation?.signal.aborted
    )
      return
    const selected = vendor()
    if (!selected || !available(selected)) return
    attemptedAutoPreview = true
    const raw = selected === "paste" ? paste() : ""
    // Keep Paste selected until a job exists so a rejected preview is
    // editable. Use the exact File from chat for archive wrapping and JSONL.
    const intent = raw ? historyImportIntent(raw) : null
    const provider = intent?.file && intent.vendor ? intent.vendor : selected
    const text = raw && extractPastedJSON(raw, true)
    if (intent?.incomplete || (raw && !text && !intent?.file)) {
      setMessage(
        t(
          msg(
            "The export looks incomplete. Choose the original file or paste the complete JSON."
          )
        )
      )
      return
    }
    // A skill request in the preamble is an instruction. The contents of
    // a conversation inside the JSON are always data.
    if (
      raw &&
      mentionsSkillImport(text ? raw.slice(0, raw.indexOf(text)) : raw)
    ) {
      setMessage(
        t(msg("Import skills separately. Paste only the history export here."))
      )
      return
    }
    if (!available(provider)) {
      setMessage(t(msg("This source is unavailable. Choose another source.")))
      return
    }
    let payload =
      intent?.file ??
      (text
        ? new File([text], "paste.json", { type: "application/json" })
        : file())
    if (!payload || !withinUploadLimit(payload)) return
    if (text && provider === "paste") {
      try {
        JSON.parse(text)
      } catch {
        setMessage(
          t(msg("Check the JSON and paste the complete export again."))
        )
        return
      }
    }
    const signal = begin(provider === "chatgpt" ? "choosing" : "uploading")
    const request = { user: actor, signal }
    try {
      payload = await prepareHistoryImportFile(payload, provider)
      if (!valid(signal) || !withinUploadLimit(payload)) return
      if (
        !payload.size ||
        !fileMatchesAccept(payload, VENDOR_DETAILS[provider].accept)
      ) {
        setMessage(
          provider === "chatgpt"
            ? t(
                msg(
                  "Choose the original ZIP from ChatGPT, including conversations.json or its numbered parts."
                )
              )
            : t(msg("Choose a file that matches the source."))
        )
        setPhase("pick")
        return
      }
      if (await isSkillFile(payload)) {
        if (valid(signal)) {
          setMessage(
            t(
              msg(
                "Choose a history export. Skills belong in a separate message."
              )
            )
          )
          setPhase("pick")
        }
        return
      }
      const detected = await detectHistoryFile(payload)
      if (!valid(signal)) return
      if (raw && detected && detected !== provider) {
        setMessage(
          t(msg("Choose one source and paste only its history export."))
        )
        setPhase("pick")
        return
      }
      // Both export ZIPs can contain only conversations.json. The worker
      // checks the actual records and resolves the vendor before preview.
      const conversations =
        (provider === "claude" || provider === "chatgpt") &&
        (detected === "claude" || detected === "chatgpt")
      if (
        !conversations &&
        detected &&
        detected !== "unknown" &&
        detected !== provider
      ) {
        setVendor(available(detected) ? detected : undefined)
        setCredential("")
        setMessage(
          t(
            msg(
              "This looks like a different source. Check the selection before previewing."
            )
          )
        )
        setPhase("pick")
        return
      }
      if (provider === "chatgpt" || (await hasConversationArchive(payload))) {
        if (!valid(signal)) return
        setPhase("choosing")
        signal.addEventListener("abort", local.cancel, { once: true })
        const subset = await local.choose(payload, provider).catch(() => {
          if (valid(signal))
            setMessage(
              t(
                msg(
                  "Can’t preview this ZIP. Check the source and choose an export with up to 64 MiB of uncompressed conversations."
                )
              )
            )
        })
        if (!valid(signal)) return
        if (!subset) return setPhase("pick")
        payload = subset
        setPhase("uploading")
      }
      if (!(await permitted(signal, "pick")) || !valid(signal)) return
      if (provider === "ditto" && credential()) {
        const key = credential()
        setCredential("")
        const unlocked = await unlockPassport(payload, key, request)
        if (!valid(signal)) return
        if (unlocked.err) return failed(unlocked.err, "pick")
        payload = unlocked.ok
        if (!withinUploadLimit(payload)) return
      }
      rememberHistoryImport(scope, {})
      track("passport", {
        action: "import_started",
        source: "chat",
        vendor: provider,
        size_bucket: analyticsSizeBucket(payload.size),
      })
      const result = await uploadPassportImport(
        provider,
        payload,
        target.kgID,
        request
      )
      if (!valid(signal)) return
      if (result.err || !result.ok) return failed(result.err, "pick")
      setFile(undefined)
      setPaste("")
      props.onFileConsumed?.()
      observe(result.ok, signal)
    } catch (error) {
      if (valid(signal)) failed(error, "pick")
    }
  }

  async function permitted(
    signal: AbortSignal,
    restore: "pick" | "preview_ready"
  ) {
    const accepted =
      consent.hasAccepted() || (await consent.ensureAIDataConsent("chat_send"))
    if (!valid(signal)) return false
    if (!accepted) {
      setMessage(t(msg("Allow AI processing to continue with this import.")))
      setPhase(restore)
    }
    return accepted
  }

  async function confirm() {
    const value = job()
    if (
      !actor ||
      !target ||
      !current() ||
      stage !== "preview_ready" ||
      !value ||
      value.id !== jobID ||
      !value.counts.memories ||
      value.status !== "preview_ready" ||
      !value.vendor ||
      !available(value.vendor)
    )
      return
    const signal = begin("committing")
    if (!(await permitted(signal, "preview_ready")) || !valid(signal)) return
    track("passport", {
      action: "commit",
      source: "chat",
      vendor: value.vendor,
      memories: value.counts.memories,
    })
    // A session allowlist here would silently exclude everything beyond the sample.
    const result = await commitPassportImport(value.id, {}, target.kgID, {
      user: actor,
      signal,
    })
    if (!valid(signal)) return
    if (result.err || !result.ok) return failed(result.err, "retry")
    observe(result.ok, signal)
  }

  function dismiss() {
    operation?.abort()
    rememberHistoryImport(scope, null)
    props.onDismiss()
  }
  function cancel() {
    if (!current() || stage === "committing" || stage === "done") return
    if (!jobID) return dismiss()
    operation?.abort()
    if (stage === "checking") {
      // A previous commit may have succeeded. Stopping observation is
      // different from cancelling an unconfirmed preview.
      setMessage(
        t(msg("Status check stopped. Retry to see the latest import status."))
      )
      setPhase("retry")
      return
    }
    rememberHistoryImport(scope, { jobID, cancelled: true })
    setJob(undefined)
    setPhase("cancelled")
  }
  function resume() {
    if (!current() || (stage !== "retry" && stage !== "cancelled")) return
    if (!jobID) return void load()
    rememberHistoryImport(scope, { jobID })
    void check(jobID, begin("checking"))
  }
  function reset() {
    if (!current()) return
    rememberHistoryImport(scope, null)
    jobID = undefined
    setJob(undefined)
    begin("pick")
  }
  function newChat() {
    if (!current() || stage !== "done") return
    const source = job()?.vendor ?? ""
    track("passport", {
      action: "try_new_chat",
      source: "chat",
      vendor: source,
    })
    rememberHistoryImport(scope, null)
    props.onNewChat(source)
  }

  createEffect(current, (active) => {
    if (!active) return
    void untrack(load)
    return () => operation?.abort()
  })
  createEffect(
    () => !!props.autoPreview && phase() === "pick" && !!vendor() && !!file(),
    (ready) => {
      if (ready && !attemptedAutoPreview) {
        attemptedAutoPreview = true
        void untrack(preview)
      }
    }
  )

  return {
    current,
    choice: local.choice,
    phase,
    job,
    vendor,
    vendors,
    file,
    chooseFile,
    chooseFolder,
    uploadLimit,
    packing,
    paste,
    choosePaste,
    credential,
    setCredential,
    message,
    select,
    preview,
    confirm,
    cancel,
    dismiss,
    resume,
    reset,
    newChat,
  }
}
