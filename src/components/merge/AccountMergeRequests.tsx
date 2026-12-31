import { CircleCheck, Inbox, Loader2, TriangleAlert } from "lucide-solid"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Show,
  snapshot,
} from "solid-js"
import type { AccountMergeRequest } from "@/api/accountMerge"
import { MERGE_INTO_MAIN } from "@/api/spaceMerge"
import {
  SettingsGroup,
  SettingsRow,
} from "@/components/shell/SettingsPrimitives"
import { Button } from "@/components/ui/button"
import { ModalButton } from "@/components/ui/buttons/ModalButton"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { useAccessibleKnowledgeGraphs } from "@/hooks/useAccessibleKnowledgeGraphs"
import {
  isMergeConnectionInterrupted,
  useAccountMergeDeclines,
  useAccountMergeRequests,
  useApproveAccountMerge,
  useCancelAccountMerge,
  useDeclineAllAccountMerges,
  useRetryAccountMerge,
  useUndoAccountMergeDecline,
} from "@/hooks/useAccountMerge"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, useT, Var } from "@/i18n"
import {
  emailsMatch,
  incomingPendingMergeRequests,
  mergeHistory,
  visibleMergeRequests,
} from "@/lib/accountMerge"
import { formatDollarBalance } from "@/lib/billingFormat"
import {
  sendErrorFeedback,
  toUserFacingError,
  type UserFacingError,
} from "@/lib/errors"
import { ConfirmCancelledError } from "@/lib/confirmIdentity"
import { queryData } from "@/lib/queryData"
import { toast } from "@/lib/toast"
import { getErrorStatus } from "@/types/errors"
import {
  DeletionWarning,
  ExpiresIn,
  formatMergeTime,
  MERGE_DIALOG_CLASS,
  MergeDialogBody,
  MergeDialogFooter,
  MergeReview,
  MergeStoreSubscriptionNotice,
  moveItems,
  notMovedItems,
} from "./mergeParts"

const WHERE = "Settings › Account › Merge requests"

const accountName = (account: AccountMergeRequest["source"]) =>
  account.email || account.displayName

const rowButton = "min-h-11 md:min-h-9"

/** The finish job gave up after the data moved; retrying it is safe. */
const FINISH_FAILED = "finish_failed"

/**
 * One line naming what a request moves, from the summary the source saw:
 * "Moves here: Personal Space and Clients, plus $42.50 in credits."
 */
function useRequestGist(request: () => AccountMergeRequest) {
  const t = useT()
  return createMemo(() => {
    const summary = request().summary
    const names = summary.spaces.map((space) =>
      space.main ? t(msg("Personal Space")) : space.name
    )
    const spaces =
      names.length > 0
        ? new Intl.ListFormat(undefined, { type: "conjunction" }).format(names)
        : t(msg("its Spaces"))
    return summary.credits > 0
      ? t(msg("Moves here: {{spaces}}, plus {{amount}} in credits."), {
          spaces,
          amount: formatDollarBalance(summary.credits),
        })
      : t(msg("Moves here: {{spaces}}."), { spaces })
  })
}

/**
 * Merge requests this account is part of (DITTO-2670): one to approve or
 * decline, one waiting on the other account, one finishing, one whose
 * finish needs another try, or one that finished this week. Renders nothing
 * when there are none.
 */
