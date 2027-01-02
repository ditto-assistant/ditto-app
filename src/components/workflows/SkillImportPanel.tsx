import {
  type Component,
  createSignal,
  flush,
  For,
  onCleanup,
  Show,
} from "solid-js"
import { Dynamic } from "@solidjs/web"
import { importSkill, MAX_SKILL_BYTES, type SkillImport } from "@/api/recipes"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, useT, Var } from "@/i18n"
import { notifyError } from "@/lib/errors"
import {
  ignoreHeldEnter,
  isFocusDropped,
  moveFocusFromPressed,
} from "@/lib/restoreFocusIfDropped"
import { cn } from "@/lib/utils"
import { type GainLine, gainLines, skillImportSeed } from "./skillImport"
import type { SkillImportSeed } from "./skillImport"
import {
  ActionRow,
  cardBox,
  fieldLabel,
  fieldStack,
  helperText,
  itemTitle,
  PrimaryAction,
  SecondaryAction,
  sectionHeading,
  TextAction,
} from "./WorkflowActions"

/**
 * "Import a skill" on the New workflow page. A skill is a file of
 * instructions written for an AI agent (a Claude SKILL.md, say). Paste it or
 * choose the file, and Ditto turns it into a workflow that does the same job:
 * fixed steps where the job allows, with what the skill asks as a form; or a
 * guide followed in a chat where it does not.
 *
 * Nothing is saved here. The result is shown with what changed and what was
 * left behind, and opens in the editor to review, try and create like any
 * other draft.
 */
