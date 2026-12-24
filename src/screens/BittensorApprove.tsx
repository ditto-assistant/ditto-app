import { Capacitor } from "@capacitor/core"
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
  bittensorNativeCallbackURL,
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
  | { kind: "done"; challengeId: string }

/**
 * /oauth/bittensor?c=<challengeId>[&client=mobile]: opened by the Ditto
 * desktop or mobile app in the browser or a mobile wallet's dApp browser
 * (SubWallet, Nova Wallet, etc.) where the person's wallet lives (DITTO-2803).
 * It signs the app's sign-in challenge with that wallet and posts the
 * signature. It never signs this browser in: the requesting app redeems the
 * session with a PKCE verifier only it holds.
 *
 * Anyone can link here, so nothing is signed until the person confirms the
 * code their Ditto app shows, and the wallet shows the exact message.
 */
export default function BittensorApprove() {
  const t = useT()
  const params = new URLSearchParams(window.location.search)
  const challengeID = params.get("c")?.trim() ?? ""
  const isMobile = params.get("client")?.trim().toLowerCase() === "mobile"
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
    if (!challengeID || Capacitor.isNativePlatform()) {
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
      setPhase({ kind: "done", challengeId: challenge.challengeId })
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
          <Show
            when={isMobile}
            fallback={<T>Approve sign-in to Ditto Desktop</T>}
          >
            <T>Approve sign-in to Ditto</T>
          </Show>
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
                <Show
                  when={Capacitor.isNativePlatform()}
                  fallback={
                    <Show
                      when={isMobile}
                      fallback={
                        <T>
                          This request expired or was already used. Go back to
                          Ditto Desktop and start again.
                        </T>
                      }
                    >
                      <T>
                        This request expired or was already used. Go back to the
                        Ditto app and start again.
                      </T>
                    </Show>
                  }
                >
                  <T>
                    Open this sign-in link in a browser or wallet app, not
                    inside the Ditto app.
                  </T>
                </Show>
              </p>
            </Match>

            <Match when={phase().kind === "confirm" && challengeOf(phase())}>
              {(challenge) => (
                <>
                  <p class="text-sm text-muted-foreground">
                    <Show
                      when={isMobile}
                      fallback={
                        <T>Continue only if Ditto Desktop shows this code:</T>
                      }
                    >
                      <T>Continue only if the Ditto app shows this code:</T>
                    </Show>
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
                    <Show
                      when={isMobile}
                      fallback={
                        <T>
                          If you didn't just choose to sign in in Ditto Desktop,
                          close this tab.
                        </T>
                      }
                    >
                      <T>
                        If you didn't just choose to sign in in the Ditto app,
                        close this tab.
                      </T>
                    </Show>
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
                    <Show
                      when={isMobile}
                      fallback={
                        <T>
                          Your wallet doesn't have coldkey{" "}
                          <Var>{shortAddress(challenge().address)}</Var>. Add it
                          to your wallet and allow Ditto to see it, or start
                          again in Ditto Desktop with another coldkey.
                        </T>
                      }
                    >
                      <T>
                        Your wallet doesn't have coldkey{" "}
                        <Var>{shortAddress(challenge().address)}</Var>. Add it
                        to your wallet and allow Ditto to see it, or start again
                        in the Ditto app with another coldkey.
                      </T>
                    </Show>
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
                    <Show
                      when={isMobile}
                      fallback={
                        <T>
                          Your wallet holds coldkey{" "}
                          <Var>{shortAddress(current().challenge.address)}</Var>{" "}
                          as an <Var>{current().walletType}</Var> key, but Ditto
                          Desktop asked for an{" "}
                          <Var>{current().challenge.cryptoType}</Var> key, so it
                          can't approve this sign-in. Sign in with Ditto in this
                          browser instead, where your wallet signs with the key
                          type it has.
                        </T>
                      }
                    >
                      <T>
                        Your wallet holds coldkey{" "}
                        <Var>{shortAddress(current().challenge.address)}</Var>{" "}
                        as an <Var>{current().walletType}</Var> key, but Ditto
                        asked for an <Var>{current().challenge.cryptoType}</Var>{" "}
                        key, so it can't approve this sign-in. Sign in with
                        Ditto in this browser instead, where your wallet signs
                        with the key type it has.
                      </T>
                    </Show>
                  </p>
                </>
              )}
            </Match>

            <Match
              when={
                phase().kind === "done" &&
                (phase() as Extract<Phase, { kind: "done" }>)
              }
            >
              {(done) => (
                <>
                  <CheckCircle class="h-8 w-8 text-primary" />
                  <p class="text-base font-medium">
                    <Show
                      when={isMobile}
                      fallback={<T>Return to Ditto Desktop</T>}
                    >
                      <T>Return to Ditto</T>
                    </Show>
                  </p>
                  <Show
                    when={isMobile}
                    fallback={
                      <p class="text-sm text-muted-foreground">
                        <T>
                          You approved the sign-in. Ditto Desktop finishes it in
                          a moment. You can close this tab.
                        </T>
                      </p>
                    }
                  >
                    <p class="text-sm text-muted-foreground">
                      <T>
                        You approved the sign-in. Return to the Ditto app to
                        finish.
                      </T>
                    </p>
                    <Button
                      as="a"
                      href={bittensorNativeCallbackURL(done().challengeId)}
                      class="w-full no-underline"
                      data-testid="bittensor-return-to-app"
                    >
                      <T>Return to Ditto</T>
                    </Button>
                  </Show>
                </>
              )}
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
