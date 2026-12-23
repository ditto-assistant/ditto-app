import "./Code.css"
import {
  CheckCircle2,
  FileText,
  MessageSquareText,
  ShieldAlert,
} from "lucide-solid"
import { createMemo, createSignal, For, Show } from "solid-js"
import { useComposeContext } from "@/contexts/ComposeContext"
import { msg, T, useT } from "@/i18n"
import { descriptionText } from "./prEvidence"
import { usePersonalPRConversation } from "./usePersonalPRConversation"
import type { JSX } from "@solidjs/web"

interface ReviewStarter {
  id: string
  label: string
  prompt: string
  icon: "summary" | "bugs" | "checks" | "draft"
}

/**
 * Focused empty-state launchpad when opening a personal GitHub PR conversation
 * with no messages yet. Replaces the generic chat hero with live PR context and
 * one-click review prompts so the reviewer never starts from a blank box.
 */
export function PersonalPREmptyState(props: { threadId: string }): JSX.Element {
  const t = useT()
  const compose = useComposeContext()
  const { connection, detail, summary } = usePersonalPRConversation(
    () => props.threadId
  )
  const [expandedBody, setExpandedBody] = createSignal(false)

  const body = createMemo(() =>
    descriptionText(detail()?.pullRequest.body ?? "")
  )
  const isOwnPR = createMemo(() => {
    const login = connection()?.githubLogin?.toLowerCase()
    const author = (
      detail()?.pullRequest.author?.login ?? summary()?.authorLogin
    )?.toLowerCase()
    return !!login && !!author && login === author
  })

  const starters = createMemo<readonly ReviewStarter[]>(() => {
    if (isOwnPR()) {
      return [
        {
          id: "summarize",
          icon: "summary",
          label: t(msg("Summarize my changes")),
          prompt: t(
            msg(
              "Walk me through the changes in this PR and summarize what a reviewer needs to know."
            )
          ),
        },
        {
          id: "pre-review",
          icon: "bugs",
          label: t(msg("Spot issues before review")),
          prompt: t(
            msg(
              "Review this PR for bugs, edge cases, regressions, or security risks that reviewers might flag."
            )
          ),
        },
        {
          id: "checks-comments",
          icon: "checks",
          label: t(msg("Check CI and review feedback")),
          prompt: t(
            msg(
              "Check the CI status and summarize any existing review comments or open questions on this PR."
            )
          ),
        },
        {
          id: "draft-comment",
          icon: "draft",
          label: t(msg("Draft a follow-up comment")),
          prompt: t(
            msg(
              "Help me draft a clear follow-up comment addressing the latest feedback on this PR for my approval."
            )
          ),
        },
      ]
    }
    return [
      {
        id: "summarize",
        icon: "summary",
        label: t(msg("Walk me through this PR")),
        prompt: t(
          msg(
            "Summarize what this PR changes, why it matters, and the key files I should focus on."
          )
        ),
      },
      {
        id: "bugs-security",
        icon: "bugs",
        label: t(msg("Find bugs & security risks")),
        prompt: t(
          msg(
            "Inspect the diff and surrounding code for bugs, edge cases, race conditions, or security issues."
          )
        ),
      },
      {
        id: "checks-comments",
        icon: "checks",
        label: t(msg("Check CI & existing reviews")),
        prompt: t(
          msg(
            "Check CI status and summarize any existing reviews or inline comments on this PR."
          )
        ),
      },
      {
        id: "draft-review",
        icon: "draft",
        label: t(msg("Draft a review")),
        prompt: t(
          msg(
            "Review this PR and prepare a draft GitHub review (with inline comments if needed) for my approval."
          )
        ),
      },
    ]
  })

  const pickStarter = (promptText: string) => {
    compose.setMessage(promptText)
    compose.focusMainInput()
  }

  const StarterIcon = (iconProps: { kind: ReviewStarter["icon"] }) => {
    switch (iconProps.kind) {
      case "summary":
        return <FileText class="h-4 w-4 shrink-0" aria-hidden="true" />
      case "bugs":
        return <ShieldAlert class="h-4 w-4 shrink-0" aria-hidden="true" />
      case "checks":
        return <CheckCircle2 class="h-4 w-4 shrink-0" aria-hidden="true" />
      case "draft":
        return <MessageSquareText class="h-4 w-4 shrink-0" aria-hidden="true" />
    }
  }

  return (
    <section
      class="personal-pr-empty"
      aria-label={t(msg("Pull request review start"))}
      data-testid="personal-pr-empty"
    >
      <div class="personal-pr-empty-head">
        <Show when={body()}>
          <div class="personal-pr-empty-body">
            <p
              class={
                expandedBody()
                  ? "personal-pr-empty-body-text"
                  : "personal-pr-empty-body-text is-clamped"
              }
            >
              {body()}
            </p>
            <Show when={body().length > 260}>
              <button
                type="button"
                class="code-link"
                aria-expanded={expandedBody() ? "true" : "false"}
                onClick={() => setExpandedBody((v) => !v)}
              >
                <Show
                  when={expandedBody()}
                  fallback={<T>Show full description</T>}
                >
                  <T>Show less</T>
                </Show>
              </button>
            </Show>
          </div>
        </Show>
        <p class="personal-pr-empty-note">
          <T>
            Ask anything about the diff, surrounding code, checks, or comments.
            Choose a prompt to edit before sending. GitHub posts require a
            separate confirmation.
          </T>
        </p>
      </div>

      <div
        class="personal-pr-starters"
        role="group"
        aria-label={t(msg("Suggested review prompts"))}
      >
        <For each={starters()}>
          {(starter) => (
            <button
              type="button"
              class="personal-pr-starter"
              onClick={() => pickStarter(starter.prompt)}
              data-testid={`personal-pr-starter-${starter.id}`}
            >
              <StarterIcon kind={starter.icon} />
              <span>{starter.label}</span>
            </button>
          )}
        </For>
      </div>
    </section>
  )
}
