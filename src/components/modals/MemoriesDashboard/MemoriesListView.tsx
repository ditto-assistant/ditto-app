import { Component, For, Show } from "solid-js"
import { ContentV2, Memory } from "@/api/getMemories"
import ChatMessage from "@/components/chat-message/ChatMessage"
import { Pair } from "@/types/common"

interface MemoriesListViewProps {
  memories: (Pair & { level?: number })[] // Updated to include the level property
  onShowMemories: (memory: Memory) => void
}

function pairToMemory(pair: Pair): Memory {
  // Convert legacy Pair prompt/response to Memory input/output arrays
  const input: ContentV2[] = pair.prompt
    ? [{ type: "text", content: pair.prompt }]
    : []
  const output: ContentV2[] = pair.response
    ? [{ type: "text", content: pair.response }]
    : []

  return {
    id: pair.id,
    score: pair.score ?? 0,
    vector_distance: pair.vector_distance ?? 0,
    similarity: pair.similarity ?? 0,
    depth: pair.depth ?? 0,
    timestamp: pair.timestamp ?? new Date(),
    input,
    output,
  }
}

const MemoriesListView: Component<MemoriesListViewProps> = (props) => {
  return (
    <div class="flex flex-col gap-6 flex-1 overflow-y-auto max-w-full px-4">
      <For each={props.memories}>
        {(memory, idx) => {
          // Format metadata to include in the message
          // Debug check for vector_distance ranges
          console.log(
            `Memory ${idx()} vector_distance: ${memory.vector_distance}, similarity: ${memory.similarity}, score: ${memory.score}`
          )

          // Calculate match percentage - handle both regular memories and KG pairs
          let matchPercentage: string
          let showMatchPercentage = true

          // For KG results, prioritize 'similarity' field
          // For regular memory search, use 'score' or 'vector_distance' field
          if (memory.similarity !== undefined) {
            // For KG pairs, similarity is the similarity score (higher is better)
            matchPercentage = (memory.similarity * 100).toFixed(1)
            // Don't show match percentage for recent pairs (similarity = 1.0 exactly indicates no search performed)
            showMatchPercentage = memory.similarity !== 1.0
          } else if (memory.score !== undefined && memory.score > 0) {
            // Regular memory search - score contains actual similarity values, always show
            matchPercentage = (memory.score * 100).toFixed(1)
            showMatchPercentage = true
          } else if (memory.vector_distance !== undefined) {
            // For regular memories, vector_distance contains the actual similarity score
            matchPercentage = (memory.vector_distance * 100).toFixed(1)
          } else {
            matchPercentage = "0.0"
            showMatchPercentage = false
          }

          const levelInfo = memory.level ? `Level: ${memory.level}` : ""
          const metadataFooter = showMatchPercentage
            ? `\n\n---\n*${matchPercentage}% Match${levelInfo ? " • " + levelInfo : ""}*`
            : levelInfo
              ? `\n\n---\n*${levelInfo}*`
              : ""
          const timestamp = memory.timestamp ?? new Date()

          return (
            <div
              class={`flex flex-col gap-1 p-4 rounded-xl bg-muted/50 border border-border
                transition-transform hover:-translate-y-0.5 hover:shadow-lg ${
                  memory.level && memory.level > 1
                    ? `ml-${Math.min((memory.level - 1) * 4, 16)}`
                    : ""
                } ${
                  memory.level === 1
                    ? "border-primary/50 bg-primary/5"
                    : memory.level === 2
                      ? "border-secondary/50 bg-secondary/5"
                      : "border-muted"
                }`}
            >
              <Show when={memory.level && memory.level > 1}>
                <div class="flex items-center gap-1 mb-1 text-xs text-muted-foreground">
                  <span class="inline-block w-3 h-3 rounded-full bg-muted"></span>
                  <span>Level {memory.level} connection</span>
                </div>
              </Show>
              {/* User/prompt message */}
              <ChatMessage
                content={memory.prompt ?? ""}
                timestamp={timestamp}
                isUser={true}
                menuProps={{
                  id: memory.id,
                  onShowMemories: () =>
                    props.onShowMemories(pairToMemory(memory)),
                }}
              />

              {/* Assistant/response message with metadata */}
              <ChatMessage
                content={memory.response + metadataFooter}
                timestamp={timestamp}
                isUser={false}
                menuProps={{
                  id: memory.id,
                  onShowMemories: () =>
                    props.onShowMemories(pairToMemory(memory)),
                }}
              />
            </div>
          )
        }}
      </For>
    </div>
  )
}

export default MemoriesListView
