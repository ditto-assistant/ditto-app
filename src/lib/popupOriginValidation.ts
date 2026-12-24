import type { Auth } from "firebase/auth"

/**
 * The parts of Firebase's browser popup/redirect resolver this module touches.
 * Both are SDK internals (firebase/auth 1.13 `BrowserPopupRedirectResolver`),
 * so every access is feature-checked and degrades to a no-op if they change.
 */
type OriginValidatingResolver = {
  originValidationPromises?: Record<string, Promise<void> | undefined>
  _originValidation?: (auth: Auth) => Promise<void>
}

type AuthWithResolver = Auth & {
  _key?: () => string
  _popupRedirectResolver?: OriginValidatingResolver | null
}

const wrappedResolvers = new WeakSet<OriginValidatingResolver>()

function evictWhenRejected(
  cache: Record<string, Promise<void> | undefined>,
  key: string,
  promise: Promise<void>
): void {
  promise.catch(() => {
    if (cache[key] === promise) delete cache[key]
  })
}

/**
 * Lets a failed popup origin check be retried.
 *
 * Every popup sign-in first fetches the project's authorized domains
 * (`GET identitytoolkit.googleapis.com/v1/projects`). Firebase memoizes that
 * promise per Auth instance and never evicts a rejection, unlike its iframe
 * initialization next to it. One dropped request, such as through the network
 * proxy of a cmux cloud browser, therefore makes every later Google, Apple,
 * GitHub, or X popup fail instantly with `auth/network-request-failed` until
 * the page is reloaded. Evicting the rejected promise turns that into an
 * ordinary failure the next click retries.
 *
 * Idempotent. Call it when an Auth instance is created and again before each
 * popup: the second call also clears a rejection cached before the wrapper was
 * installed, because the eviction runs in a microtask that settles while
 * `signInWithPopup` is still awaiting initialization.
 */
export function makePopupOriginValidationRetryable(auth: Auth): void {
  const resolver = (auth as AuthWithResolver)._popupRedirectResolver
  if (!resolver) return

  const cache = resolver.originValidationPromises
  const original = resolver._originValidation
  if (!cache || typeof cache !== "object" || typeof original !== "function") {
    return
  }

  for (const [key, promise] of Object.entries(cache)) {
    if (promise) evictWhenRejected(cache, key, promise)
  }

  if (wrappedResolvers.has(resolver)) return
  wrappedResolvers.add(resolver)

  resolver._originValidation = function (this: unknown, target: Auth) {
    const promise = original.call(this, target)
    const key = (target as AuthWithResolver)._key?.()
    if (key !== undefined) evictWhenRejected(cache, key, promise)
    return promise
  }
}
