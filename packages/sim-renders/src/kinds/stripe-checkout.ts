/**
 * A hosted card checkout page (stands in for Stripe Checkout): the order
 * summary on the left, the card form on the right, then a processing and a
 * success state.
 *
 * The Pay button posts to `payAction` when it is set (a simulator route that
 * plays the payment webhook), else it reloads this render in `state=success`
 * with a plain GET form. No script runs on the page.
 */

import { esc, glyph } from "../html"
import { defineKind } from "../kind"
import { localHref } from "../params"

export interface StripeCheckoutParams {
  merchant: string
  product: string
  description: string
  /** Preformatted amount, e.g. "$1,280.00". */
  amount: string
  email: string
  cardNumber: string
  cardExpiry: string
  cardCvc: string
  cardholder: string
  country: string
  /** form | processing | success */
  state: string
  receiptNumber: string
  /** POST target for Pay (a same-origin path), or "" for the built-in success state. */
  payAction: string
  /** Link back to the app from the form, or "" for none. */
  cancelHref: string
  /** Link back to the app from the success state, or "" for none. */
  returnHref: string
  returnLabel: string
}

const STATES = ["form", "processing", "success"]

export const stripeCheckout = defineKind<StripeCheckoutParams>({
  kind: "stripe-checkout",
  service: "stripe",
  defaults: {
    merchant: "Tidewater Ceramics",
    product: "Invoice INV-0042",
    description: "Glaze workshop, March session",
    amount: "$1,280.00",
    email: "rowan@harborlane.example",
    cardNumber: "4242 4242 4242 4242",
    cardExpiry: "12 / 34",
    cardCvc: "123",
    cardholder: "Rowan Hale",
    country: "United States",
    state: "form",
    receiptNumber: "1042-7781",
    payAction: "",
    cancelHref: "",
    returnHref: "",
    returnLabel: "Return to merchant",
  },
  title: (p) => `Pay ${p.merchant}`,
  css: `.co{display:grid;grid-template-columns:1fr 1fr;min-height:100vh}
.co-summary{background:var(--surface-2);padding:72px 56px 40px max(56px,calc(50vw - 480px));border-right:1px solid var(--border)}
.co-pay{padding:72px max(56px,calc(50vw - 480px)) 40px 56px}
.co-merchant{display:flex;align-items:center;gap:10px;font-weight:600;color:var(--text)}
.co-label{color:var(--muted);margin:40px 0 4px}.co-amount{font-size:40px;font-weight:650;letter-spacing:-.02em;margin:0}
.co-line{display:flex;justify-content:space-between;gap:16px;padding:14px 0;border-bottom:1px solid var(--border)}
.co-line small{display:block;color:var(--muted);font-size:13px}.co-total{display:flex;justify-content:space-between;font-weight:600;padding-top:14px}
.co-pay h2{font-size:18px;margin:0 0 18px}
.co-field{display:block;margin-bottom:16px;font-size:13px;color:var(--muted)}
.co-input{display:flex;align-items:center;gap:10px;margin-top:6px;border:1px solid var(--border);border-radius:8px;background:var(--surface);padding:10px 12px;color:var(--text);font-size:15px}
.co-input .glyph{color:var(--subtle)}.co-row{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.co-btn{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;border:0;border-radius:8px;background:var(--accent);color:var(--accent-text);font-size:16px;font-weight:600;padding:13px;cursor:pointer;margin-top:8px}
.co-btn[disabled]{opacity:.75;cursor:default}.co-spin{width:16px;height:16px;border:2px solid currentColor;border-right-color:transparent;border-radius:50%;animation:co-spin .8s linear infinite}
@keyframes co-spin{to{transform:rotate(360deg)}}@media (prefers-reduced-motion: reduce){.co-spin{animation:none}}
.co-foot{display:flex;align-items:center;justify-content:center;gap:6px;margin-top:18px;color:var(--subtle);font-size:12px}.co-foot .glyph{width:14px;height:14px}
.co-cancel{display:block;text-align:center;margin-top:14px;font-size:13px;color:var(--muted)}
.co-done{text-align:center;padding-top:40px}.co-tick{display:inline-grid;place-items:center;width:64px;height:64px;border-radius:50%;background:var(--ok-soft);color:var(--ok)}
.co-tick .glyph{width:32px;height:32px;stroke-width:2.2}.co-done h2{font-size:22px;margin:18px 0 6px}.co-done p{color:var(--muted)}
.co-receipt{margin:28px auto 0;max-width:340px;text-align:left;border:1px solid var(--border);border-radius:10px;padding:4px 16px;background:var(--surface)}
.co-receipt div{display:flex;justify-content:space-between;padding:10px 0;border-bottom:1px solid var(--border);font-size:13px}.co-receipt div:last-child{border:0}
.co-receipt span{color:var(--muted)}
@media (max-width: 760px){.co{grid-template-columns:1fr}.co-summary,.co-pay{padding:32px 20px}.co-summary{border-right:0;border-bottom:1px solid var(--border)}}`,
  body(p, ctx) {
    if (!STATES.includes(p.state)) {
      throw new TypeError(`state must be one of ${STATES.join(", ")}`)
    }
    const payAction = localHref("payAction", p.payAction)
    const cancelHref = localHref("cancelHref", p.cancelHref)
    const returnHref = localHref("returnHref", p.returnHref)
    const last4 = p.cardNumber.replace(/\D/g, "").slice(-4)
    const summary = `<section class="co-summary" aria-label="Order summary">
<div class="co-merchant">${ctx.brand.mark("card", "Checkout")}<span aria-hidden="true">·</span><span>${esc(p.merchant)}</span></div>
<p class="co-label">Pay ${esc(p.merchant)}</p>
<p class="co-amount">${esc(p.amount)}</p>
<div style="margin-top:36px">
<div class="co-line"><div>${esc(p.product)}<small>${esc(p.description)}</small></div><div>${esc(p.amount)}</div></div>
<div class="co-total"><span>Total due</span><span>${esc(p.amount)}</span></div>
</div>
</section>`
    if (p.state === "success") {
      const back = returnHref
        ? `<a class="co-cancel" href="${esc(returnHref)}">${esc(p.returnLabel)}</a>`
        : ""
      return `<main class="co">${summary}<section class="co-pay" aria-live="polite"><div class="co-done">
<span class="co-tick">${glyph("check")}</span>
<h2>Payment successful</h2>
<p>A receipt is on its way to ${esc(p.email)}.</p>
<div class="co-receipt">
<div><span>Amount paid</span><strong>${esc(p.amount)}</strong></div>
<div><span>Paid with</span><span>Card ending ${esc(last4)}</span></div>
<div><span>Receipt number</span><span>${esc(p.receiptNumber)}</span></div>
</div>${back}</div></section></main>`
    }
    const processing = p.state === "processing"
    const button = processing
      ? `<button class="co-btn" type="button" disabled><span class="co-spin" aria-hidden="true"></span>Processing…</button>`
      : `<button class="co-btn" type="submit">${glyph("lock")}Pay ${esc(p.amount)}</button>`
    const form = payAction
      ? `<form method="post" action="${esc(payAction)}">`
      : `<form method="get" action="">${ctx.hiddenInputs({ state: "success" })}`
    const cancel = cancelHref
      ? `<a class="co-cancel" href="${esc(cancelHref)}">Cancel and return to ${esc(p.merchant)}</a>`
      : ""
    const field = (label: string, value: string, icon = "") =>
      `<label class="co-field">${esc(label)}<span class="co-input">${icon}<span>${esc(value)}</span></span></label>`
    return `<main class="co">${summary}<section class="co-pay" aria-label="Payment">
<h2>Pay with card</h2>
${field("Email", p.email)}
${field("Card number", p.cardNumber, glyph("card"))}
<div class="co-row">${field("Expiry", p.cardExpiry)}${field("CVC", p.cardCvc)}</div>
${field("Cardholder name", p.cardholder)}
${field("Country or region", p.country)}
${form}${button}</form>
${cancel}
<p class="co-foot">${glyph("lock")}Payments are encrypted</p>
</section></main>`
  },
})
