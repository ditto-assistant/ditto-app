import {
  ArrowRight,
  Bot,
  Brain,
  Layers,
  MessageSquare,
  MessagesSquare,
  Workflow,
} from "lucide-solid"
import { For, type JSX } from "solid-js"
import StepFrame from "@/components/onboarding/StepFrame"
import { msg, T, useT } from "@/i18n"


type Message = ReturnType<typeof msg>

type GuideConceptID = "memories" | "chats" | "agents" | "workflows"

/** What a workspace holds, in the order a new account meets it. */
const GUIDE_CONCEPTS: {
  id: GuideConceptID
  name: Message
  summary: Message
  example: Message
}[] = [
  {
    id: "memories",
    name: msg("Memories"),
    summary: msg(
      "What Ditto learns from your chats. Every chat and agent in the workspace can recall them. You never have to file them yourself."
    ),
    example: msg(
      "mention that your launch is on the 14th, and Ditto knows it next week."
    ),
  },
  {
    id: "chats",
    name: msg("Chats"),
    summary: msg(
      "One conversation about one topic. Start a new chat when the subject changes; the memories carry over."
    ),
    example: msg("“Plan the team offsite” and “Draft the Q3 update”."),
  },
  {
    id: "agents",
    name: msg("Agents"),
    summary: msg(
      "A reusable helper with its own instructions, model and tools, and its own list of chats. Every workspace starts with Main."
    ),
    example: msg("a code reviewer, or an editor that knows your style."),
  },
  {
    id: "workflows",
    name: msg("Workflows"),
    summary: msg(
      "Work Ditto does for you without being asked, once or on a schedule, with a history of every run."
    ),
    example: msg("every Monday, summarize last week's email."),
  },
]

/** "I want…" → "create this", one row per kind of thing a person can make. */
const GUIDE_CHOICES: { id: string; need: Message; create: Message }[] =
  [
    {
      id: "workspace",
      need: msg("A separate project, client or team"),
      create: msg("A new workspace"),
    },
    {
      id: "chat",
      need: msg("A new question or topic in the same project"),
      create: msg("A new chat"),
    },
    {
      id: "agent",
      need: msg("The same kind of help, often, with set instructions"),
      create: msg("An agent"),
    },
    {
      id: "workflow",
      need: msg("A task that should happen without you asking"),
      create: msg("A workflow"),
    },
    {
      id: "connected-chat",
      need: msg("Ditto inside Slack, Telegram or Discord"),
      create: msg("A connected chat"),
    },
    {
      id: "memory",
      need: msg("Something Ditto should remember"),
      create: msg("Nothing: say it in a chat"),
    },
  ]

/** The recommended starting structure, simplest first. */
const GUIDE_START: Message[] = [
  msg("Start in your personal workspace and just chat."),
  msg(
    "Make an agent once you keep giving Ditto the same instructions, and a workflow once you keep asking for the same thing."
  ),
  msg(
    "Juggling unrelated projects? Give each its own workspace, so their memories, chats and agents never mix."
  ),
  msg(
    "Subscribing to someone else's workspace lets Ditto read its memories as read-only context. It does not merge them into yours."
  ),
]

const CONCEPT_ICONS: Record<
  GuideConceptID,
  (props: { class?: string }) => JSX.Element
> = {
  memories: Brain,
  chats: MessageSquare,
  agents: Bot,
  workflows: Workflow,
}

/**
 * "How Ditto fits together" — shown before the person connects or creates
 * anything, so the words the rest of the app uses (workspace, memory, chat,
 * agent, workflow, connected chat) arrive with one picture of how they nest
 * and a plain answer to "what should I make for this?".
 *
 * Nothing here writes anything; the step only records that it was read.
 */
