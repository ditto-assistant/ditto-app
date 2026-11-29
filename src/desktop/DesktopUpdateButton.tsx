import { Check, Download, RotateCw, TriangleAlert } from "lucide-solid"
import {
  createMemo,
  createSignal,
  Match,
  onCleanup,
  Show,
  Switch,
} from "solid-js"
import { msg, useT } from "@/i18n"
import {
  Popover,
  PopoverContent,
  PopoverPortal,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import type {
  DittoDesktopUpdatesAPI,
  DittoDesktopUpdateSnapshot,
} from "@/types/desktop"
import {
  CHECK_RESULT_MS,
  type DesktopUpdateIcon,
  parseUpdateSnapshot,
  presentUpdate,
} from "./desktopUpdate"
import "./DesktopUpdateButton.css"

// Adapted from T3 Code's DesktopUpdateStatusIcon (MIT, T3 Tools Inc.):
// one small round button whose icon says where the update is, with a ring
// that fills while it downloads.
const RING_RADIUS = 14
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS

function UpdateIcon(props: {
  icon: DesktopUpdateIcon
  percent: number | null
}) {
  return (
    <Switch>
      <Match when={props.icon === "available"}>
        <span class="desktop-update__glyph">
          <Download size={16} aria-hidden="true" />
          <span class="desktop-update__dot" aria-hidden="true" />
        </span>
      </Match>
      <Match when={props.icon === "downloading"}>
        <span class="desktop-update__ring-wrap">
          <svg
            class="desktop-update__ring"
            viewBox="0 0 32 32"
            aria-hidden="true"
            data-indeterminate={props.percent === null ? "" : undefined}
          >
            <circle
              class="desktop-update__ring-track"
              cx="16"
              cy="16"
              r={RING_RADIUS}
            />
            <circle
              class="desktop-update__ring-fill"
              cx="16"
              cy="16"
              r={RING_RADIUS}
              stroke-dasharray={String(RING_CIRCUMFERENCE)}
              stroke-dashoffset={String(
                RING_CIRCUMFERENCE * (1 - (props.percent ?? 25) / 100)
              )}
            />
          </svg>
          <Download size={14} aria-hidden="true" />
        </span>
      </Match>
      <Match when={props.icon === "ready"}>
        <span class="desktop-update__glyph">
          <RotateCw size={16} aria-hidden="true" />
          <span class="desktop-update__badge" aria-hidden="true">
            <Check size={8} stroke-width={3.5} />
          </span>
        </span>
      </Match>
      <Match when={props.icon === "checking"}>
        <RotateCw size={16} class="desktop-update__spin" aria-hidden="true" />
      </Match>
      <Match when={props.icon === "current"}>
        <Check size={16} aria-hidden="true" />
      </Match>
      <Match when={props.icon === "warning"}>
        <TriangleAlert size={16} aria-hidden="true" />
      </Match>
    </Switch>
  )
}

/**
 * Ditto Desktop's software update, as a small button beside Settings. Hidden
 * unless there is something to act on, or the person just asked for a check
 * (menu: Ditto → Check for Updates…). Replaces the native dialogs.
 */
export function DesktopUpdateButton(props: { rail?: boolean }) {
  const api = window.dittoDesktop?.updates
  if (!api) return null
  return <DesktopUpdateControl api={api} rail={props.rail} />
}

function DesktopUpdateControl(props: {
  api: DittoDesktopUpdatesAPI
  /** On the collapsed rail: names to the right, no inline capsule. */
  rail?: boolean
}) {
  const t = useT()
  const [state, setState] = createSignal<DittoDesktopUpdateSnapshot | null>(
    null
  )
  const [now, setNow] = createSignal(Date.now())
  const [pending, setPending] = createSignal(false)
  const [confirmOpen, setConfirmOpen] = createSignal(false)
  // The shell sends no state when a restart fails to start, so the popover
  // says it here.
  const [installFailed, setInstallFailed] = createSignal(false)
  let expiry: ReturnType<typeof setTimeout> | undefined
  let latestSeq = -1

  const accept = (value: unknown) => {
    const next = parseUpdateSnapshot(value)
    // An invoke's answer can land after a newer pushed change. Kept outside
    // the signal: a Solid 2 write is not readable until the next flush.
    if (!next || next.seq < latestSeq) return
    latestSeq = next.seq
    setState(next)
    setNow(Date.now())
    // A manual check's answer fades on its own.
    clearTimeout(expiry)
    if (next.checkedAt !== null && next.manual) {
      const left = next.checkedAt + CHECK_RESULT_MS - Date.now()
      if (left > 0) expiry = setTimeout(() => setNow(Date.now()), left + 50)
    }
  }
  // Subscribe first, then ask: `state()` is what tells the shell this page
  // draws the button, so no change can fall between the two.
  const off = props.api.onState(accept)
  void props.api.state().then(accept, () => {})
  onCleanup(() => {
    off()
    clearTimeout(expiry)
  })

  const view = createMemo(() => presentUpdate(state(), now()))
  const version = () => state()?.version ?? ""

  const label = () => {
    const v = view()
    const s = state()
    if (!v || !s) return ""
    switch (v.icon) {
      case "available":
        return t(msg("Update to Ditto {{version}}"), { version: version() })
      case "downloading":
        return s.percent === null
          ? t(msg("Downloading Ditto {{version}}…"), { version: version() })
          : t(msg("Downloading Ditto {{version}} · {{percent}}%"), {
              version: version(),
              percent: Math.round(s.percent),
            })
      case "ready":
        return t(msg("Restart to update to Ditto {{version}}"), {
          version: version(),
        })
      case "checking":
        return t(msg("Checking for updates…"))
      case "current":
        return t(msg("Ditto {{version}} is up to date"), {
          version: s.currentVersion,
        })
      case "warning":
        if (s.kind === "uncertain")
          return t(msg("Restart Ditto to finish updating"))
        if (s.failed === "download")
          return t(msg("Couldn't download the update. Try again"))
        return t(msg("Couldn't check for updates. Try again"))
    }
  }

  /** Resolves false when the shell refused or failed the call. */
  const run = async (call: () => Promise<unknown>) => {
    if (pending()) return true
    setPending(true)
    try {
      accept(await call())
      return true
    } catch {
      // The shell logs the failure; check and download failures arrive as
      // state, so only a restart needs the answer.
      return false
    } finally {
      setPending(false)
    }
  }

  const restart = async () => {
    setInstallFailed(false)
    if (!(await run(() => props.api.install()))) setInstallFailed(true)
  }

  const onPress = () => {
    const action = view()?.action
    if (action === "download") void run(() => props.api.download())
    else if (action === "check") void run(() => props.api.check())
  }

  const buttonClass = () => {
    const v = view()
    return [
      "desktop-update",
      v ? `is-${v.icon}` : "",
      v?.inline && !props.rail ? "has-label" : "",
    ].join(" ")
  }

  const content = () => {
    const v = view()!
    return (
      <>
        <UpdateIcon icon={v.icon} percent={state()?.percent ?? null} />
        <Show when={v.inline && !props.rail}>
          <span class="desktop-update__label">
            {v.inline === "current" ? t(msg("Up to date")) : t(msg("Retry"))}
          </span>
        </Show>
      </>
    )
  }

  return (
    <Show when={view()}>
      <Show
        when={view()?.action === "restart"}
        fallback={
          <Tooltip
            placement={props.rail ? "right" : "top"}
            gutter={props.rail ? 10 : 6}
          >
            <TooltipTrigger
              type="button"
              class={buttonClass()}
              aria-label={label()}
              aria-disabled={!view()?.action || pending() || undefined}
              onClick={onPress}
            >
              {content()}
            </TooltipTrigger>
            <TooltipContent>{label()}</TooltipContent>
          </Tooltip>
        }
      >
        <Popover
          open={confirmOpen()}
          onOpenChange={setConfirmOpen}
          placement={props.rail ? "right-end" : "top-end"}
          gutter={8}
        >
          <PopoverTrigger
            type="button"
            class={buttonClass()}
            aria-label={label()}
          >
            {content()}
          </PopoverTrigger>
          <PopoverPortal>
            <PopoverContent class="desktop-update__confirm">
              <p class="desktop-update__confirm-title">
                {state()?.kind === "uncertain"
                  ? t(msg("Restart to finish updating"))
                  : t(msg("Ditto {{version}} is ready"), {
                      version: version(),
                    })}
              </p>
              <p class="desktop-update__confirm-body">
                {t(msg("Ditto will close and reopen in a few seconds."))}
              </p>
              <Show when={installFailed()}>
                <p class="desktop-update__confirm-error" role="alert">
                  {t(
                    msg(
                      "Couldn't restart Ditto. Quit and reopen it to finish updating."
                    )
                  )}
                </p>
              </Show>
              <div class="desktop-update__confirm-actions">
                <button
                  type="button"
                  class="desktop-update__later"
                  onClick={() => setConfirmOpen(false)}
                >
                  {t(msg("Later"))}
                </button>
                <button
                  type="button"
                  class="desktop-update__restart"
                  disabled={pending()}
                  onClick={() => void restart()}
                >
                  {t(msg("Restart now"))}
                </button>
              </div>
            </PopoverContent>
          </PopoverPortal>
        </Popover>
      </Show>
    </Show>
  )
}
