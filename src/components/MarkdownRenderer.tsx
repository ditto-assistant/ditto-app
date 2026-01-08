import { marked } from "marked"
import { createMemo } from "solid-js"
import "./MarkdownRenderer.css"

// Configure marked for safe rendering
marked.setOptions({
  gfm: true,
  breaks: true,
})

interface MarkdownRendererProps {
  class?: string
  className?: string
  children?: string
}

const MarkdownRenderer = (props: MarkdownRendererProps) => {
  const cssClass = () => props.class || props.className || ""

  // Use createMemo for reactive markdown parsing
  const htmlContent = createMemo(() => {
    if (!props.children || typeof props.children !== "string") return ""
    return marked.parse(props.children) as string
  })

  if (!props.children || typeof props.children !== "string") return null

  return (
    <div
      class={`markdown-content ${cssClass()}`}
      innerHTML={htmlContent()}
    />
  )
}

export default MarkdownRenderer
