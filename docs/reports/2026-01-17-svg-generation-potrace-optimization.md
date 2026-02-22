# SVG Generation & Potrace Optimization Report

**Author**: Peyton-Spencer\
**Date**: 2026-01-17\
**Topics Covered**: SVG generation, Potrace bitmap tracing, Bun shell API, PWA icon generation, Workbox caching

---

## Table of Contents

- [Executive Summary](#executive-summary)
- [Key Accomplishments](#key-accomplishments)
- [Technical Changes](#technical-changes)
- [Code References](#code-references)
- [Challenges & Solutions](#challenges--solutions)
- [Decisions Made](#decisions-made)
- [Testing & Iteration](#testing--iteration)
- [Dependencies & Breaking Changes](#dependencies--breaking-changes)
- [Next Steps](#next-steps)

---

## Executive Summary

Refactored the icon generation script from Node.js APIs to Bun's native primitives, achieving significant performance improvements through parallelization. Discovered and resolved a critical issue where `png2svg` was generating 12MB SVG files by tracing each pixel as a `<rect>` element. Replaced with **Potrace**, the industry-standard bitmap tracer, reducing the mask-icon SVG from 12MB to 16KB while producing proper vector paths suitable for Safari pinned tabs.

[back to top](#table-of-contents)

---

## Key Accomplishments

- Migrated `generate-icons.js` to TypeScript using Bun's native shell API (`Bun.$`)
- Achieved **6x performance improvement** by parallelizing ffmpeg commands with `Promise.all()`
- Reduced execution time from ~4-5s sequential to **0.36s parallel** (718% CPU utilization)
- Replaced `png2svg` with **Potrace** for proper bitmap-to-vector tracing
- Reduced mask-icon.svg from **12MB to 16KB** (750x smaller)
- Fixed Workbox build failure caused by oversized SVG exceeding cache limits

[back to top](#table-of-contents)

---

## Technical Changes

### Bun Shell API Migration

Replaced Node.js imports with Bun's faster native APIs:

| Node.js API                     | Bun Replacement             |
| ------------------------------- | --------------------------- |
| `execSync` from `child_process` | `Bun.$` shell API (async)   |
| `fs.existsSync()`               | `await Bun.file().exists()` |
| `fs.mkdirSync()`                | `await $\`mkdir -p ...\``   |
| `path.join()`                   | Template literals           |
| `fileURLToPath`                 | Not needed in Bun           |

### Parallel Execution Strategy

Commands that were previously sequential are now run in parallel:

```typescript
await Promise.all([
  // Independent commands run simultaneously
  ffmpeg(originalDittoIcon, "16:16", `${roundIconsDir}/favicon-16x16.png`),
  ffmpeg(originalDittoIcon, "32:32", `${roundIconsDir}/favicon-32x32.png`),
  // ... 20+ parallel operations

  // Dependent commands chain with .then()
  Promise.all([
    ffmpeg(originalDittoIcon, "16:16", `${roundIconsDir}/favicon-16x16.png`),
    ffmpeg(originalDittoIcon, "32:32", `${roundIconsDir}/favicon-32x32.png`),
  ]).then(() => $`ffmpeg ... ${roundIconsDir}/favicon.ico -y`.quiet()),
])
```

### SVG Generation: png2svg vs Potrace

**Problem with png2svg:**

- Creates a `<rect>` element for every single pixel
- Example output: `<rect fill="#072433" height="1px" width="1px" x="594" y="207" />`
- Results in 12MB files that are functionally rasterized, not vector

**Solution with Potrace:**

- Industry-standard bitmap tracer (used by Inkscape, etc.)
- Creates proper Bézier curve paths
- Example output: `<path d="M0 5120 l0 -5120 5120 0 ..."/>`
- Results in 16KB files with true vector graphics

**Command pipeline:**

```bash
ffmpeg -i input.png -pix_fmt gray -f image2pipe -vcodec ppm - | potrace -s - -o output.svg
```

This pipeline:

1. Uses ffmpeg to convert PNG to grayscale PPM format (streamed via pipe)
2. Pipes to Potrace which traces the bitmap into SVG paths
3. Outputs a clean, properly-vectorized SVG

[back to top](#table-of-contents)

---

## Code References

- Build Script: [`scripts/generate-icons.ts`](../../scripts/generate-icons.ts) - Refactored to Bun APIs with parallel execution
- Package Config: [`package.json`](../../package.json) - Updated script reference from .js to .ts
- Vite Config: [`vite.config.ts`](../../vite.config.ts) - Added globIgnores for mask-icon.svg as safeguard
- HTML Entry: [`index.html`](../../index.html) - Restored mask-icon link tag

[back to top](#table-of-contents)

---

## Challenges & Solutions

### Challenge 1: Bun Shell API Slower Than execSync

**Problem**: Initial refactor using sequential `await $\`...\``calls was slower than synchronous`execSync` due to shell interpreter overhead in each call.

**Solution**: Wrapped all independent ffmpeg commands in `Promise.all()` to run them in parallel, leveraging all CPU cores. Commands with dependencies use `.then()` chaining within the same Promise.all block.

**Result**:

- Sequential: ~4-5s (100% CPU)
- Parallel: 0.36s (718% CPU)

### Challenge 2: 12MB SVG Blocking Workbox Build

**Problem**: Build failed with error:

```
Assets exceeding the limit:
- icons/clear/mask-icon.svg is 12.9 MB, and won't be precached.
```

**Root Cause**: `png2svg` package creates pixel-by-pixel SVG traces, not proper vector graphics.

**Solution**:

1. Replaced `png2svg` with Potrace bitmap tracer
2. Added `globIgnores: ["**/mask-icon.svg"]` to workbox config as safeguard
3. Result: 16KB properly-vectorized SVG

### Challenge 3: Safari Mask-Icon Requirements

**Problem**: Safari pinned tabs require a monochrome SVG silhouette, not a full-color traced image.

**Solution**: Potrace naturally produces monochrome output. The pipeline converts to grayscale first, then traces, producing exactly what Safari needs.

[back to top](#table-of-contents)

---

## Decisions Made

| Decision                           | Rationale                                                      |
| ---------------------------------- | -------------------------------------------------------------- |
| Use Potrace over png2svg           | Potrace is the industry standard, produces proper vector paths |
| Keep globIgnores in workbox        | Safeguard in case SVG is regenerated with wrong tool           |
| Stream via pipe vs temp files      | Avoids disk I/O, cleaner pipeline                              |
| Parallel Promise.all vs sequential | 6x performance improvement                                     |
| TypeScript over JavaScript         | Better type safety, Bun handles both equally well              |

[back to top](#table-of-contents)

---

## Testing & Iteration

### Tests Performed

- **Performance Benchmarks**: Compared execution time before/after parallelization
  - Result: 0.36s vs ~4-5s (6x improvement) ✅
- **SVG Quality Check**: Verified Potrace output contains proper `<path>` elements
  - Result: Clean vector paths, 16KB file size ✅
- **Build Verification**: Confirmed Workbox build succeeds with new SVG
  - Result: No size limit errors ✅

### Iteration Cycles

| Iteration | Focus             | Changes                                   | Result             |
| --------- | ----------------- | ----------------------------------------- | ------------------ |
| 1         | Bun API migration | Replace Node.js APIs with Bun equivalents | Working but slower |
| 2         | Parallelization   | Wrap in Promise.all()                     | 6x faster          |
| 3         | SVG fix           | Replace png2svg with Potrace              | 750x smaller SVG   |

[back to top](#table-of-contents)

---

## Dependencies & Breaking Changes

### Dependencies Added

- **potrace** (system package via Homebrew) - Bitmap tracing for SVG generation
  - Install: `brew install potrace`
  - Note: CI runners may need this installed if regenerating icons

### Dependencies Removed

- **png2svg** (bunx package) - No longer used due to poor output quality

### Breaking Changes

- `generate-icons.js` renamed to `generate-icons.ts`
- Requires Potrace to be installed for mask-icon generation
- Icons are git-tracked, so CI doesn't need to regenerate them

[back to top](#table-of-contents)

---

## Next Steps

1. **Document Potrace requirement** in project README or CONTRIBUTING.md
2. **Consider adding Potrace to CI** if icon regeneration is needed in pipelines
3. **Explore SVGO optimization** to further reduce SVG size if needed
4. **Add icon generation to pre-commit hook** to ensure icons stay in sync
5. **Consider caching ffmpeg outputs** for faster subsequent runs

[back to top](#table-of-contents)
