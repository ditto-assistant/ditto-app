# @heyditto/sim-renders

Static, fictional-data renders of the third-party pages a demo flow passes
through when it leaves the app: a hosted card checkout, a team-chat message,
a pull request, an email. A simulator serves them at
`/__ditto_sim/render/<kind>`, and the recorder navigates there like any other
page. A video can show "the payment lands" or "a message arrives in the team
channel" without recording a real third-party site, account or data.

Each render is one self-contained HTML document: inline CSS, inline SVG
glyphs, no scripts, no fonts, no images except `data:` URIs, and a
Content-Security-Policy (`default-src 'none'`) that blocks anything else. The
package has no dependencies and is pure string templating, so the same input
always gives the same bytes. It can be vendored as-is (copy `src/`).

## Renders (v1)

| Kind                | Stands in for           | Shows                                                                                                    |
| ------------------- | ----------------------- | -------------------------------------------------------------------------------------------------------- |
| `stripe-checkout`   | Stripe Checkout         | Order summary, card form (a fictional card), `processing` and `success` states                           |
| `slack-message`     | Slack                   | A channel with an app or bot message made of blocks (header, section, fields, actions, context, divider) |
| `github-pr`         | a GitHub pull request   | Title, state, branches, description, comments, checks, labels, diff size                                 |
| `github-pr-comment` | a GitHub PR comment     | One comment shown large, for example a bot's report                                                      |
| `gmail-inbox`       | the Gmail inbox         | Folder list and message rows, with unread, starred and attachment chips                                  |
| `gmail-message`     | an opened Gmail message | Sender, recipients, body and attachment cards (for example an emailed PDF invoice)                       |

Every parameter has a fictional default (Tidewater Ceramics, Harbor Lane
Studio, `*.example` addresses), so `renderHTML(kind)` alone draws a complete
page. See the `*Params` types in `src/kinds/` for each kind's parameters.

```ts
import { render, renderHTML } from "@heyditto/sim-renders"

const html = renderHTML(
  "stripe-checkout",
  {
    merchant: "Tidewater Ceramics",
    amount: "$1,280.00",
    payAction: "/__ditto_sim/checkout/inv_1/complete",
  },
  { theme: "light" }
)

const { brand } = render("slack-message", { channel: "payments" })
// brand: { service: "slack", assets: "none", reviewRequired: false }
```

Options (every kind):

| Option              | Default                 | Meaning                                                          |
| ------------------- | ----------------------- | ---------------------------------------------------------------- |
| `theme`             | `"auto"`                | `light`, `dark`, or `auto` (follows `prefers-color-scheme`)      |
| `brandAssets`       | `"none"`                | `none`: neutral styling. `official`: reviewed real marks (below) |
| `illustrationLabel` | `true`                  | The small "Illustration" label in the bottom-right corner        |
| `assets`            | `REVIEWED_BRAND_ASSETS` | The reviewed-asset registry (tests pass their own)               |

Links and form targets (`payAction`, `cancelHref`, `returnHref`) must be
same-origin paths; absolute and protocol-relative URLs are refused.
Without `payAction`, the checkout's Pay button reloads the render in
`state=success` with a plain GET form, so the flow works with no script.

## Brand rules

- **Every render carries a brand flag**: the service it stands in for and
  which assets it uses, on `<html>` (`data-brand-service`,
  `data-brand-assets`, `data-brand-review`) and in `render(...).brand`.
- **Neutral by default.** With `brandAssets: "none"` no third-party name,
  logo, wordmark or trade dress appears: the checkout says "Checkout", the
  mail client "Mail", the code host "Code review", and the chat app shows the
  customer's own (fictional) workspace name. Colors are Ditto's neutral palette.
- **Real marks only behind `brandAssets: "official"`**, and only from
  `REVIEWED_BRAND_ASSETS` in `src/brand.ts`, which holds assets that passed
  legal review (files in `brand-assets/`, see its README). It is empty today,
  so an official render throws `BrandAssetsUnavailableError`.
- **Always fictional data.** Defaults use invented businesses, people and
  `*.example` addresses. Callers must keep it that way: no real customers,
  people, emails, card numbers or account ids.
- **The "Illustration" label** is on unless a caller turns it off
  (`illustrationLabel: false`), for example when the narration already says
  the page is illustrative.
- **Human review:** the recorder logs a `render` event for every render a
  scene shows, and `video-engine qa` lists official ones under `brandReview`
  and sets `needsHumanReview`, so a person checks the cut before it ships.

## Serving renders in a simulator

`@heyditto/sim-runtime` mounts them; this package supplies `handleRender`, a
`RenderHandler` (`(kind, query) => html | undefined`).

```ts
// vite.config.ts (dev and preview servers, simulator mode only)
import { handleRender } from "@heyditto/sim-renders"
import { simRuntime } from "@heyditto/sim-runtime/vite"

export default defineConfig({
  plugins: [
    simRuntime({ seams: ".ditto/simulator/seams.json", renders: handleRender }),
  ],
})
```

```ts
// Any fetch-style server or route handler (Next.js, Hono, Bun.serve)
import { handleRender } from "@heyditto/sim-renders"
import { renderResponse } from "@heyditto/sim-runtime/render"

const res = renderResponse(handleRender, request) // null when not a render path
```

In a URL, a string, number or boolean parameter is its own query key and an
array or object is JSON; `theme`, `brandAssets` and `illustrationLabel` sit
beside them. `renderRoute` in `@heyditto/sim-runtime/render` builds the path:

```ts
import { renderRoute } from "@heyditto/sim-runtime/render"

renderRoute("slack-message", { channel: "payments", highlightLast: true })
// "/__ditto_sim/render/slack-message?channel=payments&highlightLast=true"
```

An unknown kind is a 404, and an unknown parameter or a bad value is a 400,
so a typo never silently renders the default.

### Recording a render

```ts
import { renderRoute } from "@heyditto/sim-runtime/render"

await scene.goto(
  renderRoute("gmail-message", { subject: "Invoice INV-0042" }),
  "mail.example/inbox"
)
```

The `show` argument sets the address bar the video draws. Keep it neutral
(no real third-party domain) unless the render is official and reviewed.

### Generated simulators

A simulator that Ditto Code generates should route each third-party hop in
the app (a checkout redirect, an outgoing chat webhook, an emailed document)
to the matching render instead of building its own stand-in page:

1. Serve renders at `/__ditto_sim/render/*` (Vite option, or
   `renderResponse` in the simulator's own control routes).
2. Point the app's redirect or "open in …" link at
   `renderRoute(kind, params)` with fixture values from the world, and wire
   `payAction` / `returnHref` back to the simulator's own routes.
3. Leave `brandAssets` at `"none"`.

The bootstrap prompts in the backend's `repoworkflows` can reference this
section; they do not yet.

## Tests and screenshots

From the repository root:

```sh
bunx vitest run packages/sim-renders     # snapshots, network-free, determinism, brand rules
tsgo -p packages/sim-renders             # types
bun packages/sim-renders/scripts/screenshots.ts <out-dir>   # light and dark PNGs at 1600x900
```

The screenshot script aborts and counts every network request; any request
fails the run.
