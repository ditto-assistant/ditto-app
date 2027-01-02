import { createSignal, Show } from "solid-js"
import type { Brief, CrossTool, CrossToolIntent } from "@/api/crossTool"
import StepFrame from "@/components/onboarding/StepFrame"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useCrossToolMutations } from "@/hooks/useCrossTool"
import { msg, T, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"
import { cn } from "@/lib/utils"
import type { JSX } from "@solidjs/web"
import { formatClock, StatusLine } from "./parts"

const LIMITS = { project: 200, decision: 300, nextStep: 300, handoff: 2000 }
const EMPTY: Brief = { project: "", decision: "", nextStep: "", handoff: "" }

/** An unsaved brief survives a reload in this tab, for this account only. */
const draftKey = (uid: string) => `ditto.crossToolBriefDraft.v1.${uid}`
function readDraft(uid: string): Brief | null {
  try {
    const raw = sessionStorage.getItem(draftKey(uid))
    return raw ? { ...EMPTY, ...(JSON.parse(raw) as Partial<Brief>) } : null
  } catch {
    return null
  }
}
function writeDraft(uid: string, brief: Brief | null) {
  try {
    if (brief) sessionStorage.setItem(draftKey(uid), JSON.stringify(brief))
    else sessionStorage.removeItem(draftKey(uid))
  } catch {
    // Without storage the draft lives until the tab closes.
  }
}

/**
 * The project brief: what someone is working on, a decision already made and
 * the next step (plus a pasted handoff when switching AIs). Nothing is saved
 * until they choose Save; then it is one ordinary memory they can edit or
 * delete, which any tool they connect can read.
 */
export default function BriefStep(props: {
  eyebrow?: JSX.Element
  uid: string
  intent: CrossToolIntent
  state: CrossTool | undefined
  onDone: () => void
}) {
  const t = useT()
  const { saveBrief, deleteBrief } = useCrossToolMutations()
  const saved = () => props.state?.brief ?? null
  const fromSaved = (): Brief => {
    const b = saved()
    return b
      ? {
          project: b.project,
          decision: b.decision,
          nextStep: b.nextStep,
          handoff: b.handoff,
        }
      : EMPTY
  }
  const [draft, setDraft] = createSignal<Brief>(
    readDraft(props.uid) ?? fromSaved()
  )
  const [busy, setBusy] = createSignal<"save" | "delete" | null>(null)
  const [confirmDelete, setConfirmDelete] = createSignal(false)
  const switching = () => props.intent === "switch-ai"

  const update = (field: keyof Brief, value: string) => {
    const next = { ...draft(), [field]: value }
    setDraft(next)
    writeDraft(props.uid, next)
  }
  const dirty = () => {
    const a = draft()
    const b = fromSaved()
    return (
      a.project.trim() !== b.project.trim() ||
      a.decision.trim() !== b.decision.trim() ||
      a.nextStep.trim() !== b.nextStep.trim() ||
      a.handoff.trim() !== b.handoff.trim()
    )
  }
  const complete = () =>
    draft().project.trim() !== "" &&
    draft().decision.trim() !== "" &&
    draft().nextStep.trim() !== ""

  const save = async () => {
    setBusy("save")
    try {
      await saveBrief.mutate({
        ...draft(),
        handoff: switching() ? draft().handoff : "",
      })
      writeDraft(props.uid, null)
    } catch (error) {
      notifyError(error, t, { operation: t(msg("Couldn't save your brief")) })
    } finally {
      setBusy(null)
    }
  }
  const remove = async () => {
    setBusy("delete")
    try {
      await deleteBrief.mutate()
      setDraft(EMPTY)
      writeDraft(props.uid, null)
      setConfirmDelete(false)
    } catch (error) {
      notifyError(error, t, { operation: t(msg("Couldn't delete your brief")) })
    } finally {
      setBusy(null)
    }
  }

  const title = () =>
    switching()
      ? t(msg("Write your handoff"))
      : props.intent === "tell-once"
        ? t(msg("Tell Ditto once"))
        : t(msg("Your project, in one brief"))

  const field = (
    id: keyof Brief,
    label: string,
    placeholder: string,
    hint?: string
  ) => (
    <div class="grid gap-1.5">
      <Label for={`cross-tool-brief-${id}`}>{label}</Label>
      <Input
        id={`cross-tool-brief-${id}`}
        value={draft()[id]}
        maxlength={LIMITS[id]}
        placeholder={placeholder}
        class="h-11"
        onInput={(event) => update(id, event.currentTarget.value)}
      />
      <Show when={hint}>
        <p class="text-xs text-muted-foreground">{hint}</p>
      </Show>
    </div>
  )

  return (
    <StepFrame
      eyebrow={props.eyebrow}
      title={title()}
      lede={t(
        msg(
          "Three short answers. Ditto saves them as one memory when you choose Save, and each AI tool you connect can read it. Include only what you're happy for those tools to see."
        )
      )}
      primary={
        saved() && !dirty()
          ? {
              label: <T>Continue</T>,
              onClick: props.onDone,
              testId: "cross-tool-brief-continue",
            }
          : {
              label: saved() ? <T>Save changes</T> : <T>Save brief</T>,
              onClick: () => void save(),
              disabled: !complete() || busy() !== null,
              busy: busy() === "save",
              testId: "cross-tool-brief-save",
            }
      }
    >
      <Show when={saved()?.text}>
        {(text) => (
          <div class="mb-6 rounded-xl border border-border bg-muted/25 p-4 text-sm">
            <p class="mb-2 font-medium">
              <T>
                Your brief was edited outside setup. This is what Ditto has
                saved:
              </T>
            </p>
            <p class="whitespace-pre-wrap text-muted-foreground">{text()}</p>
          </div>
        )}
      </Show>
      <div class="grid gap-5">
        {field(
          "project",
          t(msg("What are you working on?")),
          t(msg("Spring catalog launch"))
        )}
        {field(
          "decision",
          t(msg("A decision you've already made")),
          t(msg("Stripe Checkout, not a custom cart"))
        )}
        {field(
          "nextStep",
          t(msg("The next step")),
          t(msg("Write the product page copy by Friday"))
        )}
        <Show when={switching()}>
          <div class="grid gap-1.5">
            <Label for="cross-tool-brief-handoff">
              <T>Handoff summary (optional)</T>
            </Label>
            <textarea
              id="cross-tool-brief-handoff"
              value={draft().handoff}
              maxlength={LIMITS.handoff}
              rows={5}
              class="min-h-28 w-full rounded-md border border-border bg-transparent px-3 py-2 text-base outline-none touch:focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 md:text-sm"
              placeholder={t(msg("Paste a short summary of where you got to"))}
              onInput={(event) => update("handoff", event.currentTarget.value)}
            />
            <p class="text-xs text-muted-foreground">
              <T>
                Paste it yourself: Ditto can't open a chat in the AI you're
                leaving.
              </T>
            </p>
          </div>
        </Show>
      </div>

      <div class="mt-6 grid gap-3" aria-live="polite">
        <Show
          when={saved()}
          fallback={
            <StatusLine state="idle">
              <T>Not saved yet.</T>
            </StatusLine>
          }
        >
          {(brief) => (
            <StatusLine
              state={dirty() ? "idle" : "done"}
              testId="cross-tool-brief-status"
            >
              {dirty()
                ? t(msg("Unsaved changes."))
                : t(msg("Saved to your Ditto memory at {{time}}."), {
                    time: formatClock(brief().savedAt),
                  })}
            </StatusLine>
          )}
        </Show>
        <Show when={saved()}>
          <div class="flex flex-wrap items-center gap-3 text-sm">
            <Show
              when={confirmDelete()}
              fallback={
                <button
                  type="button"
                  class="min-h-10 rounded-md text-muted-foreground underline underline-offset-4 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => setConfirmDelete(true)}
                  data-testid="cross-tool-brief-delete"
                >
                  <T>Delete brief</T>
                </button>
              }
            >
              <span>
                <T>Delete this brief from your Ditto memory?</T>
              </span>
              <button
                type="button"
                class={cn(
                  "min-h-10 rounded-md px-3 font-medium text-destructive hover:bg-destructive/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                )}
                disabled={busy() !== null}
                onClick={() => void remove()}
                data-testid="cross-tool-brief-delete-confirm"
              >
                <T>Delete</T>
              </button>
              <button
                type="button"
                class="min-h-10 rounded-md px-3 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => setConfirmDelete(false)}
              >
                <T>Keep it</T>
              </button>
            </Show>
          </div>
        </Show>
      </div>
    </StepFrame>
  )
}
