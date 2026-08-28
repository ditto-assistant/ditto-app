import {
  Component,
  createMemo,
  createSignal,
  Match,
  Show,
  Switch,
} from "solid-js"
import { useNavigate } from "@solidjs/router"
import {
  LiveFaceWordmarkMorph,
  LiveModeFaceMark,
} from "@/components/brand/LiveFaceWordmarkMorph"
import "@/components/brand/brand-wave-banner.css"
import { useAuth } from "@/hooks/useAuth"
import {
  useCheckV2Access,
  useJoinV2Waitlist,
  useV2WaitlistStatus,
} from "@/hooks/useV2Waitlist"
import { T, Var } from "@/i18n"
import "./V2WaitlistScreen.css"

/**
 * The V2 early-access waitlist — the default screen.
 *
 * It renders in two situations, and the difference is who is on the other side:
 *
 *   NOT signed in — the pre-auth door. They type an address; if V2 is on for it
 *     they go through to sign-in, otherwise the address takes a seat.
 *   Signed in without the flag — no form needed, we already know their address,
 *     so joining is one tap.
 */
const V2WaitlistScreen: Component = () => {
  const { user, isLoading: isAuthLoading } = useAuth()
  const navigate = useNavigate()
  const signedIn = () => !isAuthLoading() && !!user()

  // --- signed-in path -------------------------------------------------------
  const status = useV2WaitlistStatus()
  const join = useJoinV2Waitlist()

  // --- pre-auth path --------------------------------------------------------
  const [typedEmail, setTypedEmail] = createSignal("")
  const check = useCheckV2Access()

  const submitEmail = (event: Event) => {
    event.preventDefault()
    const email = typedEmail().trim()
    if (!email || check.isPending) return
    check.mutate(email, {
      onSuccess: (access) => {
        // Through the door: the hook has already remembered this address, so
        // the gate will let the route render and land them on sign-in.
        if (access.allowed) navigate("/login")
      },
    })
  }

  // Guarded per AGENTS.md: never read .data outside an isSuccess branch.
  //
  // Each of these prefers whichever RESPONSE we just got — the join for the
  // signed-in path, the door check for the pre-auth one. Both return the same
  // shape, so the screen flips immediately and stays correct even if the
  // background GET is slow, stale, or failing outright.
  const joinResult = () => (join.isSuccess ? join.data : undefined)
  const checkResult = () => (check.isSuccess ? check.data : undefined)

  const joined = createMemo(() => {
    if (joinResult()?.joined || checkResult()?.joined) return true
    return status.isSuccess ? status.data?.joined === true : false
  })
  const position = createMemo(() => {
    const fromMutation = joinResult()?.position ?? checkResult()?.position ?? 0
    if (fromMutation > 0) return fromMutation
    return status.isSuccess ? (status.data?.position ?? 0) : 0
  })
  const total = createMemo(() => {
    const fromMutation = joinResult()?.total ?? checkResult()?.total ?? 0
    if (fromMutation > 0) return fromMutation
    return status.isSuccess ? (status.data?.total ?? 0) : 0
  })
  const email = createMemo(() => {
    const fromMutation = joinResult()?.email ?? checkResult()?.email ?? ""
    const fromServer =
      signedIn() && status.isSuccess ? (status.data?.email ?? "") : ""
    return fromMutation || fromServer || user()?.email || ""
  })

  const reducedMotion =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  const [wordmarkFinished, setWordmarkFinished] = createSignal(reducedMotion)

  const finishWordmarkReveal = (event: AnimationEvent) => {
    if (event.animationName === "ditto-live-o-draw") {
      setWordmarkFinished(true)
    }
  }

  return (
    <div class="v2-portal-scope v2-waitlist" data-theme="dark" role="main">
      {/* The Ditto wave, actually moving. The brand kit presents the grid this
          way too (autoplay/loop/muted/playsinline over a poster). Under
          reduced-motion we render the poster frame alone and never load the
          video at all. */}
      <div class="v2-waitlist-wave" aria-hidden="true">
        <Show when={!reducedMotion}>
          <video
            class="v2-waitlist-wave-video"
            autoplay
            loop
            muted
            playsinline
            preload="auto"
            poster="/assets/v2-waitlist/wave-grid.webp"
            disablepictureinpicture
          >
            <source
              src="/assets/v2-waitlist/wave-loop.webm"
              type="video/webm"
            />
            <source src="/assets/v2-waitlist/wave-loop.mp4" type="video/mp4" />
          </video>
        </Show>
      </div>

      <section class="v2-waitlist-card" aria-labelledby="v2-waitlist-title">
        <div class="v2-waitlist-content">
          <div class="v2-waitlist-brand">
            <LiveFaceWordmarkMorph
              animated={!reducedMotion}
              height={72}
              class="v2-waitlist-wordmark-reveal"
              data-testid="v2-wordmark-reveal"
              role="img"
              aria-label="Ditto"
              onAnimationEnd={finishWordmarkReveal}
            />
            <LiveModeFaceMark
              label=""
              size={84}
              class="v2-waitlist-smile"
              classList={{ "is-visible": wordmarkFinished() }}
              data-testid="v2-waitlist-smile"
            />
          </div>

          <header class="v2-waitlist-intro">
            <span class="v2-waitlist-eyebrow">
              <T>Ditto V2 · Early access</T>
            </span>

            <h1 id="v2-waitlist-title" class="v2-waitlist-title">
              <T>Your agents forget. Your business can't.</T>
            </h1>

            <p class="v2-waitlist-lede">
              <T>
                One shared memory under every agent you use: chats, files, team,
                workflows, mail. Ask what you decided in March, get the answer
                in September.
              </T>
            </p>
            <p class="v2-waitlist-lede">
              <T>Most of it is live today. V2 is where you finally see it.</T>
            </p>
          </header>

          <div class="v2-waitlist-action">
            <Switch>
              {/* Joined: confirm, and be concrete about what happens next. */}
              <Match when={joined()}>
                <div class="v2-waitlist-state is-joined" role="status">
                  <div class="v2-waitlist-check" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor">
                      <path
                        d="M4 12.5l5.2 5.2L20 7"
                        stroke-width="2.4"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                      />
                    </svg>
                  </div>
                  <div class="v2-waitlist-state-copy">
                    <strong>
                      <T>You're on the list.</T>
                    </strong>
                    <Show when={position() > 0}>
                      <span class="v2-waitlist-position">
                        <T>
                          You're #<Var>{position()}</Var> in line.
                        </T>
                      </span>
                    </Show>
                    <span class="v2-waitlist-muted">
                      <T>
                        We'll email <Var>{email()}</Var> the moment your seat
                        opens up. Nothing else to do.
                      </T>
                    </span>
                  </div>
                </div>
              </Match>

              {/* Signed in without the flag: we know the address already. */}
              <Match when={signedIn()}>
                <div class="v2-waitlist-state">
                  <button
                    type="button"
                    class="v2-waitlist-cta"
                    disabled={join.isPending}
                    onClick={() => join.mutate()}
                  >
                    <Show
                      when={!join.isPending}
                      fallback={<T>Saving your spot…</T>}
                    >
                      <T>Get Early Access</T>
                    </Show>
                  </button>
                  <Show when={email()}>
                    <span class="v2-waitlist-muted">
                      <T>
                        We'll email <Var>{email()}</Var> when it's your turn.
                      </T>
                    </span>
                  </Show>
                  <Show when={join.isError}>
                    <span class="v2-waitlist-error" role="alert">
                      <T>
                        That didn't go through. Give it another tap in a moment.
                      </T>
                    </span>
                  </Show>
                </div>
              </Match>

              {/* Pre-auth: join the list. An address that already has access
                  walks through to sign-in instead. */}
              <Match when={!signedIn()}>
                <form class="v2-waitlist-form" onSubmit={submitEmail}>
                  <label
                    class="v2-waitlist-field-label"
                    for="v2-waitlist-email"
                  >
                    <T>Enter your email to join the waitlist.</T>
                  </label>
                  <div class="v2-waitlist-field">
                    <input
                      id="v2-waitlist-email"
                      class="v2-waitlist-input"
                      type="email"
                      name="email"
                      inputmode="email"
                      autocomplete="email"
                      autocapitalize="off"
                      spellcheck={false}
                      required
                      aria-label="Enter your email"
                      placeholder="you@example.com"
                      value={typedEmail()}
                      disabled={check.isPending}
                      onInput={(e) => setTypedEmail(e.currentTarget.value)}
                    />
                    <button
                      type="submit"
                      class="v2-waitlist-cta"
                      disabled={check.isPending}
                    >
                      <Show
                        when={!check.isPending}
                        fallback={<T>Saving your spot…</T>}
                      >
                        <T>Get Early Access</T>
                      </Show>
                    </button>
                  </div>
                  <span class="v2-waitlist-muted">
                    <T>If you already have access, we'll take you in.</T>
                  </span>
                  <Show when={check.isError}>
                    <span class="v2-waitlist-error" role="alert">
                      <T>
                        That didn't go through. Check the address and try again.
                      </T>
                    </span>
                  </Show>
                </form>
              </Match>
            </Switch>

            {/* Social proof, but only once we actually have a number — an
                enthusiastic "0 builders" would be worse than saying nothing. */}
            <Show when={total() > 0}>
              <p class="v2-waitlist-total">
                <T>
                  <Var>{total()}</Var> builders already in line
                </T>
              </p>
            </Show>
          </div>

          <p class="v2-waitlist-footnote">
            <T>
              Your account, chats, and memories are untouched and waiting for
              you.
            </T>
          </p>
        </div>
      </section>
    </div>
  )
}

export default V2WaitlistScreen
