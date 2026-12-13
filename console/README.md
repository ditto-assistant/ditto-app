# Admin and Developer

Run commands in `console/`. This is a separate Bun 1.3.14 workspace with its own lockfile,
Solid 1 runtime and router. Keep its dependencies out of the parent app. Use Node 22.23.4.

```sh
bun install --frozen-lockfile
bun run format:check && bun run lint && bun run typecheck
bun run test && bun run build
bun run qa && bun run test:simulator && bun run test:navigation
```

Use `bun run simulator` for both sites against the mock API. Run browser suites serially
per checkout because they rebuild shared output. Console CI checks both apps together.
Run Console browser regressions manually for the full Chrome matrix.

## Workers Builds

Keep both existing Workers and their routes. Set each build root to `console` and
watch `console/**`. Use main for production and trusted non-production branches for
version uploads. Keep existing build environment bindings in place.

| Worker           | Build after `bun install --frozen-lockfile`     | Wrangler config              |
| ---------------- | ----------------------------------------------- | ---------------------------- |
| console-admin    | `bun --filter @heyditto/console-admin build`    | apps/admin/wrangler.jsonc    |
| console-platform | `bun --filter @heyditto/console-platform build` | apps/platform/wrangler.jsonc |

Use `bunx wrangler versions upload --config <config>` for previews and
`bunx wrangler deploy --config <config>` only for production.

## Cutover and rollback

1. Record both current deployment IDs and build settings. Freeze edits in the old
   source and reconcile any changes since the import. Leave live versions serving.
2. Validate both new builds with preview uploads only. Restrict build access to
   trusted branches. Once this workflow is on main, enable the repository variable
   `CONSOLE_WORKERS_BUILDS=enabled`. Enable `CONSOLE_PREVIEW_AUTH_DOMAINS=enabled`
   only after verifying the existing Firebase integration can manage exact aliases.
   Never authorize a wildcard. Confirm alias removal on PR close.
3. Test the two branch URLs with an isolated backend via `?apiBase=pr-<N>-api`
   and minted accounts. Check sign-in, account switching, tenant changes, approval
   links, deep links and sibling navigation. Production hosts must pin the production API.
4. After approval, pause the old production triggers before enabling the new ones.
   Deploy one Worker at a time. Verify build SHA and served assets, CSP and deep
   links at admin.heyditto.ai, developer.heyditto.ai and platform.heyditto.ai.
5. On failure pause new triggers, restore the recorded Worker versions and previous
   build sources, then repeat the live checks. Keep routing and credentials unchanged.
