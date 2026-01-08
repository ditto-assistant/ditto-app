import "./MarkdownRenderer.css"

interface MarkdownRendererProps {
  class?: string
  className?: string
  children?: string
}

// Simple text renderer - bypasses solid-markdown due to compatibility issues
const MarkdownRenderer = (props: MarkdownRendererProps) => {
  const cssClass = props.class || props.className || ""

  if (!props.children || typeof props.children !== "string") return null

  // Simple paragraph processing - split by double newlines for basic formatting
  const paragraphs = props.children.split(/\n\n+/).filter(p => p.trim())

  return (
    <div class={`markdown-content ${cssClass}`}>
      {paragraphs.map((paragraph, index) => (
        <p style={{ "margin-bottom": index < paragraphs.length - 1 ? "1em" : "0" }}>
          {paragraph.split('\n').map((line, i, arr) => (
            <>
              {line}
              {i < arr.length - 1 && <br />}
            </>
          ))}
        </p>
      ))}
    </div>
  )
}

export default MarkdownRenderer
