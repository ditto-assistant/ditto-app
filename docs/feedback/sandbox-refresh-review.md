# Feedback refresh sandbox review

October 15 final result: independent preserving integration and patch applicability checks pass, but the continuous soak failed twice due host timing interruptions. A broad earlier filter also mistakenly invoked a legacy cleanup helper on a separate test instance. Read hourly-soak-review.md in the backend review for the verified preservation boundary, audit and outstanding work. This supersedes any earlier implication that the continuous test or all preservation requirements were completed.

Current October 14 cadence update: source reconciliation is hourly at 09:00 through 21:00 inclusive daily in America/Toronto. Visible app views still read the latest cached status every minute and on return. These reads do not trigger source reconciliation. A release change after the last evening check can remain undiscovered until the following morning. This supersedes earlier 15 minute acceptance language below. The current real time soak and hourly integration review are recorded in the backend hourly review. Production is unchanged and all fixtures remain retained.

The existing branch retains the Resolved label change and adds foreground refresh to useFeedbackReports, useFeedbackSummary and submitted report detail queries. The interval is one minute while observed. Hidden browser tabs do not poll; focus rechecks stale data. Draft detail queries are protected from interval/focus refresh so editing stays stable. Settings mounts FeedbackTabContent only for the active feedback section.

Verification: four tests pass in src/hooks/useFeedbackReports.test.tsx. They prove initial cached submission behavior, server status/count changes reaching mounted views without a reload, polling pausing while hidden and resuming on return, and draft detail protection. Targeted oxlint passes with zero warnings/errors. Full tsgo typecheck passes. git diff --check passes.

Receipts: .tmp/feedback-refresh-tests-final.txt and .tmp/feedback-refresh-typecheck.txt. Dependencies were installed from the frozen lockfile with lifecycle scripts disabled. No paid APIs or production changes were used.

The local simulator runs on http://127.0.0.1:43117/ with mocked authentication/API responses. Initial browser navigation/control timed out during dependency optimization; after recovery, the app surface remained blank with no captured console error. Visual preview acceptance has not been established. Keep this distinct from the passing hook tests and full typecheck.

Backroom refresh, full linked backend/browser acceptance, authoritative release sources and current main review remain open. No remote PR, push, merge or deployment is claimed. DITTO-626 remains In Progress. All prior files and retained backend fixture data are preserved.

## Subsequent preview verification

The initial blank startup is no longer the current result. A retained local diagnostic HTML entry surfaced no startup error and eventually rendered the fake data application. The simulator build with devtools disabled then completed successfully; .tmp/feedback-simulator-build.txt is the receipt. Its output is retained at .tmp/feedback-built-preview with output cleanup disabled, and it is served only on http://127.0.0.1:43118/.

Browser verification on the built preview confirmed the feedback list shows two open reports, zero drafts and one resolved report. The in progress report remains in progress. The resolved list row and opened detail both show Resolved rather than Shipped. The preexisting lifecycle and engineering badges are both present. The detail contains only synthetic user report content, with no private engineering links visible. This is consumer UI verification using fake data, not proof of release availability or a full backend/Backroom integration.

Screenshots are retained at .tmp/feedback-resolved-detail.jpg, .tmp/feedback-resolved-detail-clean.jpg and .tmp/feedback-built-resolved-detail.jpg. The diagnostic entry .tmp/feedback-startup-diagnostic.html and all build/test data are preserved. No new functional source change was needed for startup recovery. No spending or production change occurred.
