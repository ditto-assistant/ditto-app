import { Eye, Hash } from "@/components/shell/AppIcons"
import { Show } from "solid-js"
import { requestSubjectView } from "@/hooks/useHomeScreen"
import { msg, T, useT } from "@/i18n"

interface SubjectResultCardProps {
  result: {
    id?: string
    name?: string
    subjectText?: string
    description?: string | null
    similarity?: number
    pairCount?: number
    username?: string
  }
}

// SubjectResultCard renders a search_subjects result as a SUBJECT (hash icon),
// not a memory. "View" opens the subject in the Memories → Subjects surface via
// requestSubjectView, which loads it through the v5 single-subject endpoint
// (GET /api/v5/users/{uid}/kg/subjects/{id}) — NOT the memory/conversation
// endpoint (which 404s for a subject id, the bug this fixes).
export function SubjectResultCard(props: SubjectResultCardProps) {
  const t = useT()
  const name = () => props.result.name || props.result.subjectText || ""

  const handleViewSubject = () => {
    if (!props.result.id) return
    requestSubjectView({
      id: props.result.id,
      name: name(),
      description: props.result.description ?? null,
      pairCount: props.result.pairCount,
    })
  }

  return (
    <div
      class="p-2 bg-background/50 rounded border border-green-300/30"
      data-chat-inline-card
    >
      <div class="flex items-start gap-2">
        <button
          onClick={handleViewSubject}
          disabled={!props.result.id}
          class="text-sm text-blue-600 dark:text-blue-400 underline hover:decoration-2 flex items-center gap-1 disabled:opacity-50 flex-shrink-0"
          aria-label={t(msg("View subject {{name}}"), { name: name() })}
        >
          <Eye size={14} />
          <T>View</T>
        </button>
        <div class="flex-1 min-w-0 flex flex-col gap-0.5">
          <span class="text-sm text-foreground flex items-center gap-1 truncate">
            <Hash size={12} class="text-muted-foreground flex-shrink-0" />
            {name() ||
              t(msg("Subject {{id}}"), {
                id: String(props.result.id?.slice(-8)),
              })}
          </span>
          <Show when={props.result.description}>
            <span class="text-xs text-muted-foreground truncate">
              {props.result.description}
            </span>
          </Show>
        </div>
      </div>
    </div>
  )
}
