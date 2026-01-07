import { Copy, Link as LinkIcon } from "lucide-solid"
import addClasses from "rehype-class-names"
import rehypeRaw from "rehype-raw"
import rehypeSanitize, { defaultSchema } from "rehype-sanitize"
import { ErrorBoundary, JSX } from "solid-js"
import { SolidMarkdown } from "solid-markdown"
import { toast } from "sonner-solid"
import { Memory } from "@/api/getMemories"
import { fetchSingleMemory } from "@/api/getSingleMemory"
import { useTheme } from "@/components/theme-provider"
import { useAuth } from "@/hooks/useAuth"
import { useImageViewerHandler } from "@/hooks/useImageViewerHandler"
import { createMemoryDeletion } from "@/hooks/useMemoryDeletion"
import { createMemoryNodeViewer } from "@/hooks/useMemoryNodeViewer"
import { getPlatformInfo } from "@/lib/platform"
import "./MarkdownRenderer.css"
// Import Prism and themes for syntax highlighting
import Prism from "prismjs"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import "prismjs/themes/prism.css"
import "prismjs/themes/prism-tomorrow.css"
// Import common languages
import "prismjs/components/prism-javascript"
import "prismjs/components/prism-typescript"
import "prismjs/components/prism-jsx"
import "prismjs/components/prism-tsx"
import "prismjs/components/prism-python"
import "prismjs/components/prism-bash"
import "prismjs/components/prism-json"
import "prismjs/components/prism-css"
import "prismjs/components/prism-markup"
import "prismjs/components/prism-sql"
import "prismjs/components/prism-yaml"
import "prismjs/components/prism-markdown"

interface MarkdownRendererProps {
  class?: string
  className?: string
  children?: string
}

// Configuration for rehype-class-names plugin
// Using supported selectors from hast-util-select
const classNamesConfig = {
  table: "markdown-table",
  thead: "markdown-table-head",
  tbody: "markdown-table-body",
  tr: "markdown-table-row",
  th: "markdown-table-header",
  td: "markdown-table-cell",
  ul: "markdown-list markdown-ul",
  ol: "markdown-list markdown-ol",
  li: "markdown-list-item",
  img: "markdown-image",
  // Original approach - code elements that are not inside pre elements
  "code:not(pre code)": "inline-code",
}

// Minimal sanitizer schema that allows class attributes on elements that need them
const sanitizeSchema = {
  ...defaultSchema,
  protocols: {
    ...defaultSchema.protocols,
    // Allow ditto protocol for href attributes
    href: [
      ...(defaultSchema?.protocols?.href ?? []),
      "ditto",
      "ditto:",
      "ditto://",
    ],
  },
  attributes: {
    ...defaultSchema.attributes,
    // Allow className on container elements used by custom renderers
    div: [...(defaultSchema?.attributes?.div ?? []), ["className"]],
    // Allow className on table elements
    table: [...(defaultSchema?.attributes?.table ?? []), ["className"]],
    thead: [...(defaultSchema?.attributes?.thead ?? []), ["className"]],
    tbody: [...(defaultSchema?.attributes?.tbody ?? []), ["className"]],
    tr: [...(defaultSchema?.attributes?.tr ?? []), ["className"]],
    th: [...(defaultSchema?.attributes?.th ?? []), ["className"]],
    td: [...(defaultSchema?.attributes?.td ?? []), ["className"]],
    // Allow className on list elements
    ul: [...(defaultSchema?.attributes?.ul ?? []), ["className"]],
    ol: [...(defaultSchema?.attributes?.ol ?? []), ["className"]],
    li: [...(defaultSchema?.attributes?.li ?? []), ["className"]],
    // Allow className on other elements
    img: [...(defaultSchema?.attributes?.img ?? []), ["className"]],
    code: [...(defaultSchema?.attributes?.code ?? []), ["className"]],
    // Ensure href and className are allowed on anchor tags (for memory links)
    a: [...(defaultSchema?.attributes?.a ?? []), ["href", "className"]],
  },
}

// Error boundary fallback for catching rendering errors
const MarkdownErrorFallback = (error: Error) => {
  console.error("MarkdownRenderer error:", error)
  return (
    <div class="markdown-content markdown-error">
      <p style={{ color: "var(--muted-foreground)" }}>
        Error rendering markdown content. The content may contain unsupported
        formatting.
      </p>
    </div>
  )
}

// TypeScript interfaces for safe code block handling
interface MarkdownCodeProps {
  className?: string
  children?: JSX.Element[] | JSX.Element | string
  node?: any // Contains AST node information including parent
}

interface CodeElement {
  props: MarkdownCodeProps
}

