/**
 * Small, optional browser markers that carry billing intent across a Stripe
 * redirect. None of them authorizes anything: the server stays authoritative
 * for plans, payment methods and auto-top-up consent. Storage failures are
 * ignored so a restricted browser still reaches Stripe and back.
 */

const CHECKOUT_RETURN_KEY = "ditto.subscriptionCheckoutReturn"
const CHECKOUT_RETURN_WINDOW_MS = 2 * 60_000
const SETUP_HANDOFF_PREFIX = "ditto.autoTopUpSetupHandoff:"
const SETUP_HANDOFF_WINDOW_MS = 60 * 60_000
const CARD_ASK_HANDOFF_PREFIX = "ditto.cardAskHandoff:"
const OFFER_DISMISSED_PREFIX = "ditto.autoTopUpOfferDismissed:"

function fresh(raw: string | null, windowMs: number): boolean {
  const savedAt = Number(raw)
  if (!raw || !Number.isFinite(savedAt)) return false
  const age = Date.now() - savedAt
  return age >= 0 && age < windowMs
}

/**
 * Stripe Checkout returns to Settings › Usage with success=true&session_id=…
 * (backend checkoutReturnURL). Record that before the URL is cleaned so the
 * page can offer auto-top-up once the new plan is live. Returns whether it
 * recorded anything.
 */
export function noteSubscriptionCheckoutReturn(
  params: URLSearchParams,
  pathname: string
): boolean {
  if (
    params.get("success") !== "true" ||
    !params.get("session_id") ||
    // Credit purchases share the Stripe success marker; they are not a plan.
    params.get("tokenSuccess") === "true" ||
    pathname !== "/settings/usage"
  )
    return false
  try {
    sessionStorage.setItem(CHECKOUT_RETURN_KEY, String(Date.now()))
  } catch {
    /* optional */
  }
  return true
}

export function recentSubscriptionCheckoutReturn(): boolean {
  try {
    return fresh(
      sessionStorage.getItem(CHECKOUT_RETURN_KEY),
      CHECKOUT_RETURN_WINDOW_MS
    )
  } catch {
    return false
  }
}

/** The payer left for Stripe to save a card for auto-top-up. */
export function markAutoTopUpSetupHandoff(identity: string): void {
  try {
    sessionStorage.setItem(SETUP_HANDOFF_PREFIX + identity, String(Date.now()))
  } catch {
    /* optional */
  }
}

/** Whether a fresh setup handoff is waiting, without consuming it. */
export function peekAutoTopUpSetupHandoff(identity: string): boolean {
  try {
    return fresh(
      sessionStorage.getItem(SETUP_HANDOFF_PREFIX + identity),
      SETUP_HANDOFF_WINDOW_MS
    )
  } catch {
    return false
  }
}

/** Reads and clears the marker, so setup reopens once per handoff. */
export function takeAutoTopUpSetupHandoff(identity: string): boolean {
  try {
    const key = SETUP_HANDOFF_PREFIX + identity
    const raw = sessionStorage.getItem(key)
    if (raw === null) return false
    sessionStorage.removeItem(key)
    return fresh(raw, SETUP_HANDOFF_WINDOW_MS)
  } catch {
    return false
  }
}

/** The payer left for Stripe from the card ask in Main (DITTO-2144). */
export function markCardAskHandoff(uid: string): void {
  try {
    sessionStorage.setItem(CARD_ASK_HANDOFF_PREFIX + uid, String(Date.now()))
  } catch {
    /* optional */
  }
}

/**
 * Whether the card ask itself sent this payer to Stripe recently. Only then
 * may a saved card be followed by the auto top-up offer; a card saved anywhere
 * else is never a reason to ask.
 */
export function peekCardAskHandoff(uid: string): boolean {
  try {
    return fresh(
      sessionStorage.getItem(CARD_ASK_HANDOFF_PREFIX + uid),
      SETUP_HANDOFF_WINDOW_MS
    )
  } catch {
    return false
  }
}

export function clearCardAskHandoff(uid: string): void {
  try {
    sessionStorage.removeItem(CARD_ASK_HANDOFF_PREFIX + uid)
  } catch {
    /* optional */
  }
}

export function autoTopUpOfferDismissed(uid: string): boolean {
  try {
    return localStorage.getItem(OFFER_DISMISSED_PREFIX + uid) !== null
  } catch {
    return false
  }
}

export function dismissAutoTopUpOffer(uid: string): void {
  try {
    localStorage.setItem(OFFER_DISMISSED_PREFIX + uid, String(Date.now()))
  } catch {
    /* optional */
  }
}
