import { createMemo, For, Show } from "solid-js"
import { BrandIcon } from "@/components/shell/Brand"
import { Button } from "@/components/ui/button"
import { msg, T, useT } from "@/i18n"
import { copyTextToClipboard } from "@/lib/clipboard"
import { toast } from "@/lib/toast"
import type {
  DittoDesktopGammaBalance,
  DittoDesktopGammaKeyStatus,
} from "@/types/desktop"
import { formatGammaUsd, gammaFundingCommands } from "./desktopGamma"

interface DesktopGammaPanelProps {
  status: DittoDesktopGammaKeyStatus | null
  balance: DittoDesktopGammaBalance | null
  publisher: string | null
  /** Show the funding steps (empty balance, or the Router answered 402). */
  showFunding: boolean
  busy: boolean
  balanceError: boolean
  onRefresh: () => void
  onImportBtcli: () => void
}

/**
 * The gamma engine's hotkey, balance and funding steps. Everything here is
 * public: the address, the public balance, and btcli commands the person
 * runs themselves. Desktop signs no chain transaction.
 */
export default function DesktopGammaPanel(props: DesktopGammaPanelProps) {
  const t = useT()
  const commands = createMemo(() =>
    props.status ? gammaFundingCommands(props.status, props.publisher) : null
  )

  const copy = async (text: string) => {
    if (await copyTextToClipboard(text)) toast.success(t(msg("Copied")))
    else toast.error(t(msg("Failed to copy to clipboard")))
  }

  return (
    <div class="desktop-gamma-panel" data-testid="desktop-gamma-panel">
      <Show
        when={props.status?.address}
        fallback={
          <p class="desktop-local-meta-note">
            <T>
              Choose Ditto Router (gamma) to create a payment hotkey on this
              computer, or use one from btcli.
            </T>
          </p>
        }
      >
        {(address) => (
          <>
            <div class="desktop-gamma-row">
              <span class="desktop-gamma-label">
                <Show
                  when={props.status?.btcli}
                  fallback={<T>Payment hotkey</T>}
                >
                  {(names) => (
                    <>
                      <T>btcli hotkey</T> {names().wallet}/{names().hotkey}
                    </>
                  )}
                </Show>
              </span>
              <code
                class="desktop-gamma-address"
                data-testid="desktop-gamma-address"
                title={address()}
              >
                {address()}
              </code>
              <button
                type="button"
                class="studio-icon-button"
                data-testid="desktop-gamma-copy-address"
                aria-label={t(msg("Copy hotkey address"))}
                title={t(msg("Copy hotkey address"))}
                onClick={() => void copy(address())}
              >
                <BrandIcon name="copy" size={15} />
              </button>
            </div>
            <p
              class="desktop-gamma-balance"
              data-testid="desktop-gamma-balance"
            >
              <Show
                when={props.balance}
                fallback={
                  props.balanceError
                    ? t(msg("Balance unavailable"))
                    : t(msg("Checking balance…"))
                }
              >
                {(balance) =>
                  t(msg("{{amount}} remaining"), {
                    amount: formatGammaUsd(balance().remaining_usd),
                  })
                }
              </Show>
            </p>
          </>
        )}
      </Show>

      <Show when={props.showFunding && commands()}>
        {(steps) => (
          <div
            class="desktop-gamma-funding"
            data-testid="desktop-gamma-funding"
          >
            <p>
              <T>
                This hotkey has no Ditto Router balance yet. Fund it with btcli
                (1 gamma = 1 USD); it shows up here within about 10 finalized
                blocks.
              </T>
            </p>
            <For
              each={[
                {
                  label: t(msg("1. Mint gamma to the hotkey")),
                  command: steps().mint,
                },
                {
                  label: t(msg("2. Spend it at Ditto's service hotkey")),
                  command: steps().spend,
                },
              ]}
            >
              {(step) => (
                <div class="desktop-gamma-step">
                  <span>{step.label}</span>
                  <div class="desktop-gamma-command">
                    <code>{step.command}</code>
                    <button
                      type="button"
                      class="studio-icon-button"
                      aria-label={t(msg("Copy command"))}
                      title={t(msg("Copy command"))}
                      onClick={() => void copy(step.command)}
                    >
                      <BrandIcon name="copy" size={15} />
                    </button>
                  </div>
                </div>
              )}
            </For>
            <Show when={steps().spendNeedsBtcliHotkey}>
              <p class="desktop-local-meta-note">
                <T>
                  The spend must be signed by the hotkey itself, and Ditto
                  Desktop never signs chain transactions. To fund from btcli,
                  use a btcli hotkey here instead.
                </T>
              </p>
            </Show>
          </div>
        )}
      </Show>

      <div class="desktop-gamma-actions">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          data-testid="desktop-gamma-refresh"
          disabled={props.busy}
          onClick={props.onRefresh}
        >
          <T>Check balance</T>
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          data-testid="desktop-gamma-import-btcli"
          disabled={props.busy}
          onClick={props.onImportBtcli}
        >
          <T>Use a btcli hotkey…</T>
        </Button>
      </div>
    </div>
  )
}
