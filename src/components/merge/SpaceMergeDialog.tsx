import { Loader2, Lock, TriangleAlert } from "lucide-solid"
import {
  createEffect,
  createMemo,
  createSignal,
  Match,
  Show,
  Switch,
} from "solid-js"
import { MERGE_INTO_MAIN } from "@/api/spaceMerge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useAccessibleKnowledgeGraphs } from "@/hooks/useAccessibleKnowledgeGraphs"
import { ownedPersonalSpaces } from "@/hooks/useAccountMerge"
import { useMergeSpace, useSpaceMergePreview } from "@/hooks/useSpaceMerge"
import { msg, T, useT, Var } from "@/i18n"
import { spaceNameMatches } from "@/lib/accountMerge"
import { toUserFacingError } from "@/lib/errors"
import { mergeRefusal } from "@/lib/errors/mergeRefusal"
import { queryData } from "@/lib/queryData"
import {
  MERGE_DIALOG_CLASS,
  MergeDialogBody,
  MergeDialogFooter,
  RadioList,
  spaceMergeEncryptionNote,
  summaryParts,
} from "./mergeParts"

/** The caller's own Spaces that can be merged: personal, not team ones. */
export function useMergeableSpaces() {
  const graphs = useAccessibleKnowledgeGraphs()
  const spaces = createMemo(() =>
    ownedPersonalSpaces(queryData(graphs)?.knowledgeGraphs ?? [])
  )
  return Object.assign(spaces, {
    /** Whether the list is known: loaded, or failed with nothing to show. */
    state: (): "loading" | "error" | "ready" =>
      queryData(graphs) ? "ready" : graphs.isError ? "error" : "loading",
    retry: () => void graphs.refetch(),
  })
}

/**
 * Merge one of your Spaces into another (DITTO-2669). The preview says what
 * moves; typing the Space's name confirms, because the Space is deleted.
 */
