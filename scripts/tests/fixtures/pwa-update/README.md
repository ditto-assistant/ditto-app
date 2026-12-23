# Real worker update probe

This small production bundle imports the actual update service and draft flush registry.
It uses the installed vite-plugin-pwa register client and generates a real prompt-mode
Workbox worker. It needs no account and never contacts a backend. The textarea tests
local-storage survival only; composer/server durability is covered separately.

From the repo root:

```sh
VITE_PROBE_BUILD=A bunx vite build --config scripts/tests/fixtures/pwa-update/vite.config.ts
python3 -m http.server 4188 --bind 127.0.0.1 --directory .tmp/pwa-update-dist
```

Open localhost:4188 in a browser. Reload once and verify the page is controlled
by a service worker. Type a draft. Build again with `VITE_PROBE_BUILD=B` while
keeping the same server and browser profile. Press Check update and verify a worker
is waiting. The page must still show A with its draft intact until Update now.

Before Update now, stop only this test server. This makes the check independent
of DevTools offline emulation (which can leave worker fetches online). Click Update
now: B must render from its precache, the draft must remain, and there must be no
waiting worker. Reload once more with the server still stopped: B and its draft
must still render. Restart the same server afterwards.

Negative control: build A from the original updateService.ts. Its Update now deletes
the shared Workbox precache (including B's index and chunks), so navigation fails
when the server is unavailable. Do not count a network-backed success as an offline pass.

Also exercise two clients: keep one open on A, let the other install B, and apply
from the first client. Record worker state and precache entry counts before and
after activation, and use differing served sw.js hashes to establish two builds.

This is real Chromium/Workbox lifecycle evidence, not an Android WebAPK device test
or authenticated full-app preview acceptance.
