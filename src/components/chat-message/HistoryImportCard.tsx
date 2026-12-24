import { ChatGPTScope } from "./ChatGPTScope"
import { CheckCircle2, FileUp, Loader2 } from "lucide-solid"
import { For, Match, Show, Switch } from "solid-js"
import type { PassportJob, PassportVendorID } from "@/api/passport"
import { formatBytes } from "@/components/modals/Settings/passport/formatters"
import { VENDOR_DETAILS } from "@/components/modals/Settings/passport/vendorDetails"
import { Button } from "@/components/ui/button"
import { msg, T, useT } from "@/i18n"
import { type HistoryImportProps, useHistoryImport } from "./useHistoryImport"

function Samples(props: { job: PassportJob }) {
  const t = useT()
  return (
    <div class="space-y-2">
      <p class="font-medium">
        {props.job.counts.sessions === 1
          ? t(msg("1 session"))
          : t(msg("{{count}} sessions"), { count: props.job.counts.sessions })}
        {" · "}
        {props.job.counts.memories === 1
          ? t(msg("1 memory"))
          : t(msg("{{count}} memories"), { count: props.job.counts.memories })}
      </p>
      <Show when={props.job.counts.flagged > 0}>
        <p class="text-muted-foreground">
          {props.job.counts.flagged === 1
            ? t(
                msg(
                  "Ditto redacted possible secrets in 1 memory. Review the samples before importing."
                )
              )
            : t(
                msg(
                  "Ditto redacted possible secrets in {{count}} memories. Review the samples before importing."
                ),
                { count: props.job.counts.flagged }
              )}
        </p>
      </Show>
      <Show when={props.job.sample.length > 0}>
        <p>
          <T>Sample conversations</T>
        </p>
        <div class="divide-y divide-border rounded-xl border border-border px-3">
          <For each={props.job.sample.slice(0, 5)}>
            {(sample, index) => (
              <details>
                <summary class="min-h-11 cursor-pointer py-3 text-sm font-medium [overflow-wrap:anywhere] focus-visible:ring-2 focus-visible:ring-ring">
                  <bdi>
                    {sample.title ||
                      t(msg("Sample {{number}}"), { number: index() + 1 })}
                  </bdi>
                </summary>
                <p
                  dir="auto"
                  class="pb-3 text-sm whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]"
                >
                  {sample.snippet ||
                    t(msg("{{count}} memories"), { count: sample.memories })}
                </p>
              </details>
            )}
          </For>
        </div>
      </Show>
      <Show
        when={props.job.counts.memories > 0}
        fallback={
          <p>
            <T>
              No memories found. Check the source and try a different export.
            </T>
          </p>
        }
      >
        <p class="leading-relaxed">
          <T>
            All memories, including those outside the sample, will be saved
            permanently in your Personal Space. Duplicates are skipped. You
            can’t undo this import.
          </T>
        </p>
      </Show>
    </div>
  )
}

function Totals(props: { job: PassportJob }) {
  const t = useT()
  return (
    <p>
      {t(msg("{{count}} imported"), { count: props.job.imported })}
      {" · "}
      {props.job.skipped === 1
        ? t(msg("1 duplicate skipped"))
        : t(msg("{{count}} duplicates skipped"), { count: props.job.skipped })}
      {" · "}
      {props.job.errors === 1
        ? t(msg("1 error"))
        : t(msg("{{count}} errors"), { count: props.job.errors })}
    </p>
  )
}

