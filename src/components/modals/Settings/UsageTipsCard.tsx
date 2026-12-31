import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { type Component, createMemo, createSignal, For, Show } from "solid-js"
import {
  answerUsageTip,
  USAGE_TIPS_URL,
  type UsageTip,
  type UsageTipAnswer,
  type UsageTipSaving,
  UsageTipsResponseSchema,
} from "@/api/usageTips"
import { workflowHrefForTarget } from "@/components/workflows/agentOwnedWorkflows"
import { SettingsGroup } from "@/components/shell/SettingsPrimitives"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { formatCredits } from "@/lib/billingFormat"
import { notifyError } from "@/lib/errors/notifyError"
import { readableModelName } from "@/lib/model-display-names"
import { queryData } from "@/lib/queryData"
import { useDittoQuery } from "@/lib/useDittoQuery"

type Translate = ReturnType<typeof useT>

const USAGE_TIPS_QUERY_KEY = "usageTips"

/** What a suggestion changes: workflows and the main model. */
const CHANGED_QUERIES = ["automations", "workflow-status", "recipes", "user"]

/**
 * Tips approved since the app opened, by user, as plain copies. The server
 * stops listing a tip once it is approved, and its Undo has to be there when
 * the person comes back to this tab.
 */
const [approvedByUser, setApprovedByUser] = createSignal<
  Record<string, UsageTip[]>
>({})

const percentFormat = new Intl.NumberFormat(undefined, {
  style: "percent",
  maximumFractionDigits: 1,
})

const name = (tip: UsageTip, t: Translate) =>
  tip.workflowName || t(msg("Untitled workflow"))

function title(tip: UsageTip, t: Translate): string {
  switch (tip.kind) {
    case "failing_workflow":
    case "unread_workflow":
      return t(msg("Pause “{{name}}”"), { name: name(tip, t) })
    case "chatty_agent":
      return t(msg("Quiet the updates from “{{name}}”"), {
        name: name(tip, t),
      })
    case "expensive_model":
      return t(msg("Switch back to Auto"))
  }
}

function reason(tip: UsageTip, days: number, t: Translate): string {
  switch (tip.kind) {
    case "failing_workflow":
      return t(
        msg(
          "It failed the last {{count}} times and each try counts toward your usage."
        ),
        { count: tip.count }
      )
    case "unread_workflow":
      return t(msg("Its last {{count}} results are unread."), {
        count: tip.count,
      })
    case "chatty_agent":
      return t(
        msg(
          "It messaged you about {{count}} results in {{days}} days and you replied to {{answered}}. You'd still get the results, and a message when something needs you."
        ),
        { count: tip.count, days, answered: tip.answered }
      )
    case "expensive_model":
      return t(
        msg(
          "You sent {{count}} messages in {{days}} days with {{model}}. Auto picks a cheaper model when it can do the job."
        ),
        { count: tip.count, days, model: readableModelName(tip.model ?? "") }
      )
  }
}

function savingText(
  saving: UsageTipSaving | undefined,
  t: Translate
): string | undefined {
  if (!saving) return undefined
  if (saving.basis === "credits") {
    if (!saving.creditUnits) return undefined
    return t(msg("Saves about {{amount}} a week"), {
      amount: formatCredits(saving.creditUnits, t),
    })
  }
  if (!saving.percent) return undefined
  const percent = percentFormat.format(saving.percent / 100)
  return saving.basis === "week"
    ? t(msg("Saves about {{percent}} of your weekly limit"), { percent })
    : t(msg("Saves about {{percent}} of your plan's usage"), { percent })
}

function doneText(tip: UsageTip, t: Translate): string {
  switch (tip.kind) {
    case "failing_workflow":
    case "unread_workflow":
      return t(msg("Paused “{{name}}”"), { name: name(tip, t) })
    case "chatty_agent":
      return t(msg("Quieted “{{name}}”"), { name: name(tip, t) })
    case "expensive_model":
      return t(msg("Switched to Auto"))
  }
}

/**
 * Suggestions on Settings > Receipts: what to change so usage lasts longer,
 * each done with one tap and undone with another. Shown only when there is
 * something to suggest. A failed load shows nothing either: the receipts under
 * it are what the person came for.
 */
