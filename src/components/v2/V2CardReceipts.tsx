import { type Component, For, Show } from "solid-js"
import { Check, ChevronRight } from "@/components/v2/V2AppIcons"
import { v2CardReceiptList } from "@/components/v2/v2CardSurfaceState"

/**
 * Transient action receipts above the composer ("Sent to Ditto · …").
 * Extracted from the retired swipe deck; each receipt self-expires (see
 * addV2CardReceipt), so this is confirmation, not pinned chrome.
 */
export const V2CardReceipts: Component = () => (
  <Show when={v2CardReceiptList().length > 0}>
    <div class="v2-card-receipt-list" aria-label="Recent Ditto results">
      <For each={v2CardReceiptList()}>
        {(receipt) => (
          <button
            type="button"
            class="v2-card-chat-receipt"
            onClick={() => {
              if (receipt.href) window.location.assign(receipt.href)
            }}
          >
            <span class="v2-card-chat-receipt-mark" aria-hidden="true">
              <Check />
            </span>
            <span class="v2-card-chat-receipt-copy">
              <strong>{receipt.title}</strong>
              <span>{receipt.detail}</span>
            </span>
            <ChevronRight aria-hidden="true" />
          </button>
        )}
      </For>
    </div>
  </Show>
)
