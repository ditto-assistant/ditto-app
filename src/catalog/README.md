# Ditto catalog

```sh
VITE_SIMULATOR=true bun run vite build --config vite.config.catalog.ts --mode simulator
VITE_SIMULATOR=true bun run vite preview --config vite.config.catalog.ts --mode simulator
```

Open `http://127.0.0.1:3012/catalog.html`.

- Screens: current user-facing screens and overlays, with real app or component fixtures.
- Elements: currently used visual components, with fixtures or source-highlighted parent views. Internal wrappers and individual icon aliases are omitted.
- Assets: artwork and fonts used in app UI. Install/print assets, dead exports, duplicate renderers, and per-language font subsets are omitted.
- Desktop: 1440 × 900. Mobile: 390 × 844. Both are independent live viewports.
- Data is local simulator data. Tokens, permissions, and account-dependent contexts are labeled.
- This catalog does not connect to the user's live account or modify the app on port 3000.

Inventories are in `screens.json`, `elements.json`, and `assets.json`. `fixture-ids.json` must match the exported fixtures. Rebuild after changes. Source locations are labels, not static-source download links.

Catalog inclusion requires a current rendered export or visible call site. Presence in the repository, modal registry, or a catalog fixture is not sufficient. `element-contexts.json` routes embedded components to fixtures without presenting them as standalone screens.

Screens and Elements use continuous alphabetical preview lists. All rows exist without pagination; at most six nearby preview frames run at once. Previews are passive so wheel and keyboard scrolling stay in the catalog. Open-preview links launch the interactive view. Assets also have no pagination.
