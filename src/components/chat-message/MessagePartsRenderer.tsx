import {
  Brain,
  ChevronDown,
  ChevronRight,
  FileText,
  Image as ImageIcon,
  Pause,
  Play,
  Volume2,
  Wrench,
} from "lucide-solid"
import { createEffect, createSignal, useRef } from "solid-js"
import { z } from "zod"
import { ContentV2, CreateImageResultSchema } from "@/api/getMemories"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { useImageViewerHandler } from "@/hooks/useImageViewerHandler"
import MarkdownRenderer from "../MarkdownRenderer"
import { MemoryResultCard } from "./MemoryResultCard"
import { SeedMemoriesDisplay } from "./SeedMemoriesDisplay"

interface MessagePartsRendererProps {
  parts: ContentV2[]
  keyPrefix: string
}

const MessagePartsRenderer: Component<MessagePartsRendererProps> = ({
  parts,
  keyPrefix,
}) => {
  const { handleImageClick } = useImageViewerHandler()
  const [collapsedStates, setCollapsedStates] = createSignal<
    Record<string, boolean>
  >({})

  const toggleCollapsed = (key: string) => {
    setCollapsedStates((prev) => ({
      ...prev,
      [key]: prev[key] === undefined ? false : !prev[key],
    }))
  }

  const AudioPlayer = ({
    url,
    filename,
  }: {
    url: string
    filename: string
  }) => {
    const [isPlaying, setIsPlaying] = createSignal(false)
    const [currentTime, setCurrentTime] = createSignal(0)
    const [duration, setDuration] = createSignal(0)
    const audioRef = useRef<HTMLAudioElement>(null)

    createEffect(() => {
      const audio = audioRef.current
      if (!audio) return

      const handleTimeUpdate = () => setCurrentTime(audio.currentTime)
      const handleLoadedMetadata = () => setDuration(audio.duration)
      const handleEnded = () => setIsPlaying(false)

      audio.addEventListener("timeupdate", handleTimeUpdate)
      audio.addEventListener("loadedmetadata", handleLoadedMetadata)
      audio.addEventListener("ended", handleEnded)

      return () => {
        audio.removeEventListener("timeupdate", handleTimeUpdate)
        audio.removeEventListener("loadedmetadata", handleLoadedMetadata)
        audio.removeEventListener("ended", handleEnded)
      }
    }, [])

    const handlePlayPause = () => {
      const audio = audioRef.current
      if (!audio) return

      if (isPlaying) {
        audio.pause()
      } else {
        audio.play()
      }
      setIsPlaying(!isPlaying)
    }

    const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
      const audio = audioRef.current
      if (!audio) return

      const newTime = (parseFloat(e.target.value) / 100) * duration
      audio.currentTime = newTime
      setCurrentTime(newTime)
    }

    const formatTime = (time: number) => {
      const minutes = Math.floor(time / 60)
      const seconds = Math.floor(time % 60)
      return `${minutes}:${seconds.toString().padStart(2, "0")}`
    }

    return (
      <div className="flex items-center gap-3 p-3 border border-border rounded-md bg-muted/20">
        <audio ref={audioRef} src={url} preload="metadata" />
        <Button
          variant="outline"
          size="sm"
          onClick={handlePlayPause}
          className="shrink-0"
        >
          {isPlaying ? <Pause size={16} /> : <Play size={16} />}
        </Button>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-1">
            <Volume2 size={14} className="text-muted-foreground" />
            <span className="text-sm font-medium truncate">{filename}</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground w-10 text-right">
              {formatTime(currentTime)}
            </span>
            <input
              type="range"
              min="0"
              max="100"
              value={duration ? (currentTime / duration) * 100 : 0}
              onChange={handleSeek}
              className="flex-1 h-1 bg-muted rounded-full appearance-none cursor-pointer slider"
            />
            <span className="text-xs text-muted-foreground w-10">
              {formatTime(duration)}
            </span>
          </div>
        </div>
      </div>
    )
  }

  const renderPart = (part: ContentV2, index: number) => {
    const key = `${keyPrefix}-${index}`

    switch (part.type) {
      case "text":
        return <MarkdownRenderer key={key}>{part.content}</MarkdownRenderer>
      case "image":
        return (
          <img
            key={key}
            src={part.content}
            alt={part.alt || `${keyPrefix} image`}
            className="rounded-md border border-border max-w-md max-h-64 w-auto h-auto object-contain cursor-pointer hover:opacity-90 transition-opacity"
            draggable={false}
            onClick={(e) => {
              e.stopPropagation()
              handleImageClick(part.content)
            }}
          />
        )
      case "tool_call":
        if (!part.toolCall) return null
        const { name, args } = part.toolCall
        const toolCallKey = `${key}-tool-call`
        // Auto-open when streaming (has rawArguments), auto-close when completed (only has args)
        const isStreaming = !!part.toolCall.rawArguments
        const isToolCallOpen =
          collapsedStates[toolCallKey] !== undefined
            ? collapsedStates[toolCallKey]
            : isStreaming
        return (
          <Collapsible
            key={key}
            open={isToolCallOpen}
            onOpenChange={() => toggleCollapsed(toolCallKey)}
          >
            <div className="bg-muted/50 rounded-md border border-border">
              <CollapsibleTrigger asChild>
                <div className="flex items-center gap-2 p-3 cursor-pointer hover:bg-muted/70 transition-colors">
                  <Wrench size={16} className="text-muted-foreground" />
                  <div className="flex-1 flex items-center gap-2">
                    <span className="text-sm font-medium text-muted-foreground">
                      Tool Call:
                    </span>
                    <span className="text-sm font-mono bg-background px-2 py-0.5 rounded border">
                      {name}
                    </span>
                  </div>
                  {isToolCallOpen ? (
                    <ChevronDown size={16} className="text-muted-foreground" />
                  ) : (
                    <ChevronRight size={16} className="text-muted-foreground" />
                  )}
                </div>
              </CollapsibleTrigger>
              <CollapsibleContent className="px-3 pb-3">
                <div className="text-xs text-muted-foreground">
                  <pre className="whitespace-pre-wrap wrap-break-word font-mono">
                    {part.toolCall.rawArguments ||
                      (typeof args === "string"
                        ? args
                        : JSON.stringify(args, null, 2))}
                  </pre>
                </div>
              </CollapsibleContent>
            </div>
          </Collapsible>
        )
      case "tool_result_image":
        // Tool result with image URL in Content field (e.g., create_image tool)
        if (!part.toolCallResponse || !part.content) return null
        const imageToolResultKey = `${key}-tool-result-image`
        const imageURL = part.content // Image URL is in Content field (already presigned by backend)

        // Parse metadata JSON from ToolCallResponse with Zod validation
        let metadata: z.infer<typeof CreateImageResultSchema> | null = null
        try {
          const parsed = JSON.parse(part.toolCallResponse.output)
          const result = CreateImageResultSchema.safeParse(parsed)
          if (result.success) {
            metadata = result.data
          } else {
            console.warn("Invalid create_image metadata format:", result.error)
          }
        } catch {
          // If parsing fails, use defaults
        }

        // Determine if image is completed (has final URL, not data URL)
        const isCompleted = imageURL && !imageURL.startsWith("data:")

        // Image blocks should default to open (expanded)
        const isImageOpen =
          collapsedStates[imageToolResultKey] !== undefined
            ? collapsedStates[imageToolResultKey]
            : true
        return (
          <Collapsible
            key={key}
            open={isImageOpen}
            onOpenChange={() => toggleCollapsed(imageToolResultKey)}
          >
            <div className="bg-green-50 dark:bg-green-950/20 rounded-md border border-green-200 dark:border-green-800">
              <CollapsibleTrigger asChild>
                <div className="flex items-center gap-2 p-3 cursor-pointer hover:bg-green-100 dark:hover:bg-green-950/30 transition-colors">
                  <ImageIcon
                    size={16}
                    className="text-green-600 dark:text-green-400"
                  />
                  <div className="flex-1 text-left">
                    <div className="text-sm font-medium text-green-700 dark:text-green-300">
                      {metadata?.title || "Image Generated"}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {isCompleted
                        ? "Image generation completed"
                        : "Generating image..."}
                    </div>
                  </div>
                  {isImageOpen ? (
                    <ChevronDown
                      size={16}
                      className="text-green-600 dark:text-green-400"
                    />
                  ) : (
                    <ChevronRight
                      size={16}
                      className="text-green-600 dark:text-green-400"
                    />
                  )}
                </div>
              </CollapsibleTrigger>
              <CollapsibleContent className="px-3 pb-3">
                <div className="space-y-2">
                  {imageURL ? (
                    <img
                      src={imageURL}
                      alt={metadata?.title || "Generated image"}
                      className="rounded-md border border-border max-w-md max-h-64 w-auto h-auto object-contain cursor-pointer hover:opacity-90 transition-opacity"
                      draggable={false}
                      onClick={(e) => {
                        e.stopPropagation()
                        handleImageClick(imageURL)
                      }}
                    />
                  ) : (
                    <div className="rounded-md border border-border max-w-full h-64 bg-muted animate-pulse flex items-center justify-center">
                      <span className="text-sm text-muted-foreground">
                        Generating image...
                      </span>
                    </div>
                  )}
                </div>
              </CollapsibleContent>
            </div>
          </Collapsible>
        )
      case "tool_result":
        if (!part.toolCallResponse) return null
        const { output } = part.toolCallResponse
        const toolResultKey = `${key}-tool-result`

        // Parse output
        let parsedOutput: any
        let isStringFallback = false
        try {
          parsedOutput = JSON.parse(output)
        } catch {
          parsedOutput = output
          isStringFallback = true
        }

        // Handle 2D query structure for search_web and search_memories: {queries: [{query, rationale, reasoning, results: [...]}]}
        if (parsedOutput.queries && Array.isArray(parsedOutput.queries)) {
          return (
            <div key={key} className="space-y-2">
              {parsedOutput.queries.map((queryData: any, qIdx: number) => {
                const queryKey = `${toolResultKey}-q${qIdx}`
                const isQueryOpen = collapsedStates[queryKey] ?? false
                const resultCount = queryData.results?.length || 0
                const resultType = queryData.results?.[0]?.id ? "memory" : "url"

                return (
                  <Collapsible
                    key={qIdx}
                    open={isQueryOpen}
                    onOpenChange={() => toggleCollapsed(queryKey)}
                  >
                    <div className="bg-green-50 dark:bg-green-950/20 rounded-md border border-green-200 dark:border-green-800">
                      <CollapsibleTrigger asChild>
                        <div className="flex items-center gap-2 p-3 cursor-pointer hover:bg-green-100 dark:hover:bg-green-950/30 transition-colors">
                          <FileText
                            size={16}
                            className="text-green-600 dark:text-green-400"
                          />
                          <div className="flex-1 text-left">
                            <div className="text-sm font-medium text-green-700 dark:text-green-300">
                              {queryData.query}
                            </div>
                            <div className="text-xs text-muted-foreground">
                              {resultCount}{" "}
                              {resultCount === 1 ? "result" : "results"}
                            </div>
                          </div>
                          {isQueryOpen ? (
                            <ChevronDown
                              size={16}
                              className="text-green-600 dark:text-green-400"
                            />
                          ) : (
                            <ChevronRight
                              size={16}
                              className="text-green-600 dark:text-green-400"
                            />
                          )}
                        </div>
                      </CollapsibleTrigger>
                      <CollapsibleContent className="px-3 pb-3">
                        <div className="text-xs text-muted-foreground mb-2 italic">
                          {queryData.rationale}
                        </div>
                        <div className="space-y-2">
                          {queryData.results?.map(
                            (result: any, rIdx: number) => (
                              <MemoryResultCard
                                key={rIdx}
                                result={result}
                                type={resultType}
                              />
                            )
                          )}
                        </div>
                      </CollapsibleContent>
                    </div>
                  </Collapsible>
                )
              })}
            </div>
          )
        }

        // Handle simple array structure for read_links: {reasoning, results: [{url, summary}]}
        if (parsedOutput.results && Array.isArray(parsedOutput.results)) {
          const isReadLinksOpen = collapsedStates[toolResultKey] ?? false
          const resultCount = parsedOutput.results.length

          return (
            <Collapsible
              key={key}
              open={isReadLinksOpen}
              onOpenChange={() => toggleCollapsed(toolResultKey)}
            >
              <div className="bg-green-50 dark:bg-green-950/20 rounded-md border border-green-200 dark:border-green-800">
                <CollapsibleTrigger asChild>
                  <div className="flex items-center gap-2 p-3 cursor-pointer hover:bg-green-100 dark:hover:bg-green-950/30 transition-colors">
                    <FileText
                      size={16}
                      className="text-green-600 dark:text-green-400"
                    />
                    <div className="flex-1 text-left">
                      <div className="text-sm font-medium text-green-700 dark:text-green-300">
                        Link Reading Results
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {resultCount} {resultCount === 1 ? "link" : "links"}
                      </div>
                    </div>
                    {isReadLinksOpen ? (
                      <ChevronDown
                        size={16}
                        className="text-green-600 dark:text-green-400"
                      />
                    ) : (
                      <ChevronRight
                        size={16}
                        className="text-green-600 dark:text-green-400"
                      />
                    )}
                  </div>
                </CollapsibleTrigger>
                <CollapsibleContent className="px-3 pb-3">
                  {parsedOutput.reasoning && (
                    <div className="text-xs text-muted-foreground mb-2 italic">
                      {parsedOutput.reasoning}
                    </div>
                  )}
                  <div className="space-y-2">
                    {parsedOutput.results.map((result: any, rIdx: number) => (
                      <MemoryResultCard key={rIdx} result={result} type="url" />
                    ))}
                  </div>
                </CollapsibleContent>
              </div>
            </Collapsible>
          )
        }

        // Fallback for old formats or plain text
        const isXML = isStringFallback && output.trim().startsWith("<")
        const toolName = isXML ? "Memory Search" : "Research"
        const isResultOpen = collapsedStates[toolResultKey] ?? false

        return (
          <Collapsible
            key={key}
            open={isResultOpen}
            onOpenChange={() => toggleCollapsed(toolResultKey)}
          >
            <div className="bg-green-50 dark:bg-green-950/20 rounded-md border border-green-200 dark:border-green-800">
              <CollapsibleTrigger asChild>
                <div className="flex items-center gap-2 p-3 cursor-pointer hover:bg-green-100 dark:hover:bg-green-950/30 transition-colors">
                  <FileText
                    size={16}
                    className="text-green-600 dark:text-green-400"
                  />
                  <div className="flex-1">
                    <span className="text-sm font-medium text-green-700 dark:text-green-300">
                      {toolName} Results
                    </span>
                  </div>
                  {isResultOpen ? (
                    <ChevronDown
                      size={16}
                      className="text-green-600 dark:text-green-400"
                    />
                  ) : (
                    <ChevronRight
                      size={16}
                      className="text-green-600 dark:text-green-400"
                    />
                  )}
                </div>
              </CollapsibleTrigger>
              <CollapsibleContent className="px-3 pb-3">
                <div className="text-sm text-green-800 dark:text-green-200">
                  {isStringFallback ? (
                    isXML ? (
                      <pre className="whitespace-pre-wrap wrap-break-word font-mono text-xs overflow-auto max-h-96">
                        {output}
                      </pre>
                    ) : (
                      <MarkdownRenderer>{output}</MarkdownRenderer>
                    )
                  ) : (
                    <pre className="whitespace-pre-wrap wrap-break-word font-mono text-xs overflow-auto max-h-96">
                      {JSON.stringify(parsedOutput, null, 2)}
                    </pre>
                  )}
                </div>
              </CollapsibleContent>
            </div>
          </Collapsible>
        )
      case "seed_memories":
        let seedMemoriesData: {
          memories: Array<{
            pairID: string
            parent?: string
            preview?: string
            timestamp?: string
          }>
        }
        try {
          seedMemoriesData = JSON.parse(part.content)
        } catch {
          return null
        }
        if (
          !seedMemoriesData?.memories ||
          seedMemoriesData.memories.length === 0
        ) {
          return null
        }
        return (
          <SeedMemoriesDisplay key={key} memories={seedMemoriesData.memories} />
        )
      case "reasoning":
        const reasoningKey = `${key}-reasoning`
        // Auto-open if streaming, auto-collapse if not streaming
        const isReasoningStreaming = part.isStreaming ?? false
        const isReasoningOpen =
          collapsedStates[reasoningKey] !== undefined
            ? collapsedStates[reasoningKey]
            : isReasoningStreaming
        return (
          <Collapsible
            key={key}
            open={isReasoningOpen}
            onOpenChange={() => toggleCollapsed(reasoningKey)}
          >
            <div className="bg-blue-50 dark:bg-blue-950/20 rounded-md border border-blue-200 dark:border-blue-800">
              <CollapsibleTrigger asChild>
                <div className="flex items-center gap-2 p-3 cursor-pointer hover:bg-blue-100 dark:hover:bg-blue-950/30 transition-colors">
                  <Brain
                    size={16}
                    className={`${isReasoningStreaming ? "animate-pulse" : ""} text-blue-600 dark:text-blue-400`}
                  />
                  <div className="flex-1">
                    <span className="text-sm font-medium text-blue-700 dark:text-blue-300">
                      {isReasoningStreaming ? "Thinking..." : "Thinking"}
                    </span>
                  </div>
                  {isReasoningOpen ? (
                    <ChevronDown
                      size={16}
                      className="text-blue-600 dark:text-blue-400"
                    />
                  ) : (
                    <ChevronRight
                      size={16}
                      className="text-blue-600 dark:text-blue-400"
                    />
                  )}
                </div>
              </CollapsibleTrigger>
              <CollapsibleContent className="px-3 pb-3">
                <div className="text-sm text-blue-800 dark:text-blue-200 leading-relaxed">
                  <MarkdownRenderer>{part.content}</MarkdownRenderer>
                </div>
              </CollapsibleContent>
            </div>
          </Collapsible>
        )
      case "application/pdf":
        return (
          <div
            key={key}
            className="flex items-center gap-3 p-3 border border-border rounded-md bg-muted/20 hover:bg-muted/30 transition-colors cursor-pointer"
            onClick={(e) => {
              console.log(
                "📄 [MessagePartsRenderer] PDF clicked:",
                part.content
              )
              e.preventDefault()
              e.stopPropagation()
              handleImageClick(part.content)
              return false
            }}
          >
            <FileText size={20} className="text-muted-foreground" />
            <div className="flex-1">
              <p className="text-sm font-medium">PDF Document</p>
              <p className="text-xs text-muted-foreground truncate">
                {part.originalFilename ||
                  part.content.split("/").pop()?.split("?")[0] ||
                  "document.pdf"}
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={(e) => {
                e.stopPropagation()
                handleImageClick(part.content)
              }}
              className="shrink-0"
            >
              View PDF
            </Button>
          </div>
        )
      case "audio/wav":
      case "audio/mp3":
        const filename =
          part.originalFilename ||
          part.content.split("/").pop()?.split("?")[0] ||
          `audio.${part.type.split("/")[1]}`
        return <AudioPlayer key={key} url={part.content} filename={filename} />
      default:
        return null
    }
  }

  return (
    <>
      <style>{`
        .slider::-webkit-slider-thumb {
          appearance: none;
          height: 12px;
          width: 12px;
          border-radius: 50%;
          background: hsl(var(--primary));
          cursor: pointer;
          border: 2px solid hsl(var(--background));
          box-shadow: 0 0 2px rgba(0, 0, 0, 0.1);
        }
        .slider::-moz-range-thumb {
          height: 12px;
          width: 12px;
          border-radius: 50%;
          background: hsl(var(--primary));
          cursor: pointer;
          border: 2px solid hsl(var(--background));
          box-shadow: 0 0 2px rgba(0, 0, 0, 0.1);
        }
        .slider::-webkit-slider-track {
          background: hsl(var(--muted));
          height: 4px;
          border-radius: 2px;
        }
        .slider::-moz-range-track {
          background: hsl(var(--muted));
          height: 4px;
          border-radius: 2px;
        }
      `}</style>
      <div className="mb-2 space-y-2">
        {parts.map((p, i) => renderPart(p, i))}
      </div>
    </>
  )
}

export default MessagePartsRenderer
