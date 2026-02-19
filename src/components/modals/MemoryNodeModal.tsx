import { Trash } from "lucide-solid"
import { createMemo, Show } from "solid-js"
import { toast } from "sonner-solid"
import { useMemoryNetwork } from "@/hooks/useMemoryNetwork"
import {
  createMemoryNodeViewer,
  getLinkNodeData,
  setNodeData as setStoreNodeData,
} from "@/hooks/useMemoryNodeViewer"
import { ModalId, useModal } from "@/hooks/useModal"
import { getMemoryText } from "@/lib/memory-utils"
import ChatMessage from "../chat-message/ChatMessage"
import { Button } from "../ui/button"
import Modal from "./Modal"

export default function MemoryNodeModal() {
  // Use optional mode since modal is rendered outside MemoryNodeViewerProvider
  const viewer = createMemoryNodeViewer({ optional: true })
  // Use optional mode since modal renders inside ModalProvider (portal),
  // which may be outside MemoryNetworkProvider in some render paths.
  // Without optional: true, useMemoryNetwork() throws if context is undefined,
  // which the ErrorBoundary catches and shows "Failed to Load Modal".
  const { showMemoryNetwork } = useMemoryNetwork({ optional: true })
  const { createCloseHandler } = useModal()
  const closeModal = createCloseHandler(ModalId.memoryNodeViewer)

  // Use context nodeData (from showMemoryNode) or the link signal (from memory link clicks).
  // getLinkNodeData is a module-level signal set by MemoryLinkHandler — reliable reactive
  // tracking in createMemo (matches original working pattern from 6d0bb43).
  const nodeData = createMemo(() => viewer.nodeData() || getLinkNodeData())
  const isRootNode = () => nodeData()?.depth === 0

  const handleDelete = () => {
    try {
      const data = nodeData()
      const deleteCallback = viewer.onDelete()
      if (data && typeof deleteCallback === "function") {
        deleteCallback(data)
      }
      // Clear both context and store
      viewer.hideMemoryNode()
      setStoreNodeData(null)
      closeModal()
    } catch (error) {
      console.error("Error deleting node:", error)
      toast.error("Failed to delete memory")
    }
  }

  return (
    <Modal
      id={ModalId.memoryNodeViewer}
      title={isRootNode() ? "Your Prompt" : "Memory"}
    >
      <div class="flex flex-col h-full w-full overflow-hidden relative">
        <Show
          when={nodeData()}
          fallback={
            <div class="flex flex-col items-center justify-center h-full gap-2 text-muted-foreground p-8 text-center">
              <p class="text-sm">This memory could not be loaded.</p>
              <p class="text-xs opacity-70">
                It may have been deleted or is unavailable.
              </p>
            </div>
          }
        >
          {(data) => (
            <>
              <div class="flex-1 overflow-y-auto overflow-x-hidden p-4 max-h-[calc(100%-60px)]">
                <div class="flex flex-col gap-6 pb-8 w-full">
                  {(() => {
                    const { prompt, response } = getMemoryText(data())
                    return (
                      <>
                        {/* User prompt message - use v2 input array */}
                        <ChatMessage
                          content={prompt}
                          inputParts={data().input}
                          timestamp={data().timestamp}
                          isUser={true}
                          menuProps={{
                            id: data().id,
                            onShowMemories: () => showMemoryNetwork(data()),
                          }}
                        />

                        {/* Response message - use v2 output array */}
                        <ChatMessage
                          content={response}
                          outputParts={data().output}
                          timestamp={data().timestamp}
                          isUser={false}
                          menuProps={{
                            id: data().id,
                            onShowMemories: () => showMemoryNetwork(data()),
                          }}
                        />
                      </>
                    )
                  })()}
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
