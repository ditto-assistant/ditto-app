import { removesListItem } from "@/lib/doubleClick"
import { Check, CircleAlert, Loader2, Paperclip, Square, X } from "lucide-solid"
import {
  createEffect,
  createMemo,
  createSignal,
  flush,
  For,
  onCleanup,
  onSettled,
  Show,
} from "solid-js"
import { toast } from "@/lib/toast"
import {
  commandUnavailable,
  filterCommands,
  isRemoteControlTierError,
  parseCommandInput,
  placementLabel,
  type PromptDeliveryMode,
  REMOTE_CONTROL_TIER,
  type SessionCommand,
  type SubmitTurnParams,
} from "@/api/sessionControl"
import { inferenceHarnessLabel, type Session } from "@/api/sessions"
import { continueSessionInCloud } from "@/api/sessionControl"
import { getAPIBaseURL } from "@/firebaseConfig"
import { useRemoteAttachments } from "@/hooks/useRemoteAttachments"
import { useRemoteTurnRecovery } from "@/hooks/useRemoteTurnRecovery"
import { requestSettings, setSettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { usePlanTierName } from "@/hooks/usePlanTierName"
import {
  noRemoteSessionCapabilities,
  type RemoteSessionControl,
  validTrustedSessionText,
} from "@/api/remoteSessionAccess"
import { useComposerDraft } from "@/hooks/useComposerDraft"
import { useRemoteControlDeliveryPreference } from "@/hooks/useRemoteControlDeliveryPreference"
import type {
  RemoteSessionController,
  RemoteSessionScope,
} from "@/hooks/useRemoteSession"
import RemoteSessionAccessDialog from "@/components/RemoteSessionAccessDialog"
import { notifyError } from "@/lib/errors"
import { useThreads } from "@/hooks/useThreads"
import { msg, T, useT } from "@/i18n"
import {
  countRepeatedNames,
  moveFocusAfterAttachmentRemoval,
} from "@/lib/attachmentRemoval"
import { sessionConnectionLabel } from "@/lib/remoteSessions"
import { getErrorCode, getErrorStatus } from "@/types/errors"
import {
  prepareRemoteSubmissionIntent,
  releaseRemoteSubmissionIntent,
  type RemoteSubmissionIntent,
  remoteSubmissionIntents,
  remoteSubmissionPayload,
} from "@/lib/remoteSubmissionIntent"

export type RemoteControlComposerProps = {
  threadId: string
  /** Host launch id; the visible thread id remains the history/draft key. */
  controlId?: string
  session: Session | undefined
  remote: RemoteSessionController
}

/**
 * The thread input for a Router session that runs somewhere the app can drive.
 * Text plus attachments of any type become a *turn* delivered to the harness
 * (Claude Code / Codex) on a linked device or in a Ditto Code sandbox; the
 * harness records the conversation into this same thread via the gateway, so
 * nothing here writes chat messages.
 */
export default function RemoteControlComposer(
  props: RemoteControlComposerProps
) {
  const t = useT()
  const deliveryPreference = useRemoteControlDeliveryPreference()
  const threads = useThreads()
  const [text, setText] = createSignal("")
  // Declared before the hooks below: Solid 2 runs an effect's compute at
  // registration, so their permission accessors must already be initialized.
  const control = (): RemoteSessionControl =>
    props.remote.control() ?? {
      threadId: props.threadId,
      graphKgId: props.remote.scope()?.graphKgId ?? "",
      controlId: props.controlId ?? "",
      placement: { kind: "none" as const },
      capabilities: noRemoteSessionCapabilities,
      permissionReason: "not_shared" as const,
    }
  const canPrompt = () => control().capabilities.canPrompt
  const sessionClosed = () =>
    !props.remote.query.isPending &&
    !props.remote.query.isError &&
    control().status === "closed" &&
    (control().permissionReason === "owner" ||
      control().permissionReason === "granted")
  const canAttach = () => canPrompt() && control().permissionReason === "owner"
  const files = useRemoteAttachments({
    scope: props.remote.scope,
    canUpload: () => canAttach(),
    onChange: () => persistDraft(),
  })
  const attachments = files.selected
  const uploading = files.uploading
  const [tierLocked, setTierLocked] = createSignal(false)
  // Once an offline marker is evicted, a stale control snapshot cannot prove
  // that any uncached scope is online. Require an explicit fresh check instead.
  const maxConnectionScopes = 256
  const [connectionScopes, setConnectionScopes] = createSignal<{
    offline: readonly string[]
    verified: readonly string[]
    overflowed: boolean
  }>({ offline: [], verified: [], overflowed: false })
  const [connectionCheck, setConnectionCheck] = createSignal<{
    key: string
  } | null>(null)
  const [submissionReceipt, setSubmissionReceipt] = createSignal<{
    key: string
    turnId: string
    queued: boolean
  }>()
  const [continuing, setContinuing] = createSignal(false)
  const tierName = usePlanTierName(REMOTE_CONTROL_TIER)
  const recovery = useRemoteTurnRecovery({
    scope: props.remote.scope,
    lastTurn: () => control().lastTurn,
  })
  // The controller uses scope-fenced plain async writes rather than Solid
  // actions, so their independent pending signals cannot entangle delivery,
  // receipts, and physical Stop in one transition.
  const remoteBusy = () => props.remote.pending()
  const submit = {
    get isPending() {
      return props.remote.submitting()
    },
    mutate: (params: SubmitTurnParams) => props.remote.submit(params),
  }
  const interrupt = {
    get isPending() {
      return props.remote.interrupting()
    },
    mutate: () => props.remote.interrupt(),
  }
  const commands = { catalog: () => props.remote.catalog() }
  const answer = {
    get isPending() {
      return props.remote.answering()
    },
    mutate: (params: { promptId: string; value: string }) =>
      props.remote.answer(params.promptId, params.value),
  }
  let fileInput: HTMLInputElement | undefined
  let textarea: HTMLTextAreaElement | undefined
  let inputRevision = 0
  const [retainedAdmission, setRetainedAdmission] = createSignal<{
    scope: RemoteSessionScope
    api: string
    turnId: string
    inputRevision: number
    fileRevision: number
  } | null>(null)
  let hydratedDraftKey = ""
  let hydratedScope: ReturnType<RemoteSessionController["scope"]> = null
  let disposed = false
  let sendGeneration = 0
  let retryGeneration = 0
  const [intentRevision, setIntentRevision] = createSignal(0)
  const [preparingId, setPreparingId] = createSignal<number | null>(null)
  const [acknowledging, setAcknowledging] = createSignal(false)
  const [preparationFailed, setPreparationFailed] = createSignal(false)
  const refreshIntents = () => setIntentRevision((value) => value + 1)
  onSettled(() => {
    const changed = (event: StorageEvent) => {
      if (event.key?.includes("remote-submission:")) refreshIntents()
    }
    window.addEventListener("storage", changed)
    return () => window.removeEventListener("storage", changed)
  })
  onCleanup(() => {
    disposed = true
  })
  const stillCurrent = (
    scope: NonNullable<ReturnType<RemoteSessionController["scope"]>>
  ) => !disposed && props.remote.isCurrent(scope)
  const draft = useComposerDraft({
    // Remote terminal input is a distinct compose mode from a Ditto chat draft.
    agentID: () => `remote-control:${props.threadId}`,
    kgID: () => props.remote.scope()?.graphKgId ?? "",
    localOnly: true,
    enabled: () => !!props.remote.scope(),
  })
  const persistDraft = (prompt = text()) =>
    draft.save(prompt, { attachments: files.draftRefs() })
  // Re-seed the composer only when the draft key or the remote scope
  // (account, graph, thread, control) changes. A later hydration answer in
  // the same scope never overwrites text typed there.
  createEffect(
    () => [draft.scopeKey(), props.remote.scope(), draft.hydration()] as const,
    ([key, scope, restored]) => {
      if (key === hydratedDraftKey && scope === hydratedScope) return
      hydratedDraftKey = key
      hydratedScope = scope
      inputRevision++
      retryGeneration++
      setPreparingId(null)
      setAcknowledging(false)
      setPreparationFailed(false)
      setText(restored?.prompt ?? "")
      setRetainedAdmission(null)
      files.hydrate(restored?.meta?.attachments ?? [])
      setTierLocked(false)
      setContinuing(false)
      setPromptAnswerState(null)
      setAnsweredPromptId(null)
      setDismissedTurnId(null)
      setPaletteDismissedFor(null)
    }
  )
  const editText = (value: string) => {
    if (!canPrompt()) return
    inputRevision++
    setRetainedAdmission(null)
    setText(value)
    persistDraft(value)
  }
  const pendingSubmissions = createMemo(() => {
    intentRevision()
    const scope = props.remote.scope()
    try {
      return {
        available: true,
        intents: scope ? remoteSubmissionIntents(scope, getAPIBaseURL()) : [],
      }
    } catch {
      return { available: false, intents: [] }
    }
  })
  const payload = () => remoteSubmissionPayload(text(), files.draftRefs())
  const matchingSubmissions = createMemo(() => {
    const pending = pendingSubmissions().intents
    if (!pending.length) return []
    const current = payload()
    return pending.filter(
      (intent) => intent.payload === null || intent.payload === current
    )
  })
  const allowRetry = async () => {
    const scope = props.remote.scope()
    if (
      !scope ||
      !canPrompt() ||
      submit.isPending ||
      preparingId() !== null ||
      acknowledging()
    )
      return
    const api = getAPIBaseURL()
    const capturedPayload = payload()
    const revision = inputRevision
    const fileRevision = files.revision()
    const current = () =>
      stillCurrent(scope) &&
      api === getAPIBaseURL() &&
      inputRevision === revision &&
      files.revision() === fileRevision &&
      payload() === capturedPayload
    let attempts: RemoteSubmissionIntent[]
    try {
      attempts = remoteSubmissionIntents(scope, api).filter(
        (intent) =>
          intent.payload === null || intent.payload === capturedPayload
      )
    } catch {
      refreshIntents()
      return
    }
    const operation = ++retryGeneration
    setAcknowledging(true)
    try {
      let cleared = true
      for (const intent of attempts)
        cleared =
          (await releaseRemoteSubmissionIntent(intent, current)) && cleared
      if (!current()) return
      refreshIntents()
      if (!cleared)
        toast.warning(
          t(msg("Could not save your retry choice. Your draft is kept."))
        )
    } finally {
      if (operation === retryGeneration) setAcknowledging(false)
    }
  }
  const invalidTrustedText = () =>
    control().permissionReason === "granted" && !validTrustedSessionText(text())

  // Command palette: `/` at the start of an otherwise empty line opens it,
  // fed by the session's command + skill catalog.
  const catalog = createMemo(() =>
    control().capabilities.canRunCommands
      ? (commands.catalog()?.commands ?? [])
      : []
  )
  const paletteQuery = createMemo(() => {
    const match = text().match(/^\/(\S*)$/)
    return match ? match[1] : null
  })
  const [paletteDismissedFor, setPaletteDismissedFor] = createSignal<
    string | null
  >(null)
  const paletteOpen = () =>
    paletteQuery() !== null &&
    paletteDismissedFor() !== text() &&
    catalog().length > 0
  const paletteItems = createMemo(() =>
    filterCommands(catalog(), paletteQuery() ?? "")
  )
  const [paletteIndex, setPaletteIndex] = createSignal(0)
  createEffect(paletteQuery, () => {
    setPaletteIndex(0)
  })
  const unavailable = (command: SessionCommand) =>
    commandUnavailable(command, control().mode)
  const unavailableReason = (command: SessionCommand) =>
    unavailable(command)
      ? t(msg("Needs the TUI; this session is headless"))
      : ""
  const insertCommand = (command: SessionCommand) => {
    if (unavailable(command)) return
    if (!control().capabilities.canRunCommands) return
    editText(`/${command.name} `)
    textarea?.focus()
  }

  // A prompt the harness is blocked on (permission, question, choice). Hidden
  // locally once answered until the next poll confirms it is gone.
  const [answeredPromptId, setAnsweredPromptId] = createSignal<string | null>(
    null
  )
  const pendingPrompt = () => {
    if (!control().capabilities.canAnswerPrompts) return undefined
    const prompt = control().pendingPrompt
    return prompt && prompt.promptId !== answeredPromptId() ? prompt : undefined
  }
  const [promptAnswerState, setPromptAnswerState] = createSignal<{
    promptId: string
    value: string
  } | null>(null)
  const promptAnswer = () => {
    const saved = promptAnswerState()
    return saved && saved.promptId === pendingPrompt()?.promptId
      ? saved.value
      : ""
  }
  const respond = async (promptId: string, value: string) => {
    if (
      remoteBusy() ||
      !control().capabilities.canAnswerPrompts ||
      pendingPrompt()?.promptId !== promptId
    )
      return
    const scope = props.remote.scope()
    if (!scope) return
    try {
      await answer.mutate({ promptId, value })
      if (!stillCurrent(scope) || pendingPrompt()?.promptId !== promptId) return
      setAnsweredPromptId(promptId)
      setPromptAnswerState(null)
    } catch (error) {
      if (stillCurrent(scope) && pendingPrompt()?.promptId === promptId)
        notifyError(error, t, { operation: t(msg("Could not answer")) })
    }
  }

  // The last turn finished without being runnable (unknown command, TUI-only
  // command in headless mode). Dismissable per turn.
  const [dismissedTurnId, setDismissedTurnId] = createSignal<string | null>(
    null
  )
  const unsupportedTurn = () => {
    const turn = control().lastTurn
    return turn?.status === "unsupported" && turn.turnId !== dismissedTurnId()
      ? turn
      : undefined
  }

  const harness = createMemo(
    () =>
      inferenceHarnessLabel(
        control().harness ?? props.session?.metadata?.inference?.harness
      ) || t(msg("harness"))
  )
  const isLocal = () => control().placement.kind === "local"
  const deliveryCapabilities = () => control().capabilities.promptDelivery
  const claude = () => control().harness === "claude-code"
  const nativeScheduling = () =>
    claude() && deliveryCapabilities()?.nativeScheduling === true
  const queueAdvertised = () =>
    claude() && deliveryCapabilities()?.queue === true
  const channels = () =>
    deliveryCapabilities()
      ? nativeScheduling()
      : props.session?.metadata?.remoteControl?.transport === "channels"
  const connectionKey = () => {
    const scope = props.remote.scope()
    return scope
      ? JSON.stringify([
          getAPIBaseURL(),
          scope.user.uid,
          scope.accountVersion,
          scope.graphKgId,
          scope.threadId,
          scope.controlId,
        ])
      : ""
  }
  const markOffline = (key: string, offline: boolean) =>
    setConnectionScopes((state) => {
      const keptOffline = state.offline.filter((entry) => entry !== key)
      const keptVerified = state.verified.filter((entry) => entry !== key)
      if (offline) {
        const overflowed =
          state.overflowed || keptOffline.length >= maxConnectionScopes
        return {
          offline: [...keptOffline.slice(-(maxConnectionScopes - 1)), key],
          verified: keptVerified,
          overflowed,
        }
      }
      return {
        offline: keptOffline,
        verified: state.overflowed
          ? [...keptVerified.slice(-(maxConnectionScopes - 1)), key]
          : keptVerified,
        overflowed: state.overflowed,
      }
    })
  const connectionOnline = () =>
    isLocal() ? (control().online ?? control().host?.online === true) : true
  const connectionNeedsCheck = () =>
    connectionScopes().overflowed &&
    !connectionScopes().offline.includes(connectionKey()) &&
    !connectionScopes().verified.includes(connectionKey())
  const online = () =>
    !isLocal() ||
    (connectionOnline() &&
      !connectionScopes().offline.includes(connectionKey()) &&
      !connectionNeedsCheck())
  let previousConnection: { key: string; online: boolean } | undefined
  createEffect(
    () => ({ key: connectionKey(), online: connectionOnline() }),
    (next) => {
      if (
        next.key &&
        next.key === previousConnection?.key &&
        next.online &&
        !previousConnection.online
      )
        markOffline(next.key, false)
      previousConnection = next
    }
  )
  // A different writer can advance the snapshot while our turn remains queued.
  // Retain the receipt until that exact turn is observed leaving the queue.
  createEffect(
    () => ({
      receipt: submissionReceipt(),
      key: connectionKey(),
      turn: control().lastTurn,
    }),
    ({ receipt, key, turn }) => {
      if (
        receipt?.key === key &&
        turn?.turnId === receipt.turnId &&
        turn.status !== "queued" &&
        turn.status !== "unknown" &&
        !(turn.status === "host_offline" && turn.queued === true)
      )
        setSubmissionReceipt(undefined)
    }
  )
  const hasAcceptedQueue = () => {
    const receipt = submissionReceipt()
    const last = control().lastTurn
    if (receipt?.key === connectionKey() && receipt.queued) return true
    return (
      last?.status === "queued" ||
      (last?.status === "host_offline" && last.queued === true)
    )
  }
  const acceptedQueueUnconfirmed = () => {
    const receipt = submissionReceipt()
    const last = control().lastTurn
    return (
      receipt?.key === connectionKey() &&
      receipt.queued &&
      (last?.turnId !== receipt.turnId || last?.status === "unknown")
    )
  }
  const currentMessageAccepted = () => {
    const receipt = submissionReceipt()
    if (receipt?.key === connectionKey() && !receipt.queued) return false
    return hasAcceptedQueue()
  }
  const refreshConnection = async () => {
    const scope = props.remote.scope()
    const key = connectionKey()
    if (!scope || connectionCheck()?.key === key) return
    const checking = { key }
    setConnectionCheck(checking)
    try {
      const fresh = await props.remote.checkConnection()
      if (!fresh || !stillCurrent(scope) || connectionKey() !== key) return
      markOffline(
        key,
        fresh.placement.kind === "local" &&
          !(fresh.online ?? fresh.host?.online === true)
      )
    } catch (error) {
      if (stillCurrent(scope))
        notifyError(error, t, {
          operation: t(msg("Couldn't check the session connection")),
        })
    } finally {
      if (connectionCheck() === checking) setConnectionCheck(null)
    }
  }
  const turnActive = () =>
    control().lastTurn?.status === "running" ||
    control().lastTurn?.status === "unknown" ||
    (!channels() && control().lastTurn?.status === "delivered")
  const turnRunning = () => turnActive() || submit.isPending
  const commandForBody = (body: string) => {
    const parsed = parseCommandInput(body)
    return parsed
      ? catalog().find((item) => item.name === parsed.name)
      : undefined
  }
  const offerSteer = () =>
    canPrompt() &&
    control().permissionReason === "owner" &&
    claude() &&
    control().mode === "tui" &&
    deliveryCapabilities()?.steer === true
  // DITTO-2443: the account may make Send now the primary action. The saved
  // choice never grants it: Send now still needs this session's steering
  // capability (offerSteer) and a body that may steer, and everything else
  // keeps the normal Send/Queue action.
  const steerByDefault = () =>
    deliveryPreference.mode() === "steer" && offerSteer()
  const primaryMode = (): PromptDeliveryMode =>
    steerByDefault() && !commandForBody(text()) ? "steer" : "queue"
  const alternateMode = (): PromptDeliveryMode =>
    primaryMode() === "steer" ? "queue" : "steer"
  const deliveryAllowed = (mode: PromptDeliveryMode, body: string) => {
    if (control().lastTurn?.status === "unknown") return false
    if (mode === "steer") return offerSteer() && !commandForBody(body)
    return (
      !turnActive() ||
      (!commandForBody(body) && (queueAdvertised() || nativeScheduling()))
    )
  }
  const offerStop = () =>
    control().capabilities.canInterrupt &&
    (deliveryCapabilities()
      ? deliveryCapabilities()?.interrupt === true
      : !channels())
  const capsuleId = () =>
    props.session?.metadata?.inference?.teleport?.capsuleId
  const unchangedAdmission = () => {
    const retained = retainedAdmission()
    if (
      !retained ||
      !stillCurrent(retained.scope) ||
      retained.api !== getAPIBaseURL() ||
      retained.inputRevision !== inputRevision ||
      retained.fileRevision !== files.revision()
    )
      return false
    const turn = control().lastTurn
    return turn?.turnId !== retained.turnId || turn.status !== "failed"
  }
  const canSend = (mode: PromptDeliveryMode = "queue") =>
    canPrompt() &&
    // Queue advertises a connected host's FIFO, not offline admission.
    // Known-offline sends are refused; a disconnect race returns a receipt.
    online() &&
    !unchangedAdmission() &&
    matchingSubmissions().length === 0 &&
    pendingSubmissions().available &&
    preparingId() === null &&
    !acknowledging() &&
    !invalidTrustedText() &&
    files.missing().length === 0 &&
    (files.count() === 0 || canAttach()) &&
    !uploading() &&
    deliveryAllowed(mode, text()) &&
    !submit.isPending &&
    (text().trim().length > 0 || files.count() > 0)

  const failedTurn = () => {
    const turn = control().lastTurn
    return turn?.status === "failed" ? turn : undefined
  }
  const reportedFailures = new Set<string>()
  createEffect(
    () => ({ scope: props.remote.scope(), turn: failedTurn() }),
    ({ scope, turn }) => {
      if (!scope || !turn) return
      const key = JSON.stringify([
        scope.user.uid,
        scope.accountVersion,
        scope.graphKgId,
        scope.threadId,
        scope.controlId,
        turn.turnId,
      ])
      if (reportedFailures.has(key)) return
      reportedFailures.add(key)
      // The host's free-form reason can contain private signed URLs. The wire
      // carries no structured request ref here; retain the turn identity for
      // normal feedback instead of guessing one from that text.
      notifyError({ status: 502, code: "remote_host_turn_failed" }, t, {
        operation: t(msg("Remote message failed")),
        where: `Remote session ${scope.threadId}, turn ${turn.turnId}`,
        id: `remote-host-failure:${key}`,
        background: true,
      })
    }
  )
  const canRestoreFailure = () => {
    const saved = recovery.failure()
    return (
      !!saved &&
      stillCurrent(saved.scope) &&
      saved.api === getAPIBaseURL() &&
      canPrompt() &&
      !text() &&
      files.count() === 0 &&
      !submit.isPending &&
      (saved.refs.length === 0 || canAttach())
    )
  }
  const restoreFailure = () => {
    const saved = recovery.failure()
    if (!saved || !canRestoreFailure()) return
    const revision = inputRevision
    const fileRevision = files.revision()
    if (
      !stillCurrent(saved.scope) ||
      recovery.failure() !== saved ||
      inputRevision !== revision ||
      files.revision() !== fileRevision
    )
      return
    const restored =
      saved.refs.length === 0 || files.restore(saved.files, saved.refs)
    if (restored) {
      inputRevision++
      setRetainedAdmission(null)
      setText(saved.prompt)
      // Writes are deferred in Solid 2: commit the restored files before the
      // draft mirror reads them back through files.draftRefs().
      flush()
      persistDraft(saved.prompt)
    }
    if (!restored) {
      toast.error(
        t(
          msg(
            "Could not restore the message. Reattach the files and try again."
          )
        )
      )
      return
    }
    textarea?.focus()
  }

  const addFiles = files.add
  const removeAttachment = (event: MouseEvent, key: string) => {
    moveFocusAfterAttachmentRemoval(event, () => textarea)
    files.remove(key)
  }
  // Unique even when two files share a name.
  const removeLabels = createMemo(() => {
    const items = [
      ...attachments().map((a) => ({ key: a.key, name: a.file.name })),
      ...files.missing().map((item) => ({ key: item.key, name: item.name })),
    ]
    const names = countRepeatedNames(items.map((item) => item.name))
    return new Map(
      items.map((item, i) => {
        const { name, n, total } = names[i]!
        return [
          item.key,
          t(msg("Remove {{name}}"), {
            name:
              total > 1
                ? t(msg("{{name}} ({{n}} of {{total}})"), { name, n, total })
                : name,
          }),
        ]
      })
    )
  })

  const send = async (mode: PromptDeliveryMode = "queue") => {
    if (!canSend(mode)) return
    const scope = props.remote.scope()
    if (!scope) return
    const sending = ++sendGeneration
    const api = getAPIBaseURL()
    const revision = inputRevision
    const body = text()
    setTierLocked(false)
    const uploaded = await files.stage(scope)
    if (
      !stillCurrent(scope) ||
      api !== getAPIBaseURL() ||
      sending !== sendGeneration
    )
      return
    if (uploaded.kind === "failed") {
      notifyError(uploaded.error, t, {
        operation: t(msg("Could not upload attachments")),
      })
      return
    }
    if (
      uploaded.kind === "changed" ||
      (uploaded.kind === "ready" && files.revision() !== uploaded.revision)
    ) {
      toast.message(t(msg("Attachments changed. Review and send again.")))
      return
    }
    if (canPrompt() && files.count() > 0 && !canAttach()) {
      toast.error(t(msg("Remove attachments to send text to this session")))
      return
    }
    // Recheck the exact session after staging. Permission or mode loss must
    // explain the unsent input without downgrading or losing its Ready files.
    if (!canPrompt()) {
      toast.message(
        t(
          msg(
            "You no longer have access to send to this session. Your draft is kept."
          )
        )
      )
      return
    }
    if (!deliveryAllowed(mode, body)) {
      toast.message(
        t(
          msg(
            "This session can no longer accept that delivery mode. Your draft is kept."
          )
        )
      )
      return
    }
    if (uploaded.kind !== "ready" || uploaded.api !== getAPIBaseURL()) {
      toast.message(
        t(msg("Could not send. Review the composer and try again."))
      )
      return
    }
    if (uploaded.ids.length > 0 && !canAttach()) {
      toast.error(t(msg("Remove attachments to send text to this session")))
      return
    }
    const attachmentIds = uploaded.ids
    const stagedFiles = files.snapshot(uploaded.keys)
    const parsed = parseCommandInput(body)
    const known = parsed
      ? catalog().find((c) => c.name === parsed.name)
      : undefined
    if (known && unavailable(known)) {
      toast.error(
        t(msg("/{{name}} needs the TUI; this session is headless"), {
          name: known.name,
        })
      )
      return
    }
    const params: SubmitTurnParams =
      known && parsed
        ? {
            text: body,
            attachmentIds,
            ...(uploaded.names.length ? { attachments: uploaded.names } : {}),
            kind: "command",
            command: { name: known.name, args: parsed.args },
          }
        : {
            text: body,
            attachmentIds,
            ...(uploaded.names.length ? { attachments: uploaded.names } : {}),
            kind: "prompt",
            ...(mode === "steer"
              ? { deliveryMode: "steer" as const }
              : queueAdvertised()
                ? { deliveryMode: "queue" as const }
                : {}),
          }
    const recoveryAttempt = recovery.prepare(scope, uploaded.api)
    if (!recoveryAttempt) return
    // Staging awaited uploads: another controller action may have started
    // meanwhile, and two must never overlap.
    if (props.remote.pending()) return
    const capturedPayload = remoteSubmissionPayload(body, files.draftRefs())
    try {
      if (
        remoteSubmissionIntents(scope, uploaded.api).some(
          (intent) =>
            intent.payload === null || intent.payload === capturedPayload
        )
      ) {
        refreshIntents()
        return
      }
    } catch {
      refreshIntents()
      return
    }
    let intent: RemoteSubmissionIntent | undefined
    setPreparationFailed(false)
    if (mode === "steer") {
      setPreparingId(sending)
      try {
        const prepared = await prepareRemoteSubmissionIntent(
          scope,
          uploaded.api,
          capturedPayload,
          { inputRevision: revision, fileRevision: uploaded.revision },
          () =>
            stillCurrent(scope) &&
            sending === sendGeneration &&
            uploaded.api === getAPIBaseURL() &&
            inputRevision === revision &&
            files.revision() === uploaded.revision
        )
        if (
          !stillCurrent(scope) ||
          sending !== sendGeneration ||
          uploaded.api !== getAPIBaseURL()
        ) {
          // Preparation never submitted this attempt. Its exact key/UUID CAS
          // may be retired after leaving the view without touching a new scope.
          if (prepared.kind === "ready")
            await releaseRemoteSubmissionIntent(prepared.intent, () => true)
          return
        }
        refreshIntents()
        if (prepared.kind !== "ready") {
          if (prepared.kind === "unavailable") setPreparationFailed(true)
          return
        }
        intent = prepared.intent
        if (
          inputRevision !== revision ||
          files.revision() !== uploaded.revision ||
          !deliveryAllowed(mode, body)
        ) {
          await releaseRemoteSubmissionIntent(
            intent,
            () => stillCurrent(scope) && uploaded.api === getAPIBaseURL()
          )
          refreshIntents()
          return
        }
      } finally {
        if (preparingId() === sending) setPreparingId(null)
      }
    }
    // Preparing the durable intent also awaits a Web Lock. Stop or an answer
    // may have started since the earlier staging guard; never overlap that write.
    if (props.remote.pending()) {
      if (intent)
        // No request was sent. Retire only this exact key/attempt UUID even if
        // navigation happens while acquiring its release lock.
        await releaseRemoteSubmissionIntent(intent, () => true)
      if (stillCurrent(scope) && uploaded.api === getAPIBaseURL())
        refreshIntents()
      return
    }
    const submittedPlacement = control().placement
    try {
      const res = await submit.mutate(params)
      if (!stillCurrent(scope) || uploaded.api !== getAPIBaseURL()) return
      setSubmissionReceipt({
        key: connectionKey(),
        turnId: res.turnId,
        queued: res.queued ?? res.status === "queued",
      })
      if (res.status === "host_offline") {
        const placement = control().placement
        const sameLocalHost =
          submittedPlacement.kind === "local" &&
          placement.kind === "local" &&
          !!submittedPlacement.hostId &&
          submittedPlacement.hostId === placement.hostId
        if (sameLocalHost) markOffline(connectionKey(), true)
        if (!res.queued) {
          if (!sameLocalHost)
            toast.warning(
              t(
                msg(
                  "Your message was not sent. Check the connection and try again."
                )
              )
            )
          if (intent) {
            await releaseRemoteSubmissionIntent(
              intent,
              () => stillCurrent(scope) && uploaded.api === getAPIBaseURL()
            )
            if (stillCurrent(scope)) refreshIntents()
          }
          return
        }
      }
      if (
        res.status !== "host_offline" &&
        !["queued", "delivered", "running", "finished"].includes(res.status)
      )
        return
      const saved = recovery.remember(
        recoveryAttempt,
        res.turnId,
        body,
        stagedFiles
      )
      if (saved) {
        if (intent) {
          await releaseRemoteSubmissionIntent(
            intent,
            () => stillCurrent(scope) && uploaded.api === getAPIBaseURL()
          )
          if (!stillCurrent(scope) || uploaded.api !== getAPIBaseURL()) return
          refreshIntents()
        }
        setRetainedAdmission(null)
        const ownsDraft =
          inputRevision === revision && files.revision() === uploaded.revision
        if (ownsDraft) setText("")
        files.consume(uploaded.keys)
        // Writes are deferred in Solid 2: commit the cleared text and consumed
        // files before deciding whether the draft is empty, then re-mirror the
        // committed composer so no consumed attachment stays in the draft.
        flush()
        if (ownsDraft && files.count() === 0) draft.discard()
        else persistDraft()
      } else {
        setRetainedAdmission({
          scope,
          api: uploaded.api,
          turnId: res.turnId,
          inputRevision: revision,
          fileRevision: uploaded.revision,
        })
        toast.warning(
          t(
            msg(
              "Message submitted. Your draft is kept because recovery could not be saved."
            )
          )
        )
      }
      threads.touchSession(scope.threadId)
      if (res.status === "queued")
        toast.message(
          t(
            nativeScheduling()
              ? msg("Queued for delivery to Claude.")
              : msg("Queued — it runs when the host is free")
          )
        )
    } catch (error) {
      if (!stillCurrent(scope) || uploaded.api !== getAPIBaseURL()) return
      const status = getErrorStatus(error)
      const definiteRefusal =
        status !== undefined &&
        status >= 400 &&
        status < 500 &&
        status !== 408 &&
        getErrorCode(error) !== "session_delivery_unconfirmed"
      if (intent && definiteRefusal) {
        await releaseRemoteSubmissionIntent(
          intent,
          () => stillCurrent(scope) && uploaded.api === getAPIBaseURL()
        )
        if (!stillCurrent(scope) || uploaded.api !== getAPIBaseURL()) return
        refreshIntents()
      }
      if (isRemoteControlTierError(error)) {
        setTierLocked(true)
        return
      }
      notifyError(error, t, {
        operation: t(
          intent && !definiteRefusal
            ? msg(
                "Send now was not confirmed. Check the terminal before trying again."
              )
            : msg("Could not send turn")
        ),
      })
    }
  }

  const stop = async () => {
    if (interrupt.isPending || !control().capabilities.canInterrupt) return
    const scope = props.remote.scope()
    if (!scope) return
    try {
      await interrupt.mutate()
    } catch (error) {
      if (stillCurrent(scope))
        notifyError(error, t, { operation: t(msg("Could not interrupt")) })
    }
  }

  const continueInCloud = async () => {
    const capsule = capsuleId()
    const scope = props.remote.scope()
    if (!capsule || !scope || !control().capabilities.canContinueInCloud) return
    if (
      unchangedAdmission() ||
      !pendingSubmissions().available ||
      matchingSubmissions().length > 0 ||
      preparingId() !== null
    )
      return
    if (files.count() > 0) {
      toast.message(t(msg("Remove attachments before continuing in the cloud")))
      return
    }
    const revision = inputRevision
    const fileRevision = files.revision()
    const prompt =
      text().trim() || t(msg("Continue where the local session left off."))
    setContinuing(true)
    try {
      const res = await continueSessionInCloud(
        capsule,
        {
          prompt,
          harness:
            control().harness ?? props.session?.metadata?.inference?.harness,
        },
        scope.user
      )
      if (!stillCurrent(scope)) return
      if (
        inputRevision === revision &&
        files.revision() === fileRevision &&
        files.count() === 0
      ) {
        setText("")
        draft.discard()
      }
      markOffline(connectionKey(), false)
      toast.success(t(msg("Continuing in the cloud")))
      if (res.threadId) threads.setActiveThreadId(res.threadId)
    } catch (error) {
      if (!stillCurrent(scope)) return
      if (isRemoteControlTierError(error)) {
        setTierLocked(true)
        return
      }
      notifyError(error, t, {
        operation: t(msg("Could not start the cloud session")),
      })
    } finally {
      if (stillCurrent(scope)) setContinuing(false)
    }
  }

  const openUpgrade = () => {
    setSettingsSurfaceTab("usage")
    requestSettings()
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (!canPrompt() || event.isComposing) return
    if (
      event.key === "Enter" &&
      event.ctrlKey &&
      !event.shiftKey &&
      !event.altKey &&
      !event.metaKey &&
      !event.isComposing
    ) {
      event.preventDefault()
      if (control().lastTurn?.status === "unknown") return
      // Completion composes a command; it must never send a partial palette
      // query. An active unsupported session still keeps Ctrl+Enter's explicit
      // Send-now refusal rather than quietly queuing or completing input.
      if (
        (!turnActive() || offerSteer()) &&
        control().capabilities.canRunCommands &&
        paletteOpen() &&
        paletteItems().length
      ) {
        const item = paletteItems()[paletteIndex()] ?? paletteItems()[0]
        if (unavailable(item)) {
          toast.error(unavailableReason(item))
          return
        }
        insertCommand(item)
        return
      }
      // Ctrl+Enter is the other action: the normal send when Send now is
      // the default, Send now otherwise. A body the normal send cannot take
      // (a command mid-turn, or a session that does not queue) falls through
      // to Send now where allowed, else to the explanatory toast.
      if (steerByDefault() && deliveryAllowed("queue", text()))
        void send("queue")
      else if (offerSteer() && deliveryAllowed("steer", text()))
        void send("steer")
      else if (!turnActive()) void send()
      else if (commandForBody(text()))
        toast.message(t(msg("Commands can't be sent while a turn is running.")))
      else
        toast.message(
          t(
            msg(
              "Send now isn't supported for this session. Use its normal Send action."
            )
          )
        )
      return
    }
    if (canPrompt() && control().capabilities.canRunCommands && paletteOpen()) {
      const items = paletteItems()
      if (event.key === "ArrowDown" && items.length) {
        event.preventDefault()
        setPaletteIndex((i) => (i + 1) % items.length)
        return
      }
      if (event.key === "ArrowUp" && items.length) {
        event.preventDefault()
        setPaletteIndex((i) => (i - 1 + items.length) % items.length)
        return
      }
      if (event.key === "Escape") {
        event.preventDefault()
        setPaletteDismissedFor(text())
        return
      }
      if ((event.key === "Enter" || event.key === "Tab") && items.length) {
        event.preventDefault()
        const item = items[paletteIndex()] ?? items[0]
        if (unavailable(item)) {
          toast.error(unavailableReason(item))
          return
        }
        insertCommand(item)
        return
      }
    }
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault()
      void send(primaryMode())
    }
  }
  const onDrop = (event: DragEvent) => {
    event.preventDefault()
    if (event.dataTransfer?.files?.length) addFiles(event.dataTransfer.files)
  }
  const onPaste = (event: ClipboardEvent) => {
    const files = event.clipboardData?.files
    if (files?.length) {
      event.preventDefault()
      addFiles(files)
    }
  }

  return (
    <div
      class="w-full min-w-0 max-w-full border-t border-border bg-background px-3 py-2 [contain:inline-size]"
      data-testid="remote-control-composer"
      onDragOver={(e) => e.preventDefault()}
      onDrop={onDrop}
    >
      <Show when={!canPrompt()}>
        <div
          id="remote-control-permission-status"
          class="mb-2 flex flex-wrap items-center gap-2 text-sm text-muted-foreground"
          role="status"
          data-testid={
            props.remote.query.isPending
              ? "remote-control-connecting"
              : props.remote.gone()
                ? "remote-control-ended"
                : props.remote.query.isError || !props.remote.control()
                  ? "remote-control-unavailable"
                  : sessionClosed()
                    ? "remote-control-closed"
                    : "remote-control-permission-denied"
          }
        >
          <span>
            {props.remote.query.isPending
              ? t(msg("Connecting to the remote session…"))
              : props.remote.gone()
                ? t(msg("This session has ended or is no longer available."))
                : props.remote.query.isError || !props.remote.control()
                  ? t(msg("Remote control is unavailable for this session."))
                  : sessionClosed()
                    ? control().placement.kind === "local"
                      ? t(
                          msg(
                            "This coding session is closed. Reopen it with heyditto on the device to reconnect."
                          )
                        )
                      : t(msg("This coding session is closed."))
                    : control().permissionReason === "not_shared"
                      ? t(
                          msg(
                            "The session owner has not shared remote control with you."
                          )
                        )
                      : t(msg("Your access to this session has changed."))}
          </span>
          <Show when={!props.remote.query.isPending}>
            <button
              type="button"
              class="min-h-11 underline"
              onClick={() =>
                void (sessionClosed()
                  ? refreshConnection()
                  : props.remote.refetch())
              }
              disabled={
                sessionClosed() && connectionCheck()?.key === connectionKey()
              }
            >
              {sessionClosed()
                ? connectionCheck()?.key === connectionKey()
                  ? t(msg("Checking…"))
                  : t(msg("Check connection"))
                : t(msg("Check access"))}
            </button>
          </Show>
        </div>
      </Show>
      <Show when={control().capabilities.canManageAccess}>
        <button
          type="button"
          class="mb-2 min-h-11 text-sm underline"
          onClick={() => {
            props.remote.setAccessOpen(true)
          }}
        >
          <T>Remote control access</T>
        </button>
      </Show>
      <RemoteSessionAccessDialog
        remote={props.remote}
        sessionTitle={props.session?.title || props.threadId}
      />
      <Show when={canPrompt() && control().permissionReason === "granted"}>
        <p class="mb-2 text-xs text-muted-foreground">
          <T>
            Trusted terminal remote control. Input may interact with native
            permission dialogs. Shared input is text-only.
          </T>
        </p>
      </Show>
      <Show when={canPrompt() && invalidTrustedText()}>
        <p
          id="remote-control-input-restriction"
          class="mb-2 text-sm text-muted-foreground"
          role="status"
        >
          <T>
            Use regular text here. Commands and terminal control characters are
            not supported in shared input.
          </T>
        </p>
      </Show>
      <Show when={canPrompt()}>
        <div
          class="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground"
          data-testid="remote-control-strip"
        >
          <span
            class={[
              "inline-block h-2 w-2 rounded-full",
              {
                "bg-emerald-500": online(),
                "bg-zinc-400": !online(),
              },
            ]}
            aria-hidden="true"
          />
          <span class="font-medium text-foreground">
            <Show
              when={isLocal()}
              fallback={
                <Show
                  when={control().placement.kind === "cloud"}
                  fallback={<T>Remote session</T>}
                >
                  <T>Controlling Ditto Code</T>
                </Show>
              }
            >
              {t(msg("Controlling {{host}}"), {
                host: placementLabel(control()),
              })}
            </Show>
          </span>
          <span aria-hidden="true">·</span>
          <span>{harness()}</span>
          <Show when={control().mode}>
            <span aria-hidden="true">·</span>
            <span>{control().mode === "headless" ? "headless" : "TUI"}</span>
          </Show>
          <span aria-hidden="true">·</span>
          <span>{online() ? t(msg("online")) : t(msg("offline"))}</span>
          <Show when={control().lastTurn?.status === "running"}>
            <span aria-hidden="true">·</span>
            <span class="inline-flex items-center gap-1">
              <Loader2 class="h-3 w-3 animate-spin" />
              <T>running</T>
            </span>
          </Show>
        </div>
      </Show>

      <Show
        when={
          !!props.remote.scope() &&
          !draft.isDurable() &&
          (text().length > 0 || files.count() > 0)
        }
      >
        <p
          class="mb-2 rounded-md border border-border bg-muted px-3 py-2 text-sm text-foreground"
          role="alert"
          data-testid="remote-control-draft-unsaved"
        >
          <T>
            Your latest draft changes aren't saved. Keep this page open and copy
            your text before reloading.
          </T>
        </p>
      </Show>

      <Show when={!pendingSubmissions().available}>
        <div
          class="mb-2 flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted px-3 py-2 text-sm"
          role="alert"
          data-testid="remote-control-confirmations-unavailable"
        >
          <p>
            <T>
              Saved send confirmations couldn't be read. Your draft is kept.
              Check browser storage before sending.
            </T>
          </p>
          <button
            type="button"
            class="min-h-11 rounded-md border border-border px-3 py-2 focus-visible:ring-2 focus-visible:ring-ring"
            onClick={refreshIntents}
            data-testid="remote-control-check-storage"
          >
            <T>Check storage again</T>
          </button>
        </div>
      </Show>
      <Show when={matchingSubmissions().length > 0}>
        <div
          class="mb-2 flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted px-3 py-2 text-sm"
          role="alert"
          data-testid="remote-control-unconfirmed"
        >
          <p>
            <T>
              The terminal may already have this message. Check it before
              sending again; retrying could duplicate input.
            </T>
          </p>
          <button
            type="button"
            class="min-h-11 rounded-md border border-border px-3 py-2 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
            disabled={
              !canPrompt() ||
              submit.isPending ||
              preparingId() !== null ||
              acknowledging()
            }
            onClick={() => void allowRetry()}
            data-testid="remote-control-allow-retry"
          >
            <T>I checked the terminal. Allow retry</T>
          </button>
        </div>
      </Show>
      <Show when={preparationFailed()}>
        <p
          class="mb-2 text-sm text-muted-foreground"
          role="alert"
          data-testid="remote-control-prepare-failed"
        >
          <T>
            Send now couldn't be prepared safely. Your draft and attachments are
            kept. Check browser storage before trying again.
          </T>
        </p>
      </Show>
      <Show when={props.session && sessionConnectionLabel(props.session)}>
        {(label) => <p class="mb-2 text-xs text-muted-foreground">{label()}</p>}
      </Show>
      <Show when={channels() && control().lastTurn?.status === "delivered"}>
        <p class="mb-2 text-xs text-muted-foreground" role="status">
          <T>Sent to Channels. Waiting for Claude to acknowledge receipt.</T>
        </p>
      </Show>
      <Show when={channels() && control().lastTurn?.status === "running"}>
        <p class="mb-2 text-xs text-muted-foreground" role="status">
          <T>Claude is working. Press Escape in its terminal to interrupt.</T>
        </p>
      </Show>
      <Show when={control().lastTurn?.status === "unknown"}>
        <p class="mb-2 text-xs text-muted-foreground" role="status">
          <T>Waiting for the host to confirm this message's status.</T>
        </p>
      </Show>
      <Show when={unchangedAdmission() && canPrompt()}>
        <p
          class="mb-2 text-xs text-muted-foreground"
          role="status"
          data-testid="remote-control-retained-admission"
        >
          <T>
            This message was already submitted. Edit the retained draft before
            sending again.
          </T>
        </p>
      </Show>
      <Show when={!turnRunning() && control().lastTurn?.response}>
        {(response) => (
          <div
            class="mb-3 whitespace-pre-wrap text-sm"
            data-testid="remote-session-response"
            aria-live="polite"
          >
            {response()}
          </div>
        )}
      </Show>

      <Show when={tierLocked()}>
        <div
          class="mb-2 flex flex-wrap items-center gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm"
          data-testid="remote-control-tier-lock"
        >
          <span class="rounded-full bg-amber-500/20 px-2 py-0.5 text-xs font-semibold text-amber-700 dark:text-amber-300">
            {tierName()}
          </span>
          <span>
            {t(msg("Remote Control is part of the {{tier}} plan."), {
              tier: tierName(),
            })}
          </span>
          <button
            type="button"
            class="ml-auto text-sm font-medium underline"
            onClick={openUpgrade}
          >
            <T>Upgrade</T>
          </button>
        </div>
      </Show>

      <Show when={canPrompt() && !online()}>
        <div
          role="status"
          class="mb-2 flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm"
          data-testid="remote-control-host-offline"
        >
          <span>
            <Show
              when={connectionOnline() && connectionNeedsCheck()}
              fallback={
                <Show
                  when={isLocal() && control().host?.online === true}
                  fallback={t(msg("{{host}} is offline."), {
                    host: placementLabel(control()),
                  })}
                >
                  <T>This session is disconnected. The device is online.</T>
                </Show>
              }
            >
              <T>Check this session's connection before sending.</T>
            </Show>{" "}
            <Show
              when={currentMessageAccepted()}
              fallback={
                <Show
                  when={text().trim() || files.count() > 0}
                  fallback={<T>Reconnect this session before sending.</T>}
                >
                  <T>Your message has not been sent.</T>
                </Show>
              }
            >
              <Show
                when={acceptedQueueUnconfirmed()}
                fallback={<T>Your message is queued for this session.</T>}
              >
                <T>
                  Your message was accepted. Check the session before resending.
                </T>
              </Show>
            </Show>
          </span>
          <button
            type="button"
            class="min-h-11 px-2 text-sm font-medium underline disabled:opacity-50"
            onClick={() => void refreshConnection()}
            disabled={connectionCheck()?.key === connectionKey()}
          >
            {connectionCheck()?.key === connectionKey()
              ? t(msg("Checking…"))
              : t(msg("Check connection"))}
          </button>
          <Show
            when={capsuleId() && control().capabilities.canContinueInCloud}
            fallback={
              <span class="text-muted-foreground">
                <T>
                  Reopen this session with heyditto on the device to reconnect.
                </T>
              </span>
            }
          >
            <button
              type="button"
              class="ml-auto rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground disabled:opacity-50"
              disabled={
                continuing() ||
                files.count() > 0 ||
                unchangedAdmission() ||
                hasAcceptedQueue()
              }
              onClick={() => void continueInCloud()}
              data-testid="remote-control-continue-cloud"
            >
              <Show when={!continuing()} fallback={<T>Starting…</T>}>
                <T>Continue in the cloud</T>
              </Show>
            </button>
            <Show when={files.count() > 0}>
              <span class="basis-full text-muted-foreground" role="status">
                <T>Remove attachments before continuing in the cloud.</T>
              </span>
            </Show>
          </Show>
        </div>
      </Show>

      <Show keyed when={pendingPrompt()?.promptId}>
        {(promptId) => {
          // Query v6 reconciles prompt objects in place. The ID is an immutable
          // action binding; only this prompt subtree changes identity.
          const initial = pendingPrompt()!
          const previous = {
            ...initial,
            options: initial.options?.map((option) => ({ ...option })),
          }
          const prompt = () => {
            const current = pendingPrompt()
            return current?.promptId === promptId ? current : previous
          }
          return (
            <div
              class="mb-2 rounded-md border border-sky-500/40 bg-sky-500/10 px-3 py-2 text-sm"
              data-testid="remote-control-prompt"
              role="group"
              aria-label={t(msg("{{harness}} is asking"), {
                harness: harness(),
              })}
            >
              <div class="mb-1 flex items-center gap-2">
                <span class="rounded-full bg-sky-500/20 px-2 py-0.5 text-xs font-semibold text-sky-700 dark:text-sky-300">
                  {prompt().kind === "permission"
                    ? t(msg("Permission"))
                    : prompt().kind === "choice"
                      ? t(msg("Choice"))
                      : t(msg("Question"))}
                </span>
                <span class="text-xs text-muted-foreground">
                  {t(msg("{{harness}} is waiting for you"), {
                    harness: harness(),
                  })}
                </span>
              </div>
              <p class="whitespace-pre-wrap">{prompt().text}</p>
              <Show
                when={
                  (prompt().options?.length ?? 0) > 0 ||
                  prompt().kind === "permission"
                }
                fallback={
                  <form
                    class="mt-2 flex items-end gap-2"
                    onSubmit={(e) => {
                      e.preventDefault()
                      const value = promptAnswer().trim()
                      if (value) void respond(promptId, value)
                    }}
                  >
                    <input
                      type="text"
                      class="flex-1 rounded-md border border-border bg-background px-2 py-1 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      placeholder={prompt().default ?? t(msg("Your answer"))}
                      value={promptAnswer()}
                      onInput={(e) => {
                        if (pendingPrompt()?.promptId === promptId)
                          setPromptAnswerState({
                            promptId,
                            value: e.currentTarget.value,
                          })
                      }}
                      data-testid="remote-control-prompt-input"
                    />
                    <button
                      type="submit"
                      class="rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground disabled:opacity-50"
                      disabled={answer.isPending || !promptAnswer().trim()}
                      data-testid="remote-control-prompt-answer"
                    >
                      <T>Answer</T>
                    </button>
                  </form>
                }
              >
                <div class="mt-2 flex flex-wrap gap-2">
                  <For
                    each={
                      prompt().options?.length
                        ? prompt().options
                        : [
                            { id: "allow", label: t(msg("Allow")) },
                            { id: "deny", label: t(msg("Deny")) },
                          ]
                    }
                  >
                    {(option) => {
                      const optionId = option.id
                      return (
                        <button
                          type="button"
                          class={[
                            "rounded-md border border-border px-2.5 py-1 text-xs font-medium hover:bg-muted disabled:opacity-50",
                            {
                              "bg-primary text-primary-foreground border-primary":
                                option.id === prompt().default,
                            },
                          ]}
                          disabled={answer.isPending}
                          onClick={() => void respond(promptId, optionId)}
                          data-testid={`remote-control-prompt-option-${optionId}`}
                        >
                          {option.label}
                        </button>
                      )
                    }}
                  </For>
                </div>
              </Show>
            </div>
          )
        }}
      </Show>

      <Show when={failedTurn()}>
        <div
          class="mb-2 flex flex-wrap items-center gap-2 rounded-md border border-destructive/40 px-3 py-2 text-sm"
          data-testid="remote-control-failed"
          role="alert"
        >
          <CircleAlert class="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            <T>
              The remote message failed. Review the session before trying again.
            </T>
          </span>
          <Show when={recovery.failure()}>
            <button
              type="button"
              class="ml-auto min-h-11 underline disabled:opacity-50"
              disabled={!canRestoreFailure()}
              onClick={restoreFailure}
              data-testid="remote-control-restore-failed"
            >
              <T>Restore to retry</T>
            </button>
            <Show when={text() || files.count() > 0}>
              <span class="basis-full text-muted-foreground">
                <T>
                  Your current draft is kept. Clear it before restoring the
                  failed message.
                </T>
              </span>
            </Show>
          </Show>
        </div>
      </Show>

      <Show when={unsupportedTurn()}>
        {(turn) => (
          <div
            class="mb-2 flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm"
            data-testid="remote-control-unsupported"
            role="status"
          >
            <span>
              {t(msg("{{harness}} could not run that here."), {
                harness: harness(),
              })}
            </span>
            <Show when={turn().reason}>
              <span class="text-muted-foreground">{turn().reason}</span>
            </Show>
            <button
              type="button"
              class="ml-auto rounded-full p-0.5 hover:bg-muted"
              aria-label={t(msg("Dismiss"))}
              onClick={() => {
                setDismissedTurnId(turn().turnId)
              }}
            >
              <X class="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </Show>

      <Show when={paletteOpen()}>
        <ul
          class="mb-2 max-h-56 overflow-y-auto rounded-md border border-border bg-popover py-1 text-sm shadow-md"
          role="listbox"
          aria-label={t(msg("Commands"))}
          data-testid="remote-control-palette"
        >
          <Show when={paletteItems().length === 0}>
            <li class="px-3 py-1.5 text-muted-foreground">
              <T>No matching commands</T>
            </li>
          </Show>
          <For each={paletteItems()}>
            {(command, index) => (
              <li
                role="option"
                aria-selected={index() === paletteIndex() ? "true" : "false"}
                aria-disabled={unavailable(command) ? "true" : "false"}
                data-testid={`remote-control-command-${command.name}`}
                data-disabled={unavailable(command) ? "true" : undefined}
                class={[
                  "flex min-w-0 cursor-pointer items-baseline gap-2 px-3 py-1.5",
                  {
                    "bg-muted": index() === paletteIndex(),
                    "cursor-not-allowed opacity-50": unavailable(command),
                  },
                ]}
                onMouseEnter={() => {
                  setPaletteIndex(index())
                }}
                onMouseDown={(e) => {
                  e.preventDefault()
                  insertCommand(command)
                }}
              >
                <span class="shrink-0 font-mono text-foreground">
                  /{command.name}
                </span>
                <Show when={command.argsHint}>
                  <span class="font-mono text-xs text-muted-foreground">
                    {command.argsHint}
                  </span>
                </Show>
                <span class="min-w-0 truncate text-xs text-muted-foreground">
                  {unavailableReason(command) || command.description}
                </span>
                <span class="ml-auto shrink-0 rounded-full bg-muted px-1.5 text-[10px] uppercase tracking-wide text-muted-foreground">
                  {command.source}
                </span>
              </li>
            )}
          </For>
        </ul>
      </Show>

      <Show when={files.count() > 0}>
        <ul
          class="mb-2 flex flex-wrap gap-1.5"
          aria-label="Attachments"
          data-attachment-tray=""
        >
          <For each={attachments()} keyed={(attachment) => attachment.key}>
            {(a) => (
              <li class="inline-flex max-w-full items-center gap-1 rounded-full border border-border bg-muted/40 px-2 py-0.5 text-xs">
                <span class="truncate">{a().file.name}</span>
                <span
                  class="inline-flex w-4 shrink-0 justify-center"
                  role="status"
                  aria-label={
                    a().failed
                      ? t(msg("Upload failed"))
                      : a().uploaded
                        ? t(msg("Ready"))
                        : t(msg("Not uploaded"))
                  }
                >
                  <Show
                    when={a().failed}
                    fallback={
                      <Show when={a().uploaded}>
                        <Check class="h-3 w-3" />
                      </Show>
                    }
                  >
                    <CircleAlert class="h-3 w-3 text-destructive" />
                  </Show>
                </span>
                <button
                  ref={removesListItem}
                  type="button"
                  class="rounded-full p-0.5 hover:bg-muted"
                  aria-label={removeLabels().get(a().key)}
                  data-attachment-remove=""
                  onClick={(e) => removeAttachment(e, a().key)}
                >
                  <X class="h-3 w-3" />
                </button>
              </li>
            )}
          </For>
          <For each={files.missing()}>
            {(item) => (
              <li class="inline-flex max-w-full items-center gap-1 rounded-full border border-border bg-muted/40 px-2 py-0.5 text-xs">
                <span class="truncate">{item.name}</span>
                <span class="text-muted-foreground">
                  <T>Reattach</T>
                </span>
                <button
                  ref={removesListItem}
                  type="button"
                  class="rounded-full p-0.5 hover:bg-muted"
                  aria-label={removeLabels().get(item.key)}
                  data-attachment-remove=""
                  onClick={(e) => removeAttachment(e, item.key)}
                >
                  <X class="h-3 w-3" />
                </button>
              </li>
            )}
          </For>
        </ul>
      </Show>
      <Show when={files.missing().length > 0}>
        <p class="mb-2 text-sm text-muted-foreground" role="status">
          <T>
            Reattach or remove the files from your saved draft before sending.
          </T>
        </p>
      </Show>
      <Show when={canPrompt() && files.count() > 0 && !canAttach()}>
        <p
          class="mb-2 text-sm text-muted-foreground"
          role="status"
          data-testid="remote-control-attachment-restriction"
        >
          <T>Remove attachments to send text to this session.</T>
        </p>
      </Show>

      <div class="flex min-w-0 flex-wrap items-end gap-2">
        <input
          ref={(el) => {
            fileInput = el
          }}
          id="remote-control-file-input"
          type="file"
          multiple
          class="hidden"
          onChange={(e) => {
            if (e.currentTarget.files) addFiles(e.currentTarget.files)
            e.currentTarget.value = ""
          }}
        />
        <button
          type="button"
          disabled={!canAttach()}
          class="rounded-md p-2 text-muted-foreground hover:bg-muted disabled:opacity-50"
          aria-label={t(msg("Attach files"))}
          onClick={() => fileInput?.click()}
        >
          <Paperclip class="h-4 w-4" />
        </button>
        <textarea
          ref={(el) => {
            textarea = el
          }}
          id="remote-control-input"
          aria-autocomplete={
            control().capabilities.canRunCommands ? "list" : "none"
          }
          aria-expanded={paletteOpen() ? "true" : "false"}
          aria-describedby={
            !canPrompt()
              ? "remote-control-permission-status"
              : invalidTrustedText()
                ? "remote-control-input-restriction"
                : undefined
          }
          class="max-h-40 min-h-[40px] min-w-0 flex-1 resize-none rounded-md border border-border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
          rows={1}
          placeholder={t(
            channels()
              ? msg("Tell {{harness}} what to do next…")
              : msg("Tell {{harness}} what to do next, or / for commands…"),
            {
              harness: harness(),
            }
          )}
          value={text()}
          readonly={!canPrompt()}
          aria-disabled={canPrompt() ? "false" : "true"}
          onInput={(e) => {
            editText(e.currentTarget.value)
          }}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
        />
        <div
          class="flex w-full min-w-0 flex-wrap items-center justify-end gap-2 sm:w-auto"
          data-testid="remote-control-actions"
        >
          <Show
            when={
              (turnRunning() ||
                matchingSubmissions().length > 0 ||
                !pendingSubmissions().available) &&
              offerStop()
            }
          >
            <button
              type="button"
              class="inline-flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-md border border-border px-3 py-2 text-sm font-medium hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
              disabled={interrupt.isPending}
              onClick={() => void stop()}
              data-testid="remote-control-interrupt"
            >
              <Square class="h-3.5 w-3.5" aria-hidden="true" />
              <T>Stop</T>
            </button>
          </Show>
          <button
            type="button"
            class="min-h-11 min-w-11 rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
            disabled={!canSend(primaryMode())}
            onClick={() => void send(primaryMode())}
            aria-keyshortcuts="Enter"
            aria-describedby={
              primaryMode() === "steer"
                ? "remote-control-steer-dialog-note"
                : undefined
            }
            data-testid="remote-control-send"
            data-delivery-mode={primaryMode()}
          >
            <Show
              when={!uploading() && !submit.isPending}
              fallback={<Loader2 class="h-4 w-4 animate-spin" />}
            >
              {primaryMode() === "steer" ? (
                <T>Send now</T>
              ) : channels() ? (
                <T>Send to Claude</T>
              ) : turnActive() && queueAdvertised() ? (
                <T>Queue</T>
              ) : (
                <T>Send</T>
              )}
            </Show>
          </button>
          <Show when={offerSteer()}>
            <Show
              when={alternateMode() === "steer"}
              fallback={
                <button
                  type="button"
                  class="min-h-11 min-w-11 rounded-md border border-border px-3 py-2 text-sm font-medium hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                  disabled={!canSend("queue")}
                  onClick={() => void send("queue")}
                  title={t(
                    turnActive() && queueAdvertised()
                      ? msg("Queue (Ctrl+Enter)")
                      : msg("Send normally (Ctrl+Enter)")
                  )}
                  aria-keyshortcuts="Control+Enter"
                  data-testid="remote-control-send-normal"
                  data-delivery-mode="queue"
                >
                  {turnActive() && queueAdvertised() ? (
                    <T>Queue</T>
                  ) : (
                    <T>Send normally</T>
                  )}
                </button>
              }
            >
              <button
                type="button"
                class="min-h-11 min-w-11 rounded-md border border-border px-3 py-2 text-sm font-medium hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                disabled={!canSend("steer")}
                onClick={() => void send("steer")}
                title={t(msg("Send now (Ctrl+Enter)"))}
                aria-keyshortcuts="Control+Enter"
                aria-describedby="remote-control-steer-dialog-note"
                data-testid="remote-control-send-now"
                data-delivery-mode="steer"
              >
                <T>Send now</T>
              </button>
            </Show>
          </Show>
        </div>
      </div>
      <Show when={offerSteer()}>
        <p
          id="remote-control-steer-dialog-note"
          class="mt-2 text-xs text-muted-foreground"
          data-testid="remote-control-steer-dialog-note"
        >
          <T>
            After Send now, handle permission prompts and questions in the
            device’s terminal. Stop stays available.
          </T>
        </p>
      </Show>
    </div>
  )
}