export default function HistoryImportCard(props: HistoryImportProps) {
  const t = useT()
  const card = useHistoryImport(props)
  const { phase, job, vendor, file } = card
  const source = () => card.vendors().find((v) => v.id === vendor())
  const title = () => {
    switch (phase()) {
      case "packing":
        return t(msg("Preparing folder · {{read}} of {{total}} files"), {
          read: card.packing()?.filesRead ?? 0,
          total: card.packing()?.totalFiles ?? 0,
        })
      case "choosing":
        return t(msg("Review on this device"))
      case "uploading":
        return t(msg("Uploading for preview…"))
      case "parsing":
        return t(msg("Reading your export…"))
      case "checking":
        return t(msg("Checking your import…"))
      case "preview_ready":
        return t(msg("Review your history"))
      case "committing":
        return t(msg("Importing memories…"))
      case "done":
        return job()?.errors
          ? t(msg("Import finished with errors"))
          : job()?.imported === 0 && job()?.skipped
            ? t(msg("Already imported"))
            : t(msg("Import complete"))
      case "cancelled":
        return t(msg("Import cancelled"))
      case "error":
        return t(msg("Import failed"))
      case "retry":
        return t(msg("Check your import"))
      default:
        return t(msg("Import your history"))
    }
  }
  const busy = () =>
    [
      "choosing",
      "loading",
      "checking",
      "packing",
      "uploading",
      "parsing",
      "committing",
    ].includes(phase())
  const canCancel = () =>
    (phase() === "choosing" && !card.choice()) ||
    ["pick", "packing", "uploading", "parsing", "preview_ready"].includes(
      phase()
    )
  const canPreview = () =>
    !!source() && (!!file() || (vendor() === "paste" && !!card.paste().trim()))

  return (
    <section
      class="w-full min-w-0 max-w-xl space-y-3 rounded-2xl border border-border bg-card p-4 text-sm text-card-foreground shadow-sm"
      data-chat-inline-card
      data-testid="history-import-card"
      data-phase={phase()}
      aria-label={t(msg("History import"))}
    >
      <Show
        when={card.current()}
        fallback={
          <p role="status">
            <T>Return to the original chat and Personal Space to continue.</T>
          </p>
        }
      >
        <div class="flex items-center gap-3">
          <div class="shrink-0 rounded-xl bg-muted p-2" aria-hidden="true">
            <Switch fallback={<FileUp size={20} />}>
              <Match when={busy()}>
                <Loader2 size={20} class="motion-safe:animate-spin" />
              </Match>
              <Match when={phase() === "done"}>
                <CheckCircle2 size={20} />
              </Match>
            </Switch>
          </div>
          <div class="min-w-0" role="status" aria-live="polite">
            <h3 class="text-base font-semibold">{title()}</h3>
            <p class="text-muted-foreground">
              <Show when={source() && phase() !== "pick"}>
                {source()?.label} →{" "}
              </Show>
              <T>Personal Space</T>
            </p>
          </div>
        </div>

        <Switch>
          <Match when={phase() === "choosing"}>
            <Show
              when={card.choice()}
              fallback={<T>Preparing conversations…</T>}
            >
              {(choice) => <ChatGPTScope choice={choice()} />}
            </Show>
          </Match>
          <Match when={phase() === "pick"}>
            <label class="block space-y-1">
              <span class="font-medium">
                <T>Source</T>
              </span>
              <select
                class="block min-h-11 w-full max-w-full rounded-lg border border-input bg-background px-3 text-base focus-visible:ring-2 focus-visible:ring-ring"
                value={vendor() ?? ""}
                onChange={(event) =>
                  card.select(event.currentTarget.value as PassportVendorID)
                }
              >
                <option disabled value="">
                  <T>Choose a source</T>
                </option>
                <For each={card.vendors()}>
                  {(item) => <option value={item.id}>{item.label}</option>}
                </For>
              </select>
            </label>
            <Show when={vendor()}>
              {(id) => (
                <div class="space-y-2">
                  <p class="text-sm text-muted-foreground [overflow-wrap:anywhere]">
                    {id() === "chatgpt"
                      ? t(
                          msg(
                            "Request a data export from ChatGPT’s Data Controls or the OpenAI Privacy Portal. Use the original ZIP with all conversation files, up to {{limit}}."
                          ),
                          { limit: card.uploadLimit }
                        )
                      : VENDOR_DETAILS[id()].instructions}
                  </p>
                  <Show when={id() === "paste"}>
                    <textarea
                      aria-label={t(msg("Paste exported memories as JSON"))}
                      placeholder={t(msg("Paste exported memories as JSON"))}
                      class="w-full resize-y rounded-lg border border-input bg-background p-3 text-base focus-visible:ring-2 focus-visible:ring-ring"
                      autocomplete="off"
                      spellcheck={false}
                      rows={3}
                      value={card.paste()}
                      onInput={(event) =>
                        card.choosePaste(event.currentTarget.value)
                      }
                      onPaste={(event) => event.stopPropagation()}
                    />
                  </Show>
                  <Show when={id() === "ditto"}>
                    <input
                      type="password"
                      autocomplete="off"
                      aria-label={t(
                        msg(
                          "Vault password or recovery key for encrypted passports"
                        )
                      )}
                      placeholder={t(
                        msg("Password or recovery key if encrypted")
                      )}
                      class="min-h-11 w-full rounded-lg border border-input bg-background px-3 text-base focus-visible:ring-2 focus-visible:ring-ring"
                      value={card.credential()}
                      onInput={(event) =>
                        card.setCredential(event.currentTarget.value)
                      }
                      onPaste={(event) => event.stopPropagation()}
                    />
                  </Show>
                  <label class="flex min-h-11 cursor-pointer items-center justify-center rounded-lg border border-dashed border-foreground/50 px-2 py-2 font-medium focus-within:ring-2 focus-within:ring-ring">
                    <input
                      class="sr-only"
                      type="file"
                      accept={VENDOR_DETAILS[id()].accept}
                      onChange={(event) => {
                        const selection = event.currentTarget.files?.[0]
                        event.currentTarget.value = ""
                        if (selection) card.chooseFile(selection)
                      }}
                    />
                    {file() ? t(msg("Change file")) : t(msg("Choose export"))}
                  </label>
                  <Show when={VENDOR_DETAILS[id()].supportsFolder}>
                    <label class="flex min-h-11 cursor-pointer items-center justify-center rounded-lg border border-border px-2 py-2 font-medium focus-within:ring-2 focus-within:ring-ring">
                      <input
                        class="sr-only"
                        type="file"
                        multiple
                        ref={(element) =>
                          element.setAttribute("webkitdirectory", "")
                        }
                        onChange={(event) => {
                          const files = Array.from(
                            event.currentTarget.files ?? []
                          )
                          event.currentTarget.value = ""
                          void card.chooseFolder(files)
                        }}
                      />
                      <T>Choose folder</T>
                    </label>
                  </Show>
                  <Show when={file()}>
                    {(selected) => (
                      <p class="text-muted-foreground [overflow-wrap:anywhere]">
                        <bdi>{selected().name}</bdi> ·{" "}
                        {formatBytes(selected().size)}
                      </p>
                    )}
                  </Show>
                  <p class="text-muted-foreground">
                    <Show
                      when={vendor() === "chatgpt"}
                      fallback={
                        <T>
                          Preview uploads your file to Ditto. You decide whether
                          to save any memories.
                        </T>
                      }
                    >
                      <T>
                        Choose conversations on this device before uploading.
                      </T>
                    </Show>
                  </p>
                </div>
              )}
            </Show>
          </Match>
          <Match when={phase() === "preview_ready"}>
            <Show when={job()}>{(value) => <Samples job={value()} />}</Show>
          </Match>
          <Match when={phase() === "committing" || phase() === "done"}>
            <Show when={job()}>
              {(value) => (
                <div class="space-y-2" aria-live="polite">
                  <Show when={phase() === "committing"}>
                    <progress
                      aria-label={t(msg("Memories processed"))}
                      class="block h-2 w-full accent-primary"
                      max={value().counts.memories || 1}
                      value={
                        value().imported + value().skipped + value().errors
                      }
                    />
                  </Show>
                  <Totals job={value()} />
                </div>
              )}
            </Show>
          </Match>
          <Match when={phase() === "cancelled"}>
            <p>
              <T>
                No memories were saved. The uploaded preview is still available.
              </T>
            </p>
          </Match>
          <Match when={phase() === "error"}>
            <Show when={job()}>{(value) => <Totals job={value()} />}</Show>
            <p>
              <T>
                Check the export and try again. Ditto skips memories it already
                saved.
              </T>
            </p>
          </Match>
        </Switch>

        <Show when={card.message()}>
          <p
            role="alert"
            class="text-sm text-destructive [overflow-wrap:anywhere]"
          >
            {card.message()}
          </p>
        </Show>

        <div class="flex flex-wrap items-center gap-2">
          <Switch>
            <Match when={phase() === "pick" && canPreview()}>
              <Button class="min-h-11" onClick={() => void card.preview()}>
                <T>Preview import</T>
              </Button>
            </Match>
            <Match when={phase() === "preview_ready" && job()?.counts.memories}>
              <Button
                class="h-auto min-h-11 max-w-full whitespace-normal"
                onClick={() => void card.confirm()}
              >
                {job()?.counts.memories === 1
                  ? t(msg("Import 1 memory"))
                  : t(msg("Import {{count}} memories"), {
                      count: job()?.counts.memories ?? 0,
                    })}
              </Button>
            </Match>
            <Match
              when={
                phase() === "error" ||
                (phase() === "preview_ready" && !job()?.counts.memories)
              }
            >
              <Button class="min-h-11" onClick={card.reset}>
                <T>Choose another export</T>
              </Button>
            </Match>
            <Match when={phase() === "cancelled"}>
              <Button class="min-h-11" onClick={card.resume}>
                <T>Resume preview</T>
              </Button>
            </Match>
            <Match when={phase() === "retry"}>
              <Button class="min-h-11" onClick={card.resume}>
                <T>Retry</T>
              </Button>
            </Match>
            <Match
              when={phase() === "done" && (job()?.imported || job()?.skipped)}
            >
              <Button class="min-h-11" onClick={card.newChat}>
                <T>Try a new chat</T>
              </Button>
            </Match>
          </Switch>
          <Show when={phase() === "checking"}>
            <Button variant="outline" class="min-h-11" onClick={card.cancel}>
              <T>Stop checking</T>
            </Button>
          </Show>
          <Show when={canCancel()}>
            <Button variant="outline" class="min-h-11" onClick={card.cancel}>
              <T>Cancel</T>
            </Button>
          </Show>
          <Show when={!canCancel() && !busy()}>
            <Button variant="ghost" class="min-h-11" onClick={card.dismiss}>
              <T>Dismiss</T>
            </Button>
          </Show>
        </div>
      </Show>
    </section>
  )
}