export const SkillImportPanel: Component<{
  onOpen: (seed: SkillImportSeed) => void
}> = (props) => {
  const t = useT()
  const { user } = useAuth()
  const [open, setOpen] = createSignal(false)
  const [text, setText] = createSignal("")
  const [busy, setBusy] = createSignal(false)
  const [tooBig, setTooBig] = createSignal(false)
  const [result, setResult] = createSignal<SkillImport | null>(null)
  let fileInput: HTMLInputElement | undefined
  let openButton: HTMLButtonElement | undefined
  let skillField: HTMLTextAreaElement | undefined
  let importButton: HTMLButtonElement | undefined
  let reviewButton: HTMLButtonElement | undefined

  // Which import is the current one. Cancelling, or starting another, moves
  // it on, so an answer that arrives late for an earlier one is dropped.
  let attempt = 0
  // The import on its way, so giving it up also stops the request.
  let inFlight: AbortController | undefined
  const supersede = (): number => {
    inFlight?.abort()
    inFlight = undefined
    return ++attempt
  }
  onCleanup(() => inFlight?.abort())

  // Choosing a file replaces what was there, also when the file cannot be
  // used: the old text and its result are not what the person just picked.
  const readFile = async (file: File | undefined) => {
    if (!file) return
    const mine = supersede()
    setBusy(false)
    setResult(null)
    setText("")
    if (file.size > MAX_SKILL_BYTES) {
      setTooBig(true)
      return
    }
    setTooBig(false)
    try {
      const read = await file.text()
      // Another file was chosen (or the panel cancelled) while this one was
      // being read: the later choice stands.
      if (mine === attempt) setText(read)
    } catch (error) {
      if (mine !== attempt) return
      notifyError(error, t, {
        operation: t(msg("Couldn't read the file")),
        where: "Workflows › import a skill",
      })
    }
  }
  const onText = (value: string) => {
    setText(value)
    setResult(null)
    setTooBig(new Blob([value]).size > MAX_SKILL_BYTES)
  }

  const run = async () => {
    const uid = user()?.uid
    if (!uid || !text().trim() || tooBig() || busy()) return
    setBusy(true)
    const mine = supersede()
    const request = new AbortController()
    inFlight = request
    const res = await importSkill(uid, text(), { signal: request.signal })
    if (mine !== attempt) return
    inFlight = undefined
    setBusy(false)
    if (res.err || !res.ok) {
      notifyError(res.err, t, {
        operation: t(msg("Couldn't import the skill")),
        where: "Workflows › import a skill",
      })
      return
    }
    // The result replaces the Import button that was pressed, and its next
    // step can be below the visible part of the page. Someone who has moved on
    // to another control meanwhile stays there.
    const waiting = document.activeElement === importButton || isFocusDropped()
    setResult(res.ok)
    flush()
    if (waiting) reviewButton?.focus()
  }

  const asASkill = () =>
    t(msg("As a skill, AI re-reads the whole skill on every turn."))
  const gainText = (line: GainLine): string => {
    switch (line.key) {
      case "fixed":
        return t(
          msg(
            "{{n}} of its {{of}} steps run as fixed steps, with no AI and at no cost."
          ),
          { n: line.n, of: line.of ?? line.n }
        )
      case "model": {
        const uses = line.perItem
          ? line.n === 0
            ? t(
                msg(
                  "AI is used once for each item it goes through, with no other AI calls."
                )
              )
            : line.n === 1
              ? t(
                  msg(
                    "AI is used once per run, plus once for each item it goes through."
                  )
                )
              : t(
                  msg(
                    "AI is used {{n}} times per run, plus once for each item it goes through."
                  ),
                  { n: line.n }
                )
          : line.n === 0
            ? t(msg("AI is not used in a run."))
            : line.n === 1
              ? t(msg("AI is used once per run."))
              : t(msg("AI is used {{n}} times per run."), { n: line.n })
        return `${uses} ${asASkill()}`
      }
      case "asks":
        return line.n === 1
          ? t(msg("It asks you one thing, in a form."))
          : t(
              msg(
                "It asks you {{n}} things in one form, instead of over several messages."
              ),
              { n: line.n }
            )
      default:
        return t(msg("It can run on a schedule, without you starting it."))
    }
  }

  return (
    <section
      class={cn(cardBox, "flex flex-col gap-3")}
      data-skill-import
      onKeyDown={ignoreHeldEnter}
    >
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="min-w-0">
          <h4 class={sectionHeading}>
            <T>Or import a skill</T>
          </h4>
          <p class={cn("mt-1", helperText)}>
            <T>
              Turn a Markdown skill into saved steps, or a guide followed in
              chat. To keep it as reusable instructions for an agent, open that
              agent’s Skills menu instead.
            </T>
          </p>
        </div>
        <Show when={!open()}>
          <SecondaryAction
            ref={(el: HTMLButtonElement) => (openButton = el)}
            onClick={(event) => {
              setOpen(true)
              flush()
              moveFocusFromPressed(event, { field: skillField })
            }}
          >
            <T>Import a skill</T>
          </SecondaryAction>
        </Show>
      </div>

      <Show when={open()}>
        <label class={fieldStack}>
          <span class={fieldLabel}>
            <T>The skill</T>
          </span>
          <textarea
            ref={(el) => (skillField = el)}
            class="min-h-32 w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-sm"
            placeholder={t(
              msg("Paste the contents of the skill's SKILL.md here")
            )}
            value={text()}
            disabled={busy()}
            aria-invalid={tooBig() || undefined ? "true" : "false"}
            onInput={(e) => onText(e.currentTarget.value)}
          />
        </label>
        <Show when={tooBig()}>
          <p class="text-sm text-destructive" role="alert">
            <T>That is too large to import. A skill can be up to 64 KB.</T>
          </p>
        </Show>
        <input
          ref={(el) => (fileInput = el)}
          type="file"
          accept=".md,.markdown,.txt,text/markdown,text/plain"
          class="hidden"
          onChange={(e) => {
            void readFile(e.currentTarget.files?.[0])
            e.currentTarget.value = ""
          }}
        />
        <ActionRow>
          {/* One filled button at a time: once there is a result, "Review
              it" is the next step and importing again is the quiet one. */}
          <Dynamic
            component={result() ? SecondaryAction : PrimaryAction}
            ref={(el: HTMLButtonElement) => (importButton = el)}
            onClick={run}
            disabled={busy() || !text().trim() || tooBig()}
          >
            <Show when={busy()} fallback={<T>Import</T>}>
              <T>Importing…</T>
            </Show>
          </Dynamic>
          <SecondaryAction onClick={() => fileInput?.click()} disabled={busy()}>
            <T>Choose a file</T>
          </SecondaryAction>
          <TextAction
            onClick={(event) => {
              // Also gives up an import still on its way.
              supersede()
              setBusy(false)
              setOpen(false)
              setResult(null)
              flush()
              moveFocusFromPressed(event, { control: openButton })
            }}
          >
            <T>Cancel</T>
          </TextAction>
        </ActionRow>

        <Show when={result()}>
          {(res) => (
            <div
              class="flex flex-col gap-2 rounded-lg border border-border bg-background p-3"
              role="status"
              data-skill-import-result={res().as}
            >
              <p class={itemTitle}>
                <Show
                  when={res().as === "workflow"}
                  fallback={
                    <T>
                      “<Var>{res().skill.name}</Var>” will run as a guide in
                      chat
                    </T>
                  }
                >
                  <T>
                    “<Var>{res().skill.name}</Var>” is ready as a workflow
                  </T>
                </Show>
              </p>
              <Show when={res().as === "guide" && res().why}>
                <p class="text-sm text-muted-foreground">{res().why}</p>
              </Show>
              <Show when={res().gains}>
                {(gains) => (
                  <div>
                    <p class={fieldLabel}>
                      <T>What changes</T>
                    </p>
                    <ul class="mt-1 flex list-disc flex-col gap-1 pl-5 text-sm">
                      <For each={gainLines(gains())}>
                        {(line) => <li>{gainText(line)}</li>}
                      </For>
                    </ul>
                  </div>
                )}
              </Show>
              <Show when={res().notCarried.length > 0}>
                <div>
                  <p class={fieldLabel}>
                    <T>Not brought over</T>
                  </p>
                  <ul class="mt-1 flex list-disc flex-col gap-1 pl-5 text-sm text-muted-foreground">
                    <For each={res().notCarried}>
                      {(note) => <li>{note}</li>}
                    </For>
                  </ul>
                </div>
              </Show>
              <ActionRow>
                <PrimaryAction
                  ref={(el: HTMLButtonElement) => (reviewButton = el)}
                  onClick={() => props.onOpen(skillImportSeed(res(), res().as))}
                >
                  <T>Review it</T>
                </PrimaryAction>
                <Show when={res().as === "workflow"}>
                  <SecondaryAction
                    onClick={() =>
                      props.onOpen(skillImportSeed(res(), "guide"))
                    }
                  >
                    <T>Keep it as a guide instead</T>
                  </SecondaryAction>
                </Show>
              </ActionRow>
            </div>
          )}
        </Show>
      </Show>
    </section>
  )
}
