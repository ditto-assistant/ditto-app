/**
 * The btcli path for Pay with TAO, for people who keep their keys in btcli
 * (and the desktop app, which has no wallet extension). Commands follow the
 * subtensor v497 CLI (`sdk/python/bittensor/cli/commands/gamma.py` and the
 * MintGamma / SpendGamma intents): `gamma mint` takes `--hotkey` (an ss58
 * or a local hotkey name) and `--amount-tao`; `gamma spend` is signed by
 * the deposit's hotkey (`-H`), takes `--service-hotkey` and an exact
 * `--amount-gamma` (spend has no `all`); `gamma move` is signed by the
 * deposit's coldkey and takes `--origin-hotkey`, `--destination-hotkey` and
 * `--amount-gamma all`; `wallet sign --use-hotkey` signs with the hotkey
 * instead of the coldkey.
 */
import {
  type BtcliShell,
  btcliShell,
  cmdQuote,
  shellQuote,
} from "@/lib/bittensorSignIn"
import { SN118_NETUID } from "./chainCodec"

/** The hotkey name the instructions create in the person's btcli wallet. */
const BTCLI_PAYMENT_HOTKEY = "ditto_pay"

/** btcli's default hotkey type, which the link challenge must name. */
export const BTCLI_PAYMENT_KEY_TYPE = "sr25519" as const

const quote = (value: string, shell: BtcliShell) =>
  shell === "cmd" ? cmdQuote(value) : shellQuote(value)

export function btcliNewHotkeyCommand(): string {
  return `btcli wallet new-hotkey -H ${BTCLI_PAYMENT_HOTKEY}`
}

export function btcliSignHotkeyCommand(
  message: string,
  shell: BtcliShell = btcliShell()
): string {
  return `btcli wallet sign --use-hotkey -H ${BTCLI_PAYMENT_HOTKEY} --message ${quote(message, shell)}`
}

/**
 * Placeholders the person replaces before running a command. Plain
 * uppercase words, never `<...>`: a shell reads angle brackets as
 * redirection, so a command copied before editing would redirect instead of
 * failing on an invalid argument.
 */
const BTCLI_TAO_PLACEHOLDER = "TAO_AMOUNT"
const BTCLI_SPENDABLE_PLACEHOLDER = "SPENDABLE_GAMMA"
const BTCLI_NEW_KEY_PLACEHOLDER = "NEW_KEY_ADDRESS"
const BTCLI_VALIDATOR_PLACEHOLDER = "VALIDATOR_HOTKEY"
const BTCLI_ALPHA_PLACEHOLDER = "ALPHA_AMOUNT"

/** `amountTao` is the decimal the person typed, already validated. */
export function btcliMintCommand(amountTao: string | null): string {
  return `btcli gamma mint --netuid ${SN118_NETUID} --hotkey ${BTCLI_PAYMENT_HOTKEY} --amount-tao ${amountTao ?? BTCLI_TAO_PLACEHOLDER}`
}

/**
 * Burns SN118 stake held on a validator into gamma at `ditto_pay`
 * (`btcli gamma mint-with-stake`, the MintGammaWithStake intent at v497:
 * `--hotkey` is the deposit, `--origin-hotkey` the validator the stake is
 * on, `--amount-alpha` the alpha burned). Signed by the coldkey.
 */
export function btcliMintWithStakeCommand(
  originHotkey: string | null,
  amountAlpha: string | null,
  shell: BtcliShell = btcliShell()
): string {
  const origin = originHotkey
    ? quote(originHotkey, shell)
    : BTCLI_VALIDATOR_PLACEHOLDER
  return `btcli gamma mint-with-stake --netuid ${SN118_NETUID} --hotkey ${BTCLI_PAYMENT_HOTKEY} --origin-hotkey ${origin} --amount-alpha ${amountAlpha ?? BTCLI_ALPHA_PLACEHOLDER}`
}

export function btcliShowCommand(): string {
  return `btcli gamma show --netuid ${SN118_NETUID} --hotkey ${BTCLI_PAYMENT_HOTKEY}`
}

/**
 * Spends the deposit at Ditto. `amountGamma` is the btcli key's spendable
 * gamma when known; otherwise a placeholder the person replaces with what
 * `btcli gamma show` prints. The service hotkey comes from the backend, so
 * it is quoted for the shell like any value the app did not write itself.
 */
export function btcliSpendCommand(
  serviceHotkey: string,
  amountGamma: string | null,
  shell: BtcliShell = btcliShell()
): string {
  return `btcli gamma spend --netuid ${SN118_NETUID} --service-hotkey ${quote(serviceHotkey, shell)} --amount-gamma ${amountGamma ?? BTCLI_SPENDABLE_PLACEHOLDER} -H ${BTCLI_PAYMENT_HOTKEY}`
}

/**
 * Moves a deposit's whole balance from a payment key this browser lost to a
 * new one. Signed by the deposit's coldkey, which always owns it; the app
 * only shows the command and never signs a move.
 */
export function btcliMoveCommand(
  originHotkey: string,
  destinationHotkey: string | null,
  shell: BtcliShell = btcliShell()
): string {
  const destination = destinationHotkey
    ? quote(destinationHotkey, shell)
    : BTCLI_NEW_KEY_PLACEHOLDER
  return `btcli gamma move --netuid ${SN118_NETUID} --origin-hotkey ${quote(originHotkey, shell)} --destination-hotkey ${destination} --amount-gamma all`
}

/**
 * Locks SN118 alpha to Ditto's hotkey for a plan (`btcli tx lock-stake`, the
 * LockStake intent). A lock unlocks over time until `set-perpetual-lock` says
 * otherwise, so the card always shows both commands.
 */
export function btcliLockCommand(
  hotkey: string,
  amountAlpha: string | null,
  shell: BtcliShell = btcliShell()
): string {
  return `btcli tx lock-stake --netuid ${SN118_NETUID} --hotkey ${quote(hotkey, shell)} --amount-alpha ${amountAlpha ?? BTCLI_ALPHA_PLACEHOLDER}`
}

export function btcliPerpetualLockCommand(): string {
  return `btcli tx set-perpetual-lock --netuid ${SN118_NETUID} --enabled`
}
