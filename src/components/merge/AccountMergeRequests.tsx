import { CircleCheck, Loader2 } from "lucide-solid"
import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import type { AccountMergeRequest, MergePlan } from "@/api/accountMerge"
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
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { useAccessibleKnowledgeGraphs } from "@/hooks/useAccessibleKnowledgeGraphs"
import {
  useAccountMergeRequests,
  useApproveAccountMerge,
  useCancelAccountMerge,
} from "@/hooks/useAccountMerge"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, useT, Var } from "@/i18n"
import { emailsMatch, visibleMergeRequests } from "@/lib/accountMerge"
import { queryData } from "@/lib/queryData"
import { toast } from "@/lib/toast"
import { DeletionWarning, formatMergeTime, ReviewList } from "./mergeParts"

const accountName = (account: AccountMergeRequest["source"]) =>
  account.email || account.displayName

const when = (iso: string | undefined) => (iso ? formatMergeTime(iso) : "")

/** What the plan does, in the words the receiving account can check. */
function usePlanLines(
  plan: () => MergePlan,
  spaceName: (appID: string) => string | undefined
) {
  const t = useT()
  return createMemo(() => {
    const lines: { key: string; title: string }[] = []
    let moving = 0
    const mergingInto = new Map<string, number>()
    for (const space of plan().spaces) {
      if (space.source === MERGE_INTO_MAIN) {
        lines.push({
          key: "main",
          title:
            space.action === "merge"
              ? t(msg("Their personal Space combines with yours"))
              : t(msg("Their personal Space arrives as “{{name}}”"), {
                  name: space.name ?? "",
                }),
        })
        continue
      }
      if (space.action === "move") moving += 1
      else {
        const into = space.into || MERGE_INTO_MAIN
        mergingInto.set(into, (mergingInto.get(into) ?? 0) + 1)
      }
    }
    if (moving > 0)
      lines.push({
        key: "move",
        title:
          moving === 1
            ? t(msg("1 other Space arrives as its own Space"))
            : t(msg("{{n}} other Spaces arrive as their own Spaces"), {
                n: moving,
              }),
      })
    for (const [into, n] of mergingInto) {
      const name =
        into === MERGE_INTO_MAIN
          ? t(msg("your personal Space"))
          : (spaceName(into) ?? t(msg("one of your Spaces")))
      lines.push({
        key: `into-${into}`,
        title:
          n === 1
            ? t(msg("1 other Space combines with {{name}}"), { name })
            : t(msg("{{n}} other Spaces combine with {{name}}"), { n, name }),
      })
    }
    lines.push({
      key: "credits",
      title: t(msg("Purchased credits move to this account")),
    })
    return lines
  })
}

/**
 * Merge requests this account is part of (DITTO-2670): one to approve or
 * decline, one waiting on the other account, one finishing, or one that
 * finished this week. Renders nothing when there are none.
 */
