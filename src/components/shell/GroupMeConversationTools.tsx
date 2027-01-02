import { removesListItem } from "@/lib/doubleClick"
import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  onCleanup,
  Show,
} from "solid-js"
import {
  CONNECTOR_SEND_MAX_BYTES,
  CONNECTOR_SEND_MAX_FILES,
  type ConnectorAttachment,
  type ConnectorMessage,
} from "@/api/connectors"
import {
  addGroupMeAlbumMedia,
  createGroupMeAlbum,
  createGroupMeEvent,
  createGroupMePoll,
  getGroupMeAlbum,
  getGroupMeEvent,
  getGroupMePoll,
  type GroupMeAlbum,
  type GroupMeAlbumDetail,
  type GroupMeEvent,
  type GroupMePoll,
  type GroupMeRichReference,
  type GroupMeScope,
  type GroupMeTab,
  listGroupMeAlbums,
  listGroupMeEvents,
  listGroupMePins,
  listGroupMePolls,
  rsvpGroupMeEvent,
  setGroupMePin,
  voteGroupMePoll,
} from "@/api/groupme"
import { useAuth } from "@/hooks/useAuth"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { msg, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"
import {
  clearLocalDraft,
  type DraftScope,
  readLocalDraft,
  writeLocalDraft,
} from "@/lib/composerDrafts"
import {
  beginGroupMeToolIntent,
  confirmGroupMeToolIntent,
} from "@/lib/groupMeToolIntents"
import { groupMeDateTimeToISO } from "@/lib/groupMeDateTime"
import {
  groupMeDisplayDate,
  groupMeDisplayEventDate,
  groupMeDisplayTimeZone,
  groupMeInclusiveAllDayEnd,
  groupMeShiftCalendarDate,
} from "@/lib/groupMeDisplayDate"
import type { Result } from "@/types/common"
import { BrandIcon } from "./Brand"
import {
  addConnectorFiles,
  connectorFileRejectionMessage,
} from "@/lib/connectorChat"
import GroupMeRichContent from "./GroupMeRichContent"
import GroupMeMessageText from "./GroupMeMessageText"
import type { JSX } from "@solidjs/web"

export type GroupMeToolRequest = (
  | GroupMeRichReference
  | { kind: "pin"; id: string }
) & { sessionId: string; uid: string; accountVersion: number }
type Detail =
  | { kind: "pin"; value: ConnectorMessage }
  | { kind: "poll"; value: GroupMePoll }
  | { kind: "event"; value: GroupMeEvent }
  | { kind: "album"; value: GroupMeAlbumDetail }
type CatalogItem = ConnectorMessage | GroupMePoll | GroupMeEvent | GroupMeAlbum
type Page = { items: CatalogItem[]; nextCursor: string }
interface FormState {
  title: string
  options: string
  multipleChoice: boolean
  public: boolean
  expiresAt: string
  description: string
  startsAt: string
  endsAt: string
  location: string
  timeZone: string
  isAllDay: boolean
  allDayDatesSet: boolean
  allDayStartsAt: string
  allDayEndsAt: string
  videoCall: boolean
  reminders: string
}
const emptyForm = (): FormState => ({
  title: "",
  options: "\n",
  multipleChoice: false,
  public: false,
  expiresAt: "",
  description: "",
  startsAt: "",
  endsAt: "",
  location: "",
  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
  isAllDay: false,
  allDayDatesSet: false,
  allDayStartsAt: "",
  allDayEndsAt: "",
  videoCall: false,
  reminders: "",
})
const kinds: GroupMeTab[] = ["pins", "polls", "events", "albums"]
const fieldClass = "min-h-11 text-base"
const reminderMinutes = new Set([0, 5, 15, 30, 60, 120, 1440, 2880, 10080])

/** Explicitly opened, owner-scoped tools. It never requests transcript history. */
export default function GroupMeConversationTools(props: {
  sessionId: string
  canWrite: boolean
  request?: GroupMeToolRequest | null
  onRequestHandled?: () => void
  renderMedia?: (attachment: ConnectorAttachment) => JSX.Element
  onJumpToMessage?: (messageId: string) => void
  canJumpToMessage?: (messageId: string) => boolean
}) {
  const t = useT()
  const instanceId = createUniqueId()
  const panelId = `groupme-conversation-panel-${instanceId}`
  const { user, accountScopedStateVersion } = useAuth()
  const [open, setOpen] = createSignal(false)
  const [tab, setTab] = createSignal<GroupMeTab>("pins")
  const [pages, setPages] = createSignal<Partial<Record<GroupMeTab, Page>>>({})
  const staleTabs = new Map<GroupMeTab, number>()
  const [loading, setLoading] = createSignal(false)
  const [loadFailed, setLoadFailed] = createSignal(false)
  const [detail, setDetail] = createSignal<Detail | null>(null)
  const [detailReference, setDetailReference] =
    createSignal<GroupMeRichReference | null>(null)
  const [creating, setCreating] = createSignal(false)
  const [form, setForm] = createSignal<FormState>(emptyForm())
  const [busy, setBusy] = createSignal(false)
  const [validation, setValidation] = createSignal("")
  const [durable, setDurable] = createSignal(true)
  const [selectedOptions, setSelectedOptions] = createSignal<string[]>([])
  const [albumFiles, setAlbumFiles] = createSignal<File[]>([])
  const stagedAlbumFiles = new Map<string, File[]>()
  const [restoredFiles, setRestoredFiles] = createSignal<string[]>([])
  const [abandonAlbumIntent, setAbandonAlbumIntent] = createSignal<{
    actionId: string
    albumID: string
    scope: string
    view: number
  } | null>(null)
  let generation = 0
  let viewGeneration = 0
  onCleanup(() => {
    generation++
    readSequence++
    stagedAlbumFiles.clear()
  })
  let readSequence = 0
  let titleInput: HTMLInputElement | undefined
  const pollOptionInputs: HTMLInputElement[] = []
  let toolsTrigger: HTMLButtonElement | undefined
  let albumFileInput: HTMLInputElement | undefined
  const scopeKey = createMemo(
    () =>
      `${accountScopedStateVersion()}:${user()?.uid ?? ""}:${props.sessionId}`
  )
  const draftScope = (suffix: string): DraftScope | null => {
    const principal = user()
    return principal
      ? {
          accountVersion: accountScopedStateVersion(),
          uid: principal.uid,
          agentID: `__groupme-tools__:${props.sessionId}:${suffix}`,
          kgID: null,
          localOnly: true,
        }
      : null
  }
  const capture = () => {
    const principal = user()
    if (!principal) return null
    const version = generation,
      key = scopeKey(),
      accountVersion = accountScopedStateVersion()
    const view = viewGeneration
    const sameAccount = () =>
      accountVersion === accountScopedStateVersion() &&
      user()?.uid === principal.uid
    return {
      api: {
        sessionId: props.sessionId,
        user: principal,
      } satisfies GroupMeScope,
      sameAccount,
      current: () =>
        version === generation && key === scopeKey() && sameAccount(),
      viewCurrent: () =>
        version === generation &&
        key === scopeKey() &&
        sameAccount() &&
        view === viewGeneration,
    }
  }
  const label = (kind: GroupMeTab) =>
    kind === "pins"
      ? t(msg("Pins"))
      : kind === "polls"
        ? t(msg("Polls"))
        : kind === "events"
          ? t(msg("Events"))
          : t(msg("Albums"))
  const hydrateForm = (kind = tab()) => {
    const scope = draftScope(`create:${kind}`)
    const stored = scope ? readLocalDraft(scope) : null
    try {
      const defaults = emptyForm()
      const parsed: unknown = JSON.parse(stored?.prompt || "{}")
      const fields =
        parsed && typeof parsed === "object"
          ? (parsed as Record<string, unknown>)
          : {}
      const restored = Object.fromEntries(
        Object.entries(defaults).map(([key, value]) => [
          key,
          typeof fields[key] === typeof value ? fields[key] : value,
        ])
      ) as unknown as FormState
      // Older drafts stored all-day values as datetimes with an exclusive end.
      // Keep those dates, while new date inputs show the inclusive last day.
      if (restored.isAllDay && !restored.allDayDatesSet) {
        restored.allDayDatesSet = true
        restored.allDayStartsAt = restored.startsAt.slice(0, 10)
        restored.allDayEndsAt = groupMeShiftCalendarDate(
          restored.endsAt.slice(0, 10),
          -1
        )
      }
      setForm(restored)
    } catch {
      setForm(emptyForm())
    }
    setValidation("")
  }
  function changeForm<K extends keyof FormState>(key: K, value: FormState[K]) {
    changeFormFields({ [key]: value })
  }
  function changeFormFields(fields: Partial<FormState>) {
    viewGeneration++
    const updated = { ...form(), ...fields }
    setForm(updated)
    setValidation("")
    const scope = draftScope(`create:${tab()}`)
    if (scope) {
      const prior = readLocalDraft(scope)
      const meta = { ...prior?.meta }
      // Editing releases draft-clear ownership, but cannot revoke an uncertain
      // provider operation. Only an exact submitted payload may reuse its ID.
      meta.connectorRetry ??= meta.connectorSend
      delete meta.connectorSend
      setDurable(
        writeLocalDraft(scope, {
          prompt: JSON.stringify(updated),
          updatedAt: draftTime(scope),
          dirty: true,
          meta,
        })
      )
    }
  }
  createEffect(scopeKey, () => {
    generation++
    viewGeneration++
    staleTabs.clear()
    readSequence++
    setOpen(false)
    setPages({})
    setDetail(null)
    setDetailReference(null)
    setLoading(false)
    setLoadFailed(false)
    setCreating(false)
    setBusy(false)
    stagedAlbumFiles.clear()
    setAbandonAlbumIntent(null)
    setAlbumFiles([])
    setRestoredFiles([])
    setDurable(true)
    hydrateForm()
  })
  const report = (error: unknown) =>
    notifyError(error, t, {
      operation: t(msg("Couldn't update GroupMe")),
      where: "GroupMe conversation tools",
    })

  const loadPage = async (kind: GroupMeTab, more = false) => {
    const captured = capture()
    if (!captured) return
    const sequence = ++readSequence
    const mutationRevision = staleTabs.get(kind)
    const prior = pages()[kind]
    setLoading(true)
    setLoadFailed(false)
    const cursor = more ? (prior?.nextCursor ?? "") : ""
    const result =
      kind === "pins"
        ? await listGroupMePins(captured.api, cursor)
        : kind === "polls"
          ? await listGroupMePolls(captured.api, cursor)
          : kind === "events"
            ? await listGroupMeEvents(captured.api, cursor)
            : await listGroupMeAlbums(captured.api, cursor)
    if (!captured.current() || sequence !== readSequence) return
    setLoading(false)
    if (result.err) {
      setLoadFailed(true)
      report(result.err)
      return
    }
    const items = more
      ? [...(prior?.items ?? []), ...result.ok.items]
      : result.ok.items
    setPages((current) => ({
      ...current,
      [kind]: {
        items: [...new Map(items.map((item) => [item.id, item])).values()],
        nextCursor: result.ok.nextCursor,
      },
    }))
    // A GET started before a confirmed write cannot acknowledge that write.
    // Keep the catalog dirty until a read admitted after it has succeeded.
    if (staleTabs.get(kind) === mutationRevision) staleTabs.delete(kind)
  }
  const showTab = (kind: GroupMeTab) => {
    viewGeneration++
    readSequence++
    setLoading(false)
    setLoadFailed(false)
    setTab(kind)
    setDetail(null)
    setDetailReference(null)
    setCreating(false)
    setValidation("")
    setAlbumFiles([])
    setRestoredFiles([])
    hydrateForm(kind)
    if (!pages()[kind] || staleTabs.has(kind)) void loadPage(kind)
  }
  const showCreate = () => {
    viewGeneration++
    readSequence++
    setDetail(null)
    setDetailReference(null)
    setLoading(false)
    setLoadFailed(false)
    setValidation("")
    setAlbumFiles([])
    setRestoredFiles([])
    hydrateForm()
    setCreating(true)
    queueMicrotask(() => titleInput?.focus())
  }
  const showDetail = async (reference: GroupMeRichReference) => {
    viewGeneration++
    const captured = capture()
    if (!captured) return
    const sequence = ++readSequence
    setOpen(true)
    setTab(`${reference.kind}s` as GroupMeTab)
    setCreating(false)
    setDetail(null)
    setDetailReference(reference)
    setLoading(true)
    setLoadFailed(false)
    setAlbumFiles(
      reference.kind === "album"
        ? (stagedAlbumFiles.get(reference.id) ?? [])
        : []
    )
    setRestoredFiles([])
    const result =
      reference.kind === "poll"
        ? await getGroupMePoll(captured.api, reference.id)
        : reference.kind === "event"
          ? await getGroupMeEvent(captured.api, reference.id)
          : await getGroupMeAlbum(captured.api, reference.id)
    if (!captured.current() || sequence !== readSequence) return
    setLoading(false)
    if (result.err) {
      setLoadFailed(true)
      report(result.err)
      return
    }
    if (reference.kind === "poll") {
      const value = result.ok as GroupMePoll
      setDetail({ kind: "poll", value })
      setSelectedOptions(
        value.options
          .filter((option) => option.votedByMe)
          .map((option) => option.id)
      )
    } else if (reference.kind === "event")
      setDetail({ kind: "event", value: result.ok as GroupMeEvent })
    else {
      setDetail({ kind: "album", value: result.ok as GroupMeAlbumDetail })
      const scope = draftScope(`media:${reference.id}`)
      setRestoredFiles(
        scope && !stagedAlbumFiles.get(reference.id)?.length
          ? (readLocalDraft(scope)?.meta?.attachments?.map(
              (file) => file.name
            ) ?? [])
          : []
      )
    }
  }

  const draftTime = (scope: DraftScope) =>
    Math.max(Date.now(), (readLocalDraft(scope)?.updatedAt ?? 0) + 1)
  // Every async continuation must retain the complete persisted ownership
  // snapshot, including metadata and same-value edits made in another tab.
  const draftMatches = (
    scope: DraftScope,
    snapshot: ReturnType<typeof readLocalDraft>
  ) => JSON.stringify(readLocalDraft(scope)) === JSON.stringify(snapshot)
  const showPin = (message: ConnectorMessage) => {
    viewGeneration++
    readSequence++
    setDetail({ kind: "pin", value: message })
    setAlbumFiles([])
    setRestoredFiles([])
    setDetailReference(null)
    setCreating(false)
    setLoading(false)
    setLoadFailed(false)
  }

  /** A durable logical intent survives uncertainty; changing its payload creates a new operation. */
  const mutate = async <T,>(
    suffix: string,
    payload: string,
    perform: (scope: GroupMeScope, actionId: string) => Promise<Result<T>>,
    success: (value: T) => void,
    scopeOverride?: DraftScope,
    ownsBusy = false
  ) => {
    const captured = capture(),
      scope = scopeOverride ?? draftScope(suffix)
    if (!captured || !scope || !props.canWrite) return
    if (busy() && !ownsBusy) {
      setValidation(
        t(msg("Wait for the current change to finish, then try again."))
      )
      return
    }
    const prior = readLocalDraft(scope)
    const retry = prior?.meta?.connectorRetry ?? prior?.meta?.connectorSend
    setBusy(true)
    setValidation("")
    try {
      const intent = await beginGroupMeToolIntent(
        scope,
        payload,
        retry?.payload === payload ? retry.actionId : undefined
      )
      // Admission is asynchronous. A newer edit, storage write or selected
      // view must not inherit the clicked operation's old draft snapshot.
      if (!captured.viewCurrent() || !draftMatches(scope, prior)) return
      const { actionId } = intent
      const admittedAt = draftTime(scope)
      const saved = writeLocalDraft(scope, {
        prompt: prior?.prompt ?? payload,
        updatedAt: admittedAt,
        dirty: true,
        meta: {
          ...prior?.meta,
          connectorSend: { actionId, payload },
          connectorRetry: { actionId, payload },
        },
      })
      setDurable(saved)
      if (!saved) {
        setBusy(false)
        setValidation(
          t(
            msg(
              "Your changes couldn't be saved on this device. Try again before submitting."
            )
          )
        )
        return
      }
      const admittedDraft = readLocalDraft(scope)
      const result = await perform(captured.api, actionId)
      if (result.err) {
        if (captured.current()) report(result.err)
        return
      }
      // Retire the opaque operation before clearing private draft state. A
      // storage failure must leave the same exact identity available to retry.
      if (!(await confirmGroupMeToolIntent(intent))) {
        if (captured.current()) {
          setDurable(false)
          setValidation(
            t(
              msg(
                "Saved. Keep this page open and try again to confirm before making another change."
              )
            )
          )
        }
        return
      }
      // Clear only this intent. A user may have edited the form or opened another chat meanwhile.
      const stored = readLocalDraft(scope)
      const clearOrigin =
        captured.sameAccount() &&
        stored?.meta?.connectorSend?.actionId === actionId &&
        draftMatches(scope, admittedDraft)
      const ownsDraft =
        captured.sameAccount() &&
        (stored?.meta?.connectorSend?.actionId === actionId ||
          stored?.meta?.connectorRetry?.actionId === actionId)
      if (clearOrigin) {
        clearLocalDraft(scope)
        // Some browsers permit writes while refusing removal. Replace the
        // stale form/ID with an empty mirror rather than silently rehydrating it.
        if (readLocalDraft(scope)) {
          const saved = writeLocalDraft(scope, {
            prompt: "",
            updatedAt: draftTime(scope),
            dirty: true,
          })
          if (captured.current()) setDurable(saved)
        }
      } else if (captured.sameAccount() && stored) {
        const meta = { ...stored.meta }
        if (meta.connectorSend?.actionId === actionId) delete meta.connectorSend
        if (meta.connectorRetry?.actionId === actionId)
          delete meta.connectorRetry
        // A known receipt retires its retry identity even after a form edit.
        // Preserve the newer form, including text identical to the old input.
        if (
          meta.connectorSend !== stored.meta?.connectorSend ||
          meta.connectorRetry !== stored.meta?.connectorRetry
        ) {
          const saved = writeLocalDraft(scope, {
            prompt: stored.prompt,
            updatedAt: draftTime(scope),
            dirty: true,
            meta,
          })
          if (captured.current()) setDurable(saved)
        }
      }
      // Pass only an owned post-cleanup snapshot to any additional caller
      // cleanup. A different batch's draft must never inherit this receipt.
      const settledDraft =
        ownsDraft &&
        JSON.stringify(stored?.meta?.attachments) ===
          JSON.stringify(admittedDraft?.meta?.attachments)
          ? readLocalDraft(scope)
          : undefined
      // A durable confirmation can finish after navigation away and back.
      // Re-check exact draft ownership rather than the old mount generation.
      if (
        clearOrigin &&
        creating() &&
        scope.agentID === draftScope(`create:${tab()}`)?.agentID &&
        JSON.stringify(form()) === prior?.prompt
      )
        setForm(emptyForm())
      else if (
        clearOrigin &&
        detail()?.kind === "album" &&
        scope.agentID ===
          draftScope(
            `media:${(detail() as Extract<Detail, { kind: "album" }>).value.album.id}`
          )?.agentID &&
        !albumFiles().length
      )
        setRestoredFiles([])
      if (captured.current()) {
        const collection = suffix.startsWith("create:")
          ? (suffix.slice(7) as GroupMeTab)
          : suffix.startsWith("vote:")
            ? "polls"
            : suffix.startsWith("rsvp:")
              ? "events"
              : suffix.startsWith("media:")
                ? "albums"
                : "pins"
        staleTabs.set(collection, (staleTabs.get(collection) ?? 0) + 1)
        const affected: GroupMeRichReference | null = suffix.startsWith("vote:")
          ? { kind: "poll", id: suffix.slice(5) }
          : suffix.startsWith("rsvp:")
            ? { kind: "event", id: suffix.slice(5) }
            : suffix.startsWith("media:")
              ? { kind: "album", id: suffix.slice(6) }
              : null
        const selected = detail()
        const reference = !selected
          ? detailReference()
          : selected.kind === "pin"
            ? null
            : {
                kind: selected.kind,
                id:
                  selected.kind === "album"
                    ? selected.value.album.id
                    : selected.value.id,
              }
        if (captured.viewCurrent()) success(result.ok)
        else if (
          affected &&
          !creating() &&
          reference?.kind === affected.kind &&
          reference.id === affected.id
        ) {
          // Returning to the same resource does not restore the old callback's
          // ownership. Read its current state instead of replaying that receipt.
          if (open()) void showDetail(affected)
          else {
            readSequence++
            setDetail(null)
            setDetailReference(affected)
            setLoading(false)
            setLoadFailed(false)
          }
        } else if (
          open() &&
          tab() === collection &&
          !detail() &&
          !detailReference() &&
          !creating()
        )
          // The user returned to this list while the write was pending. Refresh
          // that visible catalog without replaying the old detail/form callback.
          void loadPage(collection)
        else if (
          clearOrigin &&
          creating() &&
          scope.agentID === draftScope(`create:${tab()}`)?.agentID &&
          JSON.stringify(form()) === prior?.prompt
        )
          setForm(emptyForm())
        else if (
          clearOrigin &&
          detail()?.kind === "album" &&
          scope.agentID ===
            draftScope(
              `media:${(detail() as Extract<Detail, { kind: "album" }>).value.album.id}`
            )?.agentID &&
          !albumFiles().length
        )
          setRestoredFiles([])
      }
      return { value: result.ok, actionId, settledDraft }
    } catch (error) {
      if (captured.current()) report(error)
    } finally {
      if (captured.current()) setBusy(false)
    }
  }
  const pin = (id: string, pinned: boolean) =>
    mutate(
      `pin:${id}`,
      JSON.stringify({ id, pinned }),
      (scope, actionId) => setGroupMePin(scope, id, pinned, actionId),
      () => {
        if (open() && tab() === "pins" && !detail() && !creating())
          void loadPage("pins")
      }
    )
  createEffect(
    () => props.request,
    (request) => {
      if (!request) return
      if (
        request.sessionId !== props.sessionId ||
        request.uid !== user()?.uid ||
        request.accountVersion !== accountScopedStateVersion()
      ) {
        props.onRequestHandled?.()
        return
      }
      if (request.kind === "pin") {
        viewGeneration++
        readSequence++
        setDetailReference(null)
        setLoading(false)
        setLoadFailed(false)
        setValidation("")
        setAlbumFiles([])
        setRestoredFiles([])
        setOpen(true)
        setTab("pins")
        setCreating(false)
        setDetail(null)
        const captured = capture()
        void pin(request.id, true).then((result) => {
          // A successful write already refreshes through its callback. A
          // failed write still opens a usable cold/stale collection, but
          // cannot start a read for a view the user has since left.
          if (
            !result &&
            captured?.viewCurrent() &&
            open() &&
            tab() === "pins" &&
            !detail() &&
            !creating() &&
            (!pages().pins || staleTabs.has("pins"))
          )
            void loadPage("pins")
        })
      } else void showDetail(request)
      props.onRequestHandled?.()
    }
  )

  const createResource = async (event: SubmitEvent) => {
    event.preventDefault()
    if (busy() || !props.canWrite) return
    const kind = tab(),
      draft = form(),
      scope = draftScope(`create:${kind}`)
    const title = draft.title.trim()
    if (!title) {
      setValidation(t(msg("Enter a title.")))
      titleInput?.focus()
      return
    }
    try {
      if (kind === "polls") {
        const options = draft.options
          .split("\n")
          .map((title) => title.trim())
          .filter(Boolean)
          .map((title) => ({ title }))
        if (options.length < 2 || options.length > 10) {
          setValidation(
            t(
              options.length < 2
                ? msg("Add at least two options.")
                : msg("Remove an option before creating this poll.")
            )
          )
          return
        }
        const body = {
          title,
          options,
          multipleChoice: draft.multipleChoice,
          public: draft.public,
          ...(draft.expiresAt
            ? {
                expiresAt: groupMeDateTimeToISO(
                  draft.expiresAt,
                  draft.timeZone
                ),
              }
            : {}),
        }
        await mutate(
          `create:${kind}`,
          JSON.stringify(body),
          (api, actionId) => createGroupMePoll(api, { ...body, actionId }),
          (value) => {
            setCreating(false)
            setDetail({ kind: "poll", value })
            setSelectedOptions([])
          },
          scope ?? undefined
        )
      } else if (kind === "events") {
        const start = draft.isAllDay
          ? draft.allDayStartsAt && `${draft.allDayStartsAt}T00:00`
          : draft.startsAt
        const end = draft.isAllDay
          ? draft.allDayEndsAt &&
            `${groupMeShiftCalendarDate(draft.allDayEndsAt, 1)}T00:00`
          : draft.endsAt
        if (!start) {
          setValidation(
            t(
              draft.isAllDay
                ? msg("Choose an event start date.")
                : msg("Choose an event start time.")
            )
          )
          return
        }
        const startsAt = groupMeDateTimeToISO(start, draft.timeZone)
        const endsAt = groupMeDateTimeToISO(end, draft.timeZone)
        if (endsAt && Date.parse(endsAt) <= Date.parse(startsAt)) {
          setValidation(
            t(
              draft.isAllDay
                ? msg("Choose an end date on or after the start date.")
                : msg("Choose an end time after the start time.")
            )
          )
          return
        }
        const minutes = draft.reminders
          .split(",")
          .map((value) => value.trim())
          .filter(Boolean)
          .map(Number)
        const uniqueMinutes = [...new Set(minutes)]
        if (
          uniqueMinutes.length > 2 ||
          uniqueMinutes.some((value) => !reminderMinutes.has(value))
        ) {
          setValidation(
            t(
              msg(
                "Choose up to two reminders. Clear the saved reminders to choose again."
              )
            )
          )
          return
        }
        const body = {
          title,
          description: draft.description,
          startsAt,
          ...(endsAt ? { endsAt } : {}),
          location: draft.location,
          timeZone: draft.timeZone,
          isAllDay: draft.isAllDay,
          videoCall: draft.videoCall,
          reminders: uniqueMinutes.map((value) => value * 60),
        }
        await mutate(
          `create:${kind}`,
          JSON.stringify(body),
          (api, actionId) => createGroupMeEvent(api, { ...body, actionId }),
          (value) => {
            setCreating(false)
            setDetail({ kind: "event", value })
          },
          scope ?? undefined
        )
      } else if (kind === "albums")
        await mutate(
          `create:${kind}`,
          JSON.stringify({ title }),
          (api, actionId) => createGroupMeAlbum(api, title, actionId),
          (value) => {
            setCreating(false)
            setDetail({ kind: "album", value })
            setAlbumFiles([])
            setRestoredFiles([])
          },
          scope ?? undefined
        )
    } catch (error) {
      if (error instanceof RangeError)
        setValidation(t(msg("Check the dates and try again.")))
      else report(error)
    }
  }
  const readAlbumUploadIntent = () => {
    const selected = detail()
    const scope =
      selected?.kind === "album"
        ? draftScope(`media:${selected.value.album.id}`)
        : null
    const meta = scope ? readLocalDraft(scope)?.meta : undefined
    return meta?.connectorRetry ?? meta?.connectorSend
  }
  const albumUploadIntent = createMemo(() => {
    // Local draft writes are synchronous; refresh the view after settlement.
    // Event handlers read the store directly, including between reactive flushes.
    busy()
    durable()
    albumFiles()
    return readAlbumUploadIntent()
  })
  const canAbandonAlbumIntent = () => {
    const requested = abandonAlbumIntent()
    const selected = detail()
    return (
      !!requested &&
      requested.scope === scopeKey() &&
      requested.view === viewGeneration &&
      selected?.kind === "album" &&
      requested.albumID === selected.value.album.id &&
      requested.actionId === albumUploadIntent()?.actionId
    )
  }
  const requestNewAlbumUpload = () => {
    const selected = detail()
    const intent = readAlbumUploadIntent()
    if (selected?.kind !== "album" || !intent || busy() || !props.canWrite)
      return
    setAbandonAlbumIntent({
      actionId: intent.actionId,
      albumID: selected.value.album.id,
      scope: scopeKey(),
      view: viewGeneration,
    })
  }
  const abandonCurrentAlbumUpload = async () => {
    const requested = abandonAlbumIntent()
    const selected = detail()
    // Re-read durable identity at the event boundary, including between flushes.
    if (
      !requested ||
      !canAbandonAlbumIntent() ||
      requested.actionId !== readAlbumUploadIntent()?.actionId ||
      selected?.kind !== "album" ||
      busy() ||
      !props.canWrite
    )
      return
    const scope = draftScope(`media:${selected.value.album.id}`)
    const stored = scope && readLocalDraft(scope)
    if (!scope || !stored) return
    const captured = capture()
    const priorIntent =
      stored.meta?.connectorRetry ?? stored.meta?.connectorSend
    if (!captured || priorIntent?.actionId !== requested.actionId) return
    setBusy(true)
    try {
      // The warning explicitly authorizes a different operation, even for the
      // same bytes. Retire its opaque fence before dropping the private marker.
      const intent = await beginGroupMeToolIntent(
        scope,
        priorIntent.payload,
        requested.actionId
      )
      if (
        intent.actionId !== requested.actionId ||
        !(await confirmGroupMeToolIntent(intent))
      ) {
        if (captured.current()) setDurable(false)
        return
      }
      if (
        !captured.viewCurrent() ||
        !canAbandonAlbumIntent() ||
        !draftMatches(scope, stored)
      )
        return
      const meta = { ...stored.meta }
      if (meta.connectorSend?.actionId === requested.actionId)
        delete meta.connectorSend
      if (meta.connectorRetry?.actionId === requested.actionId)
        delete meta.connectorRetry
      const files = [...albumFiles()]
      if (files.length)
        meta.attachments = files.map((file) => ({
          name: file.name,
          size: file.size,
          type: file.type,
        }))
      else delete meta.attachments
      const saved = writeLocalDraft(scope, {
        prompt: stored.prompt,
        updatedAt: draftTime(scope),
        dirty: true,
        meta,
      })
      setDurable(saved)
      if (!saved) return
      // This is a deliberate local abandonment, never a provider receipt/delete.
      if (files.length) stagedAlbumFiles.set(selected.value.album.id, files)
      else stagedAlbumFiles.delete(selected.value.album.id)
      setAlbumFiles(files)
      setRestoredFiles([])
      setAbandonAlbumIntent(null)
      setValidation("")
    } catch (error) {
      if (captured.current()) report(error)
    } finally {
      if (captured.current()) setBusy(false)
    }
  }

  const unresolvedAlbumMessage = () =>
    t(
      msg(
        "Retry the original photos before adding more. If needed, remove the selection and attach the same photos again."
      )
    )
  const stageAlbumFiles = (files: File[]) => {
    const selected = detail()
    if (selected?.kind !== "album" || files.length === 0) return
    if (readAlbumUploadIntent() && albumFiles().length) {
      setValidation(unresolvedAlbumMessage())
      return
    }
    if (
      files.some((file) =>
        file.type
          ? !file.type.startsWith("image/")
          : !/\.(avif|bmp|gif|hei[cf]|jpe?g|png|svg|tiff?|webp)$/i.test(
              file.name
            )
      )
    ) {
      setValidation(t(msg("Choose image files for this album.")))
      return
    }
    const selection = addConnectorFiles(albumFiles(), files, {
      maxFiles: CONNECTOR_SEND_MAX_FILES,
      maxBytes: CONNECTOR_SEND_MAX_BYTES,
    })
    if (selection.rejection) {
      setValidation(connectorFileRejectionMessage(selection, t))
      return
    }
    viewGeneration++
    setValidation("")
    stagedAlbumFiles.set(selected.value.album.id, selection.files)
    setAlbumFiles(selection.files)
    setRestoredFiles([])
    const scope = draftScope(`media:${selected.value.album.id}`)
    // Reattachment cannot rewrite the unresolved batch's original references.
    // Its complete byte fingerprint is checked before another request is sent.
    if (scope && !readAlbumUploadIntent())
      setDurable(
        writeLocalDraft(scope, {
          prompt: "",
          updatedAt: draftTime(scope),
          dirty: true,
          meta: {
            ...readLocalDraft(scope)?.meta,
            attachments: selection.files.map((file) => ({
              name: file.name,
              size: file.size,
              type: file.type,
            })),
          },
        })
      )
  }
  const uploadAlbumMedia = async () => {
    const selected = detail(),
      captured = capture(),
      files = albumFiles()
    if (
      selected?.kind !== "album" ||
      !files.length ||
      busy() ||
      loading() ||
      !captured ||
      !props.canWrite
    )
      return
    // Hash before intent admission: equal names and sizes alone do not identify file bytes.
    setBusy(true)
    try {
      const hashes: {
        name: string
        size: number
        type: string
        sha256: string
      }[] = []
      for (const file of files) {
        hashes.push({
          name: file.name,
          size: file.size,
          type: file.type,
          sha256: Array.from(
            new Uint8Array(
              await crypto.subtle.digest("SHA-256", await file.arrayBuffer())
            ),
            (byte) => byte.toString(16).padStart(2, "0")
          ).join(""),
        })
        if (
          !captured.viewCurrent() ||
          detail() !== selected ||
          !props.canWrite ||
          albumFiles() !== files
        )
          return
      }
      if (
        !captured.viewCurrent() ||
        detail() !== selected ||
        !props.canWrite ||
        albumFiles() !== files
      )
        return
      const payload = JSON.stringify({
        albumId: selected.value.album.id,
        files: hashes,
      })
      const scope = draftScope(`media:${selected.value.album.id}`)
      const meta = scope ? readLocalDraft(scope)?.meta : undefined
      const retry = meta?.connectorRetry ?? meta?.connectorSend
      if (retry && retry.payload !== payload) {
        setValidation(unresolvedAlbumMessage())
        return
      }
      const receipt = await mutate(
        `media:${selected.value.album.id}`,
        payload,
        (scope, actionId) =>
          addGroupMeAlbumMedia(scope, selected.value.album.id, files, actionId),
        (value) => {
          setDetail({ kind: "album", value })
        },
        undefined,
        true
      )
      // A view change cannot make provider-committed files available to send
      // again. Retire only the exact selection owned by this request.
      const current = detail(),
        reference = detailReference()
      const sameAlbumView =
        (current?.kind === "album" &&
          current.value.album.id === selected.value.album.id) ||
        (!current &&
          reference?.kind === "album" &&
          reference.id === selected.value.album.id)
      if (receipt && captured.current()) {
        const staged = stagedAlbumFiles.get(selected.value.album.id) ?? []
        const remaining = staged.filter((file) => !files.includes(file))
        if (remaining.length === staged.length) return
        if (remaining.length)
          stagedAlbumFiles.set(selected.value.album.id, remaining)
        else stagedAlbumFiles.delete(selected.value.album.id)
        if (sameAlbumView) {
          setAlbumFiles(remaining)
          if (staged === files) setRestoredFiles([])
          if (!remaining.length && albumFileInput) albumFileInput.value = ""
        }
        const scope = draftScope(`media:${selected.value.album.id}`)
        const stored = scope && readLocalDraft(scope)
        if (
          scope &&
          stored &&
          receipt.settledDraft &&
          draftMatches(scope, receipt.settledDraft)
        ) {
          const meta = {
            ...stored.meta,
            attachments: remaining.map((file) => ({
              name: file.name,
              size: file.size,
              type: file.type,
            })),
          }
          if (meta.connectorSend?.actionId === receipt.actionId)
            delete meta.connectorSend
          setDurable(
            writeLocalDraft(scope, {
              prompt: stored.prompt,
              updatedAt: draftTime(scope),
              dirty: true,
              meta,
            })
          )
        }
      }
    } catch (error) {
      if (captured.current()) report(error)
    } finally {
      if (captured.current()) setBusy(false)
    }
  }
  const removeSelectedPhotos = () => {
    const selected = detail()
    if (selected?.kind !== "album" || busy()) return
    viewGeneration++
    stagedAlbumFiles.delete(selected.value.album.id)
    setAlbumFiles([])
    setRestoredFiles([])
    if (albumFileInput) albumFileInput.value = ""
    const scope = draftScope(`media:${selected.value.album.id}`)
    if (scope) {
      const meta = { ...readLocalDraft(scope)?.meta }
      meta.connectorRetry ??= meta.connectorSend
      delete meta.connectorSend
      if (!meta.connectorRetry) delete meta.attachments
      setDurable(
        writeLocalDraft(scope, {
          prompt: "",
          updatedAt: draftTime(scope),
          dirty: true,
          meta,
        })
      )
    }
  }
  const loadAlbumMore = async () => {
    const selected = detail(),
      captured = capture()
    if (
      selected?.kind !== "album" ||
      !selected.value.nextCursor ||
      !captured ||
      loading() ||
      busy()
    )
      return
    const sequence = ++readSequence
    setLoading(true)
    const result = await getGroupMeAlbum(
      captured.api,
      selected.value.album.id,
      selected.value.nextCursor
    )
    if (!captured.current() || sequence !== readSequence) return
    // This read owns the loading indicator even if a concurrent upload has
    // replaced its detail. It must release the indicator without adopting
    // that now-stale page or clearing another view's newer request.
    setLoading(false)
    if (detail() !== selected) return
    if (result.err) {
      report(result.err)
      return
    }
    const media = new Map<string, ConnectorAttachment>()
    const items: ConnectorAttachment[] = []
    for (const item of [...selected.value.items, ...result.ok.items]) {
      if (!item.sourceId) {
        items.push(item)
        continue
      }
      if (!media.has(item.sourceId)) items.push(item)
      media.set(item.sourceId, item)
    }
    setDetail({
      kind: "album",
      value: {
        ...result.ok,
        // Preserve the first position, adopting the latest canonical media.
        // ID-less attachments cannot safely be treated as the same photo.
        items: items.map((item) =>
          item.sourceId ? media.get(item.sourceId)! : item
        ),
      },
    })
  }
  const displayDate = (value: string) =>
    groupMeDisplayDate(value) || t(msg("Date unavailable"))
  const displayEventDate = (event: GroupMeEvent) => {
    const date = groupMeDisplayEventDate(event) || t(msg("Date unavailable"))
    if (event.isAllDay) return t(msg("{{date}} · All day"), { date })
    if (event.timeZone) {
      try {
        const eventZone = new Intl.DateTimeFormat(undefined, {
          timeZone: event.timeZone,
        }).resolvedOptions().timeZone
        const viewerZone = Intl.DateTimeFormat().resolvedOptions().timeZone
        const timeZone = groupMeDisplayTimeZone(event.timeZone, event.startsAt)
        if (eventZone !== viewerZone && timeZone)
          return t(msg("{{date}} · {{timeZone}}"), { date, timeZone })
      } catch {
        // An invalid provider zone must not expose its raw identifier.
      }
    }
    return date
  }
  const pollOptions = createMemo(() => {
    const options = form().options.split(/\r?\n/)
    return options.length < 2 ? [...options, ""] : options
  })
  const changePollOption = (index: number, value: string) => {
    const options = [...pollOptions()]
    options[index] = value
    changeForm("options", options.join("\n"))
  }
  const selectedReminders = createMemo(() =>
    form()
      .reminders.split(",")
      .map((value) => value.trim())
      .filter(Boolean)
  )
  const invalidSavedReminders = createMemo(
    () =>
      selectedReminders().length > 2 ||
      selectedReminders().some((value) => !reminderMinutes.has(Number(value)))
  )
  const changeReminder = (index: number, value: string) => {
    const values = [...selectedReminders()]
    values[index] = value
    changeForm("reminders", [...new Set(values.filter(Boolean))].join(","))
  }
  const reminderChoices = () => [
    { value: "", label: t(msg("None")) },
    { value: "0", label: t(msg("At the start")) },
    { value: "5", label: t(msg("5 minutes before")) },
    { value: "15", label: t(msg("15 minutes before")) },
    { value: "30", label: t(msg("30 minutes before")) },
    { value: "60", label: t(msg("1 hour before")) },
    { value: "120", label: t(msg("2 hours before")) },
    { value: "1440", label: t(msg("1 day before")) },
    { value: "2880", label: t(msg("2 days before")) },
    { value: "10080", label: t(msg("1 week before")) },
  ]
  const formLabel = () =>
    tab() === "polls"
      ? t(msg("Create poll"))
      : tab() === "events"
        ? t(msg("Create event"))
        : t(msg("Create album"))
  const CheckField = (field: { name: keyof FormState; text: string }) => (
    <label class="flex min-h-11 items-center gap-2 text-sm">
      <input
        type="checkbox"
        checked={Boolean(form()[field.name])}
        onChange={(event) =>
          changeForm(field.name, event.currentTarget.checked)
        }
      />
      {field.text}
    </label>
  )
  return (
    <div
      class="shrink-0 border-b border-border bg-background"
      data-testid="groupme-conversation-tools"
    >
      <div class="flex items-center justify-end px-3">
        <Button
          variant="ghost"
          ref={(element) => {
            toolsTrigger = element
          }}
          class="min-h-11"
          aria-expanded={open() ? "true" : "false"}
          aria-controls={open() ? panelId : undefined}
          onClick={() => {
            viewGeneration++
            readSequence++
            setLoading(false)
            setLoadFailed(false)
            const next = !open()
            setOpen(next)
            if (next && creating()) hydrateForm()
            else if (next && !detail()) {
              const reference = detailReference()
              if (reference) void showDetail(reference)
              else void loadPage(tab())
            }
          }}
        >
          <BrandIcon name="info" size={16} aria-hidden="true" />
          {t(msg("Group details"))}
        </Button>
      </div>
      <Show when={open()}>
        <section
          id={panelId}
          aria-label={t(msg("Group details"))}
          class="max-h-[55dvh] overflow-y-auto border-t border-border p-3 sm:p-4"
        >
          <nav
            aria-label={t(msg("GroupMe tools"))}
            class="flex flex-wrap gap-1"
          >
            <For each={kinds}>
              {(kind) => (
                <Button
                  variant={tab() === kind ? "secondary" : "ghost"}
                  class="min-h-11"
                  aria-current={tab() === kind ? "page" : undefined}
                  onClick={() => showTab(kind)}
                >
                  {label(kind)}
                </Button>
              )}
            </For>
            <Button
              variant="ghost"
              class="ms-auto min-h-11"
              aria-label={t(msg("Close group details"))}
              onClick={() => {
                viewGeneration++
                readSequence++
                setLoading(false)
                setLoadFailed(false)
                setOpen(false)
                queueMicrotask(() => toolsTrigger?.focus())
              }}
            >
              <BrandIcon name="close" size={16} aria-hidden="true" />
            </Button>
          </nav>
          <Show when={!durable()}>
            <p role="status" class="py-2 text-sm">
              {t(
                msg(
                  "Your changes couldn't be saved on this device. Keep this page open."
                )
              )}
            </p>
          </Show>
          <Show when={validation()}>
            <p role="alert" class="py-2 text-sm">
              {validation()}
            </p>
          </Show>
          <Show when={loading()}>
            <p role="status" class="py-3 text-sm text-muted-foreground">
              {t(msg("Loading…"))}
            </p>
          </Show>
          <Show when={loadFailed()}>
            <div role="status" class="py-3">
              <p class="text-sm">
                {t(msg("Couldn't load these group details."))}
              </p>
              <Button
                variant="outline"
                class="mt-2 min-h-11"
                onClick={() => {
                  const reference = detailReference()
                  if (reference) void showDetail(reference)
                  else void loadPage(tab())
                }}
              >
                {t(msg("Try again"))}
              </Button>
            </div>
          </Show>
          <Show when={!creating() && !detail()}>
            <div class="flex flex-wrap items-center justify-between gap-2 py-3">
              <h2 class="text-base font-semibold">{label(tab())}</h2>
              <Button
                variant="ghost"
                class="min-h-11"
                aria-label={`${t(msg("Refresh"))} ${label(tab())}`}
                disabled={loading()}
                onClick={() => {
                  viewGeneration++
                  void loadPage(tab())
                }}
              >
                {t(msg("Refresh"))}
              </Button>
              <Show when={tab() !== "pins"}>
                <Button
                  variant="outline"
                  class="min-h-11"
                  disabled={!props.canWrite || busy()}
                  onClick={showCreate}
                >
                  {formLabel()}
                </Button>
              </Show>
            </div>
            <Show when={pages()[tab()]?.items.length === 0 && !loading()}>
              <p class="py-3 text-sm text-muted-foreground">
                {tab() === "pins"
                  ? t(
                      msg(
                        "Pin a message from its message menu to keep it here."
                      )
                    )
                  : tab() === "polls"
                    ? t(msg("No polls in this conversation yet."))
                    : tab() === "events"
                      ? t(msg("No events in this conversation yet."))
                      : t(msg("No albums in this conversation yet."))}
              </p>
            </Show>
            <ul class="divide-y divide-border">
              <For each={pages()[tab()]?.items ?? []}>
                {(item) => (
                  <li class="flex min-w-0 items-center gap-2 py-2">
                    <Button
                      variant="ghost"
                      class="min-h-11 min-w-0 flex-1 justify-start whitespace-normal text-start break-words [overflow-wrap:anywhere]"
                      onClick={() =>
                        tab() === "pins"
                          ? showPin(item as ConnectorMessage)
                          : void showDetail({
                              kind:
                                tab() === "polls"
                                  ? "poll"
                                  : tab() === "events"
                                    ? "event"
                                    : "album",
                              id: item.id,
                            })
                      }
                    >
                      {"title" in item
                        ? item.title
                        : item.text || t(msg("Attachment message"))}
                    </Button>
                    <Show when={tab() === "pins"}>
                      <Button
                        variant="outline"
                        class="min-h-11"
                        disabled={!props.canWrite || busy()}
                        onClick={() =>
                          void pin((item as ConnectorMessage).messageId, false)
                        }
                      >
                        {t(msg("Unpin"))}
                      </Button>
                    </Show>
                  </li>
                )}
              </For>
            </ul>
            <Show when={pages()[tab()]?.nextCursor}>
              <Button
                variant="outline"
                class="mt-2 min-h-11"
                disabled={loading()}
                onClick={() => void loadPage(tab(), true)}
              >
                {t(msg("Load more"))}
              </Button>
            </Show>
          </Show>
          <Show when={creating()}>
            <form
              class="mx-auto max-w-xl space-y-3 py-3"
              onSubmit={(event) => void createResource(event)}
              aria-label={formLabel()}
            >
              <h2 class="text-base font-semibold">{formLabel()}</h2>
              <label class="block space-y-1 text-sm">
                <span>{t(msg("Title"))}</span>
                <Input
                  ref={(element) => {
                    titleInput = element
                  }}
                  class={fieldClass}
                  value={form().title}
                  onInput={(event) =>
                    changeForm("title", event.currentTarget.value)
                  }
                  required
                />
              </label>
              <Show when={tab() === "polls"}>
                <div class="space-y-3">
                  <For keyed={false} each={pollOptions()}>
                    {(option, index) => (
                      <div class="flex items-end gap-2">
                        <label class="min-w-0 flex-1 space-y-1 text-sm">
                          <span>
                            {t(msg("Option {{number}}"), { number: index + 1 })}
                          </span>
                          <Input
                            ref={(element) => {
                              pollOptionInputs[index] = element
                            }}
                            class={fieldClass}
                            value={option()}
                            onInput={(event) =>
                              changePollOption(index, event.currentTarget.value)
                            }
                            required={index < 2}
                          />
                        </label>
                        <Show when={pollOptions().length > 2}>
                          <Button
                            ref={removesListItem}
                            type="button"
                            variant="ghost"
                            class="min-h-11 min-w-11 shrink-0"
                            aria-label={t(msg("Remove option {{number}}"), {
                              number: index + 1,
                            })}
                            onClick={() => {
                              changeForm(
                                "options",
                                pollOptions()
                                  .filter((_, position) => position !== index)
                                  .join("\n")
                              )
                              queueMicrotask(() =>
                                pollOptionInputs[
                                  Math.min(index, pollOptions().length - 1)
                                ]?.focus()
                              )
                            }}
                          >
                            <BrandIcon
                              name="close"
                              size={16}
                              aria-hidden="true"
                            />
                          </Button>
                        </Show>
                      </div>
                    )}
                  </For>
                  <Button
                    type="button"
                    variant="outline"
                    class="min-h-11"
                    disabled={pollOptions().length >= 10}
                    onClick={() => {
                      const index = pollOptions().length
                      changeForm("options", [...pollOptions(), ""].join("\n"))
                      queueMicrotask(() => pollOptionInputs[index]?.focus())
                    }}
                  >
                    <BrandIcon name="plus" size={16} aria-hidden="true" />
                    {t(msg("Add option"))}
                  </Button>
                </div>
                <CheckField
                  name="multipleChoice"
                  text={t(msg("Allow multiple choices"))}
                />
                <CheckField name="public" text={t(msg("Show who voted"))} />
                <label class="block space-y-1 text-sm">
                  <span>{t(msg("Close voting at (optional)"))}</span>
                  <Input
                    type="datetime-local"
                    class={fieldClass}
                    value={form().expiresAt}
                    onInput={(event) =>
                      changeForm("expiresAt", event.currentTarget.value)
                    }
                  />
                </label>
              </Show>
              <Show when={tab() === "polls" && form().expiresAt}>
                <p class="text-xs text-muted-foreground">
                  {groupMeDisplayTimeZone(form().timeZone)}
                </p>
              </Show>
              <Show when={tab() === "events"}>
                <label class="block space-y-1 text-sm">
                  <span>{t(msg("Description"))}</span>
                  <Textarea
                    class="text-base"
                    value={form().description}
                    onInput={(event) =>
                      changeForm("description", event.currentTarget.value)
                    }
                  />
                </label>
                <label class="flex min-h-11 items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={form().isAllDay}
                    onChange={(event) => {
                      const checked = event.currentTarget.checked
                      const draft = form()
                      // Switching modes must not destroy a timed draft. The
                      // all-day calendar values have their own durable fields.
                      changeFormFields({
                        isAllDay: checked,
                        ...(checked && !draft.allDayDatesSet
                          ? {
                              allDayDatesSet: true,
                              allDayStartsAt: draft.startsAt.slice(0, 10),
                              allDayEndsAt: groupMeInclusiveAllDayEnd(
                                draft.endsAt
                              ),
                            }
                          : {}),
                      })
                    }}
                  />
                  {t(msg("All-day event"))}
                </label>
                <div class="grid gap-3 sm:grid-cols-2">
                  <label class="block space-y-1 text-sm">
                    <span>{t(msg("Starts"))}</span>
                    <Input
                      type={form().isAllDay ? "date" : "datetime-local"}
                      class={fieldClass}
                      value={
                        form().isAllDay
                          ? form().allDayStartsAt
                          : form().startsAt
                      }
                      onInput={(event) =>
                        changeForm(
                          form().isAllDay ? "allDayStartsAt" : "startsAt",
                          event.currentTarget.value
                        )
                      }
                      required
                    />
                  </label>
                  <label class="block space-y-1 text-sm">
                    <span>{t(msg("Ends (optional)"))}</span>
                    <Input
                      type={form().isAllDay ? "date" : "datetime-local"}
                      class={fieldClass}
                      value={
                        form().isAllDay ? form().allDayEndsAt : form().endsAt
                      }
                      onInput={(event) =>
                        changeForm(
                          form().isAllDay ? "allDayEndsAt" : "endsAt",
                          event.currentTarget.value
                        )
                      }
                    />
                  </label>
                </div>
                <p class="text-xs text-muted-foreground">
                  {groupMeDisplayTimeZone(form().timeZone)}
                </p>
                <label class="block space-y-1 text-sm">
                  <span>{t(msg("Location"))}</span>
                  <Input
                    class={fieldClass}
                    value={form().location}
                    onInput={(event) =>
                      changeForm("location", event.currentTarget.value)
                    }
                  />
                </label>
                <CheckField
                  name="videoCall"
                  text={t(msg("Add a video call"))}
                />
                <div class="grid gap-3 sm:grid-cols-2">
                  <For each={selectedReminders().length ? [0, 1] : [0]}>
                    {(index) => (
                      <label class="block space-y-1 text-sm">
                        <span>
                          {index === 0
                            ? t(msg("Reminder"))
                            : t(msg("Second reminder"))}
                        </span>
                        <select
                          class="min-h-11 w-full rounded-md border border-input bg-background px-3 text-base focus-visible:outline-2 focus-visible:outline-ring"
                          value={selectedReminders()[index] ?? ""}
                          onChange={(event) =>
                            changeReminder(index, event.currentTarget.value)
                          }
                        >
                          <For each={reminderChoices()}>
                            {(choice) => (
                              <option value={choice.value}>
                                {choice.label}
                              </option>
                            )}
                          </For>
                        </select>
                      </label>
                    )}
                  </For>
                </div>
                <Show when={invalidSavedReminders()}>
                  <div role="status" class="space-y-1 text-sm">
                    <p>{t(msg("Choose your reminders again."))}</p>
                    <Button
                      variant="outline"
                      class="min-h-11"
                      onClick={() => changeForm("reminders", "")}
                    >
                      {t(msg("Clear saved reminders"))}
                    </Button>
                  </div>
                </Show>
              </Show>
              <div class="flex flex-wrap gap-2">
                <Button
                  type="submit"
                  class="min-h-11"
                  disabled={busy() || !props.canWrite}
                >
                  {busy() ? t(msg("Saving…")) : formLabel()}
                </Button>
                <Button
                  variant="ghost"
                  class="min-h-11"
                  onClick={() => showTab(tab())}
                >
                  {t(msg("Back"))}
                </Button>
              </div>
            </form>
          </Show>
          <Show when={detail()}>
            {(selected) => (
              <div class="space-y-3 py-3">
                <Button
                  variant="ghost"
                  class="min-h-11"
                  onClick={() => showTab(tab())}
                >
                  <BrandIcon name="back" size={16} aria-hidden="true" />
                  {label(tab())}
                </Button>
                <Show
                  when={
                    selected().kind === "pin"
                      ? (selected() as Extract<Detail, { kind: "pin" }>).value
                      : null
                  }
                >
                  {(message) => (
                    <div class="space-y-3">
                      <h2 class="text-base font-semibold">
                        {t(msg("Pinned message"))}
                      </h2>
                      <p class="text-sm text-muted-foreground">
                        {message().senderName || t(msg("GroupMe member"))}
                        <Show when={message().sentAt}>
                          {" "}
                          · {displayDate(message().sentAt)}
                        </Show>
                      </p>
                      <Show
                        when={message().attachments?.some(
                          (attachment) => attachment.type === "emoji"
                        )}
                        fallback={
                          <Show when={message().text}>
                            <p class="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                              {message().text}
                            </p>
                          </Show>
                        }
                      >
                        <GroupMeMessageText
                          text={message().text}
                          attachments={message().attachments ?? []}
                          identity={`${scopeKey()}\u0000${accountScopedStateVersion()}\u0000${message().id}`}
                        />
                      </Show>
                      <For
                        each={(message().attachments ?? []).filter(
                          (attachment) => attachment.type !== "emoji"
                        )}
                      >
                        {(attachment) => (
                          <div class="min-w-0">
                            <Show
                              when={[
                                "poll",
                                "event",
                                "album",
                                "unsupported",
                              ].includes(attachment.type)}
                              fallback={
                                props.renderMedia?.(attachment) ?? (
                                  <p class="text-sm break-words">
                                    {attachment.name ||
                                      t(msg("Attachment message"))}
                                  </p>
                                )
                              }
                            >
                              <GroupMeRichContent
                                attachment={attachment}
                                onOpen={(reference) =>
                                  void showDetail(reference)
                                }
                              />
                            </Show>
                          </div>
                        )}
                      </For>
                      <Show
                        when={props.canJumpToMessage?.(message().messageId)}
                        fallback={
                          <p class="text-sm text-muted-foreground">
                            {t(
                              msg(
                                "This message isn't currently shown in the chat."
                              )
                            )}
                          </p>
                        }
                      >
                        <Button
                          variant="outline"
                          class="min-h-11"
                          onClick={() =>
                            props.onJumpToMessage?.(message().messageId)
                          }
                        >
                          {t(msg("Go to message"))}
                        </Button>
                      </Show>
                    </div>
                  )}
                </Show>
                <Show
                  when={
                    selected().kind === "poll"
                      ? (selected() as Extract<Detail, { kind: "poll" }>).value
                      : null
                  }
                >
                  {(poll) => (
                    <>
                      <h2 class="text-base font-semibold break-words [overflow-wrap:anywhere]">
                        {poll().title}
                      </h2>
                      <p class="text-sm text-muted-foreground">
                        {poll().closed
                          ? t(msg("Voting closed"))
                          : poll().multipleChoice
                            ? t(msg("Choose one or more options."))
                            : t(msg("Choose one option."))}
                      </p>
                      <fieldset
                        disabled={poll().closed || busy() || !props.canWrite}
                        class="min-w-0 space-y-1"
                      >
                        <legend class="sr-only">{poll().title}</legend>
                        <For each={poll().options}>
                          {(option) => (
                            <label class="flex min-h-11 items-center gap-3 rounded-md px-2 hover:bg-accent">
                              <input
                                type={
                                  poll().multipleChoice ? "checkbox" : "radio"
                                }
                                name={`groupme-vote-${instanceId}-${poll().id}`}
                                value={option.id}
                                checked={selectedOptions().includes(option.id)}
                                onChange={(event) =>
                                  setSelectedOptions((current) =>
                                    poll().multipleChoice
                                      ? event.currentTarget.checked
                                        ? [...current, option.id]
                                        : current.filter(
                                            (id) => id !== option.id
                                          )
                                      : [option.id]
                                  )
                                }
                              />
                              <span class="min-w-0 flex-1 break-words [overflow-wrap:anywhere]">
                                {option.title}
                              </span>
                              <span class="text-sm tabular-nums">
                                {option.voteCount}
                              </span>
                            </label>
                          )}
                        </For>
                      </fieldset>
                      <p class="text-xs text-muted-foreground">
                        {t(
                          poll().totalVotes === 1
                            ? msg("{{count}} vote")
                            : msg("{{count}} votes"),
                          { count: poll().totalVotes }
                        )}
                        <Show when={poll().expiresAt}>
                          {" "}
                          ·{" "}
                          {t(
                            poll().closed
                              ? msg("Closed {{date}}")
                              : msg("Closes {{date}}"),
                            { date: displayDate(poll().expiresAt) }
                          )}
                        </Show>
                      </p>
                      <Button
                        class="min-h-11"
                        disabled={
                          poll().closed ||
                          busy() ||
                          !props.canWrite ||
                          selectedOptions().length === 0
                        }
                        onClick={() => {
                          const id = poll().id
                          const optionIds = [...selectedOptions()]
                          void mutate(
                            `vote:${id}`,
                            JSON.stringify({ optionIds }),
                            (scope, actionId) =>
                              voteGroupMePoll(scope, id, optionIds, actionId),
                            (value) => {
                              setDetail({ kind: "poll", value })
                              setSelectedOptions(
                                value.options
                                  .filter((option) => option.votedByMe)
                                  .map((option) => option.id)
                              )
                            }
                          )
                        }}
                      >
                        {busy() ? t(msg("Saving…")) : t(msg("Vote"))}
                      </Button>
                    </>
                  )}
                </Show>
                <Show
                  when={
                    selected().kind === "event"
                      ? (selected() as Extract<Detail, { kind: "event" }>).value
                      : null
                  }
                >
                  {(event) => (
                    <>
                      <h2 class="text-base font-semibold break-words [overflow-wrap:anywhere]">
                        {event().title}
                      </h2>
                      <p class="text-sm">{displayEventDate(event())}</p>
                      <Show when={event().location}>
                        <p class="text-sm break-words">{event().location}</p>
                      </Show>
                      <Show when={event().description}>
                        <p class="text-sm whitespace-pre-wrap break-words">
                          {event().description}
                        </p>
                      </Show>
                      <p class="text-sm text-muted-foreground">
                        {t(msg("{{count}} going"), {
                          count: event().goingCount,
                        })}
                      </p>
                      <Show when={event().rsvp === "maybe"}>
                        <p role="status" class="text-sm">
                          {t(msg("Maybe going"))}
                        </p>
                      </Show>
                      <div class="flex flex-wrap gap-2">
                        <For each={["going", "not_going"] as const}>
                          {(rsvp) => (
                            <Button
                              variant={
                                event().rsvp === rsvp ? "secondary" : "outline"
                              }
                              class="min-h-11"
                              aria-pressed={
                                event().rsvp === rsvp ? "true" : "false"
                              }
                              disabled={busy() || !props.canWrite}
                              onClick={() => {
                                const id = event().id
                                void mutate(
                                  `rsvp:${id}`,
                                  JSON.stringify({ rsvp }),
                                  (scope, actionId) =>
                                    rsvpGroupMeEvent(scope, id, rsvp, actionId),
                                  (value) => setDetail({ kind: "event", value })
                                )
                              }}
                            >
                              {rsvp === "going"
                                ? t(msg("Going"))
                                : t(msg("Not going"))}
                            </Button>
                          )}
                        </For>
                      </div>
                    </>
                  )}
                </Show>
                <Show
                  when={
                    selected().kind === "album"
                      ? (selected() as Extract<Detail, { kind: "album" }>).value
                      : null
                  }
                >
                  {(album) => (
                    <>
                      <h2 class="text-base font-semibold break-words [overflow-wrap:anywhere]">
                        {album().album.title}
                      </h2>
                      <Show when={album().items.length === 0}>
                        <p class="text-sm text-muted-foreground">
                          {t(msg("No photos in this album yet."))}
                        </p>
                      </Show>
                      <ul class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <For each={album().items}>
                          {(attachment) => (
                            <li class="min-w-0">
                              {props.renderMedia?.(attachment) ?? (
                                <p class="text-sm break-words">
                                  {attachment.name || t(msg("Album photo"))}
                                </p>
                              )}
                            </li>
                          )}
                        </For>
                      </ul>
                      <Show when={album().nextCursor}>
                        <Button
                          variant="outline"
                          class="min-h-11"
                          disabled={loading() || busy()}
                          onClick={() => void loadAlbumMore()}
                        >
                          {t(msg("Load more photos"))}
                        </Button>
                      </Show>
                      <Show when={restoredFiles().length}>
                        <p role="status" class="text-sm">
                          {t(
                            msg(
                              "Attach these photos again to finish your upload:"
                            )
                          )}{" "}
                          {restoredFiles().join(", ")}
                        </p>
                      </Show>
                      <Show when={albumUploadIntent()}>
                        <div class="space-y-2">
                          <p role="status" class="text-sm">
                            {unresolvedAlbumMessage()}
                          </p>
                          <Show
                            when={canAbandonAlbumIntent()}
                            fallback={
                              <Button
                                variant="outline"
                                class="min-h-11"
                                disabled={busy() || !props.canWrite}
                                onClick={requestNewAlbumUpload}
                              >
                                {t(msg("Start a different upload"))}
                              </Button>
                            }
                          >
                            <p role="alert" class="text-sm">
                              {t(
                                msg(
                                  "The previous photos may already be in this album. Starting a new upload can add duplicates. No photos will be removed."
                                )
                              )}
                            </p>
                            <div class="flex flex-wrap gap-2">
                              <Button
                                class="min-h-11"
                                disabled={busy() || !props.canWrite}
                                onClick={abandonCurrentAlbumUpload}
                              >
                                {t(msg("Continue with a new upload"))}
                              </Button>
                              <Button
                                variant="outline"
                                class="min-h-11"
                                onClick={() => setAbandonAlbumIntent(null)}
                              >
                                {t(msg("Cancel"))}
                              </Button>
                            </div>
                          </Show>
                        </div>
                      </Show>
                      <label class="block space-y-1 text-sm">
                        <span>{t(msg("Photos to add"))}</span>
                        <Input
                          type="file"
                          ref={(element) => {
                            albumFileInput = element
                          }}
                          multiple
                          accept="image/*"
                          class="min-h-11 max-w-full text-base"
                          disabled={
                            !props.canWrite ||
                            busy() ||
                            (!!albumUploadIntent() && !!albumFiles().length)
                          }
                          onChange={(event) =>
                            stageAlbumFiles(
                              Array.from(event.currentTarget.files ?? [])
                            )
                          }
                        />
                      </label>
                      <Show when={albumFiles().length}>
                        <p class="text-sm break-words">
                          {albumFiles()
                            .map((file) => file.name)
                            .join(", ")}
                        </p>
                      </Show>
                      <Button
                        class="min-h-11"
                        disabled={
                          !albumFiles().length ||
                          busy() ||
                          loading() ||
                          !props.canWrite
                        }
                        onClick={() => void uploadAlbumMedia()}
                      >
                        {busy() ? t(msg("Uploading…")) : t(msg("Add photos"))}
                      </Button>
                    </>
                  )}
                </Show>
                <Show when={albumFiles().length || restoredFiles().length}>
                  <Button
                    variant="ghost"
                    class="min-h-11"
                    disabled={busy()}
                    onClick={removeSelectedPhotos}
                  >
                    {t(msg("Remove selected photos"))}
                  </Button>
                </Show>
              </div>
            )}
          </Show>
        </section>
      </Show>
    </div>
  )
}
