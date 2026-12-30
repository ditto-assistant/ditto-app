import { useNavigate } from "@solidjs/router"
import type { User } from "firebase/auth"
import { Loader2, UserPlus } from "lucide-solid"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  Show,
  Switch,
} from "solid-js"
import {
  type AccountMergePreview,
  type AccountMergeRequest,
  type MergeSourceSpace,
  OWN_PRIVATE_CHATS,
} from "@/api/accountMerge"
import { MERGE_INTO_MAIN } from "@/api/spaceMerge"
import { endedSessionMessage } from "@/components/AccountIdentity"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { useAuth } from "@/hooks/useAuth"
import { requestSettings } from "@/hooks/useHomeScreen"
import {
  isMergeConnectionInterrupted,
  type MergeSide,
  useAccountMergePreview,
  useAccountMergeRequests,
  useMergeTargetSpaces,
  useRunAccountMerge,
} from "@/hooks/useAccountMerge"
import { msg, T, useT, Var } from "@/i18n"
import {
  buildMergePlan,
  canContinue,
  confirmTargetForMergeAccount,
  defaultSpaceChoices,
  emailsMatch,
  MERGE_SPACE_NAME_MAX,
  mergeRunMode,
  planIssues,
  reviewBlockReason,
  type ReviewBlockReason,
  type SpaceChoice,
  type SpaceChoices,
  type WizardStep,
} from "@/lib/accountMerge"
import { formatDollarBalance } from "@/lib/billingFormat"
import { ConfirmCancelledError } from "@/lib/confirmIdentity"
import type { DittoAccountSession } from "@/lib/firebase"
import { getErrorCode } from "@/types/errors"
import { toUserFacingError } from "@/lib/errors/userFacingError"
import { restoreAccountSessionUser } from "@/lib/firebase"
import { queryData } from "@/lib/queryData"
import { toast } from "@/lib/toast"
import {
  AccountLine,
  blockerCopy,
  ChoiceOption,
  DeletionWarning,
  ExpiresIn,
  identityLabel,
  MERGE_DIALOG_CLASS,
  MergeDialogBody,
  MergeDialogFooter,
  type MergeIdentity,
  MergePath,
  MergeReview,
  MergeStoreSubscriptionNotice,
  moveItems,
  notMovedItems,
  RadioList,
  RecommendedBadge,
  ReviewList,
  SpaceCounts,
  summaryParts,
} from "./mergeParts"

type Direction = "in" | "out"
/** A signed-in account's session id, or "email" for a typed address. */
type OtherChoice = string
const BY_EMAIL = "email"
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

type Phase = WizardStep | "done" | "waiting"

const STEPS: WizardStep[] = ["accounts", "spaces", "review"]

/**
 * The plan, kept while the person goes to export a copy first: Settings
 * swaps the whole page, so the wizard itself doesn't survive the trip.
 * Session-only, and only for the account that saved it.
 */
interface WizardDraft {
  uid: string
  direction: Direction
  otherChoice: OtherChoice
  typedEmail: string
  choices: SpaceChoices
  choicesFor: string
}
let savedDraft: WizardDraft | null = null

function sessionIdentity(session: DittoAccountSession): MergeIdentity {
  return {
    uid: session.uid,
    email: session.email,
    displayName: session.profile?.name || session.displayName,
    photoURL: session.profile?.avatarURL || session.photoURL,
  }
}

/**
 * Merge accounts (DITTO-2670): pick which account keeps everything, choose
 * where each of the other account's Spaces lands, then confirm by typing the
 * email of the account that is deleted. With both accounts signed in here it
 * runs in one go; otherwise the other account approves from its own Settings.
 */
