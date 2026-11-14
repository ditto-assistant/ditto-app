import { CheckCircle, Loader2, Wallet, XCircle } from "lucide-solid"
import { createSignal, Match, onSettled, Show, Switch } from "solid-js"
import {
  type BittensorPendingChallenge,
  getBittensorChallenge,
} from "@/api/bittensorAuth"
import { Button } from "@/components/ui/button"
import { msg, T, useT, Var } from "@/i18n"
import {
  accountForChallenge,
  approvalCode,
  approveDesktopChallenge,
  bittensorSignInSurface,
  walletKeyTypeMismatch,
} from "@/lib/bittensorSignIn"
import {
  connectWallets,
  shortAddress,
  type WalletCryptoType,
} from "@/lib/bittensorWallet"
import { toUserFacingError, type UserFacingError } from "@/lib/errors"
import { getErrorStatus } from "@/types/errors"

type Phase =
  | { kind: "loading" }
  /** The request could not be loaded for now; the error says why. */
  | { kind: "unavailable" }
  | { kind: "gone" }
  | { kind: "confirm"; challenge: BittensorPendingChallenge }
  | { kind: "approve"; challenge: BittensorPendingChallenge }
  | { kind: "missing-key"; challenge: BittensorPendingChallenge }
  | {
      kind: "wrong-key-type"
      challenge: BittensorPendingChallenge
      walletType: WalletCryptoType
    }
  | { kind: "done" }

/**
 * /oauth/bittensor?c=<challengeId>: opened by the Ditto desktop app in the
 * system browser, where the person's wallet extension lives (DITTO-2803).
 * It signs the desktop app's sign-in challenge with that wallet and posts
 * the signature. It never signs this browser in: the desktop app redeems the
 * session with a verifier only it holds.
 *
 * Anyone can link here, so nothing is signed until the person confirms the
 * code their Ditto desktop app shows, and the wallet shows the exact message.
 */
