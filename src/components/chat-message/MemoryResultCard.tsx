import {
  ArrowUpRight,
  Clock3,
  ExternalLink,
  FileText,
  Loader2,
  MessageSquareText,
} from "lucide-solid"
import { createSignal, Show } from "solid-js"
import MarkdownRenderer from "@/components/MarkdownRenderer"
import { useDesktopExternalLink } from "@/hooks/useDesktopExternalLink"
import { useMemoryViewer } from "@/hooks/useMemoryViewer"
import { msg, T, useT, Var } from "@/i18n"
import {
  buildMemoryResultPreview,
  formatMemoryDate,
  formatMemorySource,
} from "./memory-result-preview"

interface MemoryResultCardProps {
  result: {
    id?: string
    url?: string
    title?: string
    description?: string
    content?: string
    error?: string
    prompt?: string
    response?: string
    summary?: string
    preview?: string
    timestamp?: string
    source?: string
    sourceContext?: string
  }
  type: "memory" | "url"
}

export function MemoryResultCard(props: MemoryResultCardProps) {
  const t = useT()
  const followDesktopExternalLink = useDesktopExternalLink()
  const { viewMemory, isLoading } = useMemoryViewer()
  const [isExpanded, setIsExpanded] = createSignal(false)

  const handleViewMemory = () => {
    if (!props.result.id) return
    viewMemory(props.result.id)
  }

  // Create a helper to check loading state for this card's memory
  const isMemoryLoading = () =>
    props.result.id ? isLoading(props.result.id) : false

  // Memory type - show preview and button to view
  const MemoryCard = () => {
    const preview = () => buildMemoryResultPreview(props.result)
    const title = () =>
      preview().title === "Past conversation"
        ? t(msg("Past conversation"))
        : preview().title
    const date = () => formatMemoryDate(props.result.timestamp)
    const source = () => {
      const label = formatMemorySource(props.result.source)
      if (label === "Conversation") return t(msg("Conversation"))
      if (label === "Imported memory") return t(msg("Imported memory"))
      return label
    }

    return (
      <button
        type="button"
        onClick={handleViewMemory}
        disabled={isMemoryLoading()}
        class="group w-full overflow-hidden rounded-lg border border-border/70 bg-background/55 p-3 text-left shadow-xs transition-[background-color,border-color,box-shadow,transform] hover:-translate-y-px hover:border-foreground/20 hover:bg-background/85 hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-60"
        aria-label={t(msg("Open memory: {{title}}"), {
          title: title(),
        })}
      >
        <div class="flex min-w-0 items-start gap-3">
          <div class="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md bg-emerald-500/10 text-emerald-700 ring-1 ring-inset ring-emerald-500/15 dark:text-emerald-300">
            <Show
              when={isMemoryLoading()}
              fallback={<MessageSquareText size={15} stroke-width={1.8} />}
            >
              <Loader2 size={15} class="animate-spin" />
            </Show>
          </div>
          <div class="min-w-0 flex-1">
            <div class="line-clamp-2 text-sm font-medium leading-5 text-foreground">
              {title()}
            </div>
            <Show when={preview().detail}>
              {(detail) => (
                <div class="mt-1 line-clamp-2 text-xs leading-5 text-muted-foreground">
                  {detail()}
                </div>
              )}
            </Show>
            <div class="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground/85">
              <span>{source()}</span>
              <Show when={date()}>
                {(formattedDate) => (
                  <>
                    <span aria-hidden="true" class="text-border">
                      ·
                    </span>
                    <span class="inline-flex items-center gap-1">
                      <Clock3 size={11} aria-hidden="true" />
                      {formattedDate()}
                    </span>
                  </>
                )}
              </Show>
            </div>
          </div>
          <ArrowUpRight
            size={15}
            aria-hidden="true"
            class="mt-1 shrink-0 text-muted-foreground/60 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-foreground"
          />
        </div>
      </button>
    )
  }

  // URL type - show link + collapsible content
  const UrlCard = () => {
    const hasContent = props.result.content || props.result.description
    // Tool output (MCP servers, read_links echoes) picks this URL, so only an
    // absolute http(s) URL becomes a link; anything else stays plain text.
    const href = () => {
      try {
        const url = new URL(props.result.url ?? "")
        return url.protocol === "http:" || url.protocol === "https:"
          ? url.href
          : ""
      } catch {
        return ""
      }
    }

    return (
      <div
        class="p-2 bg-background/50 rounded border border-green-300/30"
        data-chat-inline-card
      >
        <div class="flex items-start justify-between gap-2 mb-1">
          <Show
            when={href()}
            fallback={
              <span class="text-xs text-foreground flex-1 break-all">
                {props.result.title || props.result.url}
              </span>
            }
          >
            <a
              href={href()}
              target="_blank"
              rel="noopener noreferrer"
              onClick={followDesktopExternalLink}
              onAuxClick={followDesktopExternalLink}
              class="text-xs text-blue-600 dark:text-blue-400 underline hover:decoration-2 flex items-center gap-1 flex-1 break-all"
            >
              {props.result.title || props.result.url}
              <ExternalLink size={10} class="flex-shrink-0" />
            </a>
          </Show>
          <Show when={hasContent}>
            <button
              onClick={() => setIsExpanded(!isExpanded())}
              class="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1 flex-shrink-0"
              aria-label={
                isExpanded() ? t(msg("Hide content")) : t(msg("View content"))
              }
              aria-expanded={isExpanded() ? "true" : "false"}
            >
              <FileText size={12} />
              {isExpanded() ? <T>Hide Content</T> : <T>View Content</T>}
            </button>
          </Show>
        </div>

        <Show when={props.result.error}>
          <div class="text-xs text-red-600 dark:text-red-400 mt-1">
            <T>
              Error: <Var>{props.result.error}</Var>
            </T>
          </div>
        </Show>

        <Show when={isExpanded() && hasContent}>
          <div class="mt-2 pt-2 border-t border-green-300/30">
            <div class="text-xs text-foreground/80 max-h-96 overflow-auto">
              <Show
                when={props.result.content}
                fallback={<p>{props.result.description}</p>}
              >
                <MarkdownRenderer>{props.result.content}</MarkdownRenderer>
              </Show>
            </div>
          </div>
        </Show>
      </div>
    )
  }

  return (
    <Show
      when={props.type === "memory" && props.result.id}
      fallback={
        <Show when={props.type === "url" && props.result.url}>
          <UrlCard />
        </Show>
      }
    >
      <MemoryCard />
    </Show>
  )
}
