/** Minimum viewport shrink (px) treated as a soft keyboard on Android. */
export const ANDROID_KEYBOARD_THRESHOLD_PX = 150

/**
 * Width delta (px) that signals an orientation change, split-screen resize,
 * or foldable layout switch rather than a soft keyboard transition.
 */
export const ANDROID_VIEWPORT_WIDTH_RESET_PX = 50

export interface AndroidViewportSample {
  width: number
  height: number
  orientationChanged?: boolean
}

export interface AndroidViewportKeyboardState {
  keyboardOpen: boolean
  baselineWidth: number
  baselineHeight: number
  baselineReset: boolean
}

/**
 * Tracks the Android no-keyboard viewport baseline per width/orientation.
 *
 * A height-only baseline (`if (height > baseline) baseline = height`) permanently
 * latches `kb-open` after rotating from portrait to landscape or entering
 * split-screen because the shorter height never exceeds the old portrait height.
 * Resetting the baseline when width shifts or orientation changes prevents false
 * `kb-open` states that jump the home layout and disable scrolling.
 */
export function createAndroidViewportKeyboardTracker(
  initialWidth: number,
  initialHeight: number
) {
  let baselineWidth =
    Number.isFinite(initialWidth) && initialWidth > 0 ? initialWidth : 0
  let baselineHeight =
    Number.isFinite(initialHeight) && initialHeight > 0 ? initialHeight : 0
  let lastKeyboardOpen = false

  return {
    update(sample: AndroidViewportSample): AndroidViewportKeyboardState {
      const width =
        Number.isFinite(sample.width) && sample.width > 0 ? sample.width : 0
      const height =
        Number.isFinite(sample.height) && sample.height > 0 ? sample.height : 0

      if (height <= 0) {
        lastKeyboardOpen = false
        return {
          keyboardOpen: false,
          baselineWidth,
          baselineHeight,
          baselineReset: false,
        }
      }

      const widthShifted =
        width > 0 &&
        baselineWidth > 0 &&
        Math.abs(width - baselineWidth) > ANDROID_VIEWPORT_WIDTH_RESET_PX

      // If `orientationChanged` is reported before visualViewport updates its
      // width, do not reset the baseline to the stale pre-rotation dimensions.
      const rotated =
        widthShifted ||
        baselineHeight <= 0 ||
        (baselineWidth <= 0 && width > 0) ||
        (sample.orientationChanged && baselineWidth <= 0)

      if (rotated) {
        const prevBaselineWidth = baselineWidth
        const prevBaselineHeight = baselineHeight
        const wasKeyboardOpen = lastKeyboardOpen
        if (width > 0) baselineWidth = width
        // When rotating 90 degrees with the soft keyboard still open, the new
        // no-keyboard full height is close to the previous viewport width and
        // the new width is close to the previous baseline height. Preserve
        // kb-open until the keyboard actually closes.
        const isAxisSwap =
          sample.orientationChanged === true ||
          (prevBaselineHeight > 0 &&
            width > 0 &&
            Math.abs(width - prevBaselineHeight) <=
              ANDROID_KEYBOARD_THRESHOLD_PX)
        if (
          isAxisSwap &&
          wasKeyboardOpen &&
          prevBaselineWidth > 0 &&
          prevBaselineWidth - height > ANDROID_KEYBOARD_THRESHOLD_PX
        ) {
          baselineHeight = prevBaselineWidth
          lastKeyboardOpen = true
          return {
            keyboardOpen: true,
            baselineWidth,
            baselineHeight,
            baselineReset: true,
          }
        }
        baselineHeight = height
        lastKeyboardOpen = false
        return {
          keyboardOpen: false,
          baselineWidth,
          baselineHeight,
          baselineReset: true,
        }
      }

      if (height > baselineHeight) {
        baselineHeight = height
      }
      const keyboardHeight = baselineHeight - height
      const keyboardOpen = keyboardHeight > ANDROID_KEYBOARD_THRESHOLD_PX
      lastKeyboardOpen = keyboardOpen
      return {
        keyboardOpen,
        baselineWidth,
        baselineHeight,
        baselineReset: false,
      }
    },
    reset(width: number, height: number): void {
      baselineWidth = Number.isFinite(width) && width > 0 ? width : 0
      baselineHeight = Number.isFinite(height) && height > 0 ? height : 0
      lastKeyboardOpen = false
    },
  }
}