function SpaceMergeDialog(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Preselect the Space to merge (from that Space's settings). */
  sourceAppID?: string
}) {
  const t = useT()
  const spaces = useMergeableSpaces()
  const { mutation: merge, queued } = useMergeSpace()
  const [source, setSource] = createSignal("")
  const [into, setInto] = createSignal(MERGE_INTO_MAIN)
  const [typed, setTyped] = createSignal("")
  const [overflowing, setOverflowing] = createSignal(false)
  let confirmBlock: HTMLDivElement | undefined

  createEffect(
    () => props.open,
    (open) => {
      if (!open) return
      setSource(props.sourceAppID ?? "")
      setInto(MERGE_INTO_MAIN)
      setTyped("")
    }
  )
  // Without a preselection nothing is chosen: the person picks which Space
  // goes away, never a default. A preselected Space that isn't among the
  // loaded ones (deleted, or not merge-able) is dropped, so they pick.
  createEffect(
    () =>
      spaces.state() === "ready" &&
      source() !== "" &&
      !spaces().some((g) => g.appID === source()),
    (missing) => {
      if (missing) setSource("")
    }
  )

  const sourceSpace = () => spaces().find((g) => g.appID === source())
  // What the person types to confirm: the name the server checks (the
  // preview's), else what the picker shows while the preview loads.
  const sourceName = () => {
    const preview = data()?.source
    return (
      (preview?.appId === source() && preview.name) ||
      sourceSpace()?.name ||
      sourceSpace()?.alias ||
      ""
    )
  }
  const sourceOptions = () =>
    spaces().map((g) => ({ value: g.appID, label: g.name || g.alias }))
  const intoOptions = () => [
    { value: MERGE_INTO_MAIN, label: t(msg("Personal Space")) },
    ...spaces()
      .filter((g) => g.appID !== source())
      .map((g) => ({ value: g.appID, label: g.name || g.alias })),
  ]
  // A target that stopped being valid (it became the source) goes back to
  // the personal Space.
  createEffect(
    () => [source(), into()] as const,
    ([from, to]) => {
      if (from !== "" && from === to) setInto(MERGE_INTO_MAIN)
    }
  )
  // So does one that left the loaded Spaces (deleted elsewhere meanwhile).
  createEffect(
    () =>
      spaces.state() === "ready" &&
      into() !== MERGE_INTO_MAIN &&
      !spaces().some((g) => g.appID === into()),
    (gone) => {
      if (gone) setInto(MERGE_INTO_MAIN)
    }
  )

  const preview = useSpaceMergePreview(() => (props.open ? source() : ""), into)
  const data = () => queryData(preview)
  const blocked = () => !!data()?.blocked
  const previewError = () =>
    preview.isError ? toUserFacingError(preview.error, t) : null
  const intoName = () =>
    into() === MERGE_INTO_MAIN
      ? t(msg("your personal Space"))
      : (intoOptions().find((o) => o.value === into())?.label ?? "")
  // The refusal the merge would give, in its own words.
  const blockedCopy = (code: string | undefined) =>
    mergeRefusal(code, t) ?? {
      title: t(msg("These Spaces can't be merged")),
      message: t(msg("Choose different Spaces, then try again.")),
    }
  const canMerge = () =>
    !!data() &&
    // A cached preview being refreshed may be out of date (counts, blockers).
    !preview.isFetching &&
    !blocked() &&
    spaceNameMatches(typed(), sourceName()) &&
    !merge.isPending

  const submit = async () => {
    if (!canMerge()) return
    try {
      await merge.mutate({
        sourceAppID: source(),
        sourceKgID: sourceSpace()?.kgID ?? "",
        sourceAlias: sourceSpace()?.alias ?? "",
        into: into(),
        // What the person typed: the server checks the confirmation too.
        confirmName: typed().trim(),
        sourceName: sourceName(),
      })
      props.onOpenChange(false)
    } catch {
      // useMergeSpace showed the failure; nothing changed.
    }
  }

  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        // A queued merge goes on without the dialog.
        if (!open && merge.isPending && !queued()) return
        props.onOpenChange(open)
      }}
    >
      <DialogContent
        class={`${MERGE_DIALOG_CLASS} sm:max-w-lg`}
        data-testid="space-merge-dialog"
      >
        <DialogHeader>
          <DialogTitle>
            <T>Merge Spaces</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Memories, chats, files and agents move; sharing settings don't.
              The Space you merge is then deleted.
            </T>
          </DialogDescription>
        </DialogHeader>
        <MergeDialogBody onOverflowChange={setOverflowing}>
          <Show
            when={spaces().length > 0}
            fallback={
              <Switch
                fallback={
                  <p class="text-sm text-muted-foreground">
                    <T>
                      You have no other Spaces of your own to merge. Spaces
                      owned by a team can't be merged here.
                    </T>
                  </p>
                }
              >
                <Match when={spaces.state() === "loading"}>
                  <p
                    class="flex items-center gap-2 text-sm text-muted-foreground"
                    data-testid="space-merge-loading"
                  >
                    <Loader2 class="size-4 animate-spin" aria-hidden="true" />
                    <T>Loading your Spaces…</T>
                  </p>
                </Match>
                <Match when={spaces.state() === "error"}>
                  <div class="flex flex-wrap items-center gap-3 text-sm">
                    <p class="text-muted-foreground">
                      <T>Your Spaces didn't load.</T>
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => spaces.retry()}
                      data-testid="space-merge-dialog-retry"
                    >
                      <T>Try again</T>
                    </Button>
                  </div>
                </Match>
              </Switch>
            }
          >
            <form
              id="space-merge-form"
              class="space-y-4"
              onSubmit={(e) => {
                e.preventDefault()
                void submit()
              }}
            >
              <div class="grid items-start gap-3 sm:grid-cols-2">
                <div class="space-y-1.5">
                  <Label id="space-merge-source-label">
                    <T>Choose a Space to merge</T>
                  </Label>
                  <RadioList
                    name="space-merge-source"
                    labelledBy="space-merge-source-label"
                    value={source()}
                    options={sourceOptions()}
                    onChange={(value) => {
                      setSource(value)
                      setTyped("")
                      // Bring what to confirm into view: the warning and the
                      // name to type sit below the pickers.
                      requestAnimationFrame(() =>
                        confirmBlock?.scrollIntoView({ block: "nearest" })
                      )
                    }}
                    disabled={merge.isPending}
                    testId="space-merge-source"
                  />
                </div>
                <div class="space-y-1.5">
                  <Label id="space-merge-into-label">
                    <T>Merge into</T>
                  </Label>
                  <RadioList
                    name="space-merge-into"
                    labelledBy="space-merge-into-label"
                    value={into()}
                    options={intoOptions()}
                    onChange={setInto}
                    disabled={merge.isPending}
                    testId="space-merge-into"
                  />
                </div>
              </div>

              <div
                class="rounded-lg border border-border bg-muted/30 p-3 text-sm"
                role="status"
                aria-live="polite"
                data-testid="space-merge-preview"
              >
                <Show
                  when={data()}
                  fallback={
                    <Show
                      when={source() !== ""}
                      fallback={
                        <p class="text-muted-foreground">
                          <T>Choose a Space to see what moves.</T>
                        </p>
                      }
                    >
                      <Show
                        when={previewError()}
                        fallback={
                          <p class="flex items-center gap-2 text-muted-foreground">
                            <Loader2
                              class="size-4 animate-spin"
                              aria-hidden="true"
                            />
                            <T>Checking what moves…</T>
                          </p>
                        }
                      >
                        {(error) => (
                          <div class="space-y-1">
                            <p class="font-medium text-foreground">
                              {error().title}
                            </p>
                            <p class="text-muted-foreground">
                              {error().message}
                            </p>
                          </div>
                        )}
                      </Show>
                    </Show>
                  }
                >
                  {(p) => (
                    <Show
                      when={!p().blocked}
                      fallback={
                        <div class="flex gap-2">
                          <TriangleAlert
                            class="mt-0.5 size-4 shrink-0 text-destructive"
                            aria-hidden="true"
                          />
                          <div class="space-y-1">
                            <p class="font-medium text-foreground">
                              {blockedCopy(p().blocked).title}
                            </p>
                            <p class="text-muted-foreground">
                              {blockedCopy(p().blocked).message}
                            </p>
                          </div>
                        </div>
                      }
                    >
                      <p class="text-foreground">
                        <Show
                          when={summaryParts(t, p().summary).length > 0}
                          fallback={
                            <T>
                              <Var name="source">{sourceName()}</Var> is empty.
                              Merging only deletes it.
                            </T>
                          }
                        >
                          <T>
                            Moves into <Var name="into">{intoName()}</Var>:{" "}
                            <Var name="counts">
                              {summaryParts(t, p().summary).join(", ")}
                            </Var>
                            .
                          </T>
                        </Show>
                      </p>
                      <Show when={p().summary.sharedSubjects > 0}>
                        <p class="mt-1 text-xs text-muted-foreground">
                          {p().summary.sharedSubjects === 1
                            ? t(
                                msg(
                                  "1 topic exists in both Spaces. Topics with the same name are combined; all memories are kept."
                                )
                              )
                            : t(
                                msg(
                                  "{{n}} topics exist in both Spaces. Topics with the same name are combined; all memories are kept."
                                ),
                                { n: p().summary.sharedSubjects }
                              )}
                        </p>
                      </Show>
                      <Show
                        when={spaceMergeEncryptionNote(
                          t,
                          p().summary,
                          sourceName(),
                          intoName()
                        )}
                      >
                        {(note) => (
                          <p class="mt-1 flex gap-1.5 text-xs text-foreground">
                            <Lock
                              class="mt-0.5 size-3 shrink-0"
                              aria-hidden="true"
                            />
                            <span>{note()}</span>
                          </p>
                        )}
                      </Show>
                      <p class="mt-1 text-xs text-muted-foreground">
                        <T>
                          Agents and their chats move too. Sharing settings on{" "}
                          <Var name="source">{sourceName()}</Var> don't carry
                          over.
                        </T>
                      </p>
                    </Show>
                  )}
                </Show>
              </div>

              <Show when={sourceSpace()}>
                <div
                  ref={(element) => {
                    confirmBlock = element
                  }}
                  class="space-y-4"
                >
                  <div
                    role="note"
                    class="flex gap-3 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm"
                  >
                    <TriangleAlert
                      class="mt-0.5 size-4 shrink-0 text-destructive"
                      aria-hidden="true"
                    />
                    <p class="text-foreground">
                      <T>
                        Ditto deletes <Var name="source">{sourceName()}</Var>{" "}
                        once its contents move. You can't undo this.
                      </T>
                    </p>
                  </div>

                  <label class="block space-y-1.5">
                    <span class="block text-sm text-foreground">
                      <T>
                        Type <Var name="source">{sourceName()}</Var> to confirm
                      </T>
                    </span>
                    <Input
                      class="h-11 border-border bg-background md:h-9"
                      autocomplete="off"
                      spellcheck={false}
                      value={typed()}
                      disabled={blocked() || merge.isPending}
                      onInput={(e) => setTyped(e.currentTarget.value)}
                      data-testid="space-merge-confirm"
                    />
                  </label>
                </div>
              </Show>
            </form>
          </Show>
        </MergeDialogBody>

        <Show when={queued()}>
          <p
            class="text-sm text-muted-foreground"
            role="status"
            data-testid="space-merge-queued"
          >
            <T>
              Ditto is merging this Space. A large Space can take several
              minutes. You can close this window; the merge goes on.
            </T>
          </p>
        </Show>

        <MergeDialogFooter divided={overflowing()}>
          <Button
            type="button"
            variant="outline"
            class="min-h-11 md:min-h-9"
            disabled={merge.isPending && !queued()}
            onClick={() => props.onOpenChange(false)}
          >
            <Show when={queued()} fallback={<T>Cancel</T>}>
              <T>Close</T>
            </Show>
          </Button>
          <Button
            type="submit"
            form="space-merge-form"
            variant="destructive"
            class="min-h-11 md:min-h-9"
            disabled={!canMerge()}
            data-testid="space-merge-submit"
          >
            <Show when={merge.isPending}>
              <Loader2 class="size-4 animate-spin" aria-hidden="true" />
            </Show>
            <T>Merge and delete Space</T>
          </Button>
        </MergeDialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export default SpaceMergeDialog
