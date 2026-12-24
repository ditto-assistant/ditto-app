# Business editor verification — 2026-10-06

Tested checkout: `/Users/gothard/.codex/worktrees/v2-clean-oct05/ditto-app`, branch `codex/v2-design-language`, based on `ca85b8ecd`. This is the checkout serving localhost:3000. Changes remain uncommitted. Original user documents and workbook were not edited.

## Results

- 282 tests passed in 13 suites covering workbook components, real XLSX fixtures, workbook operations/formulas, legacy snapshots, file preview, Library directory, document pagination, downloads, document fixtures and DOCX.
- 41 document-engine tests passed separately, including a new 1,000-heading, 20-table edit/serialize/reopen stress case (117,166 bytes of Markdown; 1.743 seconds in the test environment).
- Full typecheck passed. Lint returned 0 errors and 10 warnings. Production build passed again after the final CSS touch-target adjustment (exit 0).
- The synthetic 5,000-row, 45,000-cell workbook retained formulas, formatting and calculated values through export/import. The test independently inspected sheet XML for the final formula and cached result, rather than relying only on our importer.
- Invalid workbook bytes were rejected.

## Bugs fixed

1. A read-only workbook could offer an AI editing request. Requests and application now check file and graph write access.
2. Graph write access could be revoked during an upload, but the client would still update the Library entry afterward. A second permission check now runs immediately before that mutation. The local workbook remains recoverable.
3. Every formula constructed a fresh parser. Parsers are now reused per sheet and recursion depth, preserving nested formula isolation. On the same synthetic fixture the first before/after runs changed calculation from 6.569 seconds to 0.744 seconds and export/import from 12.351 seconds to 1.702 seconds. A subsequent run measured 0.564/1.302 seconds. These are local measurements, not production latency guarantees.
4. Mobile column-resize controls and Add sheet had undersized touch targets. They now provide at least 44px targets; frozen-row positioning follows the taller mobile header.

## Live browser checks on localhost:3000

Disposable QA artifact: `1c155d5c-389e-432a-8d65-1a30f5e465b4`, owner main, Untitled.xlsx.

- Created through Library → New spreadsheet.
- Pasted a small TSV with formulas. Totals were 24, 20 and 44.
- Requested a real AI edit changing only B2 from 12 to 15. The review showed exactly one cell change. Applying and redo produced B2=15, D2=30, D4=50; undo restored 12/24/44. D2 retained `=B2*C2`.
- ArrowRight moved focus from D2 to E2.
- Saved the workbook through the real upload/Library mutation flow; the UI reported Saved to Library.
- At 390 × 844, the document width was 390px, with horizontal scrolling confined to the grid/toolbar. Resize targets measured 44 × 44 after the fix.
- Added Sheet2 with the keyboard, pasted 45,000 cells across 5,000 rows, navigated to I5000, observed 180000, changed A5000 to 7, and observed I5000=175007. Saved to Library.
- Reloaded the workbook after saving, selected Sheet2, and verified I5000=175007 with its original `=SUM(A5000:H5000)` formula. This reload also has access to the local IndexedDB draft, so it is not an independent server-only reopen proof.
- A development-only Pulse overlay intercepted an Add sheet pointer click on mobile. Keyboard activation worked. This overlay is not evidence of production behavior; its overlap remains a development QA limitation.

## Failure and permission tests (simulated dependencies)

Seven real-component tests cover read-only save, failed-upload retry, revocation during upload, read-only AI request, stale AI response after intervening edits, local IndexedDB recovery after failed Library update, and revocation while AI is open. The component and local storage are exercised; network responses and graph permissions are controlled test doubles.

## Accessibility sampling

170 semantic foreground/background token pairs across 10 theme-mode blocks met 4.5:1, with a minimum sampled ratio of 4.99:1. This is token-level contrast sampling, not a full WCAG audit. Live keyboard cell navigation and mobile target geometry were checked.

## Remaining acceptance checks

These are not marked passed:

- Actual offline/throttled-network disconnection, reconnect and browser termination during a real upload.
- Opening exported files in Microsoft Excel and Google Sheets, then importing their edits back. Our XLSX/XML round trips do not prove those applications' behavior.
- Physical iOS/Android touch keyboards, rotation, IME, Safari and screen-reader sessions. A viewport override does not test physical devices.
- Actual multi-page print/PDF output and font substitution in another app. Pagination/codec tests do not prove printer or external renderer output.
- Server authorization with separate Viewer/Editor accounts, including a real backend 403 after revocation. Client permission tests do not prove backend enforcement.
- Full keyboard traversal, screen-reader announcements and custom cell colors across every theme and editor surface.

No claim of complete Excel/Google Sheets feature parity is made by these checks.

## Evidence

- Desktop screenshot: `/private/tmp/ditto-workbook-qa-final.png`
- 390px mobile screenshot: `/private/tmp/ditto-workbook-qa-mobile.png`
- Combined suite log: `/private/tmp/business-editor-final-tests.log`
- Document stress log: `/private/tmp/document-long-test.log`
- Final build log: `/private/tmp/business-editor-final-css-build.log`
- Typecheck log: `/private/tmp/business-editor-typecheck.log`
- Lint log: `/private/tmp/business-editor-lint.log`

## Isolated PR integration verification

The PR stack is based on `codex/document-editor-experience-20261005` (#3201), retaining its existing dependency and upstream changes. The document follow-up passed 252 tests in six suites. The engine slice passed 62 tests in six suites. The editor integration passed 262 tests in 11 suites, its full typecheck and production build. These suite totals overlap and must not be added together.
