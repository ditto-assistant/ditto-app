import { lazy, Loading, Show } from "solid-js"
import type { PassportVendorID } from "@/api/passport"
import type { createHistoryImportChat } from "./historyImportChat"
import { T } from "@/i18n"

const HistoryImportCard = lazy(() => import("./HistoryImportCard"))

export default function HistoryImportTurn(props: {
  chat: ReturnType<typeof createHistoryImportChat>
  onNewChat: (vendor: PassportVendorID | "") => void
}) {
  return (
    <Show when={props.chat.current()} keyed>
      {(item) => (
        <div
          class="history-import-turn mx-auto w-full min-w-0 max-w-2xl px-3 py-4 sm:px-5"
          data-testid="history-import-turn"
        >
          <Show when={item.request()}>
            <div class="mb-4 ml-auto w-fit max-w-[90%] rounded-2xl bg-muted px-4 py-2 text-sm wrap-anywhere">
              {item.request()}
            </div>
          </Show>
          <Loading
            fallback={
              <p role="status">
                <T>Opening history import…</T>
              </p>
            }
          >
            <HistoryImportCard
              scope={item.scope}
              initialFile={item.file}
              initialVendor={item.vendor}
              autoPreview={!!item.request() && !!item.file}
              isCurrent={() => props.chat.current() === item}
              onFileConsumed={() => {
                item.file = undefined
              }}
              onDismiss={() => props.chat.dismiss(item)}
              onNewChat={(vendor) => {
                if (props.chat.current() !== item) return
                props.chat.dismiss(item)
                props.onNewChat(vendor)
              }}
            />
          </Loading>
        </div>
      )}
    </Show>
  )
}
