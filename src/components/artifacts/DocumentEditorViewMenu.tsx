import { ChevronDown, Eye } from "lucide-solid"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { msg, useT } from "@/i18n"

export default function DocumentEditorViewMenu(props: {
  darkPage: boolean
  onDarkPage: (value: boolean) => void
  wide: boolean
  onWide: (value: boolean) => void
  words: number
}) {
  const t = useT()
  return (
    <DropdownMenu placement="bottom-end">
      <DropdownMenuTrigger
        class="v2-doc-menu-trigger"
        aria-label={t(msg("Document view"))}
      >
        <Eye size={17} aria-hidden="true" />
        <span>{t(msg("View"))}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent class="v2-doc-menu v2-doc-view-menu">
        <div class="v2-doc-view-info">
          {t(msg("Pageless document"))}
          <span>{t(msg("{{count}} words"), { count: props.words })}</span>
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuCheckboxItem checked={props.wide} onChange={props.onWide}>
          {t(msg("Wide text"))}
        </DropdownMenuCheckboxItem>
        <DropdownMenuCheckboxItem
          checked={props.darkPage}
          onChange={props.onDarkPage}
        >
          {t(msg("Dark document background"))}
        </DropdownMenuCheckboxItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
