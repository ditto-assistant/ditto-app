import { createMemo, createSignal, Show } from "solid-js"
import { z } from "zod"
import { useAuth } from "@/hooks/useAuth"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { queryData } from "@/lib/queryData"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import {
  type TrajectoryControl as Controls,
  DEFAULT_TRAJECTORY_CONTROL,
  readSavedTrajectoryControl,
  readTrajectoryControl,
  writeTrajectoryControl,
} from "@/lib/trajectoryControl"
import { Switch } from "@/components/ui/switch"
import { Button } from "@/components/ui/button"
import { msg, T, useT } from "@/i18n"

const StatusSchema = z.object({
  enabled: z.boolean(),
  ready: z.boolean(),
  mercury: z.string(),
  jev: z.string(),
  availabilityNotice: z.string(),
  reason: z.string().optional(),
  canCreatePreviewCredits: z.boolean().optional(),
  fundingKind: z.string().optional(),
  plannerProvider: z.string().optional(),
  boundedWeb: z.boolean().optional(),
})

/** An explicit per-account/workspace opt-in, independent of the main model. */
export function TrajectoryControl(props: { disabled?: boolean }) {
  const t = useT()
  const { user } = useAuth()
  const graph = useActiveGraphKgID()
  const [revision, setRevision] = createSignal(0)
  const [settingUp, setSettingUp] = createSignal(false)
  const [setupFailed, setSetupFailed] = createSignal(false)
  const query = useDittoQuery({
    queryKey: () => ["chat-orchestration", graph() ?? null],
    enabled: () => graph() !== undefined,
    url: (uid) =>
      `/api/v2/users/${uid}/orchestration?kgID=${encodeURIComponent(graph() ?? "")}`,
    schema: StatusSchema,
    staleTime: 30000,
    retry: false,
  })
  const status = () => (graph() === undefined ? undefined : queryData(query))
  const setupPreviewCredits = async () => {
    const uid = user()?.uid
    if (!uid || graph() !== "" || settingUp() || props.disabled) return
    setSettingUp(true)
    setSetupFailed(false)
    try {
      await fetchDittoAPIOrThrow(
        `/api/v2/users/${uid}/orchestration/preview-credits`,
        StatusSchema,
        { method: "POST" }
      )
      await query.refetch()
    } catch {
      setSetupFailed(true)
    } finally {
      setSettingUp(false)
    }
  }
  const controls = createMemo(() => {
    revision()
    const uid = user()?.uid
    return uid && graph() !== undefined
      ? readTrajectoryControl(uid, graph())
      : undefined
  })
  const update = (next: Controls | undefined) => {
    const uid = user()?.uid
    if (!uid || graph() === undefined || props.disabled) return
    writeTrajectoryControl(uid, graph() ?? "", next)
    setRevision((value) => value + 1)
  }
  const set = (patch: Partial<Controls>) =>
    update({ ...(controls() ?? DEFAULT_TRAJECTORY_CONTROL), ...patch })
  const toggle = (enabled: boolean) => {
    const uid = user()?.uid
    if (!uid || graph() === undefined) return
    const saved = readSavedTrajectoryControl(uid, graph())
    const restored =
      saved?.mode === "main_only" && status() && !status()?.boundedWeb
        ? { ...saved, mode: DEFAULT_TRAJECTORY_CONTROL.mode }
        : saved
    update(
      enabled
        ? {
            ...DEFAULT_TRAJECTORY_CONTROL,
            ...(status()?.boundedWeb ? { mode: "mercury" as const } : {}),
            ...restored,
          }
        : undefined
    )
  }

  return (
    <Show when={status()?.enabled || controls()}>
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
              <Show
                when={status()?.boundedWeb}
                fallback={
                  <T>
                    Mercury plans memory reads. Jev chooses the next action.
                    Your selected model writes the answer.
                  </T>
                }
              >
                <T>
                  Search your memories and the public web with your selected
                  model, or try Mercury for planning. Your selected model writes
                  the answer in every mode.
                </T>
              </Show>
            </p>
          </div>
          <Switch
            aria-label={t(msg("Fast tools"))}
            checked={!!controls()}
            disabled={props.disabled || (!status()?.ready && !controls())}
            onChange={toggle}
          />
        </div>
        <Show when={status()?.fundingKind === "legacy_wallet"}>
          <p class="mt-2 text-xs text-muted-foreground">
            <T>
              Your existing balance temporarily reserves the limit plus normal
              fees. Unused funds return when the turn settles. Your plan stays
              the same.
            </T>
          </p>
        </Show>
        <Show when={status() !== undefined && !status()?.ready}>
          <p class="mt-2 text-xs text-muted-foreground" role="status">
            <Show
              when={status()?.reason === "funding_unavailable"}
              fallback={
                <Show
                  when={status()?.enabled}
                  fallback={
                    <T>
                      Your pilot access is unavailable. Turn Fast tools off to
                      continue with regular chat.
                    </T>
                  }
                >
                  <T>
                    The controller provider is unavailable. Regular chat is
                    still available with Fast tools off.
                  </T>
                </Show>
              }
            >
              <T>
                Fast tools needs available Ditto balance on this workspace.
                Regular chat is still available with Fast tools off.
              </T>
            </Show>
          </p>
        </Show>
        <Show when={graph() === "" && status()?.canCreatePreviewCredits}>
          <div class="mt-2 space-y-2 text-xs">
            <p>
              <T>
                Set up a $5 test balance in this preview. It changes only this
                preview's account copy; your production plan and card are
                unchanged.
              </T>
            </p>
            <Button
              size="sm"
              variant="outline"
              disabled={props.disabled || settingUp()}
              onClick={setupPreviewCredits}
            >
              <T>Set up preview test balance</T>
            </Button>
            <Show when={setupFailed()}>
              <p role="alert">
                <T>Preview setup could not complete. Try again.</T>
              </p>
            </Show>
          </div>
        </Show>
        <Show when={controls()}>
          <Show when={status()?.boundedWeb || controls()?.mode === "main_only"}>
            <label class="mt-3 block space-y-1 text-xs">
              <span>
                <T>Tool planner</T>
              </span>
              <select
                class="h-10 w-full rounded-md border bg-background px-2 text-sm"
                aria-label={t(msg("Tool planner"))}
                value={controls()?.mode}
                disabled={props.disabled}
                onChange={(event) => {
                  const mode = event.currentTarget.value
                  if (
                    mode === "mercury" ||
                    mode === "mercury_jev" ||
                    (mode === "main_only" && status()?.boundedWeb)
                  )
                    set({ mode })
                }}
              >
                <option value="mercury">{t(msg("Mercury"))}</option>
                <option value="mercury_jev">{t(msg("Mercury + Jev"))}</option>
                <option value="main_only" disabled={!status()?.boundedWeb}>
                  {t(msg("Selected model only"))}
                </option>
              </select>
            </label>
            <Show
              when={
                status() &&
                !status()?.boundedWeb &&
                controls()?.mode === "main_only"
              }
            >
              <p class="mt-1 text-xs text-muted-foreground" role="status">
                <T>
                  Selected model only is unavailable. Choose another planner or
                  turn off Fast tools.
                </T>
              </p>
            </Show>
          </Show>
          <div class="mt-3 grid grid-cols-2 gap-3">
            <label class="space-y-1 text-xs">
              <span>
                {status()?.boundedWeb
                  ? t(msg("Turn spend limit"))
                  : t(msg("Model spend limit"))}
              </span>
              <select
                class="h-10 w-full rounded-md border bg-background px-2 text-sm"
                aria-label={
                  status()?.boundedWeb
                    ? t(msg("Turn spend limit"))
                    : t(msg("Model spend limit"))
                }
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
            <Show
              when={status()?.boundedWeb}
              fallback={
                <T>
                  Up to six planning rounds and one minute. Memory reads only.
                  Select Ditto balance and turn Fusion off. Normal credit
                  pricing applies.
                </T>
              }
            >
              <T>
                The limit covers model calls and web requests before normal
                fees. Up to six planning rounds and one minute. Turn off Fast
                tools for connected apps and actions. Select Ditto balance and
                turn Fusion off.
              </T>
            </Show>
          </p>
          <p class="mt-1 text-xs text-muted-foreground">
            <Show
              when={
                controls()?.mode !== "main_only" &&
                (status()?.plannerProvider === "inception" ||
                  status()?.plannerProvider === "vercel")
              }
              fallback={
                <T>
                  Model calls use OpenRouter. An unavailable model stops the
                  turn.
                </T>
              }
            >
              <Show
                when={status()?.plannerProvider === "vercel"}
                fallback={
                  <T>
                    Mercury uses Inception directly. Jev and your answer model
                    use OpenRouter. An unavailable provider stops the turn.
                  </T>
                }
              >
                <T>
                  Mercury uses Vercel AI Gateway with Inception. Jev and your
                  answer model use OpenRouter. An unavailable provider stops the
                  turn.
                </T>
              </Show>
            </Show>
          </p>
        </Show>
      </section>
    </Show>
  )
}