export default function GuideStep(props: {
  eyebrow: JSX.Element
  onContinue: () => void
  onSkip: () => void
}) {
  const t = useT()

  return (
    <StepFrame
      eyebrow={props.eyebrow}
      title={<T>How Ditto fits together</T>}
      lede={
        <T>
          Everything you do in Ditto lives in a workspace. Here is what goes
          inside one, and what to create when you start something new.
        </T>
      }
      primary={{
        label: <T>Continue</T>,
        onClick: props.onContinue,
        testId: "onboarding-guide-continue",
      }}
      tertiary={{ label: <T>Skip</T>, onClick: props.onSkip }}
    >
      <div class="space-y-10">
        <section
          class="rounded-2xl border border-border p-4 sm:p-5"
          aria-labelledby="onboarding-guide-workspace"
          data-testid="onboarding-guide-workspace"
        >
          <div class="flex items-start gap-3">
            <span class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-muted">
              <Layers class="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <h2
                id="onboarding-guide-workspace"
                class="text-base font-semibold"
              >
                <T>Workspace</T>
              </h2>
              <p class="mt-1 text-sm leading-6 text-muted-foreground">
                <T>
                  One per project, client or team. Your personal workspace is
                  ready and private to you. What you keep in one workspace stays
                  out of your others.
                </T>
              </p>
            </div>
          </div>
          <ul class="mt-4 grid gap-3 sm:grid-cols-2">
            <For each={GUIDE_CONCEPTS}>
              {(concept) => {
                const Icon = CONCEPT_ICONS[concept.id]
                return (
                  <li
                    class="rounded-xl border border-border bg-muted/20 p-4"
                    data-guide-concept={concept.id}
                  >
                    <p class="flex items-center gap-2 text-sm font-semibold">
                      <Icon class="h-4 w-4" aria-hidden="true" />
                      {t(concept.name)}
                    </p>
                    <p class="mt-1.5 text-sm leading-6 text-muted-foreground">
                      {t(concept.summary)}
                    </p>
                    <p class="mt-2 text-xs leading-5 text-muted-foreground">
                      <span class="font-medium text-foreground/80">
                        <T>For example:</T>
                      </span>{" "}
                      {t(concept.example)}
                    </p>
                  </li>
                )
              }}
            </For>
          </ul>
        </section>

        <section
          class="flex items-start gap-3 rounded-2xl border border-dashed border-border p-4 sm:p-5"
          aria-labelledby="onboarding-guide-connected"
        >
          <span class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-muted">
            <MessagesSquare class="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <h2 id="onboarding-guide-connected" class="text-base font-semibold">
              <T>Connected chats</T>
            </h2>
            <p class="mt-1 text-sm leading-6 text-muted-foreground">
              <T>
                Connect Slack, Telegram or Discord to talk to Ditto where your
                conversations already happen. Each connection gets its own agent
                and its own memory, so a work channel does not mix with your
                personal chats.
              </T>
            </p>
          </div>
        </section>

        <section aria-labelledby="onboarding-guide-choices">
          <h2 id="onboarding-guide-choices" class="text-lg font-semibold">
            <T>What should I create?</T>
          </h2>
          <dl class="mt-3 divide-y divide-border rounded-2xl border border-border">
            <For each={GUIDE_CHOICES}>
              {(choice) => (
                <div
                  class="grid gap-1 px-4 py-3 sm:grid-cols-[1fr_auto_minmax(0,14rem)] sm:items-center sm:gap-4"
                  data-guide-choice={choice.id}
                >
                  <dt class="text-sm">{t(choice.need)}</dt>
                  <ArrowRight
                    class="hidden h-4 w-4 text-muted-foreground sm:block"
                    aria-hidden="true"
                  />
                  <dd class="text-sm font-semibold">{t(choice.create)}</dd>
                </div>
              )}
            </For>
          </dl>
        </section>

        <section aria-labelledby="onboarding-guide-start">
          <h2 id="onboarding-guide-start" class="text-lg font-semibold">
            <T>A safe way to start</T>
          </h2>
          <ol class="mt-3 space-y-3">
            <For each={GUIDE_START}>
              {(line, index) => (
                <li class="flex gap-3 text-sm leading-6">
                  <span
                    class="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-border text-xs font-medium"
                    aria-hidden="true"
                  >
                    {index() + 1}
                  </span>
                  <span>{t(line)}</span>
                </li>
              )}
            </For>
          </ol>
        </section>
      </div>
    </StepFrame>
  )
}