const extractCodeContent = (codeElement: CodeElement): string => {
  const { children } = codeElement.props

  // Helper function to recursively extract text from JSX elements
  const extractText = (node: any): string => {
    if (typeof node === "string") {
      return node
    }
    if (typeof node === "number") {
      return String(node)
    }
    if (node === null || node === undefined) {
      return ""
    }
    if (Array.isArray(node)) {
      return node.map(extractText).join("")
    }
    if (typeof node === "object" && node.props && node.props.children) {
      return extractText(node.props.children)
    }
    // For any other object types, try to get nodeValue or textContent
    if (typeof node === "object" && node.nodeValue) {
      return node.nodeValue
    }
    return ""
  }

  return extractText(children)
}

// Constants for security and validation
const MAX_CONTENT_LENGTH = 100000 // 100KB limit
const MAX_TABLE_ROWS = 100
const MAX_TABLE_COLUMNS = 20

// Custom table parser that works without remark-gfm
const parseMarkdownTables = (content: string): string => {
  if (typeof content !== "string" || content.length > MAX_CONTENT_LENGTH) {
    console.warn("Content validation failed: invalid type or size")
    return content
  }

  // Quick check to avoid processing if no tables are present
  // This improves performance during streaming
  if (!content.includes("|")) {
    return content
  }

  // Process any tables in the content
  return processTableContent(content)
}

const processTableContent = (content: string): string => {
  const lines = content.split("\n")
  const result: string[] = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i].trim()

    // Check if this line looks like a table row (contains |)
    if (line.includes("|") && line.length > 0) {
      // Look ahead to see if next line is a separator (contains dashes and |)
      const nextLine = i + 1 < lines.length ? lines[i + 1].trim() : ""
      const isTableStart = nextLine.includes("|") && nextLine.includes("-")

      if (isTableStart) {
        // Check if we have at least one data row after the separator
        // This prevents rendering incomplete tables during streaming
        const hasDataRow =
          i + 2 < lines.length && lines[i + 2].trim().includes("|")

        if (hasDataRow) {
          // Found a complete enough table! Parse it
          try {
            const tableHTML = parseTable(lines, i)
            result.push(tableHTML.html)
            i = tableHTML.endIndex
          } catch (error) {
            console.warn("Failed to parse markdown table:", error)
            result.push(lines[i])
            i++
          }
        } else {
          // Table is incomplete (still streaming), keep as markdown
          result.push(lines[i])
          i++
        }
      } else {
        result.push(lines[i])
        i++
      }
    } else {
      result.push(lines[i])
      i++
    }
  }

  return result.join("\n")
}