export const UsageTipsCard: Component = () => {
  const t = useT()
  const queryClient = useQueryClient()
  const query = useDittoQuery({
    queryKey: USAGE_TIPS_QUERY_KEY,
    url: USAGE_TIPS_URL,
    schema: UsageTipsResponseSchema,
    retry: false,
    staleTime: 60_000,
  })
  const { user } = useAuth()
  const approved = () => approvedByUser()[user()?.uid ?? ""] ?? []
  const [dismissed, setDismissed] = createSignal<string[]>([])
  const [pending, setPending] = createSignal<string[]>([])

  const isApproved = (id: string) => approved().some((tip) => tip.id === id)
  const tips = createMemo(() => {
    const listed = queryData(query)?.tips ?? []
    const gone = approved().filter((a) => !listed.some((l) => l.id === a.id))
    return [...gone, ...listed].filter((tip) => !dismissed().includes(tip.id))
  })

  const mutation = useMutation(() => ({
    mutationFn: (v: { uid: string; tip: UsageTip; answer: UsageTipAnswer }) =>
      answerUsageTip(v.tip.id, v.answer),
    onSuccess: (_data, { uid, tip, answer }) => {
      track("usage_tip", { action: answer, type: tip.kind })
      if (answer === "dismiss") {
        setDismissed((ids) => [...ids, tip.id])
        return
      }
      setApprovedByUser((all) => {
        const others = (all[uid] ?? []).filter((other) => other.id !== tip.id)
        return {
          ...all,
          [uid]: answer === "approve" ? [...others, tip] : others,
        }
      })
      for (const key of CHANGED_QUERIES) {
        void queryClient.invalidateQueries({ queryKey: [key] })
      }
    },
    onError: (error) => {
      notifyError(error, t, {
        operation: t(msg("Couldn't make that change")),
        where: "UsageTipsCard",
      })
    },
    onSettled: (_data, _error, { tip }) => {
      setPending((ids) => ids.filter((id) => id !== tip.id))
      void queryClient.invalidateQueries({ queryKey: [USAGE_TIPS_QUERY_KEY] })
    },
  }))
  const answer = (tip: UsageTip, kind: UsageTipAnswer) => {
    const uid = user()?.uid
    if (!uid || pending().includes(tip.id)) return
    setPending((ids) => [...ids, tip.id])
    mutation.mutate({ uid, tip: { ...tip }, answer: kind })
  }

  return (
    <Show when={tips().length > 0}>
      <SettingsGroup
        class="usage-tips"
        title={<T>Make your usage last longer</T>}
      >
        <ul
          class="divide-y divide-border"
          aria-label={t(msg("Make your usage last longer"))}
        >
          <For each={tips()} keyed={(tip) => tip.id}>
            {(tip) => {
              const titleId = () => `usage-tip-${tip().id}`
              const busy = () => pending().includes(tip().id)
              return (
                <li
                  class="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-3 px-4 py-3 text-sm"
                  data-testid="usage-tip"
                >
                  <Show
                    when={isApproved(tip().id)}
                    fallback={
                      <>
                        <div class="min-w-0 flex-1 basis-64">
                          <div
                            id={titleId()}
                            class="font-medium [overflow-wrap:anywhere]"
                          >
                            <Show
                              when={tip().workflowId}
                              fallback={title(tip(), t)}
                            >
                              <a
                                class="hover:underline focus-visible:underline"
                                href={workflowHrefForTarget({
                                  recipeId: tip().workflowId,
                                })}
                              >
                                {title(tip(), t)}
                              </a>
                            </Show>
                          </div>
                          <p class="text-muted-foreground">
                            {reason(
                              tip(),
                              queryData(query)?.windowDays ?? 28,
                              t
                            )}
                          </p>
                          <Show when={savingText(tip().saving, t)}>
                            <p class="mt-1">{savingText(tip().saving, t)}</p>
                          </Show>
                        </div>
                        <div class="ml-auto flex shrink-0 gap-2">
                          <Button
                            class="min-h-11"
                            variant="ghost"
                            disabled={busy()}
                            aria-describedby={titleId()}
                            onClick={() => answer(tip(), "dismiss")}
                          >
                            <T>Not now</T>
                          </Button>
                          <Button
                            class="min-h-11"
                            disabled={busy()}
                            aria-describedby={titleId()}
                            onClick={() => answer(tip(), "approve")}
                          >
                            <T>Approve</T>
                          </Button>
                        </div>
                      </>
                    }
                  >
                    <span
                      id={titleId()}
                      class="min-w-0 flex-1 text-muted-foreground [overflow-wrap:anywhere]"
                      role="status"
                    >
                      {doneText(tip(), t)}
                    </span>
                    <Button
                      class="min-h-11"
                      variant="ghost"
                      disabled={busy()}
                      aria-describedby={titleId()}
                      onClick={() => answer(tip(), "undo")}
                    >
                      <T>Undo</T>
                    </Button>
                  </Show>
                </li>
              )
            }}
          </For>
        </ul>
      </SettingsGroup>
    </Show>
  )
}

export default UsageTipsCard
