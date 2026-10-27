import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  ChevronDown,
  Italic,
  Link as LinkIcon,
  List,
  ListOrdered,
  Minus,
  MoreHorizontal,
  Quote,
  Redo2,
  RemoveFormatting,
  Strikethrough,
  Table2,
  Underline,
  Undo2,
} from "lucide-solid"
import { createUniqueId, For, Show } from "solid-js"
import { Dynamic } from "@solidjs/web"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { msg, useT } from "@/i18n"
import { editorFontFamilies, editorFontSizes } from "./markdownEditorFormatting"
import type { MarkdownEditorTools } from "./createMarkdownEditorTools"

const historyTools = [
  { command: "undo", label: msg("Undo"), icon: Undo2 },
  { command: "redo", label: msg("Redo"), icon: Redo2 },
] as const
const emphasisTools = [
  { command: "bold", label: msg("Bold"), icon: Bold },
  { command: "italic", label: msg("Italic"), icon: Italic },
  { command: "underline", label: msg("Underline"), icon: Underline },
] as const
const listTools = [
  { command: "insertUnorderedList", label: msg("Bulleted list"), icon: List },
  {
    command: "insertOrderedList",
    label: msg("Numbered list"),
    icon: ListOrdered,
  },
] as const

const alignmentIcons = {
  left: AlignLeft,
  center: AlignCenter,
  right: AlignRight,
  justify: AlignJustify,
}

