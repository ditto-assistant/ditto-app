# V2 notification catalog

[Live follow-up audit](audit-live.html) · [Follow-up report](audit-followup.md) · [Historical 70 mobile views](mobile-compare.html) · [Live replay](mobile-live.html) · [Capture helper](mobile-capture.html)

The picture catalog contains 70 views at **390 × 844**, including **17 update and release-note views**. It covers receipts, progress, actionable feedback, confirmation, tool approvals, native permission prompts, workflow questions, Live Mode consent, history, and update recovery. The app components are real; events and request outcomes are safe simulator samples.

The live follow-up audit covers repairs made after the historical capture. Its completed browser matrix passed **2,872/2,872 checks**: 2,530 source replay checks, 330 named-state checks, and 12 lifecycle checks. The focused suite passed **256 tests in 26 files**; TypeScript, formatting, and the 42-fixture notification-surface guard passed. Lint reported zero errors and 11 warnings. Coverage, limitations, and the later required-update copy change with passing targeted mobile verification are documented in the [follow-up report](audit-followup.md). The 70 saved pictures remain older historical evidence and are not the results of this new audit.

## Open the live app

Run `bun run simulator --host 127.0.0.1` from the repository root. Open `/docs/design/notification-catalog/mobile-live.html` on the URL printed by Vite. The replay and its app iframe use that same origin; no fixed port is required.

- **Replay toast + updates** uses ordinary receipt/update lifetimes and holds interactive states for Next.
- **Play all drawer types** visits each named presentation state.
- **Play source replay · 2s each** visits the source-call catalog. This mode deliberately overrides normal lifetimes.
- The [capture helper](mobile-capture.html) selects a deterministic state and exposes its ready/error status for screenshots.

Replay controls use local fixture callbacks. They do not run the source operations, approve real tools, grant OS permissions, delete data, or activate a real update. An OS-owned permission sheet is outside this app gallery.

## Evidence and scope

The 70 PNGs and [layout measurements](comparison-metrics.json) were captured on **2026-10-14 at 01:08 UTC**, from the notification implementation based on `7716c807947130c151c9fc58bd5218f1ede81e32`. The port starts from main at `ec4fa8397205997c5e098eb89686e3afc2040fe8`, which adds the About You and WhatsApp commits. These preserved images have **not been recaptured after the port**. The [manifest](comparison-manifest.json) records the original capture timestamp and both base commits.

The [source inventory](inventory.json) lists static source operations. [Replay data](replay-data.js) retains source identity and labels unresolved runtime text as sampled. Counts and source line numbers describe the generated inventory; they do not prove every backend response or runtime branch was exercised. The picture catalog is a representative presentation-state review, not a screenshot of every source call.

Regenerate source metadata from the repository root after changing notification producers:

```sh
bun scripts/check-notification-surfaces.ts --write
bun scripts/generate-notification-replay.ts
```

The generators update inventory and replay metadata. They do not refresh the PNGs or their capture provenance.

## Design references

These linked examples informed brevity, hierarchy, and actions. They are design references, not evidence of Ditto behavior. No third-party screenshots are bundled.

- [Luma: compact receipt](https://mobbin.com/screens/ef222d28-3226-4437-b7d3-66bac22fa061)
- [Tripadvisor: relevant next action](https://mobbin.com/screens/9fadffdd-3940-4d70-813e-e871c60123ed)
- [Jomo: concise announcement](https://mobbin.com/screens/36b89180-c868-427d-ae11-77f55736f2ca)
- [Fitbit: update expectation](https://mobbin.com/screens/9b8c3d26-fbcf-4154-af94-03420944083e)
- [Ro: readable history](https://mobbin.com/screens/3a78b2df-aebe-475c-89b6-df853ef212aa)
