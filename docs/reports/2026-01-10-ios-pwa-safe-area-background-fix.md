# iOS PWA Safe Area Background Color Fix

**Author**: Peyton-Spencer\
**Date**: January 10, 2026\
**Topics Covered**: iOS PWA, Safe Area Styling, Theme Color Meta Tag, CSS Background Extension, Light Mode UI

---

## Table of Contents

- [Executive Summary](#executive-summary)
- [Key Accomplishments](#key-accomplishments)
- [Technical Changes](#technical-changes)
- [Code References](#code-references)
- [Challenges & Solutions](#challenges--solutions)
- [Decisions Made](#decisions-made)
- [Testing & Iteration](#testing--iteration)
- [Next Steps](#next-steps)
- [Sources](#sources)

---

## Executive Summary

Fixed an iOS PWA visual issue where the bottom safe area (home indicator bar) displayed pure white in light mode instead of matching the app's gradient off-white theme. Dark mode worked correctly because it used a solid color throughout. The fix involved extending the CSS background into the safe area using established iOS PWA techniques, updating the `theme-color` meta tag to match the gradient's base color, and adding `background_color` to the PWA manifest.

[back to top](#table-of-contents)

---

## Key Accomplishments

- Researched iOS PWA safe area color control mechanisms via web search
- Identified root cause: CSS background not extending into safe area + mismatched theme-color meta tag
- Implemented CSS fix using `min-height: calc(100% + env(safe-area-inset-top))` and `background-attachment: fixed`
- Updated theme-color meta tag from `#f8f9fa` to `#ffffff` for light mode
- Added `background_color` property to PWA manifest
- Restructured SendMessage.tsx component to properly handle safe area padding
- Ensured no regression to existing keyboard viewport handling documented in mobile-viewport-keyboard-fix.md

[back to top](#table-of-contents)

---

## Technical Changes

### CSS Background Extension (`global.css`)

Added properties to both light and dark mode html/body rules to extend the background into the iOS safe area:

```css
html:not(.dark),
html:not(.dark) body {
  background: linear-gradient(...), rgba(255, 255, 255, 1);
  min-height: calc(100% + env(safe-area-inset-top));
  background-attachment: fixed;
}

html.dark,
html.dark body {
  background: #121212;
  min-height: calc(100% + env(safe-area-inset-top));
  background-attachment: fixed;
}
```

### Theme Color Meta Tag (`theme-provider.tsx`)

Changed the dynamically-set theme-color for light mode from `#f8f9fa` (grayish off-white) to `#ffffff` (pure white) to match the gradient's base color:

```typescript
themeColorMeta.setAttribute(
  "content",
  resolvedTheme === "light" ? "#ffffff" : "#121212"
)
```

### PWA Manifest (`vite.config.ts`)

Updated manifest configuration:

- Changed `theme_color` from `#000000` to `#121212` (matches dark mode)
- Added `background_color: "#ffffff"` for PWA splash screen consistency

### SendMessage Component Structure

Restructured the component to use a wrapper div pattern:

- Outer div: Contains gradient background (extends to screen edge)
- Inner div: Contains safe area padding (pushes content above home indicator)

[back to top](#table-of-contents)

---

## Code References

- CSS: [`src/styles/global.css`](../../src/styles/global.css) - Added safe area background extension rules
- Theme Provider: [`src/components/theme-provider.tsx`](../../src/components/theme-provider.tsx) - Updated theme-color meta tag value
- Build Config: [`vite.config.ts`](../../vite.config.ts) - Added background_color to PWA manifest
- Component: [`src/components/SendMessage.tsx`](../../src/components/SendMessage.tsx) - Restructured for safe area padding
- Reference: [`docs/mobile-viewport-keyboard-fix.md`](../../docs/mobile-viewport-keyboard-fix.md) - Existing viewport handling documentation

[back to top](#table-of-contents)

---

## Challenges & Solutions

### Challenge 1: iOS Safe Area Not Controlled by Component CSS

**Problem**: Initial attempt to fix the issue by restructuring the SendMessage component's CSS did not work. The iOS home indicator safe area color is controlled by iOS itself, not by the app's component CSS.

**Solution**: Research revealed that iOS uses the `theme-color` meta tag and the html/body background color (when properly extended) to determine safe area colors. The fix required changes at the document level, not component level.

### Challenge 2: Understanding Why Dark Mode Works But Light Mode Doesn't

**Problem**: Dark mode displayed correctly while light mode showed pure white in the safe area.

**Solution**: Dark mode uses solid `#121212` everywhere (theme-color and body background), creating perfect consistency. Light mode had a mismatch: theme-color was `#f8f9fa` while the body used a gradient with `rgba(255, 255, 255, 1)` base. The solution was to align the theme-color with the gradient's base color.

### Challenge 3: Transient Fix After App Update

**Problem**: User reported the fix appeared to work briefly after app update but reverted after closing and reopening the app.

**Solution**: This indicated the issue was related to how iOS caches PWA styles and manifest values. Adding `background_color` to the manifest and ensuring the CSS properly extends into the safe area should resolve this. A fresh PWA reinstall is required for manifest changes to take effect.

[back to top](#table-of-contents)

---

## Decisions Made

| Decision                                                | Rationale                                                                                       |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Use `#ffffff` for light mode theme-color                | Matches the gradient's base color (`rgba(255, 255, 255, 1)`) rather than an arbitrary off-white |
| Keep `#121212` for dark mode                            | Already working correctly; maintains consistency                                                |
| Add `background-attachment: fixed`                      | Keeps background stationary relative to viewport, ensuring coverage of safe area during scroll  |
| Use `min-height: calc(100% + env(safe-area-inset-top))` | Established technique from iOS PWA best practices to extend background into safe area           |
| Add `background_color` to manifest                      | Ensures PWA splash screen uses consistent colors; affects fresh installs                        |
| Keep SendMessage restructuring                          | Though not the primary fix, the wrapper pattern is cleaner and may help in edge cases           |

[back to top](#table-of-contents)

---

## Testing & Iteration

### Tests Performed

- **Build Verification**: Lint and TypeScript compilation passed
  - Result: ✅ No errors
- **iOS Device Testing**: Tested on physical iOS device
  - Fresh PWA install: ✅ Safe area background fixed
  - In-place update: ✅ Safe area background fixed
  - Light mode: ✅ Bottom safe area shows gradient background
  - Dark mode: ✅ No regression
- **Android Device Testing**: Verified no regression
  - Result: ✅ No issues on Android

### Iteration Cycles

| Iteration | Focus               | Changes                                                       | Result                                      |
| --------- | ------------------- | ------------------------------------------------------------- | ------------------------------------------- |
| 1         | Component-level fix | Restructured SendMessage.tsx wrapper/padding                  | Did not fix - safe area controlled by OS    |
| 2         | Research            | Web search for iOS PWA safe area control                      | Identified root cause and solution approach |
| 3         | Document-level fix  | CSS min-height + background-attachment, theme-color, manifest | ✅ Fixed - verified on device               |

### Testing Coverage

- Build verification: Complete ✅
- Device testing: Pending (requires deployment + fresh PWA install)
- Regression testing: Verified no changes to keyboard viewport handling (per docs/mobile-viewport-keyboard-fix.md)

[back to top](#table-of-contents)

---

## Next Steps

### Completed ✅

1. ~~Deploy and test on iOS device~~ - Verified working
2. ~~Test on Android~~ - No regression
3. ~~Test fresh install vs update~~ - Both work

### New Issues Discovered

1. **iOS Phantom Scrollbar** (Priority: Medium)
   - The outer shell of the app now shows a scrollbar on iOS, indicating the document is scrollable when it shouldn't be
   - Likely caused by `min-height: calc(100% + env(safe-area-inset-top))` making the document taller than the viewport
   - Does NOT affect Android
   - **Potential fix**: Add `overflow: hidden` to html/body on iOS, or adjust the min-height approach

2. **Toast Safe Area Offset** (Priority: Low)
   - Toasts on iOS PWA are cutting off the top status bar
   - Need increased top offset specifically for iOS PWA
   - **Potential fix**: Add `padding-top: env(safe-area-inset-top)` or increase toast offset in sonner configuration

### Future Improvements

- Document safe area color handling in mobile-viewport-keyboard-fix.md
- Consider creating a unified iOS PWA styling guide

[back to top](#table-of-contents)

---

## Sources

Research sources used to understand iOS PWA safe area behavior:

- [Make Your PWAs Look Handsome on iOS - DEV Community](https://dev.to/karmasakshi/make-your-pwas-look-handsome-on-ios-1o08) - Primary source for CSS fix technique
- [MDN: Customize your app's theme and background colors](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/How_to/Customize_your_app_colors) - Official documentation on theme_color and background_color
- [Progressier: Complete guide to customizing the mobile status bar](https://intercom.help/progressier/en/articles/10574799-complete-guide-to-customizing-the-mobile-status-bar-in-a-website-or-pwa) - PWA status bar customization guide
- [WebKit: Designing Websites for iPhone X](https://webkit.org/blog/7929/designing-websites-for-iphone-x/) - Original safe-area-inset documentation
- [Changing The iOS Status Bar of Your PWA - Medium](https://medium.com/appscope/changing-the-ios-status-bar-of-your-progressive-web-app-9fc8fbe8e6ab) - iOS status bar meta tag options
- [PWA on iOS - Current Status & Limitations 2025](https://brainhub.eu/library/pwa-on-ios) - iOS PWA limitations overview

[back to top](#table-of-contents)
