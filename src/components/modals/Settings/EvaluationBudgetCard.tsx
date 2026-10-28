import { useQuery, useQueryClient } from "@tanstack/solid-query"
import { type Component, createMemo, createSignal, For, Show } from "solid-js"
import {
  approveEvaluationRun,
  cancelEvaluationRun,
  type EvaluationRun,
  getEvaluationRuns,
} from "@/api/evaluationRuns"
import { Button } from "@/components/ui/button"
import { V2SettingsGroup } from "@/components/v2/V2SettingsPrimitives"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, useT, Var } from "@/i18n"
import { notifyError } from "@/lib/errors"
import { isNativePlatform } from "@/lib/platform"
import { getErrorCode, getErrorStatus } from "@/types/errors"
const dollars = (micro: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 6,
  }).format(micro / 1_000_000)
const EvaluationBudgetCard: Component = () => {
  const { user } = useAuth(),
    client = useQueryClient(),
    t = useT(),
    [busy, setBusy] = createSignal<string>(),
    [failure, setFailure] = createSignal("")
  const query = useQuery(() => ({
    queryKey: ["evaluationRuns", user()?.uid],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      getEvaluationRuns(user()!, signal),
    enabled: !!user() && !isNativePlatform(),
    retry: false,
    refetchInterval: 10000,
  }))
  const data = createMemo(() => {
    void query.dataUpdatedAt
    void query.status
    void query.fetchStatus
    return client.getQueryData<Awaited<ReturnType<typeof getEvaluationRuns>>>([
      "evaluationRuns",
      user()?.uid,
    ])
  })
  const act = async (run: EvaluationRun, approve: boolean) => {
    if (busy() || !data()?.enabled || run.stopRequested) return
    const account = user()
    if (!account) return
    setBusy(run.id)
    setFailure("")
    try {
      if (approve) await approveEvaluationRun(account, run)
      else await cancelEvaluationRun(account, run.id)
      await client.invalidateQueries({
        queryKey: ["evaluationRuns", account.uid],
      })
    } catch (error) {
      if (
        !approve &&
        getErrorStatus(error) === 409 &&
        getErrorCode(error) === "evaluation_stopped_pending_receipts"
      ) {
        const queryKey = ["evaluationRuns", account.uid]
        client.setQueryData<Awaited<ReturnType<typeof getEvaluationRuns>>>(
          queryKey,
          (previous) =>
            previous && {
              ...previous,
              runs: previous.runs.map((item) =>
                item.id === run.id ? { ...item, stopRequested: true } : item
              ),
            }
        )
        await client.invalidateQueries({ queryKey })
        return
      }
      if (user()?.uid === account.uid)
        setFailure(
          notifyError(error, t, {
            operation: t(msg("Unable to update this evaluation budget")),
            where: "Settings › Plans & usage › Evaluation budgets",
          }).message
        )
    } finally {
      setBusy(undefined)
    }
  }
  return (
    <Show
      when={
        !isNativePlatform() &&
        (data()?.enabled || (data()?.runs.length ?? 0) > 0)
      }
    >
      <V2SettingsGroup
        title={<T>Evaluation budgets</T>}
        description={
          <T>Approve the inference budget before an evaluation starts.</T>
        }
      >
        <div class="space-y-4 p-4" data-testid="evaluation-budgets">
          <p class="break-words text-sm">
            <T>
              Billed to <Var>{user()?.email ?? user()?.uid}</Var>.
            </T>
          </p>
          <p class="text-sm text-muted-foreground">
            <T>
              The submission fee is 0.05 TAO. Evaluation inference is charged
              separately, up to the budget you approve. Unused reserved credits
              are released.
            </T>
          </p>
          <Show when={!data()?.runs.length}>
            <p class="text-sm">
              <T>
                No evaluation is waiting for a budget. Start a submission to
                request an estimate.
              </T>
            </p>
          </Show>
          <ul class="divide-y">
            <For each={data()?.runs}>
              {(run) => (
                <li class="min-w-0 space-y-3 py-3">
                  <h4 class="text-sm font-semibold">
                    <Show
                      when={run.phase === "confirmation"}
                      fallback={<T>Competition evaluation</T>}
                    >
                      <T>Confirmation comparison</T>
                    </Show>
                  </h4>
                  <Show when={run.phase === "confirmation"}>
                    <p class="text-sm text-muted-foreground">
                      <T>
                        Covers reader, judge and embedding inference for the
                        whole comparison.
                      </T>
                    </p>
                  </Show>
                  <p class="break-all text-sm">
                    <T>
                      Agent <Var>{run.agentId}</Var>
                    </T>
                  </p>
                  <p class="break-all text-sm">
                    <T>
                      Evaluation <Var>{run.id}</Var>
                    </T>
                  </p>
                  <dl class="space-y-1 text-sm">
                    <div class="flex flex-wrap justify-between gap-2">
                      <dt>
                        <T>Estimated inference</T>
                      </dt>
                      <dd>{dollars(run.estimateMicrousd)}</dd>
                    </div>
                    <div class="flex flex-wrap justify-between gap-2">
                      <dt>
                        <T>Maximum inference charge</T>
                      </dt>
                      <dd class="font-semibold">{dollars(run.capMicrousd)}</dd>
                    </div>
                  </dl>
                  <Show
                    when={
                      run.stopRequested &&
                      run.state !== "closed" &&
                      run.state !== "canceled"
                    }
                  >
                    <p role="status" class="text-sm">
                      <T>
                        Evaluation stopped. Waiting for provider receipts before
                        releasing unused credits.
                      </T>
                    </p>
                  </Show>
                  <Show
                    when={
                      run.state === "proposed" &&
                      !run.stopRequested &&
                      data()?.enabled
                    }
                  >
                    <Button
                      type="button"
                      class="min-h-11 w-full"
                      disabled={
                        !!busy() || Date.parse(run.expiresAt) <= Date.now()
                      }
                      onClick={() => void act(run, true)}
                    >
                      <T>
                        Approve up to <Var>{dollars(run.capMicrousd)}</Var> for
                        this evaluation
                      </T>
                    </Button>
                  </Show>
                  <Show when={run.state === "approved" && !run.stopRequested}>
                    <p role="status" class="text-sm">
                      <T>
                        Budget approved. Charges cannot exceed{" "}
                        <Var>{dollars(run.capMicrousd)}</Var>.
                      </T>
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      class="min-h-11"
                      disabled={!!busy()}
                      onClick={() => void act(run, false)}
                    >
                      <T>Cancel unused budget</T>
                    </Button>
                  </Show>
                  <Show
                    when={run.state === "closed" || run.state === "canceled"}
                  >
                    <p class="text-sm">
                      <T>Evaluation budget closed.</T>
                    </p>
                  </Show>
                </li>
              )}
            </For>
          </ul>
          <Show when={failure()}>
            <p role="alert" class="text-sm">
              {failure()}
            </p>
          </Show>
        </div>
      </V2SettingsGroup>
    </Show>
  )
}
export default EvaluationBudgetCard
