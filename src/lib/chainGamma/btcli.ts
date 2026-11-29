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

/** `amountTao` is the decimal the person typed, already validated. */
export function btcliMintCommand(amountTao: string): string {
  return `btcli gamma mint --netuid ${SN118_NETUID} --hotkey ${BTCLI_PAYMENT_HOTKEY} --amount-tao ${amountTao}`
}

export function btcliShowCommand(): string {
  return `btcli gamma show --netuid ${SN118_NETUID} --hotkey ${BTCLI_PAYMENT_HOTKEY}`
}

/**
 * Spends the deposit at Ditto. `amountGamma` is the deposit's spendable
 * gamma when known; otherwise a placeholder the person replaces with what
 * `btcli gamma show` prints.
 */
export function btcliSpendCommand(
  serviceHotkey: string,
  amountGamma: string | null
): string {
  return `btcli gamma spend --netuid ${SN118_NETUID} --service-hotkey ${serviceHotkey} --amount-gamma ${amountGamma ?? "<spendable>"} -H ${BTCLI_PAYMENT_HOTKEY}`
}

/**
 * Moves a deposit's whole balance from a payment key this browser lost to a
 * new one. Signed by the deposit's coldkey, which always owns it; the app
 * only shows the command and never signs a move.
 */
export function btcliMoveCommand(
  originHotkey: string,
  destinationHotkey: string | null
): string {
  return `btcli gamma move --netuid ${SN118_NETUID} --origin-hotkey ${originHotkey} --destination-hotkey ${destinationHotkey ?? "<new key>"} --amount-gamma all`
}