function AccountMergeRequests() {
  const t = useT()
  const auth = useAuth()
  const requestsQuery = useAccountMergeRequests()
  const declinesQuery = useAccountMergeDeclines()
  const cancel = useCancelAccountMerge()
  const declineAll = useDeclineAllAccountMerges()
  const undoDecline = useUndoAccountMergeDecline()
  const retry = useRetryAccountMerge()
  const [reviewing, setReviewing] = createSignal<AccountMergeRequest | null>(
    null
  )
  const rawRequests = () => queryData(requestsQuery)?.requests ?? []
  const incomingPending = createMemo(() =>
    incomingPendingMergeRequests(rawRequests())
  )
  const otherRequests = createMemo(() =>
    visibleMergeRequests(rawRequests()).filter(
      (r) => !(r.role === "target" && r.status === "pending")
    )
  )
  const totalPendingIncoming = createMemo(() =>
    Math.max(
      queryData(requestsQuery)?.pendingIncomingCount ?? 0,
      incomingPending().length
    )
  )
  const requests = createMemo(() => [...otherRequests(), ...incomingPending()])
  const history = createMemo(() => mergeHistory(rawRequests()))
  const declines = createMemo(() => queryData(declinesQuery)?.declines ?? [])

  createEffect(
    () => [queryData(requestsQuery)?.requests, reviewing()] as const,
    ([list, open]) => {
      if (!list || !open) return
      const live = list.find((req) => req.id === open.id)
      if (!live || live.status !== "pending") {
        setReviewing(null)
      }
    }
  )

  // A failed load is never shown as "no requests": a request waiting on
  // this account would silently expire.
  const loadFailed = () =>
    requestsQuery.isError && queryData(requestsQuery) === undefined
  // Ignore 404 during a rolling deploy where the frontend ships ahead of the
  // /declines endpoint, but surface real load errors so users can retry.
  const declinesLoadFailed = () =>
    declinesQuery.isError &&
    queryData(declinesQuery) === undefined &&
    getErrorStatus(declinesQuery.error) !== 404

  const busy = () => cancel.isPending || declineAll.isPending || retry.isPending

  return (
    <Show
      when={
        requests().length > 0 ||
        loadFailed() ||
        history().length > 0 ||
        declines().length > 0 ||
        declinesLoadFailed()
      }
    >
      <Show when={history().length > 0}>
        <SettingsGroup
          title={<T>Merge history</T>}
          class="account-merge-history"
        >
          <For each={history()} keyed={(request) => request.id}>
            {(request) => (
              <MergeRequestRow
                request={request()}
                busy={false}
                onReview={() => {}}
                onCancel={() => {}}
                onRetry={() => {}}
              />
            )}
          </For>
        </SettingsGroup>
      </Show>
      <Show when={requests().length > 0 || loadFailed()}>
        <SettingsGroup
          title={<T>Merge requests</T>}
          class="account-merge-requests"
        >
          <Show when={loadFailed()}>
            <SettingsRow
              tone="warning"
              role="alert"
              icon={<TriangleAlert class="size-4" aria-hidden="true" />}
              title={<T>Couldn't load merge requests</T>}
              description={
                <T>
                  A request from your other account may be waiting here. Try
                  again.
                </T>
              }
              action={
                <ModalButton
                  variant="outline"
                  class={rowButton}
                  disabled={requestsQuery.isFetching}
                  onClick={() => void requestsQuery.refetch()}
                  data-testid="merge-requests-retry"
                >
                  <T>Try again</T>
                </ModalButton>
              }
            />
          </Show>
          <For each={otherRequests()} keyed={(request) => request.id}>
            {(request) => (
              <MergeRequestRow
                request={request()}
                busy={busy()}
                onReview={() => setReviewing(snapshot(request()))}
                onCancel={(decline, forGood) =>
                  void cancel
                    .mutate({ id: request().id, decline, forGood })
                    .catch(() => {})
                }
                onRetry={() =>
                  void retry.mutate({ id: request().id }).catch(() => {})
                }
              />
            )}
          </For>
          <Show
            when={incomingPending().length > 0 && totalPendingIncoming() > 1}
          >
            <SettingsRow
              title={
                <Show
                  when={totalPendingIncoming() > incomingPending().length}
                  fallback={
                    <T>
                      <Var name="total">{totalPendingIncoming()}</Var> incoming
                      merge requests
                    </T>
                  }
                >
                  <T>
                    Showing the newest{" "}
                    <Var name="shown">{incomingPending().length}</Var> of{" "}
                    <Var name="total">{totalPendingIncoming()}</Var> incoming
                    merge requests
                  </T>
                </Show>
              }
              description={
                <T>
                  Newest requests appear first. Decline any you don't expect.
                </T>
              }
              action={
                <ModalButton
                  variant="outline"
                  class={rowButton}
                  disabled={busy()}
                  onClick={() => void declineAll.mutate({}).catch(() => {})}
                  data-testid="merge-decline-all"
                >
                  <T>Decline all</T>
                </ModalButton>
              }
            />
          </Show>
          <For each={incomingPending()} keyed={(request) => request.id}>
            {(request) => (
              <MergeRequestRow
                request={request()}
                busy={busy()}
                onReview={() => setReviewing(snapshot(request()))}
                onCancel={(decline, forGood) =>
                  void cancel
                    .mutate({ id: request().id, decline, forGood })
                    .catch(() => {})
                }
                onRetry={() =>
                  void retry.mutate({ id: request().id }).catch(() => {})
                }
              />
            )}
          </For>
        </SettingsGroup>
      </Show>
      <Show when={declines().length > 0 || declinesLoadFailed()}>
        <SettingsGroup
          title={<T>Declined merge senders</T>}
          class="account-merge-declines"
        >
          <Show when={declinesLoadFailed()}>
            <SettingsRow
              tone="warning"
              role="alert"
              icon={<TriangleAlert class="size-4" aria-hidden="true" />}
              title={<T>Couldn't load declined merge senders</T>}
              description={
                <T>Try again to view or unblock accounts you declined.</T>
              }
              action={
                <ModalButton
                  variant="outline"
                  class={rowButton}
                  disabled={declinesQuery.isFetching}
                  onClick={() => void declinesQuery.refetch()}
                  data-testid="merge-declines-retry"
                >
                  <T>Try again</T>
                </ModalButton>
              }
            />
          </Show>
          <For each={declines()} keyed={(entry) => entry.id}>
            {(entry) => (
              <SettingsRow
                title={
                  entry().email ||
                  entry().displayName ||
                  t(msg("Another account"))
                }
                description={
                  <Show
                    when={formatMergeTime(entry().createdAt)}
                    fallback={
                      <T>Future merge requests from this account are hidden.</T>
                    }
                  >
                    {(when) => (
                      <T>
                        Declined for good <Var name="when">{when()}</Var>.
                        Future merge requests from this account are hidden.
                      </T>
                    )}
                  </Show>
                }
                action={
                  <ModalButton
                    variant="outline"
                    class={rowButton}
                    disabled={undoDecline.isPending}
                    onClick={() =>
                      void undoDecline
                        .mutate({ id: entry().id })
                        .catch(() => {})
                    }
                    data-testid="merge-decline-undo"
                  >
                    <T>Undo</T>
                  </ModalButton>
                }
              />
            )}
          </For>
        </SettingsGroup>
      </Show>
      <ApproveMergeDialog
        request={reviewing()}
        onClose={() => setReviewing(null)}
        onApproved={async (request) => {
          setReviewing(null)
          toast.success(
            t(msg("Merge started: {{source}} is moving into this account."), {
              source: accountName(request.source),
            })
          )
          // The merged account no longer signs in; drop it from this device.
          const session = auth
            .accountSessions()
            .find((account) => account.uid === request.source.uid)
          if (session)
            await auth.removeAccount(session.id).catch((err: unknown) => {
              console.warn("[account merge] couldn't remove account", err)
            })
        }}
      />
    </Show>
  )
}

function MergeRequestRow(props: {
  request: AccountMergeRequest
  busy: boolean
  onReview: () => void
  onCancel: (decline: boolean, forGood?: boolean) => void
  onRetry: () => void
}) {
  const t = useT()
  const r = () => props.request
  const incoming = () => r().role === "target"
  const gist = useRequestGist(r)
  const beforeDataMoved = () => r().stage === ""
  const classifiedFailure = createMemo(() => {
    const code = r().errorCode
    if (!code || code === FINISH_FAILED || code === "account_merge_failed") {
      return undefined
    }
    return toUserFacingError({ code }, t)
  })
  // Re-running a merge that stopped before moving data rests on the approval
  // of the account that receives it, so only that account may retry it; the
  // backend refuses the source (DITTO-3199).
  const canRetry = () =>
    r().errorCode === FINISH_FAILED ||
    (beforeDataMoved() &&
      incoming() &&
      (r().errorCode === "account_merge_failed" ||
        r().errorCode === "account_merge_encryption_unavailable"))
  const sendFeedback = () => {
    const ue: UserFacingError = {
      title: t(msg("An account merge didn't finish")),
      message: beforeDataMoved()
        ? t(msg("The merge stopped before moving data."))
        : t(msg("Finishing stopped after the data moved.")),
      retryable: canRetry(),
      reportable: true,
      code: r().errorCode ?? "account_merge_failed",
      referenceId: r().id,
      technical: `account merge ${r().id} status=${r().status} stage=${r().stage} error=${r().errorCode ?? ""}`,
    }
    sendErrorFeedback(ue, t, WHERE)
  }
  const rawSource = () => accountName(r().source)
  const sourceText = () =>
    rawSource() ||
    (incoming() ? t(msg("the other account")) : t(msg("this account")))
  const targetText = () =>
    accountName(r().target) ||
    (incoming() ? t(msg("this account")) : t(msg("the other account")))
  return (
    <Show
      when={r().status === "pending"}
      fallback={
        <Show
          when={r().status === "running"}
          fallback={
            <Show
              when={r().status === "failed"}
              fallback={
                <SettingsRow
                  tone="positive"
                  icon={<CircleCheck class="size-4" aria-hidden="true" />}
                  title={
                    rawSource() ? (
                      <T>
                        Merged <Var name="source">{rawSource()}</Var> into{" "}
                        <Var name="target">{targetText()}</Var>
                      </T>
                    ) : (
                      <T>
                        Merged another account into{" "}
                        <Var name="target">{targetText()}</Var>
                      </T>
                    )
                  }
                  description={
                    <T>
                      Finished{" "}
                      <Var name="when">
                        {formatMergeTime(r().completedAt ?? "")}
                      </Var>
                      .
                    </T>
                  }
                />
              }
            >
              <SettingsRow
                tone="warning"
                role="status"
                icon={<TriangleAlert class="size-4" aria-hidden="true" />}
                title={
                  r().errorCode === FINISH_FAILED ? (
                    <T>Finishing the merge stopped</T>
                  ) : beforeDataMoved() && classifiedFailure() ? (
                    classifiedFailure()!.title
                  ) : beforeDataMoved() ? (
                    <T>The merge didn't go through</T>
                  ) : (
                    <T>The merge didn't finish</T>
                  )
                }
                description={
                  r().errorCode === FINISH_FAILED ? (
                    <T>
                      Spaces and credits are already in{" "}
                      <Var name="target">{targetText()}</Var>. Try again to
                      finish copying files and deleting{" "}
                      <Var name="source">{sourceText()}</Var>.
                    </T>
                  ) : beforeDataMoved() && classifiedFailure() ? (
                    classifiedFailure()!.message
                  ) : beforeDataMoved() ? (
                    <T>
                      Nothing was moved. Send feedback so the team can look at
                      what happened.
                    </T>
                  ) : (
                    <T>Send feedback so the team can look at what happened.</T>
                  )
                }
                action={
                  <span class="flex flex-wrap gap-2">
                    <ModalButton
                      variant="outline"
                      class={rowButton}
                      onClick={sendFeedback}
                    >
                      <T>Send feedback</T>
                    </ModalButton>
                    <Show when={canRetry()}>
                      <ModalButton
                        class={rowButton}
                        disabled={props.busy}
                        onClick={() => props.onRetry()}
                        data-testid="merge-retry"
                      >
                        {r().errorCode === FINISH_FAILED ? (
                          <T>Try finishing again</T>
                        ) : (
                          <T>Try again</T>
                        )}
                      </ModalButton>
                    </Show>
                  </span>
                }
              />
            </Show>
          }
        >
          <SettingsRow
            role="status"
            ariaLive="polite"
            icon={<Loader2 class="size-4 animate-spin" aria-hidden="true" />}
            title={
              beforeDataMoved() ? (
                <T>Merging accounts</T>
              ) : (
                <T>Finishing the merge</T>
              )
            }
            description={
              beforeDataMoved() ? (
                <T>
                  Moving Spaces, memories and credits from{" "}
                  <Var name="source">{sourceText()}</Var> into{" "}
                  <Var name="target">{targetText()}</Var>. This happens in the
                  background — you can keep using Ditto.
                </T>
              ) : (
                <T>
                  Spaces and credits from{" "}
                  <Var name="source">{sourceText()}</Var> are moving into{" "}
                  <Var name="target">{targetText()}</Var>. Ditto is copying
                  files, then deletes <Var name="source">{sourceText()}</Var>.
                </T>
              )
            }
          />
        </Show>
      }
    >
      <Show
        when={incoming()}
        fallback={
          <SettingsRow
            title={
              <T>
                Waiting for <Var name="target">{targetText()}</Var> to approve
              </T>
            }
            description={
              <>
                <T>
                  If this account exists, the request is waiting there for 24
                  hours. Check the spelling. Ditto deletes{" "}
                  <Var name="source">{sourceText()}</Var> after{" "}
                  <Var name="target">{targetText()}</Var> approves. Nothing
                  moves until then.
                </T>{" "}
                <ExpiresIn at={r().expiresAt} />
              </>
            }
            action={
              <ModalButton
                variant="outline"
                class={rowButton}
                disabled={props.busy}
                onClick={() => props.onCancel(false)}
              >
                <T>Cancel request</T>
              </ModalButton>
            }
          />
        }
      >
        <SettingsRow
          tone="warning"
          icon={<Inbox class="size-4" aria-hidden="true" />}
          title={
            <T>
              <Var name="source">{accountName(r().source)}</Var> wants to merge
              into this account
            </T>
          }
          description={
            <>
              {gist()}{" "}
              <T>
                Then Ditto deletes{" "}
                <Var name="source">{accountName(r().source)}</Var>.
              </T>{" "}
              <ExpiresIn at={r().expiresAt} />
            </>
          }
          action={
            <span class="flex flex-wrap gap-2">
              <ModalButton
                variant="outline"
                class={rowButton}
                disabled={props.busy}
                onClick={() => props.onCancel(true, false)}
              >
                <T>Decline</T>
              </ModalButton>
              <ModalButton
                variant="outline"
                class={rowButton}
                disabled={props.busy}
                onClick={() => props.onCancel(true, true)}
                data-testid="merge-decline-for-good"
              >
                <T>Decline for good</T>
              </ModalButton>
              <ModalButton
                class={rowButton}
                disabled={props.busy}
                onClick={() => props.onReview()}
              >
                <T>Review</T>
              </ModalButton>
            </span>
          }
        />
      </Show>
    </Show>
  )
}

/**
 * The receiving account's approval: the same review the source saw (taken
 * from the request's summary), the same warning and the typed email.
 */
function ApproveMergeDialog(props: {
  request: AccountMergeRequest | null
  onClose: () => void
  onApproved: (request: AccountMergeRequest) => void | Promise<void>
}) {
  const t = useT()
  const approve = useApproveAccountMerge()
  const graphs = useAccessibleKnowledgeGraphs()
  const [typed, setTyped] = createSignal("")
  const [overflowing, setOverflowing] = createSignal(false)
  const [approveNotice, setApproveNotice] = createSignal<
    { title: string; message: string } | undefined
  >()
  createEffect(
    () => props.request?.id,
    () => {
      setTyped("")
      setApproveNotice(undefined)
    }
  )
  const sourceEmail = () => props.request?.source.email ?? ""
  const intoName = (into: string) =>
    into === MERGE_INTO_MAIN
      ? t(msg("your personal Space"))
      : (queryData(graphs)?.knowledgeGraphs.find((g) => g.appID === into)
          ?.name ?? t(msg("one of your Spaces")))
  const moves = () => {
    const request = props.request
    if (!request) return []
    const summary = request.summary
    // An older backend sends no summary: list the plan without counts.
    const spaces =
      summary.spaces.length > 0
        ? summary.spaces
        : request.plan.spaces.map((plan) => ({
            source: plan.source,
            appId: plan.source === MERGE_INTO_MAIN ? "" : plan.source,
            name:
              plan.source === MERGE_INTO_MAIN
                ? t(msg("Personal Space"))
                : t(msg("Another Space")),
            main: plan.source === MERGE_INTO_MAIN,
            summary: {
              memories: 0,
              subjects: 0,
              threads: 0,
              files: 0,
              agents: 0,
              sharedSubjects: 0,
              encrypted: false,
            },
          }))
    return moveItems(t, {
      spaces,
      choiceFor: (source) =>
        request.plan.spaces.find((plan) => plan.source === source),
      intoName,
      credits: summary.credits,
      withoutCounts: summary.spaces.length === 0,
    })
  }
  const confirmed = () => emailsMatch(typed(), sourceEmail())
  const submit = async () => {
    const request = props.request
    if (!request || !confirmed() || approve.isPending) return
    setApproveNotice(undefined)
    let approved: AccountMergeRequest
    try {
      approved = await approve.mutate({
        id: request.id,
        confirmEmail: typed().trim(),
      })
    } catch (err) {
      if (err instanceof ConfirmCancelledError) return
      // Show mutation failures inside this open dialog as well as in the toast,
      // because a toast can sit behind the drawer.
      if (isMergeConnectionInterrupted(err)) {
        setApproveNotice({
          title: t(msg("Connection interrupted")),
          message: t(
            msg(
              "We couldn't confirm whether the merge started. Check Merge requests before trying again."
            )
          ),
        })
      } else {
        const shown = toUserFacingError(err, t)
        setApproveNotice({ title: shown.title, message: shown.message })
      }
      return
    }
    try {
      await props.onApproved(approved)
    } catch {
      // Approval succeeded; post-approval cleanup failures are already warned.
    }
  }
  return (
    <Dialog
      open={props.request !== null}
      onOpenChange={(open) => {
        if (!open && !approve.isPending) props.onClose()
      }}
    >
      <DialogContent
        class={`${MERGE_DIALOG_CLASS} sm:max-w-lg`}
        data-testid="approve-merge-dialog"
      >
        <DialogHeader>
          <DialogTitle>
            <T>
              Merge <Var name="source">{sourceEmail()}</Var> into this account?
            </T>
          </DialogTitle>
          <DialogDescription>
            <T>
              <Var name="source">{sourceEmail()}</Var> asked for this. Approve
              only if both accounts are yours.
            </T>
          </DialogDescription>
        </DialogHeader>
        <MergeDialogBody onOverflowChange={setOverflowing}>
          <form
            id="approve-merge-form"
            class="space-y-4"
            onSubmit={(e) => {
              e.preventDefault()
              void submit()
            }}
          >
            <MergeReview
              title={<T>Moves to this account</T>}
              moves={moves()}
              notMoved={notMovedItems(t, props.request?.summary.notMoved ?? [])}
            />
            <DeletionWarning email={sourceEmail()}>
              <p class="text-muted-foreground">
                <T>
                  To keep a copy, export it while signed in to{" "}
                  <Var name="email">{sourceEmail()}</Var>.
                </T>
              </p>
            </DeletionWarning>
            <MergeStoreSubscriptionNotice
              notMoved={props.request?.summary.notMoved ?? []}
              sourceIsActive={false}
            />
            <Show when={approveNotice()}>
              {(notice) => (
                <div
                  role="alert"
                  class="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm"
                  data-testid="approve-merge-notice"
                >
                  <p class="font-medium text-foreground">{notice().title}</p>
                  <p class="text-muted-foreground">{notice().message}</p>
                </div>
              )}
            </Show>
            <label class="block space-y-1.5">
              <span class="block text-sm text-foreground">
                <T>
                  Type <Var name="email">{sourceEmail()}</Var> to confirm
                </T>
              </span>
              <Input
                type="email"
                inputmode="email"
                autocomplete="off"
                autocapitalize="off"
                spellcheck={false}
                class="h-11 border-border bg-background md:h-9"
                value={typed()}
                onInput={(e) => setTyped(e.currentTarget.value)}
                data-testid="approve-merge-email"
              />
            </label>
          </form>
        </MergeDialogBody>
        <MergeDialogFooter divided={overflowing()}>
          <Button
            type="button"
            variant="outline"
            class="min-h-11 md:min-h-9"
            disabled={approve.isPending}
            onClick={() => props.onClose()}
          >
            <T>Cancel</T>
          </Button>
          <Button
            type="submit"
            form="approve-merge-form"
            variant="destructive"
            class="min-h-11 md:min-h-9"
            disabled={!confirmed() || approve.isPending}
            data-testid="approve-merge-submit"
          >
            <Show when={approve.isPending}>
              <Loader2 class="size-4 animate-spin" aria-hidden="true" />
            </Show>
            <T>
              Merge and delete <Var name="source">{sourceEmail()}</Var>
            </T>
          </Button>
        </MergeDialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export default AccountMergeRequests
