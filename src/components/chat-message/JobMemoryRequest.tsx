import { type Component, createMemo, For, Show } from "solid-js"
import { msg, T, useT } from "@/i18n"
import type { JobMemoryRequest } from "@/lib/jobMemoryRequest"
import { revealHiddenText } from "./toolApprovalNotices"

// The server's sentences (backend pkg/mcp/job_memory_approval.go), so that they
// can be translated. One that is not listed is shown as it came.
const SENTENCES = [
  msg(
    "Deletes this memory and its attachments for good. This can't be undone."
  ),
  msg("Changes this memory as shown. The old version is not kept."),
  msg("Changes only the labels of this memory."),
  msg("Makes this memory public: anybody with the link can read it."),
  msg("Shares this memory with all your friends on Ditto."),
  msg("Shares this memory with the people named here."),
  msg("This memory is public: anybody with the link can read it."),
  msg("This memory is shared with other people."),
]

function sentences(said: string): { value: string; known: boolean }[] {
  const out: { value: string; known: boolean }[] = []
  let rest = said.trim()
  while (rest) {
    const known = SENTENCES.find((sentence) => rest.startsWith(sentence))
    if (known) {
      out.push({ value: known, known: true })
      rest = rest.slice(known.length).trim()
    } else {
      const nextKnownAt = SENTENCES.reduce((earliest, sentence) => {
        const at = rest.indexOf(sentence)
        return at > 0 && (earliest < 0 || at < earliest) ? at : earliest
      }, -1)
      if (nextKnownAt < 0) {
        out.push({ value: rest, known: false })
        rest = ""
      } else {
        out.push({ value: rest.slice(0, nextKnownAt).trim(), known: false })
        rest = rest.slice(nextKnownAt).trim()
      }
    }
  }
  return out
}

/** The exact text, with characters nobody could see written out. */
const Shown: Component<{ value: string }> = (props) => {
  const shown = createMemo(() => revealHiddenText(props.value))
  return (
    <>
      {shown().text}
      <Show when={shown().hidden}>
        <span class="mt-1 block text-xs font-medium text-destructive">
          <T>
            Contains invisible characters. They are written out here, like
            [U+200B].
          </T>
        </span>
      </Show>
    </>
  )
}

const TextBlock: Component<{ label: string; value: string }> = (props) => (
  <section class="min-w-0" aria-label={props.label}>
    <h4 class="text-xs font-medium text-muted-foreground">{props.label}</h4>
    <div
      dir="auto"
      class="mt-1 min-w-0 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm whitespace-pre-wrap [overflow-wrap:anywhere]"
    >
      <Show
        when={props.value.trim() || revealHiddenText(props.value).hidden}
        fallback={
          <span class="text-muted-foreground">
            <Show when={props.value} fallback={<T>No text</T>}>
              <T>Only blank space</T>
            </Show>
          </span>
        }
      >
        <Shown value={props.value} />
      </Show>
    </div>
  </section>
)

/** Every entry in its own box, so that none can pass as another one. */
const EntryList: Component<{
  label: string
  entries: { key: string; value: string }[]
}> = (props) => (
  <Show when={props.entries.length > 0}>
    <section class="min-w-0" aria-label={props.label}>
      <h4 class="text-xs font-medium text-muted-foreground">{props.label}</h4>
      <dl class="mt-1 space-y-2">
        <For each={props.entries}>
          {(entry) => (
            <div class="min-w-0 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm [overflow-wrap:anywhere]">
              <dt dir="auto" class="text-xs text-muted-foreground">
                <Shown value={entry.key} />
              </dt>
              <dd dir="auto" class="whitespace-pre-wrap">
                <Shown value={entry.value} />
              </dd>
            </div>
          )}
        </For>
      </dl>
    </section>
  </Show>
)

/** Everything the person decides about, in full: nothing is cut or folded. */
export const JobMemoryRequestDetails: Component<{
  request: JobMemoryRequest
}> = (props) => {
  const t = useT()
  return (
    <div class="mt-2 min-w-0 space-y-3" data-job-memory-request>
      <div class="space-y-1 text-sm font-medium text-foreground">
        <For each={sentences(props.request.whatHappens)}>
          {(sentence) => (
            <p dir="auto">
              <Show
                when={sentence.known}
                fallback={<Shown value={sentence.value} />}
              >
                {t(sentence.value)}
              </Show>
            </p>
          )}
        </For>
      </div>
      <Show when={props.request.findings.length > 0}>
        <div class="rounded-md border border-destructive/40 px-3 py-2 text-sm">
          <p class="font-medium">
            <T>The privacy check found something:</T>
          </p>
          <ul class="mt-1 list-disc pl-5 [overflow-wrap:anywhere]">
            <For each={props.request.findings}>
              {(finding) => (
                <li dir="auto">
                  <Shown value={finding} />
                </li>
              )}
            </For>
          </ul>
        </div>
      </Show>
      <Show when={props.request.space}>
        <TextBlock label={t(msg("Space"))} value={props.request.space} />
      </Show>
      <Show when={props.request.title}>
        <TextBlock label={t(msg("Title"))} value={props.request.title} />
      </Show>
      <Show
        when={props.request.newText !== undefined}
        fallback={
          <TextBlock
            label={t(msg("Text of the memory"))}
            value={props.request.text}
          />
        }
      >
        <div class="@container">
          <div class="grid min-w-0 grid-cols-1 gap-3 @md:grid-cols-2">
            <TextBlock label={t(msg("Now"))} value={props.request.text} />
            <TextBlock
              label={t(msg("After the change"))}
              value={props.request.newText ?? ""}
            />
          </div>
        </div>
      </Show>
      <Show when={props.request.answer}>
        <TextBlock
          label={t(msg("Ditto's answer in this memory"))}
          value={props.request.answer}
        />
      </Show>
      <Show when={props.request.attachments.length > 0}>
        <section class="min-w-0" aria-label={t(msg("Attachments"))}>
          <h4 class="text-xs font-medium text-muted-foreground">
            <T>Attachments</T>
          </h4>
          <ul class="mt-1 space-y-2">
            <For each={props.request.attachments}>
              {(name) => (
                <li
                  dir="auto"
                  class="min-w-0 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm whitespace-pre-wrap [overflow-wrap:anywhere]"
                >
                  <Shown
                    value={
                      name.trim() || revealHiddenText(name).hidden
                        ? name
                        : t(msg("Untitled"))
                    }
                  />
                </li>
              )}
            </For>
          </ul>
        </section>
      </Show>
      <EntryList
        label={t(msg("What the job asked for"))}
        entries={props.request.change}
      />
      <EntryList
        label={t(msg("What it overwrites"))}
        entries={props.request.replaces}
      />
      <EntryList
        label={t(msg("More about it"))}
        entries={props.request.other}
      />
    </div>
  )
}
