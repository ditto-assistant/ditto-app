import { Check, Copy } from "lucide-solid"
import { marked } from "marked"
import { createMemo, createSignal, onCleanup, onMount, Show } from "solid-js"
import { toast } from "sonner-solid"
import "./MarkdownRenderer.css"

// Helper function to escape HTML in code content to prevent XSS
const escapeHtml = (text: string) =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;")

// Configure marked with custom renderer using marked.use() (v5+ API)
marked.use({
  gfm: true,
  breaks: true,
  renderer: {
    code({ text, lang }: { text: string; lang?: string }) {
      const language = lang || "text"
      const escapedCode = escapeHtml(text)

      return `<div class="code-block-wrapper">
        <div class="copy-button-container">
          <button class="copy-button" data-code="${escapedCode.replace(/"/g, "&quot;")}" title="Copy code">
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>
          </button>
        </div>
        <div class="code-container">
          <pre><code class="language-${language}">${escapedCode}</code></pre>
        </div>
      </div>`
    },
    codespan({ text }: { text: string }) {
      const escapedCode = escapeHtml(text)
      return `<span class="inline-code-container"><code>${escapedCode}</code><button class="inline-copy-button" data-code="${escapedCode.replace(/"/g, "&quot;")}" title="Copy code"><svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg></button></span>`
    },
  },
})

interface MarkdownRendererProps {
  class?: string
  className?: string
  children?: string
}

const MarkdownRenderer = (props: MarkdownRendererProps) => {
  const cssClass = () => props.class || props.className || ""
  let containerRef: HTMLDivElement | undefined

  // Use createMemo for reactive markdown parsing
  const htmlContent = createMemo(() => {
    if (!props.children || typeof props.children !== "string") return ""
    return marked.parse(props.children) as string
  })

  // Handle copy button clicks via event delegation
  const handleClick = (e: MouseEvent) => {
    const target = e.target as HTMLElement

    // Check for code block copy button
    const codeBlockButton = target.closest(".copy-button") as HTMLButtonElement
    // Check for inline code copy button
    const inlineButton = target.closest(
      ".inline-copy-button"
    ) as HTMLButtonElement

    const button = codeBlockButton || inlineButton
    const isInline = !!inlineButton

    if (button && button.dataset.code) {
      e.preventDefault()
      e.stopPropagation()

      // Decode the HTML entities back to original code
      const textarea = document.createElement("textarea")
      textarea.innerHTML = button.dataset.code
      const code = textarea.value

      // Use appropriate icon size based on button type
      const iconSize = isInline ? "10" : "16"

      navigator.clipboard
        .writeText(code)
        .then(() => {
          // Visual feedback - temporarily change icon to checkmark
          const originalHTML = button.innerHTML
          button.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="${iconSize}" height="${iconSize}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`
          button.classList.add("copied")
          setTimeout(() => {
            button.innerHTML = originalHTML
            button.classList.remove("copied")
          }, 2000)
        })
        .catch(() => {
          toast.error("Failed to copy to clipboard")
        })
    }
  }

  onMount(() => {
    containerRef?.addEventListener("click", handleClick)
  })

  onCleanup(() => {
    containerRef?.removeEventListener("click", handleClick)
  })

  // SolidJS: Use Show for reactive conditional rendering instead of early return
  const hasContent = () => props.children && typeof props.children === "string"

  return (
    <Show when={hasContent()}>
      <div
        ref={containerRef}
        class={`markdown-content ${cssClass()}`}
        innerHTML={htmlContent()}
      />
    </Show>
  )
}

export default MarkdownRenderer