export default function MarkdownEditorToolbar(props: {
  tools: MarkdownEditorTools
  canEdit: boolean
}) {
  const t = useT()
  let moreTrigger: HTMLButtonElement | undefined
  let menuActionHandled = false
  const runMoreAction = (action: () => void) => {
    menuActionHandled = true
    // Dialogs return to a persistent trigger, while commands restore the saved
    // document selection. A disappearing menu item cannot own that focus.
    moreTrigger?.focus({ preventScroll: true })
    action()
  }
  const unavailable = () => !props.canEdit || !props.tools.state().available
  const disabled = () => unavailable() || props.tools.state().protectedText
  const blockDisabled = () => disabled() || props.tools.state().protectedBlock
  return (
    <div
      class="v2-document-toolbar"
      role="toolbar"
      aria-label={t(msg("Document formatting"))}
      onMouseDown={(event) => {
        if ((event.target as Element).closest("button")) event.preventDefault()
      }}
      onKeyDown={(event) => {
        if (
          (event.target as Element).closest("[role=menu]") ||
          (event.target as Element).tagName === "SELECT" ||
          !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)
        )
          return
        const controls = Array.from(
          event.currentTarget.querySelectorAll<
            HTMLButtonElement | HTMLSelectElement
          >("button:not(:disabled),select:not(:disabled)")
        ).filter((control) => {
          if (control.closest("[hidden],[inert],[aria-hidden=true]"))
            return false
          for (
            let element: HTMLElement | null = control;
            element && element !== event.currentTarget;
            element = element.parentElement
          ) {
            const style = getComputedStyle(element)
            if (style.display === "none" || style.visibility === "hidden")
              return false
          }
          return true
        })
        const current = controls.indexOf(
          document.activeElement as HTMLButtonElement
        )
        const index =
          event.key === "Home"
            ? 0
            : event.key === "End"
              ? controls.length - 1
              : (current +
                  (event.key === "ArrowRight" ? 1 : -1) +
                  controls.length) %
                controls.length
        event.preventDefault()
        const next = controls[index]
        next?.focus({ preventScroll: true })
        if (next) {
          const toolbar = event.currentTarget
          const viewport = toolbar.getBoundingClientRect()
          const target = next.getBoundingClientRect()
          if (target.left < viewport.left)
            toolbar.scrollLeft -= viewport.left - target.left
          else if (target.right > viewport.right)
            toolbar.scrollLeft += target.right - viewport.right
        }
      }}
    >
      <div
        class="v2-document-toolbar-group v2-document-toolbar-history"
        role="group"
        aria-label={t(msg("History"))}
      >
        <For each={historyTools}>
          {(tool) => (
            <button
              type="button"
              class="v2-document-tool"
              aria-label={t(tool.label)}
              title={t(tool.label)}
              disabled={unavailable() || !props.tools.state()[tool.command]}
              onClick={() => props.tools.run(tool.command)}
            >
              <tool.icon size={18} aria-hidden="true" />
            </button>
          )}
        </For>
      </div>
      <div class="v2-document-toolbar-group v2-document-toolbar-paragraph">
        <select
          class="v2-document-style v2-document-paragraph-style"
          aria-label={t(msg("Paragraph style"))}
          value={props.tools.state().block}
          disabled={blockDisabled()}
          onChange={(event) =>
            props.tools.run("formatBlock", event.currentTarget.value)
          }
        >
          <option value="p">{t(msg("Normal text"))}</option>
          <option value="h1">{t(msg("Heading 1"))}</option>
          <option value="h2">{t(msg("Heading 2"))}</option>
          <option value="h3">{t(msg("Heading 3"))}</option>
          <option value="h4">{t(msg("Heading 4"))}</option>
          <option value="h5">{t(msg("Heading 5"))}</option>
          <option value="h6">{t(msg("Heading 6"))}</option>
          <option value="blockquote">{t(msg("Quote"))}</option>
        </select>
      </div>
      <div class="v2-document-toolbar-group v2-document-toolbar-font">
        <select
          class="v2-document-style v2-document-font"
          aria-label={t(msg("Font family"))}
          value={props.tools.state().font}
          disabled={disabled()}
          onChange={(event) =>
            props.tools.run("fontName", event.currentTarget.value)
          }
        >
          <For each={editorFontFamilies}>
            {(font) => <option value={font}>{font}</option>}
          </For>
        </select>
        <select
          class="v2-document-style v2-document-font-size"
          aria-label={t(msg("Font size (px)"))}
          value={props.tools.state().size}
          disabled={disabled()}
          onChange={(event) =>
            props.tools.run(
              "fontSize",
              String(
                editorFontSizes.indexOf(
                  Number(
                    event.currentTarget.value
                  ) as (typeof editorFontSizes)[number]
                ) + 1
              )
            )
          }
        >
          <Show
            when={
              !editorFontSizes.some((size) => size === props.tools.state().size)
            }
          >
            <option value={props.tools.state().size} disabled>
              {props.tools.state().size}
            </option>
          </Show>
          <For each={editorFontSizes}>
            {(size) => <option value={size}>{size}</option>}
          </For>
        </select>
      </div>
      <div
        class="v2-document-toolbar-group v2-document-toolbar-emphasis"
        role="group"
        aria-label={t(msg("Text formatting"))}
      >
        <For each={emphasisTools}>
          {(tool) => (
            <button
              type="button"
              class="v2-document-tool"
              aria-label={t(tool.label)}
              title={t(tool.label)}
              aria-pressed={
                props.tools.state()[tool.command] ? "true" : "false"
              }
              disabled={disabled()}
              onClick={() => props.tools.run(tool.command)}
            >
              <tool.icon size={18} aria-hidden="true" />
            </button>
          )}
        </For>
      </div>
      <div class="v2-document-toolbar-group v2-document-toolbar-link">
        <button
          type="button"
          class="v2-document-tool"
          aria-label={t(msg("Insert or edit link"))}
          title={t(msg("Insert or edit link"))}
          aria-haspopup="dialog"
          aria-expanded={props.tools.panel() === "link" ? "true" : "false"}
          disabled={disabled()}
          onClick={() => props.tools.openLink()}
        >
          <LinkIcon size={18} aria-hidden="true" />
        </button>
      </div>
      <div
        class="v2-document-toolbar-group v2-document-toolbar-lists"
        role="group"
        aria-label={t(msg("Paragraph formatting"))}
      >
        <label
          class="v2-document-alignment-control"
          title={t(msg("Text alignment"))}
        >
          <Dynamic
            component={
              alignmentIcons[
                props.tools.state().alignment as keyof typeof alignmentIcons
              ] ?? AlignLeft
            }
            size={18}
            aria-hidden="true"
          />
          <ChevronDown size={12} aria-hidden="true" />
          <select
            class="v2-document-style v2-document-alignment"
            aria-label={t(msg("Text alignment"))}
            value={props.tools.state().alignment}
            disabled={blockDisabled()}
            onChange={(event) => {
              const value = event.currentTarget.value
              props.tools.run(
                `justify${value === "justify" ? "Full" : value[0].toUpperCase() + value.slice(1)}`
              )
            }}
          >
            <option value="left">{t(msg("Left"))}</option>
            <option value="center">{t(msg("Center"))}</option>
            <option value="right">{t(msg("Right"))}</option>
            <option value="justify">{t(msg("Justify"))}</option>
          </select>
        </label>
        <For each={listTools}>
          {(tool) => (
            <button
              type="button"
              class="v2-document-tool"
              aria-label={t(tool.label)}
              title={t(tool.label)}
              aria-pressed={
                props.tools.state()[tool.command] ? "true" : "false"
              }
              disabled={blockDisabled()}
              onClick={() => props.tools.run(tool.command)}
            >
              <tool.icon size={18} aria-hidden="true" />
            </button>
          )}
        </For>
      </div>
      <div class="v2-document-toolbar-group v2-document-toolbar-more">
        <DropdownMenu
          modal={false}
          onOpenChange={(open) => {
            if (open) {
              props.tools.remember()
              menuActionHandled = false
            }
          }}
        >
          <DropdownMenuTrigger
            ref={(element: HTMLButtonElement) => {
              moreTrigger = element
            }}
            as="button"
            type="button"
            class="v2-document-tool"
            aria-label={t(msg("More formatting"))}
            title={t(msg("More formatting"))}
            disabled={disabled()}
          >
            <MoreHorizontal size={18} aria-hidden="true" />
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            class="v2-portal-scope v2-document-format-menu"
            onCloseAutoFocus={(event) => {
              // Editing commands or the insertion dialog own focus after selection.
              if (menuActionHandled) event.preventDefault()
              menuActionHandled = false
            }}
          >
            <DropdownMenuCheckboxItem
              checked={props.tools.state().strikeThrough}
              disabled={disabled()}
              closeOnSelect
              onChange={() =>
                runMoreAction(() => props.tools.run("strikeThrough"))
              }
            >
              <Strikethrough size={16} aria-hidden="true" />
              <span>{t(msg("Strikethrough"))}</span>
            </DropdownMenuCheckboxItem>
            <DropdownMenuItem
              disabled={disabled()}
              onSelect={() =>
                runMoreAction(() => props.tools.run("removeFormat"))
              }
            >
              <RemoveFormatting size={16} aria-hidden="true" />
              <span>{t(msg("Clear formatting"))}</span>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              disabled={blockDisabled()}
              onSelect={() => runMoreAction(props.tools.openTable)}
            >
              <Table2 size={16} aria-hidden="true" />
              <span>{t(msg("Insert table"))}</span>
            </DropdownMenuItem>
            <DropdownMenuCheckboxItem
              checked={props.tools.state().block === "blockquote"}
              disabled={blockDisabled()}
              closeOnSelect
              onChange={() =>
                runMoreAction(() =>
                  props.tools.run(
                    "formatBlock",
                    props.tools.state().block === "blockquote"
                      ? "p"
                      : "blockquote"
                  )
                )
              }
            >
              <Quote size={16} aria-hidden="true" />
              <span>{t(msg("Quote"))}</span>
            </DropdownMenuCheckboxItem>
            <DropdownMenuItem
              disabled={blockDisabled()}
              onSelect={() =>
                runMoreAction(() => props.tools.run("insertHorizontalRule"))
              }
            >
              <Minus size={16} aria-hidden="true" />
              <span>{t(msg("Insert divider"))}</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  )
}

