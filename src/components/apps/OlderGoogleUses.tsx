import { useQueryClient } from "@tanstack/solid-query"
import { CheckCircle2, Loader2 } from "lucide-solid"
import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  onCleanup,
  Show,
} from "solid-js"
import type { ComposioApp, ComposioConnection } from "@/api/composio"
import {
  draftGoogleMove,
  type GoogleMoveDraft,
  type OlderGoogleUse,
  olderGoogleUsesPath,
  OlderGoogleUsesSchema,
} from "@/api/googleMove"
import { updateRecipe } from "@/api/recipes"
import { useAuth } from "@/hooks/useAuth"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { useWorkflowRehearsal } from "@/hooks/useWorkflowRehearsal"
import { msg, T, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { toUserFacingError } from "@/lib/errors"
import { GOOGLE_PRODUCTS, GOOGLE_SUPER_SLUG } from "@/lib/googleProductMentions"
import { queryData } from "@/lib/queryData"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { Button } from "../ui/button"

const email = (connection: ComposioConnection) =>
  (connection.identity?.email ?? "").trim().toLowerCase()

export const googleProductName = (slug: string) =>
  GOOGLE_PRODUCTS.find((product) => product.slug === slug)?.name ?? slug

/**
 * The account of the one Google sign-in that a workflow moves to. `sure` is
 * true only when it is known to be the account the workflow uses now; the
 * person confirms any other one by name.
 */
export function googleMoveTarget(
  use: Pick<OlderGoogleUse, "products" | "tools">,
  apps: readonly ComposioApp[],
  /** An agent can't name an account, so it always acts in the default one. */
  defaultOnly = false
): { connection: ComposioConnection; sure: boolean } | undefined {
  const active = (slug: string) =>
    apps
      .find((app) => app.slug === slug)
      ?.connections.filter((connection) => connection.status === "ACTIVE") ?? []
  const signIns = active(GOOGLE_SUPER_SLUG)
  const candidates =
    defaultOnly && signIns.length > 1
      ? signIns.filter((connection) => connection.isDefault)
      : signIns
  // Ditto's first Google connection ("calendar_list_events") isn't in this
  // catalog, so its account is not known here.
  const known = use.tools.every((tool) => tool.includes("__"))
  const older = use.products.flatMap((product) => {
    const connections = active(product)
    const used = connections.find((c) => c.isDefault) ?? connections[0]
    return [used ? email(used) : ""]
  })
  const same =
    known && older.length > 0 && older[0] && new Set(older).size === 1
      ? candidates.find((connection) => email(connection) === older[0])
      : undefined
  // With several accounts of a product, a step may name one that is not the
  // default, so the person says which.
  const single = use.products.every((product) => active(product).length === 1)
  const connection =
    same ?? candidates.find((c) => c.isDefault) ?? candidates[0]
  return connection && { connection, sure: !!same && single }
}

/** How the confirmation names an account. */
export const googleAccountName = (
  connection: ComposioConnection,
  t: ReturnType<typeof useT>
) =>
  connection.identity?.email ||
  connection.alias ||
  connection.label ||
  t(msg("your connected Google account"))

type Progress =
  | { step: "rewriting" | "trying" | "saving" }
  | { step: "moved" }
  | { step: "stopped"; reason: string }

/**
 * The workflows that still use an older Google connection, each with a button
 * that moves it: Ditto rewrites its steps, tries it with sends held back, and
 * saves it only if the try passes. Connections are left alone.
 */
export const OlderGoogleUses: Component<{
  open: boolean
  apps: readonly ComposioApp[]
}> = (props) => {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const { requestConfirmation } = useConfirmationDialog()
  const rehearsal = useWorkflowRehearsal()
  const headingId = createUniqueId()
  const [progress, setProgress] = createSignal<Record<string, Progress>>({})
  const [current, setCurrent] = createSignal<{
    use: OlderGoogleUse
    draft?: GoogleMoveDraft
  } | null>(null)
  // Moved here, so a row stays to say so after the list no longer has it.
  const [moved, setMoved] = createSignal<readonly OlderGoogleUse[]>([])
  let disposed = false
  onCleanup(() => {
    disposed = true
  })

  // Another person's move, and its rows, don't carry over.
  createEffect(
    () => user()?.uid,
    (uid, previous) => {
      if (previous === undefined || uid === previous) return
      setCurrent(null)
      setProgress({})
      setMoved([])
    }
  )

  const hasSignIn = () =>
    props.apps.some(
      (app) =>
        app.slug === GOOGLE_SUPER_SLUG &&
        app.connections.some((connection) => connection.status === "ACTIVE")
    )
  const query = useDittoQuery({
    queryKey: ["older-google-uses"],
    url: olderGoogleUsesPath,
    schema: OlderGoogleUsesSchema,
    enabled: () => props.open && hasSignIn(),
    staleTime: 0,
  })
  const rows = createMemo(() => {
    const uses = queryData(query)?.uses ?? []
    const done = moved().filter((m) => !uses.some((use) => use.id === m.id))
    return [...uses, ...done]
  })

  const mark = (id: string, next: Progress) =>
    setProgress((all) => ({ ...all, [id]: next }))
  const stop = (use: OlderGoogleUse, reason: string) => {
    mark(use.id, { step: "stopped", reason })
    setCurrent(null)
  }
  const fail = (use: OlderGoogleUse, error: unknown) =>
    stop(
      use,
      toUserFacingError(error, t, {
        operation: t(msg("Couldn't move this workflow")),
      }).message
    )

  const move = async (use: OlderGoogleUse) => {
    const uid = user()?.uid
    const target = googleMoveTarget(use, props.apps)
    if (!uid || !target || current()) return
    const account = googleAccountName(target.connection, t)
    if (!target.sure) {
      const agreed = await requestConfirmation({
        title: t(msg("Move to {{name}}"), { name: account }),
        content: t(
          msg(
            "Ditto can't confirm that “{{workflow}}” uses this Google account today. After the move, it reads and writes in {{account}}."
          ),
          { workflow: use.name, account }
        ),
        confirmLabel: t(msg("Move")),
      })
      // Someone else may have signed in while the question was open.
      if (!agreed || disposed || current() || user()?.uid !== uid) return
    }
    track("apps", { action: "google_move_start" })
    setCurrent({ use })
    mark(use.id, { step: "rewriting" })
    const result = await draftGoogleMove(uid, use.id, target.connection.id)
    if (disposed || user()?.uid !== uid) return
    if (result.err) return fail(use, result.err)
    setCurrent({ use, draft: result.ok })
    mark(use.id, { step: "trying" })
    rehearsal.start(
      { spec: result.ok.spec, ...(use.kgId ? { kgId: use.kgId } : {}) },
      use.id
    )
  }

  const save = async (use: OlderGoogleUse, draft: GoogleMoveDraft) => {
    const uid = user()?.uid
    if (!uid) return
    mark(use.id, { step: "saving" })
    const result = await updateRecipe(uid, use.id, {
      ...draft.spec,
      ifUnchangedSince: draft.updatedAt,
    })
    if (disposed || user()?.uid !== uid) return
    if (result.err) return fail(use, result.err)
    track("apps", { action: "google_move_saved" })
    setMoved((all) => [...all, use])
    mark(use.id, { step: "moved" })
    setCurrent(null)
    void queryClient.invalidateQueries({ queryKey: ["older-google-uses"] })
    void queryClient.invalidateQueries({ queryKey: ["recipes"] })
    void queryClient.invalidateQueries({ queryKey: ["recipe", use.id] })
  }

  createEffect(
    () => ({
      phase: rehearsal.phase(),
      result: rehearsal.result(),
      key: rehearsal.triedKey(),
      running: current(),
      trying: progress()[current()?.use.id ?? ""]?.step === "trying",
    }),
    ({ phase, result, key, running, trying }) => {
      if (!trying || !running?.draft || key !== running.use.id) return
      const { use, draft } = running
      if (phase === "done" && result) {
        // A repaired try passed for another workflow than the one drafted. The
        // backend holds the draft to the tools the move calls for; nothing
        // holds the repair to them, so it isn't saved unseen.
        if (result.status === "passed" && !result.repairedSpec) {
          void save(use, draft)
          return
        }
        stop(
          use,
          result.firstTry?.summary ||
            result.summary ||
            t(msg("The try didn't pass."))
        )
      } else if (phase === "limit") {
        stop(
          use,
          t(msg("You've used today's 5 workflow tries. Try again tomorrow."))
        )
      } else if (phase === "busy") {
        stop(
          use,
          t(
            msg(
              "Two tries are already running. Wait for one to finish, then try again."
            )
          )
        )
      } else if (
        phase === "error" ||
        phase === "timeout" ||
        phase === "unavailable"
      ) {
        stop(use, t(msg("Couldn't try it this time.")))
      }
    }
  )

  return (
    <Show when={hasSignIn() && rows().length > 0}>
      <section class="space-y-2" aria-labelledby={headingId}>
        <h3 id={headingId} class="font-medium">
          <T>Workflows on older connections</T>
        </h3>
        <p class="text-sm text-muted-foreground">
          <T>
            Move a workflow to your one Google sign-in. Ditto rewrites its
            steps, tries it without sending or changing anything, and saves it
            only if the try passes.
          </T>
        </p>
        <div class="divide-y divide-border overflow-hidden rounded-lg border border-border">
          <For each={rows()} keyed={(use) => use.id}>
            {(use) => (
              <OlderGoogleUseRow
                use={use()}
                progress={progress()[use().id]}
                disabled={!!current()}
                onMove={() => void move(use())}
              />
            )}
          </For>
        </div>
      </section>
    </Show>
  )
}

const OlderGoogleUseRow: Component<{
  use: OlderGoogleUse
  progress?: Progress
  disabled: boolean
  onMove: () => void
}> = (props) => {
  const t = useT()
  const working = () =>
    props.progress?.step === "rewriting" ||
    props.progress?.step === "trying" ||
    props.progress?.step === "saving"
  const status = () => {
    switch (props.progress?.step) {
      case "rewriting":
        return t(msg("Rewriting its steps…"))
      case "trying":
        return t(msg("Trying it. Keep this open for a minute or two…"))
      case "saving":
        return t(msg("Saving…"))
      case "moved":
        return t(msg("Moved to your one Google sign-in"))
      default:
        return props.use.products.map(googleProductName).join(", ")
    }
  }
  const stopped = () =>
    props.progress?.step === "stopped" ? props.progress.reason : ""
  const href = () =>
    props.use.kind === "workflow"
      ? `/settings/workflows?r=${encodeURIComponent(props.use.id)}`
      : `/settings/workflows?a=${encodeURIComponent(props.use.id)}`

  return (
    <div class="flex items-center gap-3 p-3">
      <div class="min-w-0 flex-1" aria-live="polite">
        <a
          href={href()}
          class="block truncate text-sm font-medium text-foreground hover:underline"
        >
          {props.use.name}
        </a>
        <span class="block text-xs text-muted-foreground">{status()}</span>
        <Show when={stopped()}>
          <span class="block text-xs text-destructive [overflow-wrap:anywhere]">
            {stopped()} <T>Nothing was changed.</T>
          </span>
        </Show>
      </div>
      <Show
        when={props.progress?.step !== "moved"}
        fallback={
          <CheckCircle2
            class="h-4 w-4 shrink-0 text-[var(--status-positive)]"
            aria-hidden="true"
          />
        }
      >
        <Show
          when={props.use.kind === "workflow"}
          fallback={
            <span class="shrink-0 text-xs text-muted-foreground">
              <T>Edit by hand</T>
            </span>
          }
        >
          <Button
            type="button"
            variant="outline"
            class="min-h-11 shrink-0"
            disabled={props.disabled}
            aria-label={t(msg("Move {{name}}"), { name: props.use.name })}
            onClick={() => props.onMove()}
          >
            <Show when={working()}>
              <Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" />
            </Show>
            <Show when={stopped()} fallback={<T>Move</T>}>
              <T>Try again</T>
            </Show>
          </Button>
        </Show>
      </Show>
    </div>
  )
}
