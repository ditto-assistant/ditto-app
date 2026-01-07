import { Trash } from "lucide-solid"
import { toast } from "sonner-solid"
import { useMemoryNetwork } from "@/hooks/useMemoryNetwork"
import { useMemoryNodeViewer } from "@/hooks/useMemoryNodeViewer"
import ChatMessage from "../chat-message/ChatMessage"
import { Button } from "../ui/button"
import Modal from "./Modal"

export default function MemoryNodeModal() {
  const { nodeData, onDelete, hideMemoryNode } = useMemoryNodeViewer()
  const { showMemoryNetwork } = useMemoryNetwork()
  const isRootNode = nodeData?.depth === 0

  const handleDelete = () => {
    try {
      if (nodeData && typeof onDelete === "function") {
        onDelete(nodeData)
      }
      hideMemoryNode()
    } catch (error) {
      console.error("Error deleting node:", error)
      toast.error("Failed to delete memory")
    }
  }

  return (
    <Modal id="memoryNodeViewer" title={isRootNode ? "Your Prompt" : "Memory"}>
      <div className="flex flex-col h-full w-full overflow-hidden relative">
        {nodeData && (
          <>
            <div className="flex-1 overflow-y-auto overflow-x-hidden p-4 max-h-[calc(100%-60px)]">
              <div className="flex flex-col gap-6 pb-8 w-full">
                {/* User prompt message - use v2 input array or fallback to legacy prompt */}
                <ChatMessage
                  content={nodeData.prompt}
                  inputParts={nodeData.input}
                  timestamp={nodeData.timestamp}
                  isUser={true}
                  menuProps={{
                    id: nodeData.id,
                    onShowMemories: () => showMemoryNetwork(nodeData),
                  }}
                />

                {/* Response message - use v2 output array or fallback to legacy response */}
                <ChatMessage
                  content={nodeData.response}
                  outputParts={nodeData.output}
                  timestamp={nodeData.timestamp}
                  isUser={false}
                  menuProps={{
                    id: nodeData.id,
                    onShowMemories: () => showMemoryNetwork(nodeData),
                  }}
                />
              </div>
            </div>
            <div className="flex justify-end p-3 border-t min-h-[60px] bg-background/5 z-10">
              <Button
                variant="destructive"
                onClick={handleDelete}
                className="flex items-center gap-2"
              >
                <Trash className="h-4 w-4" /> Delete
              </Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  )
}
