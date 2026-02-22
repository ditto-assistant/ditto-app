# CSS Cleanup Analysis - Unused Styles Investigation

**Author**: Peyton-Spencer\
**Date**: 2026-01-11\
**Topics Covered**: Unused CSS, dead styles, CSS variables, MemoryNetwork cleanup

---

## Table of Contents

- [Executive Summary](#executive-summary)
- [Key Findings](#key-findings)
- [Detailed Analysis](#detailed-analysis)
- [Code References](#code-references)
- [Recommendations](#recommendations)
- [Next Steps](#next-steps)

---

## Executive Summary

Investigation of unused CSS in the ditto-app codebase revealed several categories of dead or problematic styles. The primary issue is ~200 lines of unused "TableView" styles preserved in MemoryNetwork.css from a deleted component. Additionally, several CSS variables are referenced but never defined, which may cause rendering issues.

**Key Metrics:**

- ~200 lines of unused CSS in MemoryNetwork.css (6% of 3,214-line file)
- 4 undefined CSS variables being referenced
- Duplicate minimap styling that could be consolidated

[back to top](#table-of-contents)

---

## Key Findings

### HIGH Priority Issues

1. **Unused TableView Styles** (MemoryNetwork.css lines 1886-2132)
   - ~200 lines of CSS for deleted TableView component
   - Classes include: `.memory-node`, `.memory-table`, `.memory-view-button`, `.memory-delete-button`
   - Grep verification: Zero matches in any `.tsx` files

2. **Undefined CSS Variables**
   - `--primary-rgb` - Used in SlidingMenu.css but never defined
   - `--primary-hover` - Used in WhatsNew.css but never defined
   - `--gradient-start-color` - Used in ChatFeed.css, WidescreenLayout.css
   - `--gradient-end-color` - Used in ChatFeed.css, WidescreenLayout.css

### MEDIUM Priority Issues

3. **Duplicate Minimap Styling**
   - `.memory-minimap-overlay` (lines 48-145) and `.memory-minimap-docked` (lines 152-248)
   - Nearly identical rule sets (~96 lines each)
   - Could be consolidated using shared base class

4. **Unused Lock Icon Styles**
   - `.lock-icon` in SlidingMenu.css (lines 143-145)
   - Defined with `display: none` but never used

### LOW Priority Issues

5. **Minimal CSS Files**
   - `MemoryControlsModal.css` - Only 11 lines, mostly comments
   - `layout.css` - Only 9 lines with two simple class definitions

[back to top](#table-of-contents)

---

## Detailed Analysis

### 1. Unused TableView Styles (MemoryNetwork.css)

The CSS file contains a large section commented as "Original TableView styles preserved" starting at line 1886. These styles were for a TableView component that has since been deleted.

**Affected Classes:**

```css
.memory-node { ... }              /* lines 1887-2029 */
.memory-node-content { ... }
.memory-node-header { ... }
.memory-node-info { ... }
.memory-children-container { ... }
.memory-table { ... }             /* line 2089 */
.memory-view-button { ... }       /* lines 2103-2117 */
.memory-delete-button { ... }     /* lines 2118-2132 */
```

**Verification:** Grep search for these classes returns zero matches in any component files.

### 2. Undefined CSS Variables

| Variable                 | Used In                                               | Should Be                                     |
| ------------------------ | ----------------------------------------------------- | --------------------------------------------- |
| `--primary-rgb`          | SlidingMenu.css (lines 99-100, 108-109)               | `37, 99, 235` (light) / `54, 132, 201` (dark) |
| `--primary-hover`        | WhatsNew.css (line 82)                                | Needs definition or use existing variable     |
| `--gradient-start-color` | ChatFeed.css (line 18), WidescreenLayout.css (line 7) | Needs definition                              |
| `--gradient-end-color`   | ChatFeed.css (line 19), WidescreenLayout.css (line 8) | Needs definition                              |

These undefined variables will fall back to invalid values, potentially breaking gradients and rgba() colors.

### 3. Duplicate Minimap Styling

The overlay and docked minimap variants share nearly identical internal structure:

```css
.memory-minimap-overlay { ... }     /* 97 lines */
.memory-minimap-docked { ... }      /* 96 lines */
```

Both define identical:

- `.memory-minimap-graph`
- `.memory-minimap-expand`
- `:hover`, `:active` states
- Light-mode variants

**Recommendation:** Create `.memory-minimap-base` shared class.

[back to top](#table-of-contents)

---

## Code References

### Files with Issues

| File                                                                                       | Lines           | Issue                                          |
| ------------------------------------------------------------------------------------------ | --------------- | ---------------------------------------------- |
| [`src/components/modals/MemoryNetwork.css`](../../src/components/modals/MemoryNetwork.css) | 1886-2132       | Unused TableView styles                        |
| [`src/components/modals/MemoryNetwork.css`](../../src/components/modals/MemoryNetwork.css) | 48-248          | Duplicate minimap styles                       |
| [`src/components/ui/SlidingMenu.css`](../../src/components/ui/SlidingMenu.css)             | 99-109, 143-145 | Undefined `--primary-rgb`, unused `.lock-icon` |
| [`src/components/WhatsNew/WhatsNew.css`](../../src/components/WhatsNew/WhatsNew.css)       | 82              | Undefined `--primary-hover`                    |
| [`src/components/ChatFeed.css`](../../src/components/ChatFeed.css)                         | 18-19           | Undefined gradient variables                   |
| [`src/components/WidescreenLayout.css`](../../src/components/WidescreenLayout.css)         | 7-8             | Undefined gradient variables                   |
| [`src/styles/variables.css`](../../src/styles/variables.css)                               | -               | Missing variable definitions                   |

### CSS File Statistics

| File                 | Size        | Status                   |
| -------------------- | ----------- | ------------------------ |
| MemoryNetwork.css    | 3,214 lines | ~200 lines unused        |
| global.css           | 210 lines   | Clean                    |
| variables.css        | 413 lines   | Missing some definitions |
| ChatFeed.css         | 217 lines   | Uses undefined variables |
| WidescreenLayout.css | 498 lines   | Uses undefined variables |
| MarkdownRenderer.css | 887 lines   | Clean                    |

[back to top](#table-of-contents)

---

## Recommendations

### Immediate Actions (HIGH Priority)

1. **Delete TableView styles** from MemoryNetwork.css (lines 1886-2132)
   - ~200 lines of dead CSS
   - No risk - verified unused

2. **Define missing CSS variables** in variables.css:

   ```css
   :root {
     --primary-rgb: 37, 99, 235;
     --primary-hover: #1d4ed8;
     --gradient-start-color: var(--background);
     --gradient-end-color: transparent;
   }

   .dark {
     --primary-rgb: 54, 132, 201;
     --primary-hover: #2563eb;
   }
   ```

3. **Remove `.lock-icon`** from SlidingMenu.css (lines 143-145)

### Future Improvements (MEDIUM Priority)

4. **Consolidate minimap styles** using CSS nesting or shared base class

5. **Move animation classes** (`.animate-slide-*`) from MemoryNetwork.css to a dedicated animations file

### Low Priority

6. Consider consolidating or removing trivial CSS files

[back to top](#table-of-contents)

---

## Next Steps

1. Create a PR to delete the unused TableView styles (~200 lines reduction)
2. Add missing CSS variable definitions to variables.css
3. Remove the unused `.lock-icon` rule
4. Consider adding a CSS linting tool to catch undefined variables

### Related Reports

- [Dead Code Analysis (2025-11-16)](./2025-11-16-dead-code-analysis-and-removal.md) - First mentioned TableView removal
- [Dead Code Cleanup with Knip (2026-01-11)](./2026-01-11-dead-code-cleanup-knip.md) - JavaScript/TypeScript cleanup

[back to top](#table-of-contents)
