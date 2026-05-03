import {
  Brain,
  ChevronDown,
  Hash,
  List,
  MessageSquare,
  Network,
  Plug2,
} from "lucide-solid"
import { Component, createMemo, createSignal, For, Show } from "solid-js"
import { ComprehensivePairDetails } from "@/api/kg"
import { ExternalMemory, Memory } from "@/api/memories"
import { Button } from "@/components/ui/button"
import { useMemoryCount } from "@/hooks/useMemoryCount"
import { ModalId, useModal } from "@/hooks/useModal"
import { Subject } from "@/types/common"
import ExternalMemoryListItem from "./ExternalMemoryListItem"
import MemoryListItem from "./MemoryListItem"
import SubjectChip from "./SubjectChip"

interface MemoryDashboardHomeProps {
  subjects: Subject[]
  memories: Memory[]
  externalMemories: ExternalMemory[]
  pairDetails: Record<string, ComprehensivePairDetails>
  onSubjectClick: (subject: Subject) => void
  onMemoryClick: (memory: Memory) => void
  onGraphClick?: (memory: Memory) => void
  onSubjectTextClick?: (subjectText: string) => void
  /** Opens the top subjects graph (only shown on narrow screens) */
  onViewGraph?: () => void
  /** Opens the subjects browser/management view */
  onViewSubjects?: () => void
  /** Opens the external memories browse view */
  onViewExternalMemories?: () => void
}

/**
 * The default at-a-glance dashboard view.
 * Shows stats, top subjects as chips, and recent memories as a vertical scroll list.
 */
const INITIAL_DISPLAY_COUNT = 10
const LOAD_MORE_COUNT = 10

const MemoryDashboardHome: Component<MemoryDashboardHomeProps> = (props) => {
  const { count: totalMemoryCount } = useMemoryCount()
  const { createCloseHandler } = useModal()
  const closeMemoriesModal = createCloseHandler(ModalId.memories)
  const [displayCount, setDisplayCount] = createSignal(INITIAL_DISPLAY_COUNT)

  const formatCount = (count: number): string => {
    if (count >= 1000000) return `${(count / 1000000).toFixed(1)}M`
    if (count >= 1000) return `${(count / 1000).toFixed(1)}K`
    return count.toString()
  }

  const sortedMemories = createMemo(() => {
    const sorted = [...props.memories]
    sorted.sort(
      (a, b) =>
        new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
    )
    return sorted
  })

  return (
    <div class="flex flex-col h-full overflow-hidden">
      {/* Stats Bar */}
      <div class="px-4 py-3 bg-muted/30 border-b border-border flex-shrink-0">
        <div class="flex items-center justify-between text-sm text-muted-foreground">
          <div class="flex items-center gap-4">
            <span class="inline-flex items-center gap-1.5 font-bold">
              <Hash class="h-3.5 w-3.5 text-[var(--construction-purple)]" />
              <span class="text-[var(--construction-purple-text)]">
                {formatCount(totalMemoryCount)}
              </span>{" "}
              memories
            </span>
          </div>
          <div class="flex items-center gap-1">
            <Show when={props.onViewSubjects}>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => props.onViewSubjects?.()}
                class="h-6 px-2 text-[10px] gap-1 text-muted-foreground hover:text-foreground"
                aria-label="Browse all subjects"
              >
                <List class="h-3 w-3" />
                Subjects
              </Button>
            </Show>
            <Show when={props.onViewExternalMemories}>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => props.onViewExternalMemories?.()}
                class="h-6 px-2 text-[10px] gap-1 text-[var(--construction-blue-text)] hover:text-[var(--construction-blue-text)] font-bold"
                aria-label="Browse external memories"
              >
                <Plug2 class="h-3 w-3" />
                External
              </Button>
            </Show>
            <Show when={props.onViewGraph}>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => props.onViewGraph?.()}
                class="h-6 px-2 text-[10px] gap-1 text-muted-foreground hover:text-foreground"
                aria-label="View memory network graph"
              >
                <Network class="h-3 w-3" />
                Graph
              </Button>
            </Show>
          </div>
        </div>
      </div>

      {/* Scrollable content */}
      <div class="flex-1 overflow-y-auto">
        {/* Top Subjects */}
        <Show when={props.subjects.length > 0}>
          <div class="px-4 pt-4 pb-2">
            <h3 class="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">
              Top Subjects
            </h3>
            <div class="flex flex-wrap gap-1.5">
              <For each={props.subjects}>
                {(subject) => (
                  <SubjectChip
                    name={subject.subjectText}
                    count={subject.pairCount}
                    onClick={() => props.onSubjectClick(subject)}
                  />
                )}
              </For>
            </div>
          </div>
        </Show>

        {/* Memories */}
        <div class="px-4 pt-3 pb-4">
          <h3 class="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">
            Recent Memories
          </h3>
          <Show
            when={
              sortedMemories().length > 0 || props.externalMemories.length > 0
            }
            fallback={
              <div class="flex flex-col items-center justify-center py-10 text-center gap-3">
                <div class="flex items-center justify-center h-14 w-14 rounded-xl bg-[var(--construction-blue)] text-primary-foreground shadow-sm">
                  <Brain class="h-7 w-7" />
                </div>
                <div>
                  <p class="text-sm font-medium text-foreground">
                    You haven't created any memories yet
                  </p>
                  <p class="text-xs text-muted-foreground mt-1 max-w-xs mx-auto">
                    Memories help Ditto remember important things about you and
                    get smarter over time.
                  </p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  class="mt-1 gap-2"
                  onClick={closeMemoriesModal}
                >
                  <MessageSquare class="h-3.5 w-3.5" />
                  Start a conversation
                </Button>
              </div>
            }
          >
            <div class="space-y-2">
              <For each={sortedMemories().slice(0, displayCount())}>
                {(memory) => (
                  <MemoryListItem
                    memory={memory}
                    details={props.pairDetails[memory.id]}
                    onClick={props.onMemoryClick}
                    onGraphClick={props.onGraphClick}
                    onSubjectClick={props.onSubjectTextClick}
                  />
                )}
              </For>
              <For each={props.externalMemories}>
                {(em) => <ExternalMemoryListItem externalMemory={em} />}
              </For>
              <Show when={sortedMemories().length > displayCount()}>
                <Button
                  variant="ghost"
                  size="sm"
                  class="w-full bg-card shadow-paper border-none ring-1 ring-border rounded-xl font-bold text-[var(--construction-blue-text)]"
                  onClick={() => setDisplayCount((c) => c + LOAD_MORE_COUNT)}
                >
                  <ChevronDown class="h-3.5 w-3.5 mr-1.5" />
                  Show more ({sortedMemories().length - displayCount()}{" "}
                  remaining)
                </Button>
              </Show>
            </div>
          </Show>
        </div>
      </div>
    </div>
  )
}

export default MemoryDashboardHome
