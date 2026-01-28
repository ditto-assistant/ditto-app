# Remove AI code slop

Check the diff against main and remove all AI-generated slop introduced in this branch.

**Slop = inconsistent with surrounding code.** Look for:

- Comments a human wouldn't add, that won't make sense without other context, are superflous, or don't match file style
- Defensive checks/try-catch abnormal for that area (especially on trusted internal paths)
- Type workarounds (`as any`, casts) instead of fixing the actual types
- Verbose names, unnecessary abstractions, over-engineered patterns, antipatterns
- Patches to generated files (`ts-client/`, `*.pb.go`, `*.pulsar.go`) — edit the source and regenerate
- Obviously amateurish code which should be refactored before being merged, placeholders and implementations that aren't production ready. This is a widely used financial application so the standard must be very high.

**Go:** Per "100 Go Mistakes" (Harsanyi) — early returns, short names, accept interfaces/return structs, `errors.Is`/`As` over type assertions. **Never panic on user-triggerable conditions** (panics halt the chain).

**TypeScript:** Per "Effective TypeScript" (Vanderkam) — `as any`, redundant `?.` chains, try-catch around non-throwing code. Use `bun`, not npm/node.

**Rust:** Per "Rust for Rustaceans" (Gjengset) — gratuitous `.clone()`, `unwrap()` with excuse comments, over-matched enums

**Python:** Per "Effective Python" (Slatkin) — bare `except Exception`, type hints on obvious locals, classes where functions suffice

Report with a 1-3 sentence summary of changes.
