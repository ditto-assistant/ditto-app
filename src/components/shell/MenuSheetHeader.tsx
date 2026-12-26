import { Show } from "solid-js"
import { T } from "@/i18n"

/** The class that makes a dropdown menu a sheet at the bottom of the phone
    home, like Apps and tools (MobileHome.css). */
export const MENU_SHEET_CLASS = "home-menu-sheet"

/** Heads a menu that opens as a sheet: its name, and a way to close it. */
export default function MenuSheetHeader(props: {
  title?: string
  onClose: () => void
}) {
  return (
    <div class="home-menu-sheet__head">
      <Show when={props.title}>
        <span class="home-menu-sheet__title">{props.title}</span>
      </Show>
      {/* Everything in a menu has to be one of its items. */}
      <button
        type="button"
        role="menuitem"
        class="home-apps-done"
        onClick={props.onClose}
      >
        <T>Close</T>
      </button>
    </div>
  )
}
