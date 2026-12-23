// ChatFeed constants - extracted magic numbers for maintainability

// Scroll behavior constants
export const SCROLL_CONSTANTS = {
  // Distance thresholds
  DISTANCE_FROM_BOTTOM_TOLERANCE: 150, // px - tolerance for "at bottom" detection (button visibility)

  // Slide-up scroll (ChatGPT-style): after a send, the prompt row is lifted so
  // its top sits this far below the top of the feed — fully visible, with the
  // rest of the viewport free for the reply. The gesture buffer
  // (expandGestureBuffer) supplies the scrollable room that makes this reachable.
  USER_MESSAGE_TOP_INSET: 12, // px

  // Initial render delays
  MOBILE_RENDER_DELAY: 200, // ms - additional delay for mobile iOS rendering

  // Keyboard handling
  MIN_KEYBOARD_HEIGHT: 200, // px - minimum height to consider keyboard visible
  KEYBOARD_HEIGHT_CHANGE_THRESHOLD: 50, // px - minimum change to trigger keyboard handling
} as const

// UI constants
export const UI_CONSTANTS = {
  // Button positioning
  KEYBOARD_BUTTON_OFFSET: 84, // px - keep scroll button above the composer when keyboard is visible

  // Transitions
  BUTTON_TRANSITION_UP: "bottom 0.2s ease-out",
  BUTTON_TRANSITION_DOWN: "bottom 0.3s ease-out",
  OPACITY_TRANSITION: "opacity 0.2s ease-in-out",
} as const

// Accessibility constants
export const A11Y_CONSTANTS = {
  SCROLL_TO_BOTTOM_LABEL: "Scroll to bottom of conversation",
  SCROLL_TO_BOTTOM_DESCRIPTION:
    "Scrolls the conversation view to the most recent message",
} as const
