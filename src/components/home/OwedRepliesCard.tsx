import { createMemo, createSignal, For, Show } from "solid-js"
import { ArrowUpRight, MessageCircleReply } from "lucide-solid"
import { FLAG_CHAT_CONNECTORS, FLAG_OWED_REPLIES } from "@/api/features"
import {
  OWED_REPLIES_PATH,
  OwedRepliesResponseSchema,
  type OwedReply,
} from "@/api/owedReplies"
import { useAuth } from "@/hooks/useAuth"
import { useFeature } from "@/hooks/useFeatures"
import { msg, useT } from "@/i18n"
import {
  createOwedReplyMarks,
  orderOwedReplies,
  owedPeople,
} from "@/lib/owedReplies"
import { queryData } from "@/lib/queryData"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { OwedFace } from "./owed/OwedFace"
import { OwedRepliesSheet } from "./owed/OwedRepliesSheet"
import { ageAgo, ageLabel, firstName } from "./owed/owedCopy"

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary"
const quietButton = `inline-flex min-h-11 items-center gap-2 rounded-full px-3 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground ${focus}`

/** Faces shown in the stack before "+N". */
const STACK = 4
/** Rows previewed on the card. */
const PREVIEW = 3

/**
 * "Left on read" (Home): who is still waiting on a reply from the user in
 * their connected chats, oldest and most important first. Personal Main only;
 * mounted behind its own error boundary so it can never hold Home up.
 */
export default function OwedRepliesCard(props: { class?: string }) {
  const t = useT()
  const auth = useAuth()
  const connectors = useFeature(FLAG_CHAT_CONNECTORS)
  const owed = useFeature(FLAG_OWED_REPLIES)
  const query = useDittoQuery({
    queryKey: "owed-replies",
    url: OWED_REPLIES_PATH,
    schema: OwedRepliesResponseSchema,
    enabled: () => connectors() && owed(),
    // The scan is cached server-side by chat activity; a quarter hour on the
    // client keeps Home from even asking while someone flips between surfaces.
    staleTime: 15 * 60_000,
    retry: 1,
  })
  const marks = createOwedReplyMarks(() => auth.user()?.uid)
  const items = createMemo(() =>
    orderOwedReplies(
      (queryData(query)?.items ?? []).filter((item) => !marks.isHidden(item))
    )
  )
  const people = createMemo(() => owedPeople(items()))
  const oldest = createMemo(() =>
    items().reduce<OwedReply | undefined>(
      (best, item) =>
        !best || new Date(item.sentAt) < new Date(best.sentAt) ? item : best,
      undefined
    )
  )
  const [open, setOpen] = createSignal(false)
  const [focusId, setFocusId] = createSignal<string | null>(null)
  const openSheet = (id: string | null = null) => {
    setFocusId(id)
    setOpen(true)
  }

  const headline = () => {
    const count = people().length
    return count === 1
      ? t(msg("You owe {{name}} a reply."), {
          name: firstName(people()[0]!.name),
        })
      : t(msg("You owe {{count}} people a reply."), { count })
  }

  return (
    <>
      <Show when={connectors() && owed() && items().length > 0}>
        <section
          class={props.class ?? "mt-9"}
          aria-labelledby="home-owed-title"
          data-testid="home-owed"
        >
          <div class="mb-4 flex items-baseline justify-between gap-3">
            <h2
              id="home-owed-title"
              class="text-xl font-semibold tracking-tight"
            >
              {t(msg("Left on read"))}
            </h2>
            <button
              type="button"
              class={quietButton}
              onClick={() => openSheet()}
              data-testid="home-owed-see-all"
            >
              {t(msg("See all {{count}}"), { count: items().length })}
              <ArrowUpRight size={15} aria-hidden="true" />
            </button>
          </div>

          <div class="grid grid-cols-1 gap-6 rounded-[26px] border border-border/70 bg-card/60 p-5 sm:p-7 min-[850px]:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] min-[850px]:gap-8">
            <div class="flex min-w-0 flex-col">
              <div
                class="flex items-center"
                data-testid="home-owed-faces"
                aria-hidden="true"
              >
                <For
                  each={people().slice(0, STACK)}
                  keyed={(person) => person.id || person.name}
                >
                  {(person, index) => (
                    <OwedFace
                      name={person().name}
                      personKey={person().id}
                      avatarUrl={person().avatarUrl}
                      size={44}
                      ring
                      class={index() === 0 ? "" : "-ml-3"}
                    />
                  )}
                </For>
                <Show when={people().length > STACK}>
                  <span class="-ml-3 inline-flex h-11 w-11 items-center justify-center rounded-full bg-muted text-xs font-semibold text-muted-foreground ring-2 ring-card">
                    +{people().length - STACK}
                  </span>
                </Show>
              </div>
              <p
                class="mt-4 text-2xl font-semibold tracking-tight"
                data-testid="home-owed-headline"
              >
                {headline()}
              </p>
              <Show when={oldest()}>
                {(item) => (
                  <p class="mt-1.5 text-sm text-muted-foreground">
                    {t(
                      msg(
                        "{{name}} has waited longest, {{age}}. No rush. Ditto drafts, you send."
                      ),
                      {
                        name: firstName(item().person.name),
                        age: ageLabel(t, item().sentAt),
                      }
                    )}
                  </p>
                )}
              </Show>
              <div class="mt-auto pt-5">
                <button
                  type="button"
                  onClick={() => openSheet()}
                  class={`inline-flex min-h-11 items-center gap-2 rounded-full bg-primary px-5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 ${focus}`}
                  data-testid="home-owed-open"
                >
                  <MessageCircleReply size={17} aria-hidden="true" />
                  {t(msg("Go through them"))}
                </button>
              </div>
            </div>

            <ul
              class="flex min-w-0 flex-col gap-1"
              data-testid="home-owed-preview"
            >
              <For each={items().slice(0, PREVIEW)} keyed={(item) => item.id}>
                {(item) => (
                  <li>
                    <button
                      type="button"
                      onClick={() => openSheet(item().id)}
                      class={`group flex w-full min-w-0 items-start gap-3 rounded-2xl px-3 py-3 text-left transition-colors hover:bg-muted/70 ${focus}`}
                      aria-label={t(
                        msg("{{name}}, {{when}}: {{quote}}. Open to reply."),
                        {
                          name: item().person.name,
                          when: ageAgo(t, item().sentAt),
                          quote: item().quote,
                        }
                      )}
                    >
                      <OwedFace
                        name={item().person.name}
                        personKey={item().person.id}
                        avatarUrl={item().person.avatarUrl}
                        provider={item().provider}
                        size={36}
                      />
                      <span class="min-w-0 flex-1">
                        <span class="flex items-baseline justify-between gap-2">
                          <span class="truncate text-sm font-medium">
                            {item().person.name}
                          </span>
                          <span class="shrink-0 text-xs tabular-nums text-muted-foreground">
                            {ageLabel(t, item().sentAt)}
                          </span>
                        </span>
                        <span class="mt-0.5 line-clamp-2 text-sm text-muted-foreground">
                          “{item().quote}”
                        </span>
                      </span>
                    </button>
                  </li>
                )}
              </For>
            </ul>
          </div>
        </section>
      </Show>
      <Show when={connectors() && owed()}>
        <OwedRepliesSheet
          open={open()}
          onOpenChange={setOpen}
          items={items()}
          scannedThreads={queryData(query)?.scannedThreads ?? 0}
          focusId={focusId()}
          marks={marks}
        />
      </Show>
    </>
  )
}
