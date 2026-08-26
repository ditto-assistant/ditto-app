import { Component, createMemo, Match, Show, Switch } from "solid-js"
import { useAuth } from "@/hooks/useAuth"
import { useJoinV2Waitlist, useV2WaitlistStatus } from "@/hooks/useV2Waitlist"
import { T, Var } from "@/i18n"
import "./V2WaitlistScreen.css"

/**
 * The V2 early-access waitlist.
 *
 * Shown in place of the entire app when the `v2` flag is off for the caller.
 * Reached only after sign-in, so we already know who they are and where to mail
 * them — joining is one tap, with no form to fill in and nothing to validate.
 */
const V2WaitlistScreen: Component = () => {
  const { user } = useAuth()
  const status = useV2WaitlistStatus()
  const join = useJoinV2Waitlist()

  // Guarded per AGENTS.md: never read .data outside an isSuccess branch.
  //
  // Each of these prefers the JOIN RESPONSE when there is one. The POST returns
  // the same status shape, so a successful join flips the screen immediately
  // and stays correct even if the GET is slow, stale, or failing outright —
  // the confirmation must never depend on a second request succeeding.
  const joinResult = () => (join.isSuccess ? join.data : undefined)
  const joined = createMemo(() => {
    if (joinResult()?.joined) return true
    return status.isSuccess ? status.data?.joined === true : false
  })
  const position = createMemo(() => {
    const fromJoin = joinResult()?.position ?? 0
    if (fromJoin > 0) return fromJoin
    return status.isSuccess ? (status.data?.position ?? 0) : 0
  })
  const total = createMemo(() => {
    const fromJoin = joinResult()?.total ?? 0
    if (fromJoin > 0) return fromJoin
    return status.isSuccess ? (status.data?.total ?? 0) : 0
  })
  // Prefer the server's address (it is what an invite would actually go to);
  // fall back to the signed-in account while the status request is in flight.
  const email = createMemo(() => {
    const fromJoin = joinResult()?.email ?? ""
    const fromServer = status.isSuccess ? (status.data?.email ?? "") : ""
    return fromJoin || fromServer || user()?.email || ""
  })

  return (
    <div class="v2-portal-scope v2-waitlist" role="main">
      <div class="v2-waitlist-aurora" aria-hidden="true">
        <span class="v2-waitlist-orb v2-waitlist-orb--one" />
        <span class="v2-waitlist-orb v2-waitlist-orb--two" />
        <span class="v2-waitlist-orb v2-waitlist-orb--three" />
      </div>

      <div class="v2-waitlist-card">
        <span class="v2-waitlist-badge">
          <span class="v2-waitlist-badge-dot" aria-hidden="true" />
          <T>Ditto V2 · Early access</T>
        </span>

        <h1 class="v2-waitlist-title">
          <T>Something new is</T>{" "}
          <span class="v2-waitlist-title-accent">
            <T>coming together</T>
          </span>
        </h1>

        <p class="v2-waitlist-lede">
          <T>
            V2 is a ground-up rebuild of Ditto. A faster shell, generative cards
            that assemble themselves around what you asked, and memory that
            finally keeps up. We're letting people in a wave at a time so it
            stays fast for everyone already inside.
          </T>
        </p>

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
                    We'll email <Var>{email()}</Var> the moment your seat opens
                    up. Nothing else to do.
                  </T>
                </span>
              </div>
            </div>
          </Match>

          {/* Not joined yet — the one action on this screen. */}
          <Match when={!joined()}>
            <div class="v2-waitlist-state">
              {/* Gated ONLY on the mutation. Gating on the status query too
                  meant a slow or failed GET left the one action on this screen
                  permanently dead — the join is idempotent server-side, so
                  attempting it without a loaded status is always safe. */}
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
                  <T>Get me in early</T>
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
          Your account, chats, and memories are untouched and waiting for you.
        </T>
      </p>
    </div>
  )
}

export default V2WaitlistScreen
