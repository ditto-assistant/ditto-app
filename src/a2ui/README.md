# Ditto × A2UI

A generative-UI suite for [Google's A2UI v0.9](https://a2ui.org/specification/v0.9-a2ui/),
derived from `DESIGN.md` and rendered with Basecoat UI (luma).

```
catalog/ditto.catalog.json   the contract you hand to the agent  ← the deliverable
runtime/                     JSON-Pointer bindings, actions, surface state
render/A2UIRenderer.tsx      the only file that decides how anything looks
a2ui.css                     DESIGN.md palette bound to Basecoat's tokens
A2UIDemo.tsx                 12 scenes driven by real A2UI messages
```

Review it at `/a2ui-demo.html` on the dev server (dev-only; excluded from the
production build).

## The core idea: the catalog is the guardrail

A2UI agents may only emit components the catalog defines. So instead of _asking_
an agent to follow the design system, the schema makes violations
inexpressible:

| DESIGN.md rule              | How the catalog enforces it                                                                                                                                                     |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Monochrome Rule             | **No component has a colour property.** The only chromatic affordance is `tone: "destructive"`, allowed on 5 removal-capable components.                                        |
| State never colour alone    | `StatusChip` pairs an icon with a label; the selected `ChoicePanel` option carries a check glyph.                                                                               |
| No nested cards             | `Card` / `DecisionCard` / `PermissionCard` children use `$defs/NonCardChild`; the renderer rejects them at runtime.                                                             |
| One composer grammar        | `Composer` has no property that can reorder, relabel, or restyle plus-left/text-centre/send-right.                                                                              |
| Honest states               | `PermissionCard` requires `benefit`, `dataUsed`, `processing`, `preview`, and `denyAction`. `List` requires an `emptyState`. `WhatsNextItem` requires `consequence` + `source`. |
| Gesture parity              | `DecisionDeck` always renders visible "Act now" / "Save for later" buttons alongside swipes.                                                                                    |
| 44px targets, visible focus | Renderer-owned; no component can opt out.                                                                                                                                       |
| Spacing                     | `gap`/`padding` accept only the `Gap` enum (`xs`…`xl`), never raw values.                                                                                                       |

`a2ui.test.ts` asserts each of these, so a future catalog edit that opens a
loophole fails CI.

## Handing it to an agent

Give the agent `catalog/ditto.catalog.json` and this catalog id:

```
https://heyditto.ai/a2ui/v0_9/catalogs/ditto/catalog.json
```

Every component and property carries a `description` written _for the agent_ —
including when **not** to use something (e.g. `ThinkingIndicator`: "emit ONLY
while reasoning is genuinely happening"). That prose is the prompt surface; keep
it behavioural, not decorative.

## Wiring it up

```tsx
import { A2UISurface, createSurface, DITTO_CATALOG_ID } from "@/a2ui"

const surface = createSurface({
  onEvent: (event) => transport.send(event),   // user acted → tell the agent
  functions: { openSheet: () => surface.setData("/sheetOpen", true) },
})

// Messages from the agent, straight off the wire:
surface.apply({ version: "v0.9", createSurface: { surfaceId, catalogId: DITTO_CATALOG_ID } })
surface.apply({ version: "v0.9", updateComponents: { surfaceId, components } })
surface.apply({ version: "v0.9", updateDataModel: { surfaceId, path: "/user/name", value: "Alan" } })

<A2UISurface surface={surface} />
```

Components are flat with id references; `id: "root"` anchors the tree.

```json
{ "id": "root", "component": "Column", "gap": "md", "children": ["title", "cta"] }
{ "id": "title", "component": "Text", "variant": "headline", "text": "Hey ${/user/name}" }
{ "id": "cta", "component": "Button", "label": "Continue", "variant": "primary",
  "action": { "event": { "name": "continue" } } }
```

Bindings are JSON Pointers (RFC 6901): `{ "path": "/user/name" }`, or inline
`${/user/name}`. Inside a `List`, relative paths resolve against the current item.

## Theming

`a2ui.css` is scoped to `.ditto-a2ui` and rebinds **two** token namespaces:

- the bare tokens (`--primary`, `--border`) that Basecoat reads, and
- the **`--color-*` namespace that Tailwind v4 utilities read**.

Both are required. Luma is compiled from Tailwind utilities, so binding only
`--primary` lets the app's existing blue `--color-primary` leak into generated
UI and silently breaks the Monochrome Rule. There is a regression test for this.

Dark mode is a strict inversion, applied via `.dark` on or above the surface.

## Notes / decisions

- **Luma is imported from `a2ui.css`, not `global.css`,** so it loads only where
  an A2UI surface loads. `.btn` is currently undefined app-wide even though ~17
  V2 components already use it — promoting the import into `global.css` would
  finish wiring those up, but that is a product decision, not something this
  suite should do implicitly.
- **`preview` on `PermissionCard` must be real product UI** (contact rows, file
  results). DESIGN.md explicitly rejects a decorative mark or orbiting dots as a
  permission explanation, so the field is required and typed as a component.
- **The renderer never trusts agent output**: unknown components, dangling ids,
  reference cycles, and nested cards each render a contained error rather than
  crashing or silently vanishing. See the "Guardrails" demo scene.
- **`openUrl` only accepts http(s)** — agent-supplied `javascript:`/`data:` URLs
  are dropped.
- Data-model reads never walk the prototype chain (`__proto__`, `constructor`).

## Extending

1. Add the component to `catalog/ditto.catalog.json` with a behavioural
   `description` and required fields that make dishonest output impossible.
2. Add a `case "Name":` to `render/A2UIRenderer.tsx`.
3. Add a scene to `A2UIDemo.tsx`.

`a2ui.test.ts` fails if a catalog component has no renderer case, if a demo
scene uses an unknown component or icon, or if a new property opens a styling
loophole.

## Backend wiring (backend#2125)

`bridge/genUIBridge.ts` adapts the backend's `gen_ui` card into this catalog.

backend#2125 keeps its A2UI envelope deliberately narrow — six fixed
components built deterministically from a validated semantic card, because
"the nested LLM supplies data, while Ditto supplies the catalog, component
topology, bindings, and events." That boundary is worth keeping: an agent that
can author arbitrary component trees is a far larger attack surface.

So the wire format is unchanged and the _rendering_ is upgraded instead:

| backend section  | rendered as                                       |
| ---------------- | ------------------------------------------------- |
| `text`           | `Text`                                            |
| `facts`          | `Table`                                           |
| `checklist`      | `List` + `ListRow` + `StatusChip`                 |
| `progress`       | `Progress` + per-item rows                        |
| `options`        | `ChoicePanel` (≤4) or `RadioGroup` (>4)           |
| `media`          | `MediaPlayer` (audio/video + transcript)          |
| `links`          | `FileRefCard` (own files) / `CitationChip` (web)  |
| `settingControl` | `RadioGroup` (≤4) or `Select` (>4)                |
| `actions`        | `Button` (primary / secondary / destructive tone) |

The mapping is fixed on the client, exactly as the topology is fixed on the
server — the model cannot select a component. Actions keep the backend's own
`respond` event with `{ actionId, response }`, so the client contract is
unchanged.

`bridge/genUIBridge.test.ts` asserts every emitted tree is catalog-valid, that
all child/template references resolve, that `ChoicePanel` never exceeds the
catalog's four-option cap, and that expansion is deterministic.

## Media and linked content: why there is no `url` field

Generated cards can show the user's own audio, video, images and documents,
and can cite the web. Neither capability lets the model choose something for
the browser to fetch — the asymmetry is the whole design:

|                 | how the model refers to it | what happens on render                                                  |
| --------------- | -------------------------- | ----------------------------------------------------------------------- |
| user's own file | `fileId`                   | host looks the id up in the VIEWER's artifact list and supplies the URL |
| external source | `href`                     | nothing is fetched; an inert chip shows the domain, parsed locally      |

A model-authored `src`/`url` that the renderer loaded would make merely
displaying a card leak the viewer's IP to a host the model picked, and turn any
card into a tracking pixel or a phishing frame. So that field does not exist —
not in the catalog, not on the wire. `Image` was migrated from `url` to
`fileId` for the same reason.

Consequences that fall out of this, all covered by `render/media.test.tsx`:

- An id the viewer does not own is simply absent from the lookup, so a
  hallucinated or cross-tenant `fileId` renders "unavailable" — **fail closed**,
  with no request attempted.
- `MediaPlayer` never autoplays and sets `preload="none"`, so a card sitting in
  the transcript costs no bandwidth and signals nothing.
- Citations render **no favicon and no preview**: fetching either would tell the
  linked host that this user read this card. The domain is parsed from the href
  locally so the destination is still visible before clicking.
- Non-`http(s)` links refuse to render as links at all.
- A surface rendered **without** a file host (tests, docs, exports) resolves
  nothing — the safe default.
- Referencing a file needs no URL, but playing or displaying one does: a text
  artifact is a valid `FileRefCard` and an unavailable `MediaPlayer`.

The resolver is `components/chat-message/useGenUIFileHost.ts`; pass any
`FileRefHost` to `<A2UISurface files={…}>`.

## Streaming and local interaction

`surface.beginStream()` / `surface.finalize()` bracket a progressive render. A
parent routinely arrives before its children, so mid-stream an unresolved child
id means "not here yet" and renders a placeholder; after `finalize()` it is a
real error again. Surfaces built in one shot never enter stream mode, so their
missing references still fail loudly.

`functionCall` actions run entirely on the client — `setData`, `toggleData`,
`copyText` — so a disclosure opening or a choice highlighting costs no server
round-trip. Combined with `visible` bindings this gives real conditional UI
without widening what the model may author.

> Reactivity note: `getAtPointer` reads a key **before** applying its
> own-property guard. That ordering is load-bearing — `data` is a Solid store
> proxy, and only an actual property read subscribes, so checking
> `hasOwnProperty` first meant a binding to a path that did not exist yet (the
> normal case for a `visible` flag) never re-rendered when the value arrived.
> Inherited keys still resolve to `undefined`.

## What we hold ourselves to

Three things separate this from a component library an agent can call.

**Bad UI is inexpressible, not discouraged.** The catalog has no `color`,
`class`, `style` or raw dimensions; `ChoicePanel` caps at four options; cards
cannot nest; `List` requires an `emptyState`; `PermissionCard` requires a
benefit, the data used, the processing, and a way to decline. These are schema
constraints, so an off-brand or dishonest card fails validation rather than
review.

**Every card is measured, not just validated.** `quality.test.ts` runs every
card shape the product can emit through a rubric: state never by colour alone,
one primary action at most, destructive last and never primary, collections
say something when empty, templated rows bind their own state, nothing
smuggles styling, every reference resolves. Each rule records the failure it
prevents — and `the rubric has teeth` proves the rules fail on cards that
break them, so the rubric cannot rot into decoration.

**Anything a card changes can be taken back.** `applySettingReversibly`
captures the previous value and the card renders "X changed from A to B ·
Undo". A generated interface that silently rewrites your app is the fastest
way to make generated UI feel unsafe, so reversibility is a property of the
registry rather than a feature of one card.

### Reach is declared, not implied

Every catalog entry carries `x-reach`:

- `product` — a bridge emits it today, so a user can actually encounter it (21)
- `library` — the renderer supports it and the demo shows it, but nothing emits
  it yet (26)

`a2ui.test.ts` fails if either claim is wrong in either direction. The catalog
was 47 components while the bridges emitted 21, with nothing saying so; a
vocabulary that is half aspirational is one nobody can trust, and the fix is to
state which half rather than to quietly imply reach.