export function MarkdownEditorPopover(props: {
  tools: MarkdownEditorTools
  canEdit: boolean
}) {
  const t = useT()
  const errorId = createUniqueId()
  return (
    <Show when={props.tools.panel()}>
      <Dialog
        open
        modal={false}
        onOpenChange={(open) => {
          if (!open) props.tools.closePanel()
        }}
      >
        <DialogContent
          hideCloseButton
          class="v2-document-insert-drawer"
          onCloseAutoFocus={(event) => event.preventDefault()}
          onKeyDown={(event: KeyboardEvent) => {
            if (event.key === "Escape") {
              event.preventDefault()
              event.stopPropagation()
              props.tools.closePanel()
            }
          }}
        >
          <Show
            when={props.tools.panel() === "link"}
            fallback={
              <form
                class="v2-document-popover v2-document-drawer-form"
                aria-label={t(msg("Insert table"))}
                onSubmit={(event) => {
                  event.preventDefault()
                  const data = new FormData(event.currentTarget)
                  props.tools.insertTable(
                    Number(data.get("rows")),
                    Number(data.get("columns"))
                  )
                }}
                ref={(element) =>
                  queueMicrotask(() =>
                    element
                      .querySelector("input")
                      ?.focus({ preventScroll: true })
                  )
                }
              >
                <DialogTitle>{t(msg("Insert table"))}</DialogTitle>
                <div class="v2-document-popover-fields">
                  <label>
                    {t(msg("Columns"))}
                    <input
                      name="columns"
                      type="number"
                      value="2"
                      min="1"
                      max="8"
                      required
                    />
                  </label>
                  <label>
                    {t(msg("Rows, including header"))}
                    <input
                      name="rows"
                      type="number"
                      value="3"
                      min="2"
                      max="20"
                      required
                    />
                  </label>
                </div>
                <div class="v2-document-popover-actions">
                  <button type="button" onClick={props.tools.closePanel}>
                    {t(msg("Cancel"))}
                  </button>
                  <button type="submit" disabled={!props.canEdit}>
                    {t(msg("Insert"))}
                  </button>
                </div>
              </form>
            }
          >
            <form
              class="v2-document-popover v2-document-drawer-form"
              aria-label={t(msg("Edit link"))}
              onSubmit={(event) => {
                event.preventDefault()
                props.tools.applyLink()
              }}
              ref={(element) =>
                queueMicrotask(() =>
                  element.querySelector("input")?.focus({ preventScroll: true })
                )
              }
            >
              <DialogTitle>
                {props.tools.editingLink()
                  ? t(msg("Edit link"))
                  : t(msg("Insert link"))}
              </DialogTitle>
              <label>
                {t(msg("Text"))}
                <input
                  value={props.tools.linkText()}
                  onInput={(event) =>
                    props.tools.setLinkText(event.currentTarget.value)
                  }
                />
              </label>
              <label>
                {t(msg("Link URL"))}
                <input
                  type="text"
                  inputmode="url"
                  value={props.tools.linkURL()}
                  placeholder="https://"
                  aria-invalid={props.tools.linkError() ? "true" : "false"}
                  aria-describedby={
                    props.tools.linkError() ? errorId : undefined
                  }
                  onInput={(event) =>
                    props.tools.setLinkURL(event.currentTarget.value)
                  }
                />
              </label>
              <Show when={props.tools.linkError()}>
                <p id={errorId} role="alert">
                  {t(msg("Enter a valid, safe link URL."))}
                </p>
              </Show>
              <div class="v2-document-popover-actions">
                <Show when={props.tools.editingLink()}>
                  <button
                    type="button"
                    disabled={!props.canEdit}
                    onClick={props.tools.removeLink}
                  >
                    {t(msg("Remove link"))}
                  </button>
                </Show>
                <button type="button" onClick={props.tools.closePanel}>
                  {t(msg("Cancel"))}
                </button>
                <button type="submit" disabled={!props.canEdit}>
                  {t(msg("Apply"))}
                </button>
              </div>
            </form>
          </Show>
        </DialogContent>
      </Dialog>
    </Show>
  )
}
