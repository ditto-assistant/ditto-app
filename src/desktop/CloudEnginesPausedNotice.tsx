import { T } from "@/i18n"
import { DesktopUpdateButton } from "./DesktopUpdateButton"

/** Shown while this version must be updated before it may use cloud engines. */
export function CloudEnginesPausedNotice() {
  return (
    <div
      role="status"
      data-testid="cloud-engines-paused"
      class="flex flex-wrap items-center gap-2 px-3 text-sm"
    >
      <p class="min-w-0 flex-1">
        <T>
          Cloud engines in offline chat are paused until you update Ditto.
          Models on this computer and your saved chats still work.
        </T>
      </p>
      <DesktopUpdateButton />
    </div>
  )
}