function AccountMergeRequests() {
  const t = useT()
  const auth = useAuth()
  const requestsQuery = useAccountMergeRequests()
  const cancel = useCancelAccountMerge()
  const [reviewing, setReviewing] = createSignal<AccountMergeRequest | null>(
    null
  )
  const requests = createMemo(() =>
    visibleMergeRequests(queryData(requestsQuery)?.requests ?? [])
  )

  return (
    <Show when={requests().length > 0}>
      <SettingsGroup
        title={<T>Merge requests</T>}
        class="account-merge-requests"
      >
        <For each={requests()} keyed={(request) => request.id}>
          {(request) => (
            <MergeRequestRow
              request={request()}
              cancelling={cancel.isPending}
              onReview={() => setReviewing(request())}
              onCancel={(decline) =>
                void cancel
                  .mutate({ id: request().id, decline })
                  .catch(() => {})
              }
            />
          )}
        </For>
      </SettingsGroup>
      <ApproveMergeDialog
        request={reviewing()}
        onClose={() => setReviewing(null)}
        onApproved={async (request) => {
          setReviewing(null)
          toast.success(
            t(msg("Merged {{source}} into this account"), {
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
  cancelling: boolean
  onReview: () => void
  onCancel: (decline: boolean) => void
}) {
  const r = () => props.request
  const incoming = () => r().role === "target"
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
                    <T>
                      Merged <Var name="source">{accountName(r().source)}</Var>{" "}
                      into <Var name="target">{accountName(r().target)}</Var>
                    </T>
                  }
                  description={
                    <T>
                      Finished <Var name="when">{when(r().completedAt)}</Var>.
                    </T>
                  }
                />
              }
            >
              <SettingsRow
                tone="warning"
                role="status"
                title={<T>The merge didn't finish its last step</T>}
                description={
                  <T>
                    Spaces and credits are already in{" "}
                    <Var name="target">{accountName(r().target)}</Var>. Send
                    feedback from Settings › Help and include reference{" "}
                    <Var name="ref">{r().id}</Var>.
                  </T>
                }
              />
            </Show>
          }
        >
          <SettingsRow
            role="status"
            ariaLive="polite"
            icon={<Loader2 class="size-4 animate-spin" aria-hidden="true" />}
            title={<T>Finishing the merge</T>}
            description={
              <T>
                Copying files and deleting{" "}
                <Var name="source">{accountName(r().source)}</Var>. This takes a
                few minutes.
              </T>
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
                Waiting for <Var name="target">{accountName(r().target)}</Var>{" "}
                to approve
              </T>
            }
            description={
              <T>
                Sign in to that account and approve it in Settings › Account.
                Expires <Var name="when">{when(r().expiresAt)}</Var>.
              </T>
            }
            action={
              <ModalButton
                variant="outline"
                disabled={props.cancelling}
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
          title={
            <T>
              <Var name="source">{accountName(r().source)}</Var> wants to merge
              into this account
            </T>
          }
          description={
            <T>
              Its Spaces and credits move here and it is deleted. Expires{" "}
              <Var name="when">{when(r().expiresAt)}</Var>.
            </T>
          }
          action={
            <span class="flex flex-wrap gap-2">
              <ModalButton
                variant="outline"
                disabled={props.cancelling}
                onClick={() => props.onCancel(true)}
              >
                <T>Decline</T>
              </ModalButton>
              <ModalButton onClick={() => props.onReview()}>
                <T>Review</T>
              </ModalButton>
            </span>
          }
        />
      </Show>
    </Show>
  )
}

/** The receiving account's approval, with the same warnings and typed email. */
function ApproveMergeDialog(props: {
  request: AccountMergeRequest | null
  onClose: () => void
  onApproved: (request: AccountMergeRequest) => void | Promise<void>
}) {
  const approve = useApproveAccountMerge()
  const graphs = useAccessibleKnowledgeGraphs()
  const [typed, setTyped] = createSignal("")
  createEffect(
    () => props.request?.id,
    () => {
      setTyped("")
    }
  )
  const sourceEmail = () => props.request?.source.email ?? ""
  const lines = usePlanLines(
    () => props.request?.plan ?? { spaces: [] },
    (appID) =>
      queryData(graphs)?.knowledgeGraphs.find((g) => g.appID === appID)?.name
  )
  const confirmed = () => emailsMatch(typed(), sourceEmail())
  const submit = async () => {
    const request = props.request
    if (!request || !confirmed() || approve.isPending) return
    try {
      const approved = await approve.mutate({
        id: request.id,
        confirmEmail: typed().trim(),
      })
      await props.onApproved(approved)
    } catch {
      // useApproveAccountMerge showed the failure; nothing moved.
    }
  }
  return (
    <Dialog
      open={props.request !== null}
      onOpenChange={(open) => {
        if (!open && !approve.isPending) props.onClose()
      }}
    >
      <DialogContent class="sm:max-w-lg" data-testid="approve-merge-dialog">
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
        <form
          class="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <ReviewList
            title={<T>What happens</T>}
            items={lines()}
            testId="approve-merge-plan"
          />
          <DeletionWarning email={sourceEmail()} />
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
              class="h-11 scroll-mb-28 border-border bg-background md:h-9"
              value={typed()}
              onInput={(e) => setTyped(e.currentTarget.value)}
              data-testid="approve-merge-email"
            />
          </label>
          <DialogFooter class="sticky -bottom-4 z-10 -mx-[var(--app-feedback-inset,1.5rem)] gap-2 border-t border-border bg-[var(--app-surface)] px-[var(--app-feedback-inset,1.5rem)] pt-3 pb-4">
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
              variant="destructive"
              class="min-h-11 md:min-h-9"
              disabled={!confirmed() || approve.isPending}
            >
              <Show when={approve.isPending}>
                <Loader2 class="size-4 animate-spin" aria-hidden="true" />
              </Show>
              <T>Merge and delete account</T>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export default AccountMergeRequests