// Helper function to process markdown within table cells
const processTableCellMarkdown = (text: string): string => {
  if (!text) return ""

  // Process code blocks (triple backticks) first, before inline code
  text = text.replace(/```(\w+)?\n?([\s\S]*?)```/g, (match, language, code) => {
    const langClass = language ? ` language-${language}` : ""
    return `<pre><code${langClass ? ` class="${langClass.trim()}"` : ""}>${code.trim()}</code></pre>`
  })

  // Process bold text
  text = text.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
  text = text.replace(/__([^_]+)__/g, "<strong>$1</strong>")

  // Process italic text
  text = text.replace(/(?<!\*)\*([^*]+)\*(?!\*)/g, "<em>$1</em>")
  text = text.replace(/(?<!_)_([^_]+)_(?!_)/g, "<em>$1</em>")

  // Process inline code (single backticks) - but avoid already processed code blocks
  // Class will be added by rehype-class-names plugin
  text = text.replace(
    /(?<!<code[^>]*>)`([^`]+)`(?![^<]*<\/code>)/g,
    "<code>$1</code>"
  )

  // Process line breaks
  text = text.replace(/<br\s*\/?>/gi, "<br>")
  text = text.replace(/\n/g, "<br>")

  // Process links
  text = text.replace(
    /\[([^\]]+)\]\(([^)]+)\)/g,
    '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>'
  )

  return text
}

const parseTable = (
  lines: string[],
  startIndex: number
): { html: string; endIndex: number } => {
  if (!Array.isArray(lines) || startIndex >= lines.length) {
    throw new Error("Invalid table parsing parameters")
  }
  const headerLine = lines[startIndex]?.trim() || ""
  // Parse header with validation
  const headers = headerLine
    .split("|")
    .map((h) => h.trim())
    .filter((h) => h.length > 0)

  if (headers.length === 0 || headers.length > MAX_TABLE_COLUMNS) {
    throw new Error("Invalid table structure: invalid header count")
  }

  // Find table rows with validation
  const rows: string[][] = []
  let currentIndex = startIndex + 2

  while (currentIndex < lines.length && rows.length < MAX_TABLE_ROWS) {
    const line = lines[currentIndex]?.trim() || ""
    if (!line.includes("|") || line.length === 0) {
      break
    }

    const cells = line.split("|").filter((c) => c.length > 0)

    if (cells.length > 0) {
      rows.push(cells)
    }
    currentIndex++
  }

  // Generate HTML with proper formatting and accessibility
  // Classes are now handled by rehype-class-names plugin
  let html =
    '\n<div class="table-wrapper" role="region" aria-label="Data table" tabindex="0">\n<table role="table">\n'

  // Header with accessibility and markdown processing
  html += '<thead>\n<tr role="row">\n'
  headers.forEach((header) => {
    const processedHeader = processTableCellMarkdown(header)
    html += `<th role="columnheader" scope="col">${processedHeader}</th>\n`
  })
  html += "</tr>\n</thead>\n"

  // Body with accessibility and markdown processing
  html += "<tbody>\n"
  rows.forEach((row) => {
    html += '<tr role="row">\n'
    row.forEach((cell) => {
      const processedCell = processTableCellMarkdown(cell)
      html += `<td role="gridcell">${processedCell}</td>\n`
    })
    html += "</tr>\n"
  })
  html += "</tbody>\n</table>\n</div>\n"

  return {
    html,
    endIndex: currentIndex,
  }
}

const MarkdownRendererCore = (props: MarkdownRendererProps) => {
  const { children } = props
  // Support both class and className for SolidJS compatibility
  const cssClass = props.class || props.className || ""
  const { handleImageClick } = useImageViewerHandler()
  const { isIOS } = getPlatformInfo()
  const { theme } = useTheme()
  const { showMemoryNode } = createMemoryNodeViewer()
  const { user } = useAuth()
  const { confirmMemoryDeletion } = createMemoryDeletion()
  const triggerLightHaptic = () => triggerHaptic(HapticPattern.Light)

  if (!children || typeof children !== "string") return null

  // Helper function to extract ditto://memory URL from markdown when href is stripped by sanitizer
  const extractMemoryLink = (linkText: string): string | null => {
    // Search for markdown link pattern: [linkText](ditto://memory/...)
    const escapedText = linkText.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    const pattern = new RegExp(
      `\\[${escapedText}\\]\\(ditto://memory/([^)]+)\\)`,
      "g"
    )
    const match = pattern.exec(children)
    if (match && match[1]) {
      return `ditto://memory/${match[1]}`
    }
    return null
  }

  const handleCopy = (text: string) => {
    triggerLightHaptic()
    navigator.clipboard.writeText(text).then(() => {
      toast.success("Copied to clipboard")
    })
  }

  const handleMemoryLinkClick = async (e: MouseEvent, pairID: string) => {
    e.preventDefault()
    e.stopPropagation()
    const currentUser = user()
    if (!currentUser?.uid) {
      toast.error("You must be logged in to view memories")
      return
    }

    triggerLightHaptic()
    try {
      const memoryResult = await fetchSingleMemory(currentUser.uid, pairID)

      if (memoryResult.err) {
        toast.error("Failed to load memory")
        console.error(memoryResult.err)
        return
      }

      if (memoryResult.ok) {
        // Create delete handler for this memory
        const handleDelete = (memory: Memory) => {
          confirmMemoryDeletion(memory.id, { isMessage: false })
        }
        showMemoryNode(memoryResult.ok, handleDelete)
      }
    } catch (error) {
      console.error("Error fetching memory:", error)
      toast.error("Failed to load memory")
    }
  }

  // Pre-process content to handle tables and Unicode issues
  let processedContent: string
  try {
    processedContent = parseMarkdownTables(children)
  } catch (error) {
    console.error("Error processing markdown content:", error)
    // Fallback to displaying raw content with basic escaping
    processedContent = children.replace(/</g, "&lt;").replace(/>/g, "&gt;")
  }

  return (
    <div class={`markdown-content ${cssClass}`}>
      <SolidMarkdown
        rehypePlugins={[
          rehypeRaw,
          [addClasses, classNamesConfig] as any,
          [rehypeSanitize, sanitizeSchema],
        ]}
        components={{
          a: ({ href, children, ...props }) => {
            // Extract link text for fallback href extraction
            const linkText =
              typeof children === "string"
                ? children
                : typeof children === "object" &&
                    children !== null &&
                    "props" in children &&
                    typeof children.props === "object" &&
                    children.props !== null &&
                    "children" in children.props
                  ? String(children.props.children || children)
                  : String(children)

            // If href is empty, try to extract from markdown (sanitizer may have stripped it)
            let memoryHref = href
            if (!memoryHref?.startsWith("ditto://memory/")) {
              const extracted = extractMemoryLink(linkText)
              if (extracted) {
                memoryHref = extracted
              }
            }

            // Check if this is a ditto://memory link
            if (memoryHref?.startsWith("ditto://memory/")) {
              const pairID = memoryHref.replace("ditto://memory/", "")
              return (
                <button
                  type="button"
                  onClick={(e) => handleMemoryLinkClick(e, pairID)}
                  class="memory-link"
                  title={`View memory ${pairID.slice(-8)}`}
                >
                  <LinkIcon class="memory-link-icon" size={14} />
                  {children}
                </button>
              )
            }
            // Regular external links
            return (
              <a
                {...props}
                href={href}
                target="_blank"
                rel="noopener noreferrer"
              >
                {children}
              </a>
            )
          },
          img: ({ src, alt, ...props }) => (
            <img
              src={src}
              alt={alt || ""}
              {...props}
              class="image-container"
              style={{
                "min-height": isIOS ? "180px" : "auto",
                "min-width": "100px",
                background:
                  theme() === "dark"
                    ? "rgba(0, 0, 0, 0.2)"
                    : "rgba(0, 0, 0, 0.05)",
                position: "relative",
              }}
              onClick={() => src && handleImageClick(src)}
              // Keep just the essential attributes for iOS
              draggable="false"
              loading="eager"
            />
          ),
          // Handle inline code with copy button - this component only handles inline code
          // since code blocks are handled by the pre component below
          code: (codeProps: any) => {
            const { class: codeClass, children, node, ...restProps } = codeProps
            const value = String(children).trim()

            // Check if this code element is inside a pre tag by checking the parent node
            // node?.parent?.tagName will be 'pre' for code blocks, undefined/null for inline code
            const isInsidePre = node?.parent?.tagName === "pre"

            // For code blocks (inside pre), just return the plain code element
            // The pre component will handle the rendering and copy button
            if (isInsidePre) {
              return (
                <code class={codeClass} {...restProps}>
                  {children}
                </code>
              )
            }

            // For inline code, wrap it with a container to position the copy button
            return (
              <span class="inline-code-container">
                <code class={codeClass} {...restProps}>
                  {children}
                </code>
                <button
                  class="inline-copy-button"
                  onClick={(e: MouseEvent) => {
                    e.stopPropagation()
                    handleCopy(value)
                  }}
                  title="Copy code"
                >
                  <Copy />
                </button>
              </span>
            )
          },

          // Handle pre blocks specifically for code blocks
          pre: ({ children, ...props }) => {
            // Extract code element - children should be a code element for markdown code blocks
            const childArray = Array.isArray(children) ? children : [children]
            const codeChild = childArray[0]

            // Check if this is an element with props
            if (
              codeChild &&
              typeof codeChild === "object" &&
              codeChild !== null &&
              "props" in codeChild
            ) {
              const codeProps = (codeChild as { props: any }).props as any
              const className = codeProps.className || ""
              const match = /language-(\w+)/.exec(className)
              const language = match ? match[1] : "text"

              // Create a CodeElement structure for extractCodeContent
              const codeElement: CodeElement = {
                props: {
                  className: className,
                  children: codeProps.children,
                },
              }

              // Extract the code content using the helper function
              const code = extractCodeContent(codeElement)

              // Use Prism to highlight the code
              let highlightedCode: string
              try {
                const languageGrammar =
                  Prism.languages[language] || Prism.languages.text
                highlightedCode = Prism.highlight(
                  code,
                  languageGrammar,
                  language
                )
              } catch (error) {
                console.warn("Prism highlighting failed:", error)
                highlightedCode = code
              }

              return (
                <div class="code-block-wrapper">
                  {/* Button container to keep it fixed */}
                  <div class="copy-button-container">
                    <button
                      class="copy-button"
                      onClick={(e) => {
                        e.stopPropagation()
                        handleCopy(code)
                      }}
                      title="Copy code"
                    >
                      <Copy />
                    </button>
                  </div>

                  {/* Scrollable code container */}
                  <div class="code-container">
                    <pre
                      class={`language-${language}`}
                      style={{
                        margin: 0,
                        padding: "16px",
                        "border-radius": "6px",
                        "min-width": "min-content",
                        "background-color": "var(--more-muted)",
                        color: theme() === "dark" ? "#f1f3f5" : "#2b2d31",
                      }}
                    >
                      <code
                        class={`language-${language}`}
                        innerHTML={highlightedCode}
                      />
                    </pre>
                  </div>
                </div>
              )
            }

            // If no code element found, just render the pre
            return <pre {...props}>{children}</pre>
          },
        }}
      >
        {processedContent}
      </SolidMarkdown>
    </div>
  )
}

// Wrap the core component with error boundary
const MarkdownRenderer = (props: MarkdownRendererProps) => {
  return (
    <ErrorBoundary fallback={MarkdownErrorFallback}>
      <MarkdownRendererCore {...props} />
    </ErrorBoundary>
  )
}

export default MarkdownRenderer
