# Two frontend UIs, one ephemeral backend

Keep the primary app PR pinned to its backend branch, e.g. `[backend:feat/memory-encryption]`.
Once its unified preview is ready, add `[backend:preview/pr-2631]` to the companion
frontend PR title (replace 2631 with the primary app PR number).

The primary remains at its canonical `pr-N-app.heyditto.ai` hostname. The companion
uses its Firebase preview URL. Both compile against the primary's exact API URL
and use the same database, vaults and test accounts. The companion never deploys
or destroys that backend, and does not mint a competing set of test accounts.

Requires the paired backend controller change adding `secondary_app`. An old
controller fails linking; it must not be treated as a working shared preview.
The backend binary does not need rebuilding: its existing session-origin
allowlist supports the canonical app plus one explicitly linked Firebase app.
No wildcard CORS is added. Primary rebuilds preserve the companion.

One companion PR is allowed per primary. Backend-generated app links point to
the companion while paired. The primary owns database lifetime: closing it or
deploying a different backend commit can remove/reset the shared data. Keep it
open and its backend commit fixed throughout joint QA. Closing the companion
does not delete the primary's database.

Verify the controller reports unchanged backend SHA, database and generation,
then sign into both frontends and verify the same account/graph state. A build
or successful HTTP health check alone does not prove authenticated cross-origin
access. Never use production for this pairing.
