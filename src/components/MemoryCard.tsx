import { ChevronDown, MessageCircle, X } from "lucide-solid"
import { Component, createSignal, For, Show } from "solid-js"
import { Memory } from "@/api/getMemories"
import { ComprehensivePairDetails, PairSubject } from "@/api/kg"
import { track } from "@/lib/analytics"
import { getMemoryText } from "@/lib/memory-utils"

interface MemoryCardProps {
  memory: Memory
  details?: ComprehensivePairDetails
  memoryType: { icon: string; type: string }
  rankDisplay?: string
  showRank?: boolean
  showCloseButton?: boolean
  onClose?: () => void
  onShowChatMessage: (memory: Memory) => void
  class?: string
  variant?: "modal" | "card"
}

const MemoryCard: Component<MemoryCardProps> = (props) => {
  const [subjectsCollapsed, setSubjectsCollapsed] = createSignal(true)

  // Extract text from memory input/output arrays
  const memoryText = () => getMemoryText(props.memory)

  // Clean prompt text by replacing markdown image syntax with emoji
  const cleanPrompt = () =>
    memoryText().prompt.replace(/!\[[^\]]*\]\([^)]+\)/g, "🖼️") || ""
  const cleanResponse = () =>
    memoryText().response.replace(/!\[[^\]]*\]\([^)]+\)/g, "🖼️") || ""

  // Truncate content for overview
  const truncatedPrompt = () => {
    const prompt = cleanPrompt()
    return prompt.length > 100 ? prompt.substring(0, 100) + "..." : prompt
  }
  const truncatedResponse = () => {
    const response = cleanResponse()
    return response.length > 100 ? response.substring(0, 100) + "..." : response
  }

  const variant = () => props.variant ?? "modal"
  const showRank = () => props.showRank ?? false
  const showCloseButton = () => props.showCloseButton ?? false

  return (
    <div
      class={`${variant() === "card" ? "memory-card-view" : "memory-preview-card"} ${props.class ?? ""}`}
    >
      <div class="memory-preview-header">
        <div class="flex items-center gap-3">
          <div class="memory-preview-icon">{props.memoryType.icon}</div>
          <div class="memory-preview-title">
            {props.memoryType.type.toUpperCase()}
          </div>
          <Show when={showRank() && props.rankDisplay}>
            <div class="px-3 py-1 bg-primary text-primary-foreground text-sm font-medium rounded-full">
              {props.rankDisplay}
            </div>
          </Show>
        </div>
        <div class="flex items-center gap-2 ml-auto">
          <button
            onClick={() => {
              track("memory_detail", { action: "view" })
              props.onShowChatMessage(props.memory)
            }}
            class="p-2 hover:bg-primary/10 rounded-lg transition-colors"
            title="Show Full Thread"
            aria-label="Show full thread"
          >
            <MessageCircle size={16} class="text-primary" />
          </button>
          <Show when={showCloseButton() && props.onClose}>
            <button
              onClick={props.onClose}
              class="p-2 hover:bg-primary/10 rounded-lg transition-colors"
              title="Close"
              aria-label="Close memory card"
            >
              <X size={16} class="text-primary/60" />
            </button>
          </Show>
        </div>
      </div>

      <div class="memory-preview-content">
        <div class="space-y-4">
          {/* Overview Section */}
          <div class="overview-section">
            <div class="text-sm font-medium text-foreground/80 mb-3">
              Overview
            </div>
            <div class="space-y-3">
              <Show when={memoryText().prompt}>
                <div class="overview-item">
                  <div class="text-xs text-muted-foreground mb-1">
                    User Prompt:
                  </div>
                  <div class="text-sm text-foreground bg-primary/5 p-3 rounded-lg border border-primary/10">
                    {truncatedPrompt()}
                  </div>
                </div>
              </Show>
              <Show when={memoryText().response}>
                <div class="overview-item">
                  <div class="text-xs text-muted-foreground mb-1">
                    AI Response:
                  </div>
                  <div class="text-sm text-foreground bg-primary/5 p-3 rounded-lg border border-primary/10">
                    {truncatedResponse()}
                  </div>
                </div>
              </Show>
            </div>
          </div>

          {/* Show Full Thread Button */}
          <div class="show-full-thread-section">
            <button
              onClick={() => {
                track("memory_detail", { action: "view" })
                props.onShowChatMessage(props.memory)
              }}
              class="w-full py-3 px-4 bg-primary/10 hover:bg-primary/20 border border-primary/30 rounded-lg transition-all duration-200 flex items-center justify-center gap-2 text-primary"
            >
              <MessageCircle size={16} />
              <span class="font-medium">Show Full Thread</span>
            </button>
            <div class="text-xs text-muted-foreground text-center mt-2">
              View the complete conversation
            </div>
          </div>
        </div>
      </div>

      {/* Related Subjects */}
      <Show when={props.details && props.details.subjects.length > 0}>
        <div class="subjects-section flex-shrink-0 mt-4">
          <button
            onClick={() => {
              track("memory_detail", {
                action: "navigate",
                context: "subjects",
              })
              setSubjectsCollapsed(!subjectsCollapsed())
            }}
            class="subjects-toggle flex items-center justify-between w-full text-sm font-medium text-foreground/80 mb-2 hover:text-foreground transition-colors"
            aria-label="Toggle related subjects"
            aria-expanded={!subjectsCollapsed()}
          >
            <span>Related Subjects ({props.details!.subjects.length})</span>
            <ChevronDown
              size={16}
              class={`transition-transform ${subjectsCollapsed() ? "rotate-180" : ""}`}
            />
          </button>
          <div
            class={`subjects-content ${subjectsCollapsed() ? "collapsed" : ""}`}
          >
            <div class="memory-preview-subjects">
              <For each={props.details!.subjects}>
                {(subj: PairSubject) => (
                  <div
                    class={`memory-preview-subject ${subj.isKeySubject ? "key-subject" : ""}`}
                  >
                    {subj.subjectText} ({subj.pairCount})
                  </div>
                )}
              </For>
            </div>
          </div>
        </div>
      </Show>
    </div>
  )
}

export default MemoryCard
