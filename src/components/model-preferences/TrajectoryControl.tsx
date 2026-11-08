import { createMemo, createSignal, Show } from "solid-js"
import { z } from "zod"
import { useAuth } from "@/hooks/useAuth"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { queryData } from "@/lib/queryData"
import {
  type TrajectoryControl as Controls,
  DEFAULT_TRAJECTORY_CONTROL,
  readTrajectoryControl,
  writeTrajectoryControl,
} from "@/lib/trajectoryControl"
import { Switch } from "@/components/ui/switch"
import { msg, T, useT } from "@/i18n"

const StatusSchema = z.object({
  enabled: z.boolean(),
  ready: z.boolean(),
  mercury: z.string(),
  jev: z.string(),
  availabilityNotice: z.string(),
  reason: z.string().optional(),
})

/** An explicit per-account/workspace opt-in, independent of the main model. */
export function TrajectoryControl(props: { disabled?: boolean }) {
  const t = useT()
  const { user } = useAuth()
  const graph = useActiveGraphKgID()
  const [revision, setRevision] = createSignal(0)
  const query = useDittoQuery({
    queryKey: () => ["chat-orchestration", graph() ?? ""],
    url: (uid) =>
      `/api/v2/users/${uid}/orchestration?kgID=${encodeURIComponent(graph() ?? "")}`,
    schema: StatusSchema,
    staleTime: 30000,
    retry: false,
  })
  const status = () => queryData(query)
  const controls = createMemo(() => {
    revision()
    const uid = user()?.uid
    return uid ? readTrajectoryControl(uid, graph()) : undefined
  })
  const update = (next: Controls | undefined) => {
    const uid = user()?.uid
    if (!uid || props.disabled) return
    writeTrajectoryControl(uid, graph() ?? "", next)
    setRevision((value) => value + 1)
  }
  const set = (patch: Partial<Controls>) =>
    update({ ...(controls() ?? DEFAULT_TRAJECTORY_CONTROL), ...patch })

  return (
    <Show when={status()?.enabled}>
      <section
        class="my-2 rounded-lg border bg-muted/30 p-3 text-sm"
        aria-label={t(msg("Fast tool orchestration"))}
        data-testid="trajectory-control"
      >
        <div class="flex items-center justify-between gap-3">
          <div>
            <div class="font-medium">
              <T>Fast tools</T>{" "}
              <span class="ml-1 text-xs text-muted-foreground">
                <T>Preview</T>
              </span>
            </div>
            <p class="mt-1 text-xs text-muted-foreground">
              <T>
                Mercury plans memory reads. Jev chooses the next action. Your
                selected model writes the answer.
              </T>
            </p>
          </div>
          <Switch
            aria-label={t(msg("Fast tools"))}
            checked={!!controls()}
            disabled={props.disabled || (!status()?.ready && !controls())}
            onChange={(enabled) =>
              update(enabled ? { ...DEFAULT_TRAJECTORY_CONTROL } : undefined)
            }
          />
        </div>
        <Show when={!status()?.ready}>
          <p class="mt-2 text-xs text-muted-foreground" role="status">
            <Show
              when={status()?.reason === "funding_unavailable"}
              fallback={
                <T>
                  The controller provider is unavailable. Regular chat is still
                  available with Fast tools off.
                </T>
              }
            >
              <T>
                Fast tools needs current credit billing on this workspace.
                Regular chat is still available with Fast tools off.
              </T>
            </Show>
          </p>
        </Show>
        <Show when={controls()}>
          <div class="mt-3 grid grid-cols-2 gap-3">
            <label class="space-y-1 text-xs">
              <span>
                <T>Model spend limit</T>
              </span>
              <select
                class="h-10 w-full rounded-md border bg-background px-2 text-sm"
                aria-label={t(msg("Model spend limit"))}
                value={controls()?.maxCostNanoUsd}
                disabled={props.disabled}
                onChange={(event) =>
                  set({ maxCostNanoUsd: event.currentTarget.value })
                }
              >
                <option value="250000000">$0.25</option>
                <option value="1000000000">$1.00</option>
                <option value="5000000000">$5.00</option>
              </select>
            </label>
            <label class="space-y-1 text-xs">
              <span>
                <T>Main-model checks</T>
              </span>
              <select
                class="h-10 w-full rounded-md border bg-background px-2 text-sm"
                aria-label={t(msg("Main-model checks"))}
                value={controls()?.maxMainCheckpoints}
                disabled={props.disabled}
                onChange={(event) =>
                  set({ maxMainCheckpoints: Number(event.currentTarget.value) })
                }
              >
                <option value="0">0</option>
                <option value="1">1</option>
              </select>
            </label>
          </div>
          <p class="mt-2 text-xs text-muted-foreground">
            <T>
              Up to six steps and one minute. Memory reads only. Model calls use
              OpenRouter; normal credit pricing applies.
            </T>
          </p>
          <p class="mt-1 text-xs text-muted-foreground">
            <T>
              Mercury 3 is scheduled for retirement November 8. An unavailable
              model stops the turn.
            </T>
          </p>
        </Show>
      </section>
    </Show>
  )
}
