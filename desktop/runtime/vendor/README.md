# Bounded provider runtime

Only the runtime dependency closure of desktop PR31's provider worker and ACP
fixture is retained here: 143 source files, 4,466,117 bytes at
ce5949545b3a1ca69f6e75d2b8b5a8ec4c687703. There is no upstream web/mobile
renderer, desktop application bootstrap, marketing app or reference checkout.
The root app remains ditto-app. Original source paths, hashes and revisions are
in docs/desktop-migration/sources/provider-runtime-port.json; MIT license is
retained beside the extracted modules.

Build with scripts/build-desktop-provider-runtime.mjs. Effect 4.0.0-rc.115 and
its Node platform layer are bundled into this process through npm aliases;
the main Electron process uses current Effect 4.0.5 transport modules. Never
pass Effect services or Context values across this process boundary. The
boundary is the private parent/child JSON pipe: start, events, approvals,
resume cursor, terminal result and cancellation.

The original paths are retained to keep source updates reviewable. The app
does not typecheck these vendored upstream modules against its different
runtime ABI; bundling and staged real-protocol fixtures check their runtime
closure. App-owned host/IPC/UI code is typechecked normally.

To update, choose an explicit source revision, compare the pinned module and
contract changes, recompute the closure, preserve source attribution/licenses,
and rerun all four provider fixture sessions, resume, approval denial,
cancellation and question-recovery tests. Reconcile upstream's later
provider-core/package boundaries deliberately. Do not replace this directory
with an application snapshot or add a dependency on the whole t3 package.
Current upstream transport reuse is separately pinned to
9e09926d97824179d97311d1a810c6b5bb60d2d1.