export default function BittensorApprove() {
  const t = useT()
  const challengeID =
    new URLSearchParams(window.location.search).get("c")?.trim() ?? ""
  const [phase, setPhase] = createSignal<Phase>({ kind: "loading" })
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<UserFacingError | null>(null)

  const load = () => {
    setPhase({ kind: "loading" })
    setError(null)
    getBittensorChallenge(challengeID).then(
      (challenge) => setPhase({ kind: "confirm", challenge }),
      (caught) => {
        // 404 covers expired, used, unknown and flag-off alike. Anything
        // else (offline, rate limited, a server fault) may pass: retry.
        const status = getErrorStatus(caught)
        if (status === 404 || status === 410) {
          setPhase({ kind: "gone" })
          return
        }
        const ue = toUserFacingError(caught, t, {
          operation: t(msg("Couldn't load the sign-in request")),
        })
        console.warn("[bittensor-approve]", ue.referenceId ?? "", ue.technical)
        setError(ue)
        setPhase({ kind: "unavailable" })
      }
    )
  }

  onSettled(() => {
    if (!challengeID || !bittensorSignInSurface()) {
      setPhase({ kind: "gone" })
      return
    }
    load()
  })

  const approve = async (challenge: BittensorPendingChallenge) => {
    if (busy()) return
    setBusy(true)
    setError(null)
    try {
      const accounts = await connectWallets()
      const account = accountForChallenge(accounts, challenge)
      if (!account) {
        const walletType = walletKeyTypeMismatch(accounts, challenge)
        setPhase(
          walletType
            ? { kind: "wrong-key-type", challenge, walletType }
            : { kind: "missing-key", challenge }
        )
        return
      }
      await approveDesktopChallenge(challenge, account)
      setPhase({ kind: "done" })
    } catch (caught) {
      const ue = toUserFacingError(caught, t, {
        operation: t(msg("Couldn't approve the sign-in")),
      })
      console.warn("[bittensor-approve]", ue.referenceId ?? "", ue.technical)
      if (
        ue.code === "bittensor_challenge_expired" ||
        ue.code === "bittensor_redeem_invalid"
      ) {
        setPhase({ kind: "gone" })
        return
      }
      setError(ue)
    } finally {
      setBusy(false)
    }
  }

  const challengeOf = (p: Phase) => ("challenge" in p ? p.challenge : undefined)

  return (
    <main class="flex min-h-screen items-center justify-center p-6">
      <div class="flex w-full max-w-sm flex-col items-center gap-4 text-center">
        <h1 class="text-lg font-semibold">
          <T>Approve sign-in to Ditto Desktop</T>
        </h1>
        {/* One persistent polite region, so screen readers hear each step
            replace the last one. */}
        <div
          class="flex w-full flex-col items-center gap-4"
          aria-live="polite"
          data-testid="bittensor-approve-phase"
        >
          <Switch>
            <Match when={phase().kind === "loading"}>
              <Loader2
                class="h-8 w-8 animate-spin text-primary"
                aria-hidden="true"
              />
              <p class="sr-only">
                <T>Loading the sign-in request…</T>
              </p>
            </Match>

            <Match when={phase().kind === "unavailable"}>
              <Button variant="outline" class="w-full" onClick={load}>
                <T>Try again</T>
              </Button>
            </Match>

            <Match when={phase().kind === "gone"}>
              <XCircle class="h-8 w-8 text-destructive" />
              <p class="text-sm text-muted-foreground">
                <T>
                  This request expired or was already used. Go back to Ditto
                  Desktop and start again.
                </T>
              </p>
            </Match>

            <Match when={phase().kind === "confirm" && challengeOf(phase())}>
              {(challenge) => (
                <>
                  <p class="text-sm text-muted-foreground">
                    <T>Continue only if Ditto Desktop shows this code:</T>
                  </p>
                  <p
                    class="font-mono text-3xl font-semibold tracking-[0.3em]"
                    data-testid="approval-code"
                  >
                    {approvalCode(challenge().challengeId)}
                  </p>
                  <Button
                    class="w-full"
                    onClick={() =>
                      setPhase({ kind: "approve", challenge: challenge() })
                    }
                  >
                    <T>Codes match</T>
                  </Button>
                  <p class="text-xs text-muted-foreground">
                    <T>
                      If you didn't just choose to sign in in Ditto Desktop,
                      close this tab.
                    </T>
                  </p>
                </>
              )}
            </Match>

            <Match when={phase().kind === "approve" && challengeOf(phase())}>
              {(challenge) => (
                <>
                  <p class="text-sm text-muted-foreground">
                    <T>
                      Connect your wallet and approve with coldkey{" "}
                      <Var>{shortAddress(challenge().address)}</Var>. Your
                      wallet will show this message:
                    </T>
                  </p>
                  <p class="w-full rounded-md bg-muted/60 p-3 text-left font-mono text-xs break-all">
                    {challenge().message}
                  </p>
                  <Button
                    class="w-full"
                    disabled={busy()}
                    onClick={() => void approve(challenge())}
                  >
                    <Show when={busy()} fallback={<Wallet class="h-4 w-4" />}>
                      <Loader2 class="h-4 w-4 animate-spin" />
                    </Show>
                    <T>Connect wallet and approve</T>
                  </Button>
                </>
              )}
            </Match>

            <Match
              when={phase().kind === "missing-key" && challengeOf(phase())}
            >
              {(challenge) => (
                <>
                  <XCircle class="h-8 w-8 text-destructive" />
                  <p class="text-sm text-muted-foreground">
                    <T>
                      Your wallet doesn't have coldkey{" "}
                      <Var>{shortAddress(challenge().address)}</Var>. Add it to
                      your wallet and allow Ditto to see it, or start again in
                      Ditto Desktop with another coldkey.
                    </T>
                  </p>
                  <Button
                    variant="outline"
                    class="w-full"
                    disabled={busy()}
                    onClick={() => void approve(challenge())}
                  >
                    <T>Try again</T>
                  </Button>
                </>
              )}
            </Match>

            <Match
              when={
                phase().kind === "wrong-key-type" &&
                (phase() as Extract<Phase, { kind: "wrong-key-type" }>)
              }
            >
              {(current) => (
                <>
                  <XCircle class="h-8 w-8 text-destructive" />
                  <p class="text-sm text-muted-foreground">
                    <T>
                      Your wallet holds coldkey{" "}
                      <Var>{shortAddress(current().challenge.address)}</Var> as
                      an <Var>{current().walletType}</Var> key, but Ditto
                      Desktop asked for an{" "}
                      <Var>{current().challenge.cryptoType}</Var> key, so it
                      can't approve this sign-in. Sign in with Ditto in this
                      browser instead, where your wallet signs with the key type
                      it has.
                    </T>
                  </p>
                </>
              )}
            </Match>

            <Match when={phase().kind === "done"}>
              <CheckCircle class="h-8 w-8 text-primary" />
              <p class="text-base font-medium">
                <T>Return to Ditto Desktop</T>
              </p>
              <p class="text-sm text-muted-foreground">
                <T>
                  You approved the sign-in. Ditto Desktop finishes it in a
                  moment. You can close this tab.
                </T>
              </p>
            </Match>
          </Switch>
        </div>

        <Show when={error()}>
          {(ue) => (
            <div
              role="alert"
              class="w-full rounded-md border border-destructive/40 bg-destructive/5 p-3 text-left text-sm"
            >
              <p class="font-medium">{ue().title}</p>
              <p class="mt-1 text-muted-foreground">{ue().message}</p>
              <Show when={ue().referenceId}>
                {(ref) => (
                  <p class="mt-1 font-mono text-xs text-muted-foreground">
                    <T>
                      Reference: <Var>{ref()}</Var>
                    </T>
                  </p>
                )}
              </Show>
            </div>
          )}
        </Show>
      </div>
    </main>
  )
}
