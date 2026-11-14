/**
 * Home card for Rehearsal Room: pick someone you talk to in a connected chat
 * and test a draft on a model of them. Hidden until the person has a chat
 * Ditto may read, so a Home without connected chats stays uncluttered.
 */
import { createSignal, For, lazy, Loading, Show } from "solid-js"
import { ExternalLink, FlaskConical } from "@/components/shell/AppIcons"
import {
  REHEARSAL_CONTACTS_URL,
  REHEARSAL_FLAG,
  RehearsalContactsSchema,
} from "@/api/rehearse"
import { useFeature } from "@/hooks/useFeatures"
import { msg, useT } from "@/i18n"
import { queryData } from "@/lib/queryData"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { cn } from "@/lib/utils"
import type { RehearsalContactRef } from "./RehearsalSheet"

const RehearsalSheet = lazy(() => import("./RehearsalSheet"))

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary"

export default function RehearsalCard() {
  const t = useT()
  const enabled = useFeature(REHEARSAL_FLAG)
  const connectors = useFeature("chat_connectors")
  const contacts = useDittoQuery({
    queryKey: ["rehearse-contacts"],
    url: REHEARSAL_CONTACTS_URL,
    schema: RehearsalContactsSchema,
    enabled: () => enabled() && connectors(),
    staleTime: 60_000,
    retry: 1,
  })
  const readable = () =>
    (queryData(contacts)?.contacts ?? []).filter((c) => c.memorySaving)
  const [open, setOpen] = createSignal(false)
  const [contact, setContact] = createSignal<RehearsalContactRef>()

  const start = (picked?: RehearsalContactRef) => {
    setContact(picked)
    setOpen(true)
  }

  return (
    <Show when={enabled() && connectors() && readable().length > 0}>
      <section
        class="mt-9"
        aria-labelledby="home-rehearsal-title"
        data-testid="home-rehearsal"
      >
        <div class="mb-4 flex items-baseline justify-between gap-3">
          <h2
            id="home-rehearsal-title"
            class="text-xl font-semibold tracking-tight"
          >
            {t(msg("Rehearsal Room"))}
          </h2>
        </div>
        <div class="relative overflow-hidden rounded-[22px] border border-border/70 bg-card/50 p-5">
          <div class="flex items-start gap-4">
            <span
              class="grid size-11 shrink-0 place-items-center rounded-2xl bg-muted text-foreground"
              aria-hidden="true"
            >
              <FlaskConical size={20} />
            </span>
            <div class="min-w-0">
              <p class="text-[17px] font-semibold leading-snug tracking-tight">
                {t(msg("Test a message on a model of the person first"))}
              </p>
              <p class="mt-1 text-sm text-muted-foreground">
                {t(
                  msg(
                    "Ditto reads your history with them and predicts their first reaction, their next questions and what would worry them. Nothing is sent."
                  )
                )}
              </p>
            </div>
          </div>
          <div class="mt-4 flex flex-wrap items-center gap-2">
            <For each={readable().slice(0, 4)}>
              {(c) => (
                <button
                  type="button"
                  class={cn(
                    "inline-flex min-h-11 items-center gap-2 rounded-full border border-border bg-background/60 px-3.5 text-sm transition-colors hover:bg-muted",
                    focus
                  )}
                  onClick={() => start(c)}
                  data-testid="home-rehearsal-contact"
                >
                  <span
                    class="grid size-6 place-items-center rounded-full bg-muted text-[11px] font-semibold"
                    aria-hidden="true"
                  >
                    {c.name
                      .replace(/[^\p{L}\p{N} ]/gu, " ")
                      .split(/\s+/)
                      .filter(Boolean)
                      .slice(0, 2)
                      .map((part) => part[0]?.toUpperCase())
                      .join("") || "?"}
                  </span>
                  {t(msg("Rehearse with {{name}}"), { name: c.name })}
                </button>
              )}
            </For>
            <button
              type="button"
              class={cn(
                "inline-flex min-h-11 items-center gap-2 rounded-full px-3 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
                focus
              )}
              onClick={() => start()}
              data-testid="home-rehearsal-open"
            >
              {t(msg("Pick anyone"))}
              <ExternalLink size={15} aria-hidden="true" />
            </button>
          </div>
        </div>
        <Show when={open()}>
          <Loading fallback={null}>
            <RehearsalSheet
              open={open()}
              onClose={() => setOpen(false)}
              contact={contact()}
            />
          </Loading>
        </Show>
      </section>
    </Show>
  )
}