export function AccountMergeWizard(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const t = useT()
  const auth = useAuth()
  const navigate = useNavigate()
  const run = useRunAccountMerge()

  const [phase, setPhase] = createSignal<Phase>("accounts")
  const [direction, setDirection] = createSignal<Direction>("in")
  const [otherChoice, setOtherChoice] = createSignal<OtherChoice>("")
  const [typedEmail, setTypedEmail] = createSignal("")
  const [otherUser, setOtherUser] = createSignal<User | null>(null)
  const [restoring, setRestoring] = createSignal(false)
  const [restoreError, setRestoreError] = createSignal("")
  const [choices, setChoices] = createSignal<SpaceChoices>({})
  const [choicesFor, setChoicesFor] = createSignal("")
  const [confirmText, setConfirmText] = createSignal("")
  const [agreedToLoseChats, setAgreedToLoseChats] = createSignal(false)
  const [pendingRequestId, setPendingRequestId] = createSignal<string>()
  const [finished, setFinished] = createSignal<AccountMergeRequest | null>(null)
  const [switching, setSwitching] = createSignal(false)
  const liveRequestsQuery = useAccountMergeRequests({
    enabled: () => props.open && (phase() === "waiting" || phase() === "done"),
  })
  const liveFinished = createMemo<AccountMergeRequest | null>(() => {
    const req = finished()
    if (!req) return null
    return (
      queryData(liveRequestsQuery)?.requests.find((r) => r.id === req.id) ?? req
    )
  })

  // Every opening starts over, unless the person left to export a copy:
  // then the plan they made comes back, at the review step.
  createEffect(
    () => props.open,
    (open) => {
      if (!open) return
      const draft = savedDraft
      savedDraft = null
      if (draft && draft.uid === auth.user()?.uid) {
        void restoreDraft(draft)
        return
      }
      setPhase("accounts")
      setDirection("in")
      setOtherChoice("")
      setTypedEmail("")
      setOtherUser(null)
      setRestoreError("")
      setChoices({})
      setChoicesFor("")
      setConfirmText("")
      setAgreedToLoseChats(false)
      setPendingRequestId(undefined)
      setFinished(null)
      setSwitching(false)
    }
  )

  // A request whose approval failed is retried as is, so only while the
  // merge is still between the same two accounts in the same direction,
  // with the same plan for the Spaces.
  createEffect(
    () =>
      `${direction()}|${otherChoice()}|${typedEmail().trim().toLowerCase()}|${JSON.stringify(choices())}`,
    () => setPendingRequestId(undefined)
  )

  // A new step starts at its top, read from its heading: the button that
  // moved here is gone, and focus must not fall to a field further down.
  let bodyEl: HTMLDivElement | undefined
  let titleEl: HTMLElement | undefined
  const [overflowing, setOverflowing] = createSignal(false)
  let shownPhase: Phase | undefined
  createEffect(phase, (next) => {
    if (shownPhase === undefined || shownPhase === next) {
      shownPhase = next
      return
    }
    shownPhase = next
    requestAnimationFrame(() => {
      if (bodyEl) bodyEl.scrollTop = 0
      titleEl?.focus({ preventScroll: true })
    })
  })

  const me = createMemo<MergeIdentity | null>(() => {
    const user = auth.user()
    if (!user) return null
    const session = auth
      .accountSessions()
      .find((account) => account.uid === user.uid)
    return {
      uid: user.uid,
      email: user.email ?? session?.email ?? null,
      displayName:
        session?.profile?.name ||
        user.displayName ||
        session?.displayName ||
        null,
      photoURL:
        session?.profile?.avatarURL ||
        user.photoURL ||
        session?.photoURL ||
        null,
    }
  })
  const otherSessions = createMemo(() =>
    auth.accountSessions().filter((account) => account.uid !== me()?.uid)
  )
  const otherSession = createMemo(() =>
    otherSessions().find((account) => account.id === otherChoice())
  )
  const usingEmail = () => direction() === "out" && otherChoice() === BY_EMAIL
  const typedEmailValid = () => EMAIL_PATTERN.test(typedEmail().trim())

  const hasOtherAccount = () =>
    usingEmail()
      ? typedEmailValid() &&
        typedEmail().trim().toLowerCase() !== me()?.email?.toLowerCase()
      : !!otherSession()

  const otherIdentity = createMemo<MergeIdentity | null>(() => {
    const session = otherSession()
    if (session) return sessionIdentity(session)
    if (usingEmail())
      return {
        uid: "",
        email: typedEmail().trim(),
        displayName: null,
        photoURL: null,
      }
    return null
  })

  // The two sides as signed-in principals. A side without one (a typed
  // email) can only approve from its own sign-in later.
  const currentSide = (): MergeSide | null => {
    const user = auth.user() as User | null
    return user ? { uid: user.uid, user } : null
  }
  const otherSide = (): MergeSide | null => {
    const user = otherUser()
    return user ? { uid: user.uid, user } : null
  }
  const sourceSide = () => (direction() === "in" ? otherSide() : currentSide())
  const targetSide = () => (direction() === "in" ? currentSide() : otherSide())
  const sourceIdentity = () => (direction() === "in" ? otherIdentity() : me())
  const targetIdentity = () => (direction() === "in" ? me() : otherIdentity())

  const pastAccounts = () => phase() !== "accounts"
  const preview = useAccountMergePreview(() =>
    pastAccounts() ? sourceSide() : null
  )
  const targetSpacesQuery = useMergeTargetSpaces(() =>
    pastAccounts() ? targetSide() : null
  )
  const previewData = () => queryData(preview)
  const targetSpaces = () => queryData(targetSpacesQuery) ?? []
  const targetSpaceIDs = () => targetSpaces().map((g) => g.appID)

  // Defaults land once per source account, then belong to the person.
  createEffect(
    () => previewData(),
    (data) => {
      if (!data || choicesFor() === data.account.uid) return
      setChoices(defaultSpaceChoices(data))
      setChoicesFor(data.account.uid)
    }
  )

  // Clear the typed confirmation and any half-finished request id whenever the
  // direction or chosen other account changes.
  createEffect(
    () => [direction(), otherChoice()] as const,
    () => {
      setConfirmText("")
      setAgreedToLoseChats(false)
      setPendingRequestId(undefined)
    }
  )

  const sourceConfirmTarget = () =>
    confirmTargetForMergeAccount(previewData()?.account)
  const sourceLabel = () =>
    previewData()?.account.email?.trim() ||
    previewData()?.account.displayName?.trim() ||
    t(msg("this account"))
  const issues = createMemo(() => {
    const data = previewData()
    return data ? planIssues(data.spaces, choices()) : {}
  })
  const losesPrivateChats = () =>
    !!previewData()?.notMoved.some((n) => n.code === OWN_PRIVATE_CHATS)
  const gate = () => ({
    hasOtherAccount: hasOtherAccount(),
    previewReady:
      !!previewData() &&
      choicesFor() !== "" &&
      (targetSpacesState() === "none" || targetSpacesState() === "ready"),
    blocked: (previewData()?.blockers.length ?? 0) > 0,
    planValid: Object.keys(issues()).length === 0,
    confirmed: emailsMatch(confirmText(), sourceConfirmTarget()),
    privateChatsUnconfirmed: losesPrivateChats() && !agreedToLoseChats(),
    running: run.isPending || switching(),
  })
  const mode = () => mergeRunMode(!!targetSide())
  const stepIndex = () => STEPS.indexOf(phase() as WizardStep)

  const setChoice = (source: string, patch: Partial<SpaceChoice>) =>
    setChoices((prev) => ({
      ...prev,
      [source]: { ...prev[source], ...patch } as SpaceChoice,
    }))

  // The account that keeps everything, by name; by email when both accounts
  // share a name (one person's two accounts often do).
  const targetName = () => {
    const target = targetIdentity()
    if (!target) return t(msg("the other account"))
    const name = identityLabel(target)
    const source = sourceIdentity()
    const clash =
      !!source &&
      name.trim().toLowerCase() === identityLabel(source).trim().toLowerCase()
    return clash && target.email ? target.email : name
  }

  // The target's personal Space, said so it parses even when both accounts
  // share a name: "the personal Space of hello@simplish.ai".
  const targetPersonal = () => {
    const target = targetIdentity()
    const name = targetName()
    return target?.email && name === target.email
      ? t(msg("the personal Space of {{email}}"), { email: target.email })
      : t(msg("{{name}}'s personal Space"), { name })
  }

  // With the target signed in here, its own Spaces are choices too. Wait for
  // them (or say they failed) rather than quietly offering only its
  // personal Space.
  const targetSpacesState = (): "none" | "loading" | "error" | "ready" => {
    if (!pastAccounts() || !targetSide()) return "none"
    if (queryData(targetSpacesQuery)) return "ready"
    return targetSpacesQuery.isError ? "error" : "loading"
  }

  // When switching between target accounts (or to an email-only target) while
  // keeping the same source, reset any `into` Space ID the new target doesn't
  // own back to "main" so the Spaces step and the submitted plan stay in sync.
  createEffect(
    () => [pastAccounts(), targetSpacesState(), targetSpaceIDs()] as const,
    ([past, state, ids]) => {
      if (!past || (state !== "none" && state !== "ready")) return
      const valid = new Set(ids)
      setChoices((prev) => {
        let changed = false
        const next: Record<string, SpaceChoice> = {}
        for (const [k, choice] of Object.entries(prev)) {
          if (choice.into !== MERGE_INTO_MAIN && !valid.has(choice.into)) {
            next[k] = { ...choice, into: MERGE_INTO_MAIN }
            changed = true
          } else {
            next[k] = choice
          }
        }
        return changed ? next : prev
      })
    }
  )

  const sourceName = () => {
    const source = sourceIdentity()
    if (!source) return t(msg("The other account"))
    const name = identityLabel(source)
    const target = targetIdentity()
    const clash =
      !!target &&
      name.trim().toLowerCase() === identityLabel(target).trim().toLowerCase()
    return clash && source.email ? source.email : name
  }

  const addAccount = async () => {
    const back = `${window.location.pathname}${window.location.search}${window.location.hash}`
    // The wizard stays open until signing in has started: reopening it would
    // start over and lose the step the person is on (the waiting screen).
    try {
      await auth.addAccount()
    } catch (err) {
      console.warn("[account merge] couldn't start adding an account", err)
      toast.error(
        t(msg("Couldn't start signing in to the other account. Try again."))
      )
      return
    }
    props.onOpenChange(false)
    navigate(`/login?redirect=${encodeURIComponent(back)}`)
  }

  const continueFromAccounts = async () => {
    if (!canContinue("accounts", gate())) return
    setRestoreError("")
    const session = otherSession()
    if (session) {
      setRestoring(true)
      try {
        const user = await restoreOther(session)
        if (!user) return
        setOtherUser(user)
      } finally {
        setRestoring(false)
      }
    } else {
      setOtherUser(null)
    }
    setPhase("spaces")
  }

  // The other account's own sign-in on this device, or null with the reason
  // shown on the accounts step (a restore that fails reads as one that ended).
  const restoreOther = async (
    session: DittoAccountSession
  ): Promise<User | null> => {
    const user = (await restoreAccountSessionUser(session.id).catch(
      (err: unknown) => {
        console.warn("[account merge] couldn't restore the other account", err)
        return null
      }
    )) as User | null
    if (!user || user.uid !== session.uid) {
      setOtherUser(null)
      setRestoreError(endedSessionMessage(t, session))
      return null
    }
    return user
  }

  const restoreDraft = async (draft: WizardDraft) => {
    setDirection(draft.direction)
    setOtherChoice(draft.otherChoice)
    setTypedEmail(draft.typedEmail)
    setChoices(draft.choices)
    setChoicesFor(draft.choicesFor)
    setConfirmText("")
    setAgreedToLoseChats(false)
    setPendingRequestId(undefined)
    setFinished(null)
    setRestoreError("")
    const session = auth
      .accountSessions()
      .find((account) => account.id === draft.otherChoice)
    if (session) {
      setRestoring(true)
      let user: User | null
      try {
        user = await restoreOther(session)
      } finally {
        setRestoring(false)
      }
      if (!user) {
        setPhase("accounts")
        return
      }
      setOtherUser(user)
    } else if (draft.otherChoice !== BY_EMAIL) {
      // The account chosen then was removed from this device since.
      setOtherUser(null)
      setOtherChoice("")
      setPhase("accounts")
      return
    } else {
      setOtherUser(null)
    }
    setPhase("review")
  }

  const exportFirst = () => {
    const uid = auth.user()?.uid
    if (uid)
      savedDraft = {
        uid,
        direction: direction(),
        otherChoice: otherChoice(),
        typedEmail: typedEmail(),
        choices: choices(),
        choicesFor: choicesFor(),
      }
    props.onOpenChange(false)
    requestSettings("passport")
    toast.info(
      t(msg("Your merge choices are kept. Open Merge accounts to continue."))
    )
  }

  const runMerge = async () => {
    const data = previewData()
    const source = sourceSide()
    const blocked = reviewBlockReason(gate())
    if (!data || !source || blocked) {
      setRunNotice(noticeFor(blocked ?? "preview"))
      return
    }
    const target = targetSide()
    const resolvedTargetEmail = targetIdentity()?.email || target?.user.email
    const targetRef = target
      ? {
          targetUid: target.uid,
          ...(resolvedTargetEmail ? { targetEmail: resolvedTargetEmail } : {}),
        }
      : { targetEmail: otherIdentity()?.email ?? "" }
    const outcome = await run.mutate({
      source,
      target,
      targetRef,
      confirmEmail: confirmText().trim(),
      confirmDeletesPrivateChats: losesPrivateChats() && agreedToLoseChats(),
      plan: buildMergePlan(data.spaces, choices(), targetSpaceIDs()),
      existingRequestId: pendingRequestId(),
    })
    if (!outcome.ok) {
      // A request that no longer exists (it expired, or was cancelled), or one
      // whose status couldn't be read back after committing, is not retried
      // with a stale request id.
      const code = getErrorCode(outcome.error)
      const clearId =
        code === "account_merge_not_found" ||
        code === "account_merge_status_unavailable"
      setPendingRequestId(clearId ? undefined : outcome.requestId)
      // Such chats came after the preview: load it again, so the box shows.
      if (code === "account_merge_confirm_private_chats") void preview.refetch()
      if (outcome.error instanceof ConfirmCancelledError) {
        setRunNotice(undefined)
        return
      }
      // Also said here, not only in a toast: the toast can sit behind this
      // drawer. Avoid falsely blaming "You're offline" when a request dropped
      // at the network/proxy layer while the browser is online.
      if (isMergeConnectionInterrupted(outcome.error)) {
        setRunNotice({
          title: t(msg("Connection interrupted")),
          message: t(
            msg(
              "We couldn't confirm whether that went through. Check Merge requests before trying again."
            )
          ),
        })
        return
      }
      const shown = toUserFacingError(outcome.error, t)
      setRunNotice({ title: shown.title, message: shown.message })
      return
    }
    setFinished(outcome.request ?? null)
    if (outcome.outcome === "awaiting_target") {
      setPhase("waiting")
      return
    }
    setPhase("done")
    // The other account was merged away: it no longer signs in, so take it
    // off this device now. (When THIS account was merged away, the switch
    // happens from the success screen, because switching closes dialogs.)
    const session = otherSession()
    if (direction() === "in" && session) {
      await auth.removeAccount(session.id).catch((err: unknown) => {
        console.warn("[account merge] couldn't remove merged account", err)
      })
    }
  }

  // A separate last step names the account that is deleted, after the typed
  // confirmation, so the wrong account can't be deleted by momentum.
  const { showConfirmationDialog } = useConfirmationDialog()
  // Why the last step didn't run, shown in the wizard itself. A toast can sit
  // behind this open drawer, and a submit must never do nothing silently.
  const [runNotice, setRunNotice] = createSignal<
    { title: string; message: string } | undefined
  >()
  // A notice explains the last submit on this step; leaving the step, or
  // closing the wizard (Export a copy first closes it on this step), ends it,
  // so coming back starts clean rather than showing an old reason.
  createEffect(
    () => (props.open ? phase() : "closed"),
    (current) => {
      if (current !== "review") setRunNotice(undefined)
    }
  )
  const noticeFor = (reason: ReviewBlockReason) => {
    const title = t(msg("The merge didn't start"))
    switch (reason) {
      case "running":
        return { title, message: t(msg("The merge is already running.")) }
      case "other_account":
        return {
          title,
          message: t(msg("Sign in to the other account again to continue.")),
        }
      case "preview":
        return {
          title,
          message: t(
            msg("The merge details are still loading. Try again in a moment.")
          ),
        }
      case "blocked":
        return {
          title,
          message: t(
            msg(
              "This account can't be merged yet. Go back to see what needs resolving first."
            )
          ),
        }
      case "plan":
        return {
          title,
          message: t(msg("Go back and choose where each Space goes.")),
        }
      case "private_chats":
        return {
          title,
          message: t(
            msg("Tick the box that says your private chats are deleted.")
          ),
        }
      case "confirm":
        return {
          title,
          message: t(msg("Type {{target}} exactly to confirm."), {
            target: sourceConfirmTarget(),
          }),
        }
    }
  }

  const confirmAndRun = () => {
    setRunNotice(undefined)
    const blocked = reviewBlockReason(gate())
    if (blocked) {
      setRunNotice(noticeFor(blocked))
      return
    }
    const deleted = sourceName() || sourceLabel()
    // With only this account here the run only asks the other account (even
    // a retry of an earlier request, which waits for its approval again);
    // nothing is deleted until it approves, so say that rather than
    // "deleted, can't be undone".
    const requesting = mode() === "source_only"
    showConfirmationDialog({
      title: requesting
        ? t(msg("Merge {{account}} into {{target}}?"), {
            account: deleted,
            target: targetName(),
          })
        : t(msg("Delete {{account}}?"), { account: deleted }),
      content: requesting
        ? t(
            msg(
              "{{target}} is asked to approve. If it does, {{account}}'s Spaces, chats, files and purchased credits move there and {{account}} is deleted."
            ),
            { account: deleted, target: targetName() }
          )
        : t(
            msg(
              "Its Spaces, chats, files and purchased credits move into {{target}}. Then {{account}} is deleted and can't be signed in to again. This can't be undone."
            ),
            { account: deleted, target: targetName() }
          ),
      confirmLabel: requesting
        ? t(msg("Send merge request"))
        : t(msg("Delete {{account}}"), { account: deleted }),
      variant: "destructive",
      // The wizard is the open drawer, and this decision is its own: without
      // priority the confirmation waits for the wizard to close and never
      // shows, so the button seemed to do nothing (DITTO-2957).
      drawerPriority: true,
      onConfirm: () => void runMerge(),
    })
  }

  /** This account was merged away: move to the one that kept everything. */
  const continueAsTarget = async () => {
    const session = otherSession()
    const leaving = auth.activeAccountID()
    if (!session) {
      props.onOpenChange(false)
      return
    }
    setSwitching(true)
    try {
      await auth.switchAccount(session.id)
      // Taking the merged-away account off this device is cleanup: the
      // switch already happened, so a failure here doesn't undo it.
      await auth.removeAccount(leaving).catch((err: unknown) => {
        console.warn("[account merge] couldn't remove merged account", err)
      })
      toast.success(
        t(msg("Merge started. You're now using {{account}}."), {
          account:
            session.email?.trim() ||
            identityLabel(sessionIdentity(session), t(msg("this account"))),
        })
      )
    } catch (err) {
      console.warn("[account merge] couldn't switch accounts", err)
      toast.error(
        t(msg("Switch to {{account}} from the account menu."), {
          account:
            session.email?.trim() ||
            identityLabel(sessionIdentity(session), t(msg("this account"))),
        })
      )
    } finally {
      setSwitching(false)
      props.onOpenChange(false)
    }
  }

  const close = (open: boolean) => {
    if (open) return props.onOpenChange(true)
    if (run.isPending || switching()) return
    if (phase() === "done" && direction() === "out" && otherSession()) {
      void continueAsTarget()
      return
    }
    props.onOpenChange(false)
  }

  const stepTitle = () => {
    const req = liveFinished()
    switch (phase()) {
      case "accounts":
        return t(msg("Merge accounts"))
      case "spaces":
        return t(msg("Choose where each Space goes"))
      case "review":
        return t(msg("Review and confirm"))
      case "waiting":
        if (req?.status === "completed") return t(msg("Accounts merged"))
        if (req?.status === "running") return t(msg("Merge started"))
        if (req?.status === "cancelled")
          return t(msg("Merge request cancelled"))
        if (req?.status === "expired") return t(msg("Merge request expired"))
        if (req?.status === "failed") return t(msg("The merge didn't finish"))
        return t(msg("Merge requested"))
      case "done":
        if (req?.status === "completed") return t(msg("Accounts merged"))
        if (req?.status === "failed") return t(msg("The merge didn't finish"))
        return t(msg("Merge started"))
    }
  }

  return (
    <Dialog open={props.open} onOpenChange={close}>
      <DialogContent
        class={`${MERGE_DIALOG_CLASS} sm:max-w-xl`}
        data-testid="account-merge-wizard"
        data-phase={phase()}
      >
        <DialogHeader>
          <DialogTitle
            ref={(element: HTMLElement) => {
              titleEl = element
            }}
            tabIndex={-1}
            class="outline-none"
          >
            {stepTitle()}
          </DialogTitle>
          <Show when={stepIndex() >= 0}>
            <DialogDescription>
              <T>
                Step <Var name="step">{stepIndex() + 1}</Var> of 3
              </T>
            </DialogDescription>
          </Show>
        </DialogHeader>

        <MergeDialogBody
          ref={(element) => {
            bodyEl = element
          }}
          onOverflowChange={setOverflowing}
          testId="account-merge-body"
        >
          <Switch>
            <Match when={phase() === "accounts"}>
              <AccountsStep
                me={me()}
                direction={direction()}
                onDirection={(next) => {
                  setDirection(next)
                  if (next === "in" && otherChoice() === BY_EMAIL)
                    setOtherChoice("")
                }}
                others={otherSessions()}
                otherChoice={otherChoice()}
                onOtherChoice={(choice) => {
                  setOtherChoice(choice)
                  setRestoreError("")
                }}
                typedEmail={typedEmail()}
                onTypedEmail={setTypedEmail}
                typedEmailInvalid={
                  usingEmail() &&
                  typedEmail().trim() !== "" &&
                  !hasOtherAccount()
                }
                restoreError={restoreError()}
                onAddAccount={() => void addAccount()}
              />
            </Match>
            <Match when={phase() === "spaces" || phase() === "review"}>
              <Show when={sourceIdentity() && targetIdentity()}>
                <MergePath
                  source={sourceIdentity()!}
                  target={targetIdentity()!}
                />
              </Show>
              <Show
                when={previewData()}
                fallback={
                  <Show
                    when={preview.isError}
                    fallback={
                      <p
                        class="flex items-center gap-2 text-sm text-muted-foreground"
                        role="status"
                      >
                        <Loader2
                          class="size-4 animate-spin"
                          aria-hidden="true"
                        />
                        <T>Loading that account's Spaces…</T>
                      </p>
                    }
                  >
                    <div class="space-y-2" role="alert">
                      <p class="text-sm text-muted-foreground">
                        <T>That account's Spaces couldn't load.</T>
                      </p>
                      <Button
                        variant="outline"
                        class="min-h-11 md:min-h-9"
                        onClick={() => void preview.refetch()}
                      >
                        <T>Try again</T>
                      </Button>
                    </div>
                  </Show>
                }
              >
                {(data) => (
                  <Show
                    when={phase() === "spaces"}
                    fallback={
                      <ReviewStep
                        preview={data()}
                        choices={choices()}
                        targetName={targetName()}
                        targetPersonal={targetPersonal()}
                        targetSpaces={targetSpaces()}
                        confirmText={confirmText()}
                        onConfirmText={setConfirmText}
                        losesPrivateChats={losesPrivateChats()}
                        agreedToLoseChats={agreedToLoseChats()}
                        onAgreeToLoseChats={setAgreedToLoseChats}
                        mode={mode()}
                        approvalFailed={!!pendingRequestId()}
                        sourceIsActive={direction() === "out"}
                        onExport={exportFirst}
                        onSubmit={confirmAndRun}
                        notice={runNotice()}
                      />
                    }
                  >
                    <SpacesStep
                      preview={data()}
                      choices={choices()}
                      issues={issues()}
                      onChoice={setChoice}
                      sourceName={sourceName()}
                      targetName={targetName()}
                      targetPersonal={targetPersonal()}
                      targetSpaces={targetSpaces()}
                      targetSpacesState={targetSpacesState()}
                      onRetryTargetSpaces={() =>
                        void targetSpacesQuery.refetch()
                      }
                      targetSignedIn={!!targetSide()}
                    />
                  </Show>
                )}
              </Show>
            </Match>
            <Match when={phase() === "waiting"}>
              <WaitingStep
                request={liveFinished()}
                sourceEmail={sourceLabel()}
                targetEmail={
                  otherIdentity()?.email?.trim() ||
                  (otherIdentity() ? identityLabel(otherIdentity()!) : "") ||
                  t(msg("the other account"))
                }
                onSignIn={() => void addAccount()}
              />
            </Match>
            <Match when={phase() === "done"}>
              <DoneStep
                request={liveFinished()}
                preview={previewData()}
                sourceEmail={sourceLabel()}
                targetName={targetName()}
                keepsThisAccount={direction() === "in"}
              />
            </Match>
          </Switch>
        </MergeDialogBody>

        <MergeDialogFooter divided={overflowing()}>
          <Switch>
            <Match when={phase() === "accounts"}>
              <Button
                variant="outline"
                class="min-h-11 md:min-h-9"
                onClick={() => props.onOpenChange(false)}
              >
                <T>Cancel</T>
              </Button>
              <Button
                class="min-h-11 md:min-h-9"
                disabled={!canContinue("accounts", gate()) || restoring()}
                onClick={() => void continueFromAccounts()}
              >
                <Show when={restoring()}>
                  <Loader2 class="size-4 animate-spin" aria-hidden="true" />
                </Show>
                <T>Continue</T>
              </Button>
            </Match>
            <Match when={phase() === "spaces"}>
              <Button
                variant="outline"
                class="min-h-11 md:min-h-9"
                onClick={() => setPhase("accounts")}
              >
                <T>Back</T>
              </Button>
              <Button
                class="min-h-11 md:min-h-9"
                disabled={!canContinue("spaces", gate())}
                onClick={() => setPhase("review")}
                data-testid="merge-spaces-continue"
              >
                <T>Continue</T>
              </Button>
            </Match>
            <Match when={phase() === "review"}>
              <Button
                variant="outline"
                class="min-h-11 md:min-h-9"
                disabled={run.isPending}
                onClick={() => setPhase("spaces")}
              >
                <T>Back</T>
              </Button>
              <Button
                variant="destructive"
                class="min-h-11 md:min-h-9"
                type="submit"
                form="account-merge-confirm"
                disabled={!canContinue("review", gate())}
                data-testid="merge-accounts-submit"
              >
                <Show when={run.isPending}>
                  <Loader2 class="size-4 animate-spin" aria-hidden="true" />
                </Show>
                <Switch>
                  <Match when={pendingRequestId()}>
                    <T>Approve merge</T>
                  </Match>
                  <Match when={mode() === "source_only"}>
                    <T>Request merge</T>
                  </Match>
                  <Match when={true}>
                    <T>Merge and delete account</T>
                  </Match>
                </Switch>
              </Button>
            </Match>
            <Match when={phase() === "waiting"}>
              <Button
                class="min-h-11 md:min-h-9"
                onClick={() => props.onOpenChange(false)}
              >
                <T>Done</T>
              </Button>
            </Match>
            <Match when={phase() === "done"}>
              <Show
                when={direction() === "out" && otherSession()}
                fallback={
                  <Button
                    class="min-h-11 md:min-h-9"
                    onClick={() => props.onOpenChange(false)}
                  >
                    <T>Done</T>
                  </Button>
                }
              >
                {(session) => (
                  <Button
                    class="min-h-11 md:min-h-9"
                    disabled={switching()}
                    onClick={() => void continueAsTarget()}
                  >
                    <Show when={switching()}>
                      <Loader2 class="size-4 animate-spin" aria-hidden="true" />
                    </Show>
                    <T>
                      Continue as{" "}
                      <Var name="account">
                        {session().email?.trim() ||
                          identityLabel(
                            sessionIdentity(session()),
                            t(msg("this account"))
                          )}
                      </Var>
                    </T>
                  </Button>
                )}
              </Show>
            </Match>
          </Switch>
        </MergeDialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function AccountsStep(props: {
  me: MergeIdentity | null
  direction: Direction
  onDirection: (direction: Direction) => void
  others: DittoAccountSession[]
  otherChoice: OtherChoice
  onOtherChoice: (choice: OtherChoice) => void
  typedEmail: string
  onTypedEmail: (email: string) => void
  typedEmailInvalid: boolean
  restoreError: string
  onAddAccount: () => void
}) {
  const t = useT()
  const myEmail = () =>
    props.me?.email?.trim() ||
    props.me?.displayName?.trim() ||
    t(msg("this account"))
  // Which account stays and which is deleted, once both are known.
  const deleteSummary = () => {
    const chosen = props.others.find((a) => a.id === props.otherChoice)
    const other =
      props.otherChoice === BY_EMAIL
        ? props.typedEmail.trim()
        : chosen
          ? sessionIdentity(chosen).email ||
            identityLabel(sessionIdentity(chosen))
          : ""
    if (!other || props.typedEmailInvalid) return undefined
    return props.direction === "in"
      ? { keep: myEmail(), delete: other }
      : { keep: other, delete: myEmail() }
  }
  return (
    <div class="space-y-5" data-testid="merge-step-accounts">
      <div
        role="radiogroup"
        aria-labelledby="merge-direction-label"
        class="space-y-2"
      >
        <p id="merge-direction-label" class="text-sm font-semibold">
          <T>Which account keeps everything?</T>
        </p>
        <ChoiceOption
          name="merge-direction"
          value="in"
          checked={props.direction === "in"}
          onSelect={() => props.onDirection("in")}
          title={<T>This account</T>}
          description={
            <T>
              Bring another account's Spaces (memories, chats, files) and
              purchased credits into <Var name="email">{myEmail()}</Var>. The
              other account is deleted.
            </T>
          }
          testId="merge-direction-in"
        />
        <ChoiceOption
          name="merge-direction"
          value="out"
          checked={props.direction === "out"}
          onSelect={() => props.onDirection("out")}
          title={<T>The other account</T>}
          description={
            <>
              <T>
                Move <Var name="email">{myEmail()}</Var> into another account.
              </T>{" "}
              <span class="text-destructive">
                <T>
                  <Var name="email">{myEmail()}</Var> will be deleted.
                </T>
              </span>
            </>
          }
          testId="merge-direction-out"
        />
      </div>

      <div
        role="radiogroup"
        aria-labelledby="merge-other-label"
        class="space-y-2"
      >
        <p id="merge-other-label" class="text-sm font-semibold">
          <Show
            when={props.direction === "in"}
            fallback={<T>Account to keep</T>}
          >
            <T>Account to delete after its data moves here</T>
          </Show>
        </p>
        <For each={props.others} keyed={(account) => account.id}>
          {(account) => (
            <ChoiceOption
              name="merge-other"
              value={account().id}
              checked={props.otherChoice === account().id}
              onSelect={() => props.onOtherChoice(account().id)}
              title={
                <AccountLine
                  account={sessionIdentity(account())}
                  caption={
                    // Only the chosen account is labelled: every account
                    // listed here could be the one deleted.
                    <Show when={props.otherChoice === account().id}>
                      {props.direction === "in" ? (
                        <span class="text-destructive">
                          <T>Will be deleted</T>
                        </span>
                      ) : (
                        <T>Keeps everything</T>
                      )}
                    </Show>
                  }
                />
              }
            />
          )}
        </For>
        <Show when={props.direction === "out"}>
          <ChoiceOption
            name="merge-other"
            value={BY_EMAIL}
            checked={props.otherChoice === BY_EMAIL}
            onSelect={() => props.onOtherChoice(BY_EMAIL)}
            title={<T>An account that isn't signed in here</T>}
            description={<T>It approves the merge from its own Settings.</T>}
            testId="merge-other-email"
          >
            <label class="block space-y-1">
              <span class="sr-only">
                <T>Email of the account to keep</T>
              </span>
              <Input
                type="email"
                inputmode="email"
                autocomplete="email"
                class="h-11 scroll-mb-28 border-border bg-background md:h-9"
                placeholder={t(msg("Email of the account to keep"))}
                value={props.typedEmail}
                aria-invalid={props.typedEmailInvalid ? "true" : undefined}
                onInput={(e) => props.onTypedEmail(e.currentTarget.value)}
              />
            </label>
            <Show when={props.typedEmailInvalid}>
              <p class="mt-1 text-xs text-destructive" role="alert">
                <T>Enter the email of a different Ditto account.</T>
              </p>
            </Show>
          </ChoiceOption>
        </Show>
        <Show when={props.direction === "in" && props.others.length === 0}>
          <p class="text-sm text-muted-foreground">
            <T>
              Sign in to the other account on this device first. You come back
              here afterwards.
            </T>
          </p>
        </Show>
        <Show when={deleteSummary()}>
          {(summary) => (
            <p
              class="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm"
              role="status"
              data-testid="merge-delete-summary"
            >
              <T>
                <Var name="keep">{summary().keep}</Var> keeps everything.{" "}
                <strong class="text-destructive">
                  <Var name="delete">{summary().delete}</Var> is deleted
                </strong>{" "}
                after its data moves.
              </T>
            </p>
          )}
        </Show>
        <Show when={props.restoreError}>
          <p class="text-sm text-destructive" role="alert">
            {props.restoreError}
          </p>
        </Show>
        <p
          class="rounded-md border border-border bg-muted/30 p-3 text-xs leading-5 text-muted-foreground"
          data-testid="merge-general-hint"
        >
          <T>
            Before merging, make sure both accounts have encryption set up if
            either has encrypted Spaces, and that neither account has a running
            deletion.
          </T>
        </p>
        <Show
          when={props.direction === "in" && props.others.length === 0}
          fallback={
            <button
              type="button"
              class="inline-flex min-h-11 items-center gap-2 rounded-md px-1 text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring md:min-h-9"
              onClick={() => props.onAddAccount()}
            >
              <UserPlus class="size-4" aria-hidden="true" />
              <T>Sign in to another account</T>
            </button>
          }
        >
          <Button
            variant="outline"
            class="min-h-11 md:min-h-9"
            onClick={() => props.onAddAccount()}
          >
            <UserPlus class="size-4" aria-hidden="true" />
            <T>Sign in to another account</T>
          </Button>
        </Show>
      </div>
    </div>
  )
}

function SpacesStep(props: {
  preview: AccountMergePreview
  choices: SpaceChoices
  issues: Record<string, string>
  /** The account merged away, by name (by email when names clash). */
  sourceName: string
  onChoice: (source: string, patch: Partial<SpaceChoice>) => void
  targetName: string
  targetPersonal: string
  targetSpaces: { appID: string; name: string }[]
  targetSpacesState: "none" | "loading" | "error" | "ready"
  onRetryTargetSpaces: () => void
  targetSignedIn: boolean
}) {
  const t = useT()
  const others = () => props.preview.spaces.filter((space) => !space.main)
  return (
    <div class="space-y-4" data-testid="merge-step-spaces">
      <Show when={props.preview.blockers.length > 0}>
        <div
          role="alert"
          class="space-y-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3"
          data-testid="merge-blockers"
        >
          <p class="text-sm font-semibold text-foreground">
            <T>
              <Var name="email">
                {props.preview.account.email?.trim() ||
                  props.preview.account.displayName?.trim() ||
                  t(msg("This account"))}
              </Var>{" "}
              can't be merged yet
            </T>
          </p>
          <ul class="space-y-2">
            <For each={props.preview.blockers}>
              {(notice) => {
                const copy = blockerCopy(t, notice)
                return (
                  <li class="text-sm">
                    <p class="text-foreground">{copy.title}</p>
                    <Show when={copy.fix}>
                      <p class="text-xs leading-5 text-muted-foreground">
                        {copy.fix}
                      </p>
                    </Show>
                  </li>
                )
              }}
            </For>
          </ul>
          <p class="text-xs text-muted-foreground">
            <T>Come back once these are done. Nothing has changed.</T>
          </p>
        </div>
      </Show>

      <p class="text-sm text-muted-foreground">
        <Show
          when={others().length > 0}
          fallback={
            <T>
              <Var name="source">{props.sourceName}</Var> has only its personal
              Space. Combine it with{" "}
              <Var name="target">{props.targetPersonal}</Var>, or keep it as a
              Space of its own.
            </T>
          }
        >
          <T>
            <Var name="n">{props.preview.spaces.length}</Var> Spaces. Choose
            where each goes; memories, chats, agents and files move with their
            Space. Nothing changes until you confirm.
          </T>
        </Show>
      </p>

      <Show
        when={
          props.targetSpacesState === "none" ||
          props.targetSpacesState === "ready"
        }
        fallback={
          <Show
            when={props.targetSpacesState === "error"}
            fallback={
              <p
                class="flex items-center gap-2 text-sm text-muted-foreground"
                role="status"
              >
                <Loader2 class="size-4 animate-spin" aria-hidden="true" />
                <T>
                  Loading the Spaces of{" "}
                  <Var name="target">{props.targetName}</Var>…
                </T>
              </p>
            }
          >
            <div
              class="space-y-2"
              role="alert"
              data-testid="merge-target-error"
            >
              <p class="text-sm text-muted-foreground">
                <T>
                  The Spaces of <Var name="target">{props.targetName}</Var>{" "}
                  couldn't load, so you can't choose where yours go yet.
                </T>
              </p>
              <Button
                variant="outline"
                class="min-h-11 md:min-h-9"
                onClick={() => props.onRetryTargetSpaces()}
              >
                <T>Try again</T>
              </Button>
            </div>
          </Show>
        }
      >
        <div class="space-y-3">
          <For each={props.preview.spaces} keyed={(space) => space.source}>
            {(space) => (
              <SpaceChoiceCard
                space={space()}
                choice={props.choices[space().source]}
                issue={props.issues[space().source]}
                onChoice={(patch) => props.onChoice(space().source, patch)}
                targetPersonal={props.targetPersonal}
                targetSpaces={props.targetSpaces}
                targetSignedIn={props.targetSignedIn}
              />
            )}
          </For>
        </div>
      </Show>
    </div>
  )
}

function SpaceChoiceCard(props: {
  space: MergeSourceSpace
  choice: SpaceChoice | undefined
  issue: string | undefined
  onChoice: (patch: Partial<SpaceChoice>) => void
  targetPersonal: string
  targetSpaces: { appID: string; name: string }[]
  targetSignedIn: boolean
}) {
  const t = useT()
  const groupName = () => `merge-space-${props.space.source}`
  const labelId = () => `merge-space-label-${props.space.source}`
  const spaceName = () =>
    props.space.main ? t(msg("Personal Space")) : props.space.name
  const intoOptions = () => [
    {
      value: MERGE_INTO_MAIN,
      label: props.targetPersonal,
    },
    ...props.targetSpaces.map((g) => ({ value: g.appID, label: g.name })),
  ]
  return (
    <section
      class="space-y-2 rounded-lg border border-border p-3"
      aria-labelledby={labelId()}
      data-testid={`merge-space-${props.space.source}`}
    >
      <div class="flex flex-wrap items-baseline justify-between gap-x-3">
        <h3 id={labelId()} class="text-sm font-semibold text-foreground">
          {spaceName()}
        </h3>
        <SpaceCounts summary={props.space.summary} />
      </div>
      <div role="radiogroup" aria-labelledby={labelId()} class="space-y-2">
        <Show
          when={props.space.main}
          fallback={
            <>
              <ChoiceOption
                name={groupName()}
                value="move"
                checked={props.choice?.action === "move"}
                onSelect={() => props.onChoice({ action: "move" })}
                title={<T>Move as its own Space</T>}
                description={
                  <T>
                    Arrives as <Var name="name">{props.space.name}</Var>.
                  </T>
                }
                badge={<RecommendedBadge />}
              />
              <ChoiceOption
                name={groupName()}
                value="merge"
                checked={props.choice?.action === "merge"}
                onSelect={() => props.onChoice({ action: "merge" })}
                title={
                  <Show
                    when={props.targetSpaces.length > 0}
                    fallback={
                      <T>
                        Combine with{" "}
                        <Var name="target">{props.targetPersonal}</Var>
                      </T>
                    }
                  >
                    <T>Combine with a Space there</T>
                  </Show>
                }
                description={
                  <Show
                    when={props.targetSpaces.length > 0}
                    fallback={
                      <Show
                        when={props.targetSignedIn}
                        fallback={
                          <T>
                            The account's other Spaces show up here when it's
                            signed in on this device.
                          </T>
                        }
                      >
                        <T>Its contents join the personal Space there.</T>
                      </Show>
                    }
                  >
                    <T>Its contents join the Space you choose.</T>
                  </Show>
                }
              >
                {props.targetSpaces.length > 0 ? (
                  <RadioList
                    name={`merge-into-${props.space.source}`}
                    label={t(msg("Space to combine {{name}} with"), {
                      name: props.space.name,
                    })}
                    value={props.choice?.into || MERGE_INTO_MAIN}
                    options={intoOptions()}
                    onChange={(into) => props.onChoice({ into })}
                    testId={`merge-into-${props.space.source}`}
                  />
                ) : undefined}
              </ChoiceOption>
            </>
          }
        >
          <ChoiceOption
            name={groupName()}
            value="merge"
            checked={props.choice?.action === "merge"}
            onSelect={() =>
              props.onChoice({ action: "merge", into: MERGE_INTO_MAIN })
            }
            title={
              <T>
                Combine with <Var name="target">{props.targetPersonal}</Var>
              </T>
            }
            description={
              <T>
                One personal Space with both histories. Topics with the same
                name are combined; all memories are kept. Its chats come over as
                their own agent, named after this Space, next to your Main
                agent.
              </T>
            }
            badge={<RecommendedBadge />}
            testId="merge-personal-combine"
          />
          <ChoiceOption
            name={groupName()}
            value="move"
            checked={props.choice?.action === "move"}
            onSelect={() => props.onChoice({ action: "move" })}
            title={<T>Keep as its own Space</T>}
            description={<T>Arrives as a separate Space you can switch to.</T>}
            testId="merge-personal-keep"
          >
            <label class="block space-y-1">
              <span class="text-xs font-medium text-foreground">
                <T>New Space name</T>
              </span>
              <Input
                class="h-11 scroll-mb-28 border-border bg-background md:h-9"
                maxlength={MERGE_SPACE_NAME_MAX + 20}
                value={props.choice?.name ?? ""}
                aria-invalid={props.issue ? "true" : undefined}
                onInput={(e) => props.onChoice({ name: e.currentTarget.value })}
              />
            </label>
            <Show when={props.issue}>
              <p class="mt-1 text-xs text-destructive" role="alert">
                <Show
                  when={props.issue === "name_required"}
                  fallback={<T>Use 120 characters or fewer.</T>}
                >
                  <T>Give the Space a name.</T>
                </Show>
              </p>
            </Show>
          </ChoiceOption>
        </Show>
      </div>
    </section>
  )
}

function ReviewStep(props: {
  preview: AccountMergePreview
  choices: SpaceChoices
  targetName: string
  targetPersonal: string
  targetSpaces: { appID: string; name: string }[]
  confirmText: string
  onConfirmText: (text: string) => void
  /** Private chats in other people's Spaces go with the account. */
  losesPrivateChats: boolean
  agreedToLoseChats: boolean
  onAgreeToLoseChats: (agreed: boolean) => void
  mode: "both_on_device" | "source_only"
  approvalFailed: boolean
  /** The account merged away is the one signed in: it can export itself. */
  sourceIsActive: boolean
  onExport: () => void
  onSubmit: () => void
  /** Why the last submit didn't run, if it didn't. */
  notice?: { title: string; message: string }
}) {
  const t = useT()
  const intoName = (into: string) =>
    into === MERGE_INTO_MAIN
      ? props.targetPersonal
      : (props.targetSpaces.find((g) => g.appID === into)?.name ??
        props.targetPersonal)
  const moves = () =>
    moveItems(t, {
      spaces: props.preview.spaces,
      choiceFor: (source) => props.choices[source],
      intoName,
      credits: props.preview.credits,
    })
  const emailId = "account-merge-confirm-email"
  return (
    <form
      id="account-merge-confirm"
      class="space-y-4"
      data-testid="merge-step-review"
      onSubmit={(e) => {
        e.preventDefault()
        props.onSubmit()
      }}
    >
      <MergeReview
        title={
          <T>
            Moves to <Var name="target">{props.targetName}</Var>
          </T>
        }
        moves={moves()}
        notMoved={notMovedItems(t, props.preview.notMoved)}
      />
      <DeletionWarning
        email={
          props.preview.account.email?.trim() ||
          props.preview.account.displayName?.trim() ||
          t(msg("This account"))
        }
      >
        <Show when={props.mode === "source_only"}>
          <p class="text-muted-foreground">
            <T>
              <Var name="target">{props.targetName}</Var> approves next, from
              its own sign-in. Nothing moves until then.
            </T>
          </p>
        </Show>
        <Show
          when={props.sourceIsActive}
          fallback={
            <p class="text-muted-foreground">
              <T>
                To keep a copy, export it while signed in to{" "}
                <Var name="email">
                  {props.preview.account.email?.trim() ||
                    props.preview.account.displayName?.trim() ||
                    t(msg("this account"))}
                </Var>
                .
              </T>
            </p>
          }
        >
          <button
            type="button"
            class="min-h-11 text-left text-sm font-medium text-foreground underline underline-offset-4 md:min-h-0"
            onClick={() => props.onExport()}
            data-testid="merge-export-first"
          >
            <T>Export a copy first</T>
          </button>
        </Show>
      </DeletionWarning>
      <MergeStoreSubscriptionNotice
        notMoved={props.preview.notMoved}
        sourceIsActive={props.sourceIsActive}
      />
      <Show when={props.notice}>
        {(notice) => (
          <div
            role="alert"
            class="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm"
            data-testid="merge-run-notice"
          >
            <p class="font-medium text-foreground">{notice().title}</p>
            <p class="text-muted-foreground">{notice().message}</p>
          </div>
        )}
      </Show>
      <Show when={props.approvalFailed}>
        <p class="text-sm text-muted-foreground" role="status">
          <T>
            Your request is saved, but approving it didn't finish. Try again, or
            cancel it from Settings › Account.
          </T>
        </p>
      </Show>
      <Show when={props.losesPrivateChats}>
        <label class="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-foreground">
          <input
            type="checkbox"
            class="mt-0.5 size-4 shrink-0 accent-destructive"
            checked={props.agreedToLoseChats}
            onChange={(e) => props.onAgreeToLoseChats(e.currentTarget.checked)}
            data-testid="merge-confirm-private-chats"
          />
          <span>
            <T>
              Delete my private chats in other people's Spaces and what Ditto
              remembers from them. This can't be undone.
            </T>
          </span>
        </label>
      </Show>
      <label class="block space-y-1.5" for={emailId}>
        <span class="block text-sm text-foreground">
          <T>
            Type{" "}
            <Var name="email">
              {confirmTargetForMergeAccount(props.preview.account)}
            </Var>{" "}
            to confirm
          </T>
        </span>
        <Input
          id={emailId}
          type={props.preview.account.email?.trim() ? "email" : "text"}
          inputmode={props.preview.account.email?.trim() ? "email" : "text"}
          autocomplete="off"
          autocapitalize="off"
          spellcheck={false}
          class="h-11 scroll-mb-28 border-border bg-background md:h-9"
          value={props.confirmText}
          onInput={(e) => props.onConfirmText(e.currentTarget.value)}
          data-testid="merge-confirm-email"
        />
      </label>
    </form>
  )
}

function WaitingStep(props: {
  request: AccountMergeRequest | null
  sourceEmail: string
  targetEmail: string
  onSignIn: () => void
}) {
  const target = () => props.request?.target.email || props.targetEmail
  const status = () => props.request?.status ?? "pending"
  return (
    <div class="space-y-3" role="status" data-testid="merge-step-waiting">
      <Switch
        fallback={
          <>
            <p class="text-sm text-foreground">
              <T>
                Request sent to <Var name="email">{target()}</Var>. If this
                account exists, the request is waiting there for 24 hours. Check
                the spelling.
              </T>
            </p>
            <p class="text-sm text-muted-foreground">
              <T>
                Sign in to that account, open Settings › Account › Merge or
                delete account, and approve the request. Ditto deletes{" "}
                <Var name="source">{props.sourceEmail}</Var> after approval.
                Nothing moves until then, and you can cancel the request from
                the same page.
              </T>{" "}
              <Show when={props.request?.expiresAt}>
                {(at) => <ExpiresIn at={at()} />}
              </Show>
            </p>
            <Button
              variant="outline"
              class="min-h-11 md:min-h-9"
              onClick={() => props.onSignIn()}
            >
              <UserPlus class="size-4" aria-hidden="true" />
              <T>Sign in to approve here</T>
            </Button>
          </>
        }
      >
        <Match when={status() === "running"}>
          <p class="flex items-center gap-2 text-sm text-foreground">
            <Loader2 class="size-4 animate-spin" aria-hidden="true" />
            <T>
              <Var name="target">{target()}</Var> approved the merge. Moving
              Spaces, memories and credits now.
            </T>
          </p>
          <p class="text-sm text-muted-foreground">
            <T>
              This runs in the background. Once finished,{" "}
              <Var name="source">{props.sourceEmail}</Var> will be deleted.
            </T>
          </p>
        </Match>
        <Match when={status() === "completed"}>
          <p class="text-sm text-foreground">
            <T>
              Done. Everything that moves is in{" "}
              <Var name="target">{target()}</Var>, and Ditto deleted{" "}
              <Var name="source">{props.sourceEmail}</Var>.
            </T>
          </p>
        </Match>
        <Match when={status() === "cancelled"}>
          <p class="text-sm text-foreground">
            <T>
              This merge request was cancelled. Nothing was moved and{" "}
              <Var name="source">{props.sourceEmail}</Var> was not changed.
            </T>
          </p>
        </Match>
        <Match when={status() === "expired"}>
          <p class="text-sm text-foreground">
            <T>
              This merge request expired and can no longer be approved. Nothing
              was moved and <Var name="source">{props.sourceEmail}</Var> was not
              changed.
            </T>
          </p>
        </Match>
        <Match when={status() === "failed"}>
          <p class="text-sm text-foreground">
            <T>
              The merge didn't finish. Check Settings › Account › Merge requests
              for details.
            </T>
          </p>
        </Match>
      </Switch>
    </div>
  )
}

function DoneStep(props: {
  request: AccountMergeRequest | null
  preview: AccountMergePreview | undefined
  sourceEmail: string
  targetName: string
  /** The person is in the account that keeps everything. */
  keepsThisAccount: boolean
}) {
  const t = useT()
  const spaces = () => props.request?.result?.spaces ?? []
  // The personal Space merged into a personal Space is "Personal Space"; one
  // kept as its own Space shows the name it was given.
  const nameFor = (source: string, into: string, fallback: string) =>
    source === MERGE_INTO_MAIN
      ? into === MERGE_INTO_MAIN || !fallback
        ? t(msg("Personal Space"))
        : fallback
      : (props.preview?.spaces.find((s) => s.source === source)?.name ??
        fallback)
  const completed = () => props.request?.status === "completed"
  const failed = () => props.request?.status === "failed"
  const movingInWorker = () =>
    props.request?.status === "running" && props.request?.stage === ""
  const failureSummary = createMemo(() => {
    if (!failed()) return undefined
    const code = props.request?.errorCode
    return code
      ? toUserFacingError({ code }, t)
      : {
          title: t(msg("The merge didn't finish")),
          message: t(
            msg("Check Settings › Account › Merge requests for details.")
          ),
        }
  })
  const movedItems = createMemo(() => [
    ...spaces().map((space) => ({
      key: space.source,
      title: nameFor(space.source, space.into, space.name),
      detail: space.moved
        ? summaryParts(t, space.moved).join(" · ") || t(msg("Empty"))
        : undefined,
    })),
    ...((props.request?.result?.credits ?? 0) > 0
      ? [
          {
            key: "credits",
            title: t(msg("{{amount}} in purchased credits"), {
              amount: formatDollarBalance(props.request?.result?.credits ?? 0),
            }),
          },
        ]
      : []),
  ])
  const plannedItems = createMemo(() => {
    const preview = props.preview
    if (!preview) return []
    return [
      ...preview.spaces.map((space) => ({
        key: space.source,
        title: space.main ? t(msg("Personal Space")) : space.name,
        detail: summaryParts(t, space.summary).join(" · ") || t(msg("Empty")),
      })),
      ...(preview.credits > 0
        ? [
            {
              key: "credits",
              title: t(msg("{{amount}} in purchased credits"), {
                amount: formatDollarBalance(preview.credits),
              }),
            },
          ]
        : []),
    ]
  })
  return (
    <div class="space-y-3" data-testid="merge-step-done">
      <Show
        when={!failed()}
        fallback={
          <>
            <div
              role="alert"
              class="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm"
              data-testid="merge-done-failed"
            >
              <p class="font-medium text-foreground">
                {failureSummary()?.title}
              </p>
              <p class="text-muted-foreground">{failureSummary()?.message}</p>
            </div>
            <Show when={movedItems().length > 0}>
              <ReviewList
                title={<T>Moved</T>}
                items={movedItems()}
                testId="merge-done-moved"
              />
            </Show>
          </>
        }
      >
        <p class="text-sm text-foreground" role="status">
          <Show
            when={completed()}
            fallback={
              <Show
                when={movingInWorker()}
                fallback={
                  <Show
                    when={props.keepsThisAccount}
                    fallback={
                      <T>
                        Spaces and credits from{" "}
                        <Var name="email">{props.sourceEmail}</Var> are moving
                        to <Var name="target">{props.targetName}</Var>. Ditto is
                        copying files, then deletes{" "}
                        <Var name="email">{props.sourceEmail}</Var>.
                      </T>
                    }
                  >
                    <T>
                      Spaces and credits from{" "}
                      <Var name="email">{props.sourceEmail}</Var> are moving
                      into this account. Ditto is copying files, then deletes{" "}
                      <Var name="email">{props.sourceEmail}</Var>.
                    </T>
                  </Show>
                }
              >
                <Show
                  when={props.keepsThisAccount}
                  fallback={
                    <T>
                      Moving Spaces, memories and credits from{" "}
                      <Var name="email">{props.sourceEmail}</Var> to{" "}
                      <Var name="target">{props.targetName}</Var>. Ditto will
                      copy files and delete{" "}
                      <Var name="email">{props.sourceEmail}</Var> once the move
                      finishes.
                    </T>
                  }
                >
                  <T>
                    Moving Spaces, memories and credits from{" "}
                    <Var name="email">{props.sourceEmail}</Var> into this
                    account. Ditto will copy files and delete{" "}
                    <Var name="email">{props.sourceEmail}</Var> once the move
                    finishes.
                  </T>
                </Show>
              </Show>
            }
          >
            <T>
              Done. Everything that moves is in{" "}
              <Var name="target">{props.targetName}</Var>, and Ditto deleted{" "}
              <Var name="email">{props.sourceEmail}</Var>.
            </T>
          </Show>
        </p>
        <Show
          when={movedItems().length > 0}
          fallback={
            <Show when={movingInWorker() && plannedItems().length > 0}>
              <ReviewList
                title={<T>Moving</T>}
                items={plannedItems()}
                testId="merge-done-moving"
              />
            </Show>
          }
        >
          <ReviewList
            title={<T>Moved</T>}
            items={movedItems()}
            testId="merge-done-moved"
          />
        </Show>
        <Show when={!completed()}>
          <p class="text-sm text-muted-foreground">
            <T>
              Finishing takes a few minutes. You can keep using Ditto, and
              Settings › Account shows when it's done.
            </T>
          </p>
        </Show>
      </Show>
    </div>
  )
}

export default AccountMergeWizard
