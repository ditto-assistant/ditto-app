import { Trash } from "lucide-solid"
import { createMemo, onSettled, Show, useContext } from "solid-js"
import { toast } from "@/lib/toast"
import {
  createMemoryNodeViewer,
  getMemoryLinkStore,
  setNodeData as setStoreNodeData,
} from "@/hooks/useMemoryNodeViewer"
import { useMemoryChat } from "@/hooks/useMemoryChat"
import { ModalId, useModal } from "@/hooks/useModal"
import { msg, T, useT } from "@/i18n"
import { onMemoryUpdated } from "@/lib/memoryEvents"
import { getMemoryText } from "@/lib/memory-utils"
import {
  connectorMemoryDisplay,
  memorySourceDisplay,
} from "@/lib/memory-display"
import { requestChatMessage } from "../workflows/workflowQuestionNavigation"
import ChatMessage from "../chat-message/ChatMessage"
import {
  ThinkingAgentNameContext,
  useThinkingAgentName,
} from "../chat-message/thinkingAgentContext"
import { TypingPixelLookContext } from "../pixel3d/PixelTyping"
import { Button } from "../ui/button"
import Modal from "./Modal"

export default function MemoryNodeModal() {
  const t = useT()
  // Use optional mode since modal is rendered outside MemoryNodeViewerProvider
  const viewer = createMemoryNodeViewer({ optional: true })
  const { createCloseHandler } = useModal()
  const closeModal = createCloseHandler(ModalId.memoryNodeViewer)
  const store = getMemoryLinkStore()

  // Use context nodeData if available, otherwise fall back to store nodeData
  // Store is used for memory links from MarkdownRenderer
  const nodeData = createMemo(() => viewer.nodeData() || store.nodeData)
  const chat = useMemoryChat(nodeData)
  const connector = createMemo(() => {
    const memory = nodeData()
    return memory ? connectorMemoryDisplay(memory) : null
  })
  const origin = createMemo(() => memorySourceDisplay(nodeData() ?? {}))
  const sourceLabel = () => {
    const label = connector()?.provider ?? origin().source
    return label === "Imported memory" ? t(msg("Imported memory")) : label
  }
  const sourceContext = () => connector()?.conversation || origin().context

  // Clears both the context and the store.
  const closeMemory = () => {
    viewer.hideMemoryNode()
    setStoreNodeData(null)
    closeModal()
  }

  // The message menus in this window delete the memory themselves, and it can
  // also be deleted from the chat behind it: don't keep showing it.
  onSettled(() =>
    onMemoryUpdated(({ detail }) => {
      if (detail.action !== "deleted" || !detail.memoryId) return
      if (detail.memoryId === nodeData()?.id) closeMemory()
    })
  )

  const openChat = () => {
    const from = chat()
    const pairId = nodeData()?.id
    if (!from || !pairId) return
    if (requestChatMessage(from, pairId)) closeMemory()
  }

  const handleDelete = () => {
    try {
      const data = nodeData()
      const deleteCallback = viewer.onDelete()
      if (data && typeof deleteCallback === "function") {
        deleteCallback(data)
      }
      closeMemory()
    } catch (error) {
      console.error("Error deleting node:", error)
      toast.error(t(msg("Failed to delete memory")))
    }
  }

  // The reply carries the name and picture of the agent whose chat it is from.
  const defaultName = useThinkingAgentName()
  const replyName = () => chat()?.name ?? defaultName()
  const defaultLook = useContext(TypingPixelLookContext)
  const replyLook = (agentId?: string) => chat()?.look ?? defaultLook(agentId)

  return (
    <Modal
      id={ModalId.memoryNodeViewer}
      // Not "Your prompt": the reply is in the window too.
      title={t(msg("Memory"))}
    >
      <div class="flex flex-col h-full w-full overflow-hidden relative">
        <Show
          when={nodeData()}
          fallback={
            <div class="flex flex-col items-center justify-center h-full gap-2 text-muted-foreground p-8 text-center">
              <p class="text-sm">
                <T>This memory could not be loaded.</T>
              </p>
              <p class="text-xs opacity-70">
                <T>It may have been deleted or is unavailable.</T>
              </p>
            </div>
          }
        >
          {(data) => (
            <>
              <div class="flex-1 min-h-0 overflow-y-auto overflow-x-hidden p-4">
                <div class="flex flex-col gap-6 pb-8 w-full">
                  <Show when={chat()}>
                    {(from) => (
                      <div class="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/50 py-1.5 pl-2.5 pr-1.5 text-xs text-muted-foreground">
                        <span class="min-w-0 wrap-anywhere">
                          {t(msg("From {{name}}"), { name: from().name })}
                        </span>
                        <Button
                          variant="outline"
                          size="sm"
                          class="text-xs pointer-coarse:min-h-11"
                          onClick={openChat}
                        >
                          <T>Open chat</T>
                        </Button>
                      </div>
                    )}
                  </Show>
                  <Show when={sourceLabel() || sourceContext()}>
                    <div class="flex flex-wrap items-center gap-x-1.5 gap-y-1 rounded-md bg-muted/50 px-2.5 py-1.5 text-xs text-muted-foreground">
                      <span class="font-medium text-foreground/70">
                        <T>Source</T>
                      </span>
                      <Show when={sourceLabel()}>
                        <span class="break-all">{sourceLabel()}</span>
                      </Show>
                      <Show when={sourceContext()}>
                        <Show when={sourceLabel()}>
                          <span class="opacity-50">·</span>
                        </Show>
                        <span class="break-all">{sourceContext()}</span>
                      </Show>
                      <Show when={connector()?.timestamp}>
                        <span class="opacity-50">·</span>
                        <span>{connector()?.timestamp}</span>
                      </Show>
                    </div>
                  </Show>
                  <Show
                    when={connector()}
                    fallback={(() => {
                      const { prompt, response } = getMemoryText(data())
                      return (
                        <ThinkingAgentNameContext value={replyName}>
                          <TypingPixelLookContext value={replyLook}>
                            {/* User prompt message - use v2 input array */}
                            <ChatMessage
                              isMemoryView
                              kgID={data().kgID}
                              content={prompt}
                              inputParts={data().input}
                              timestamp={data().timestamp}
                              source={data().source}
                              sourceContext={data().sourceContext}
                              isUser={true}
                              menuProps={{
                                id: data().id,
                              }}
                            />

                            {/* Response message - use v2 output array */}
                            <ChatMessage
                              isMemoryView
                              kgID={data().kgID}
                              content={response}
                              outputParts={data().output}
                              timestamp={data().timestamp}
                              source={data().source}
                              sourceContext={data().sourceContext}
                              isUser={false}
                              isLatestReply
                              menuProps={{
                                id: data().id,
                              }}
                            />
                          </TypingPixelLookContext>
                        </ThinkingAgentNameContext>
                      )
                    })()}
                  >
                    {(imported) => (
                      <ChatMessage
                        isMemoryView
                        kgID={data().kgID}
                        outputParts={[
                          ...(data().input ?? []),
                          ...(data().output ?? []),
                        ]}
                        connectorMessages={imported().messages}
                        connectorAttachments={imported().attachments}
                        source={data().source}
                        sourceContext={imported().conversation}
                        timestamp={data().timestamp}
                        isUser={false}
                        hideActions={{ feedback: true }}
                        menuProps={{ id: data().id }}
                      />
                    )}
                  </Show>
                </div>
              </div>
              <Show when={viewer.onDelete()}>
                <div class="flex justify-end p-3 border-t min-h-[60px] bg-background/5 z-10">
                  <Button
                    variant="destructive"
                    onClick={handleDelete}
                    class="flex items-center gap-2"
                  >
                    <Trash size={16} /> <T>Delete</T>
                  </Button>
                </div>
              </Show>
            </>
          )}
        </Show>
      </div>
    </Modal>
  )
}
