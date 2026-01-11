import { marked } from "marked"
import { createMemo, Show } from "solid-js"
import { toast } from "sonner-solid"
import { fetchSingleMemory } from "@/api/getSingleMemory"
import { useAuth } from "@/hooks/useAuth"
import { setPendingMemory } from "@/hooks/useMemoryNodeViewer"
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
    link({
      href,
      title,
      text,
    }: {
      href: string
      title?: string | null
      text: string
    }) {
      // Handle ditto://memory/ links specially
      if (href && href.startsWith("ditto://memory/")) {
        const pairID = href.replace("ditto://memory/", "")
        const escapedText = escapeHtml(text)
        const escapedTitle = title ? ` title="${escapeHtml(title)}"` : ""
        // Render as a styled button
        return `<button type="button" class="memory-link-button" data-pairid="${escapeHtml(pairID)}"${escapedTitle}><svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="memory-link-icon"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>${escapedText}</button>`
      }
      // Regular links - open in new tab
      const escapedHref = href ? escapeHtml(href) : ""
      const escapedText = escapeHtml(text)
      const escapedTitle = title ? ` title="${escapeHtml(title)}"` : ""
      return `<a href="${escapedHref}" target="_blank" rel="noopener noreferrer"${escapedTitle}>${escapedText}</a>`
    },
    image({
      href,
      title,
      text,
    }: {
      href: string
      title?: string | null
      text: string
    }) {
      const escapedHref = href ? escapeHtml(href) : ""
      const escapedAlt = text ? escapeHtml(text) : ""
      const escapedTitle = title ? ` title="${escapeHtml(title)}"` : ""
      return `<div class="image-container"><img src="${escapedHref}" alt="${escapedAlt}"${escapedTitle} class="markdown-image" loading="lazy" onload="this.classList.add('loaded')" /></div>`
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

  // Get auth for handling memory links
  const { user } = useAuth()

  // Use createMemo for reactive markdown parsing
  const htmlContent = createMemo(() => {
    if (!props.children || typeof props.children !== "string") return ""
    return marked.parse(props.children) as string
  })

  // Handle copy button clicks via event delegation
  const handleClick = async (e: MouseEvent) => {
    const target = e.target as HTMLElement

    // Check for memory link button
    const memoryButton = target.closest(
      ".memory-link-button"
    ) as HTMLButtonElement
    if (memoryButton && memoryButton.dataset.pairid) {
      e.preventDefault()
      e.stopPropagation()

      const pairID = memoryButton.dataset.pairid
      const userID = user()?.uid

      if (!userID) {
        toast.error("Please log in to view memories")
        return
      }

      // Add loading state
      memoryButton.classList.add("loading")

      try {
        const result = await fetchSingleMemory(userID, pairID)
        if ("err" in result) {
          toast.error(result.err)
        } else {
          // Set pending memory in store - MemoryLinkHandler will pick it up and open modal
          setPendingMemory(result.ok)
        }
      } catch (error) {
        toast.error("Failed to load memory")
        console.error("Error loading memory:", error)
      } finally {
        memoryButton.classList.remove("loading")
      }
      return
    }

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

  // SolidJS: Use Show for reactive conditional rendering instead of early return
  const hasContent = () => props.children && typeof props.children === "string"

  return (
    <Show when={hasContent()}>
      <div
        ref={containerRef}
        class={`markdown-content ${cssClass()}`}
        innerHTML={htmlContent()}
        onClick={handleClick}
      />
    </Show>
  )
}

export default MarkdownRenderer
