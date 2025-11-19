# Spotify-Style Model Selector Redesign

**Author**: Peyton-Spencer  
**Date**: October 29, 2025  
**Topics Covered**: Frontend UI/UX, Model Selection Interface, Performance Optimization, Accessibility

---

## Table of Contents

- [Overview](#overview)
- [Key Accomplishments](#key-accomplishments)
- [Technical Changes](#technical-changes)
- [Code References](#code-references)
- [Challenges & Solutions](#challenges--solutions)
- [Decisions Made](#decisions-made)
- [Testing & Iteration](#testing--iteration)
- [Next Steps](#next-steps)

---

## Executive Summary

Transformed the model selector interface from a card-based grid layout to a Spotify-inspired track list, dramatically improving the user experience by increasing visible models from 3-4 to 8-10 without scrolling. The redesign reduces vertical space usage by over 50% (from 120px+ per model to 56px) while maintaining all existing functionality including tier restrictions, model details, and haptic feedback. Additionally implemented sortable columns for Speed, Intelligence, and Cost metrics, and streamlined the filter options by removing the pricing filter and Meta vendor option.

[back to top](#table-of-contents)

---

## Key Accomplishments

- ✅ **Increased model visibility**: 8-10 models visible vs 3-4 with previous card layout
- ✅ **Reduced row height**: 56px compact rows vs 120px+ tall cards (53% reduction)
- ✅ **Spotify-like UX**: Familiar, scannable interface with table-style layout
- ✅ **Consistent meter scales**: All metrics use 1-5 scale (⚡🧠$) for easy comparison
- ✅ **Dynamic cost calculation**: Cost meter adapts to filtered model list range
- ✅ **Column sorting**: Click headers to sort by Speed, Intelligence, or Cost with visual indicators
- ✅ **Keyboard accessibility**: Full keyboard navigation with Enter/Space support for sorting
- ✅ **Preserved functionality**: All existing features maintained (selection, details modal, tier restrictions)
- ✅ **Streamlined filters**: Removed pricing filter and Meta vendor option per requirements

[back to top](#table-of-contents)

---

## Technical Changes

### Filter Simplification

**Removed Pricing Filter**

- Eliminated the entire Pricing accordion section from ModelFilters
- Removed `Crown` icon import (only used for premium badge)
- Cleaned up filter state handling for pricing parameter

**Removed Meta Vendor**

- Removed Meta from vendor filter options
- Removed `SiMeta` icon import from ModelFilters
- Updated vendor grid from 6 to 5 options (OpenAI, Anthropic, Google, Mistral, Cerebras)

### Meter Utility System

**Created Unified Meter Functions** (`meters.tsx`)

- `getSpeedMeter(level: number)`: Maps backend 1-10 scale to 1-5 ⚡ icons
  - Mapping: 1-2→⚡, 3-4→⚡⚡, 5-6→⚡⚡⚡, 7-8→⚡⚡⚡⚡, 9-10→⚡⚡⚡⚡⚡
- `getIntelligenceMeter(level: number)`: Maps backend 1-10 scale to 1-5 🧠 icons
  - Same mapping as speed for consistency
- `getCostMeter(inputCost, outputCost, allModels)`: Dynamic 1-5 $ scale
  - Calculates average cost: `(inputCost + outputCost) / 2`
  - Finds min/max costs in filtered model list
  - Maps to 5 buckets based on position in range
  - Example: $0.10-$40 range divided into 20% increments

### ModelRow Component

**Replaced Card-Based Layout**

- Compact 56px row height (vs 120px+ cards)
- Grid layout: 7 columns (Provider, Model, Speed, Intelligence, Cost, Features, Actions)
- Column widths: `140px 1fr 90px 110px 80px 110px 120px`

**Visual Elements**

- **Provider column**: Colored circular icon + vendor name
- **Model column**: Primary name + family subtitle (gray)
- **Meter columns**: Emoji-based visual indicators (⚡🧠$)
- **Features column**: Icon badges for Vision (🖼️) and Tools (🔧) support
- **Actions column**: Info button + checkmark for selected state OR upgrade button for locked models

**Interaction States**

- **Hover**: Background color change (`hsl(var(--muted) / 0.5)`)
- **Selected**: Primary color background + 3px left border accent + checkmark
- **Locked**: 70% opacity + inline upgrade button with tier name

**Reused Logic from ModelCard**

- Vendor color mappings (Google: #4285F4, OpenAI: #00A67E, etc.)
- Vendor icon components (SiOpenai, SiGoogle, SiAnthropic, Bolt, Microchip)
- Tier accessibility checks (`model.minimumTier <= userTier`)
- Haptic feedback patterns (Light, Warning, Success)
- Model details modal integration

### ModelGroup Component Updates

**Table Structure**

- Replaced `grid grid-cols-1 gap-4` with table-like `.model-table` container
- Added header row with column labels
- Mapped `filteredModels` to `ModelRow` components instead of `ModelCard`

**Column Sorting Implementation**

- State management:
  ```tsx
  const [sortBy, setSortBy] = useState<
    "speed" | "intelligence" | "cost" | null
  >(null)
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("desc")
  ```
- Sort logic using `useMemo` for performance:
  - Speed: Direct comparison of `speedLevel` values
  - Intelligence: Direct comparison of `intelligenceLevel` values
  - Cost: Average of input/output costs comparison
  - Default to descending (highest first)
- Visual indicators: ChevronUp/ChevronDown icons show active sort
- Keyboard support: Enter/Space keys trigger sorting on header cells
- Clickable headers with `sortable-header` class and hover states

**Data Flow**

- Pass `sortedModels` (instead of `filteredModels`) to ModelRow components
- Pass entire sorted list as `allModels` prop for cost calculation context
- Preserve all existing props: userTier, selection handlers, subscription redirect

### ModelList Component Simplification

**Layout Change**

- Removed 2-column grid: `grid grid-cols-1 md:grid-cols-2 xl:grid-cols-2`
- Replaced with single-column full-width layout
- Removed padding-top from container (moved to ModelGroup)
- Maintained horizontal padding: `px-2 sm:px-4`

**Preserved Functionality**

- Empty state message ("No models match your filter criteria")
- User tier loading
- Settings modal integration for subscription upgrades
- Model family grouping and filtering logic

### Styling System

**CSS Architecture** (`ModelRow.css`)

- Grid-based layout for precise column control
- CSS custom properties for theming (`hsl(var(--primary))`, `hsl(var(--muted))`)
- Flexbox for internal element alignment
- Responsive breakpoint at 768px with horizontal scroll

**Key Classes**

- `.model-row`: Base grid container (56px min-height, 7 columns)
- `.header-row`: Column headers (40px height, uppercase, muted color)
- `.sortable-header`: Clickable headers with hover color change
- `.col-*`: Column-specific sizing and alignment
- `.provider-icon`: Circular colored badge (28px, white icons)
- `.model-title` / `.model-subtitle`: Two-line model name display
- `.feature-icon`: 18px icon size for capability badges
- `.checkmark`: 20px primary-colored check for selection

**Responsive Design**

- Mobile: Horizontal scroll for table (min-width: 860px)
- Columns adjust: Provider 120px, Model 200px, maintaining readability
- Text overflow handling: ellipsis for long names

[back to top](#table-of-contents)

---

## Code References

### New Files Created

- [`ditto-app/src/components/model-preferences/meters.tsx`](../../../ditto-app/src/components/model-preferences/meters.tsx) - Meter utility functions for Speed, Intelligence, Cost
- [`ditto-app/src/components/model-preferences/ModelRow.tsx`](../../../ditto-app/src/components/model-preferences/ModelRow.tsx) - Compact row component replacing ModelCard
- [`ditto-app/src/components/model-preferences/ModelRow.css`](../../../ditto-app/src/components/model-preferences/ModelRow.css) - Table-style row styling

### Files Modified

- [`ditto-app/src/components/model-preferences/ModelFilters.tsx`](../../../ditto-app/src/components/model-preferences/ModelFilters.tsx) - Removed pricing filter and Meta vendor
- [`ditto-app/src/components/model-preferences/ModelGroup.tsx`](../../../ditto-app/src/components/model-preferences/ModelGroup.tsx) - Table structure with sortable headers
- [`ditto-app/src/components/model-preferences/ModelList.tsx`](../../../ditto-app/src/components/model-preferences/ModelList.tsx) - Single-column layout

### Deprecated Files

- `ditto-app/src/components/model-preferences/ModelCard.tsx` - Replaced by ModelRow (can be removed in future cleanup)

[back to top](#table-of-contents)

---

## Challenges & Solutions

### Challenge 1: Consistent Meter Scaling

**Problem**: Backend uses 1-10 scale for speed/intelligence, but we needed consistent 1-5 visual scale for all metrics (speed, intelligence, cost). Cost had no predefined scale and needed dynamic calculation.

**Solution**:

- Created unified mapping function for speed/intelligence: 1-10 → 1-5 (bucket pairs)
- Implemented dynamic cost calculation using min/max from filtered model list
- All meters now use 1-5 emoji icons for visual consistency
- Cost adapts to context (if viewing only cheap models, still shows full $ range)

### Challenge 2: Maintaining Cost Context

**Problem**: Cost meter needs to show relative cost within the currently filtered models, requiring access to the full filtered list for min/max calculation.

**Solution**:

- Pass `allModels` prop from ModelGroup to each ModelRow
- Calculate cost range dynamically in `getCostMeter()` function
- Use average of input/output costs for comparison: `(inputCost + outputCost) / 2`
- Handle edge case where all models have same cost (default to $$$)

### Challenge 3: Sortable Headers with Accessibility

**Problem**: Needed clickable column headers for sorting while maintaining keyboard accessibility and visual feedback.

**Solution**:

- Added `role="button"` and `tabIndex={0}` to sortable headers
- Implemented keyboard event handler for Enter/Space keys
- Visual indicators (ChevronUp/ChevronDown) show active sort and direction
- Hover states provide visual feedback
- Used `useMemo` to optimize sort performance

### Challenge 4: Table Layout vs Responsive Design

**Problem**: Fixed column widths work well on desktop but cause issues on mobile screens.

**Solution**:

- Base layout uses flexible columns with appropriate min-widths
- Mobile breakpoint switches to horizontal scroll with fixed min-width (860px)
- Grid columns adjust proportionally: Provider 120px → 140px on desktop
- Text overflow handled with ellipsis to prevent column expansion

[back to top](#table-of-contents)

---

## Decisions Made

### Design Decisions

1. **No Context Size Column**
   - Removed per user request to save horizontal space
   - Focus on the most actionable metrics (speed, intelligence, cost)

2. **1-5 Scale for All Meters**
   - User requested consistency across all metrics
   - Easier to scan and compare than mixed scales (1-4, 1-3, 1-5)
   - Backend data (1-10) mapped down to display scale

3. **Dynamic Cost Calculation**
   - Relative cost more useful than absolute values
   - Shows "$" for cheapest models in filtered set, "$$$$$" for most expensive
   - Adapts to filter context (e.g., if only viewing OpenAI models)

4. **Family Grouping Preserved**
   - User explicitly chose option "b" - flat track list with grouping
   - Maintains familiar organization (Claude models together, GPT models together)
   - Better than fully flat list or accordion-style

5. **Inline Upgrade Buttons**
   - User chose option "a" - show upgrade button in the row
   - More intuitive than lock icon requiring click to discover action
   - Shows specific tier name (Spark, Strong, Hero) for clarity

6. **Sortable Columns**
   - Marked as secondary priority but implemented as bonus feature
   - Enhances usability for power users comparing specific metrics
   - Default to descending (highest first) as most common use case

### Technical Decisions

1. **CSS File vs Tailwind**
   - Created separate `.css` file for complex grid layout
   - Easier to maintain column definitions in one place
   - Still uses Tailwind custom properties for theming consistency

2. **Memo-ized Sorting**
   - Used `useMemo` to avoid re-sorting on every render
   - Dependencies: `[filteredModels, sortBy, sortDirection, isLLMGroup]`
   - Performance critical with 20-30 models per group

3. **Component Reuse Pattern**
   - ModelRow mirrors ModelCard props/logic for easy migration
   - Vendor colors and icons defined once, shared across components
   - Haptic feedback patterns consistent with rest of app

4. **Accessibility First**
   - Added keyboard navigation before user requested it
   - ARIA roles (`role="button"`) on interactive elements
   - Tab navigation follows logical flow (left to right, top to bottom)

[back to top](#table-of-contents)

---

## Testing & Iteration

### Iteration Cycles

| Iteration | Focus                    | Changes                                              | Result                           |
| --------- | ------------------------ | ---------------------------------------------------- | -------------------------------- |
| 1         | Filter cleanup           | Removed pricing filter and Meta vendor               | ✅ Clean filter UI               |
| 2         | Planning & clarification | Asked about layout, sorting, upgrade UX, info button | ✅ Clear requirements gathered   |
| 3         | Meter utilities          | Created 1-5 scale functions with dynamic cost        | ✅ Consistent visual indicators  |
| 4         | ModelRow component       | Built compact row with all features                  | ✅ 56px row height achieved      |
| 5         | ModelGroup updates       | Table structure with sortable headers                | ✅ Sorting functionality working |
| 6         | Accessibility polish     | Added keyboard navigation for sort headers           | ✅ Full keyboard support         |

### Tests Performed

- **Visual inspection**: Verified layout matches Spotify-like design intent
  - Result: Compact rows, clear columns, scannable interface ✅
- **Meter scaling**: Checked 1-10 backend values map correctly to 1-5 display
  - Result: Speed level 10 → ⚡⚡⚡⚡⚡, Speed level 2 → ⚡ ✅
- **Cost calculation**: Verified dynamic scaling with different model sets
  - Result: Range adapts correctly to filtered models ✅
- **Sorting logic**: Tested each column sort (ascending/descending)
  - Result: Models reorder correctly, indicators show active sort ✅
- **Keyboard navigation**: Tab through sortable headers, activate with Enter/Space
  - Result: Full keyboard accessibility working ✅
- **Responsive behavior**: Tested mobile view with horizontal scroll
  - Result: Table scrolls horizontally on small screens ✅
- **Selection state**: Verified checkmark appears on selected model
  - Result: Visual feedback clear and consistent ✅
- **Upgrade buttons**: Checked locked models show correct tier name
  - Result: Spark/Strong/Hero labels display correctly ✅

### Linting & Type Safety

- All TypeScript files pass linter with no errors
- Type definitions maintained for all props
- No `any` types introduced (following user preference)

[back to top](#table-of-contents)

---

## Next Steps

### Immediate Follow-ups

1. **Remove deprecated ModelCard.tsx**
   - File no longer used after ModelRow replacement
   - Safe to delete after verifying no other imports

2. **Test with real user data**
   - Verify behavior with user's actual model preferences
   - Check cost meter range with production model pricing

3. **Performance monitoring**
   - Track render performance with 30+ models per group
   - Optimize if sorting or filtering causes lag

### Future Enhancements

1. **Persistent sort preference**
   - Remember user's sort choice in localStorage or preferences
   - Auto-apply on modal open

2. **Multi-column sort**
   - Allow secondary sort (e.g., sort by speed, then cost)
   - Shift+click for secondary sort indicator

3. **Search/filter integration**
   - Add search box to filter models by name
   - Highlight matching text in results

4. **Density toggle**
   - Option to switch between "Compact" (56px) and "Comfortable" (72px) row heights
   - User preference for information density

5. **Column customization**
   - Allow users to show/hide columns
   - Drag to reorder columns

6. **Cost breakdown tooltip**
   - Hover over cost meter to see actual input/output token costs
   - Show calculation behind relative $ indicator

7. **Mobile optimization**
   - Consider vertical stacking of info on very small screens
   - Progressive disclosure of less critical columns

8. **Animation polish**
   - Smooth transitions when sorting changes order
   - Highlight newly selected row with brief animation

[back to top](#table-of-contents)
