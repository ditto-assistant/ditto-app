import { Trash } from "lucide-solid"
import { Show } from "solid-js"
import { toast } from "sonner-solid"
import { useMemoryNetwork } from "@/hooks/useMemoryNetwork"
import { useMemoryNodeViewer } from "@/hooks/useMemoryNodeViewer"
import ChatMessage from "../chat-message/ChatMessage"
import { Button } from "../ui/button"
import Modal from "./Modal"

export default function MemoryNodeModal() {
  const { nodeData, onDelete, hideMemoryNode } = useMemoryNodeViewer()
  const { showMemoryNetwork } = useMemoryNetwork()
  const isRootNode = () => nodeData()?.depth === 0

  const handleDelete = () => {
    try {
      const data = nodeData()
      const deleteCallback = onDelete()
      if (data && typeof deleteCallback === "function") {
        deleteCallback(data)
      }
      hideMemoryNode()
    } catch (error) {
      console.error("Error deleting node:", error)
      toast.error("Failed to delete memory")
    }
  }

  return (
    <Modal
      id="memoryNodeViewer"
      title={isRootNode() ? "Your Prompt" : "Memory"}
    >
      <div class="flex flex-col h-full w-full overflow-hidden relative">
        <Show when={nodeData()}>
          {(data) => (
            <>
              <div class="flex-1 overflow-y-auto overflow-x-hidden p-4 max-h-[calc(100%-60px)]">
                <div class="flex flex-col gap-6 pb-8 w-full">
                  {/* User prompt message - use v2 input array or fallback to legacy prompt */}
                  <ChatMessage
                    content={data().prompt}
                    inputParts={data().input}
                    timestamp={data().timestamp}
                    isUser={true}
                    menuProps={{
                      id: data().id,
                      onShowMemories: () => showMemoryNetwork(data()),
                    }}
                  />

                  {/* Response message - use v2 output array or fallback to legacy response */}
                  <ChatMessage
                    content={data().response}
                    outputParts={data().output}
                    timestamp={data().timestamp}
                    isUser={false}
                    menuProps={{
                      id: data().id,
                      onShowMemories: () => showMemoryNetwork(data()),
                    }}
                  />
                </div>
              </div>
              <div class="flex justify-end p-3 border-t min-h-[60px] bg-background/5 z-10">
                <Button
                  variant="destructive"
                  onClick={handleDelete}
                  class="flex items-center gap-2"
                >
                  <Trash size={16} /> Delete
                </Button>
              </div>
            </>
          )}
        </Show>
      </div>
    </Modal>
  )
}
