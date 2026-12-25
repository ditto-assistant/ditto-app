// Shared pure-ESM Pixel avatar geometry, emotions, and SVG path engine.
// Used directly by desktop/runtime/src/live/client/pixel-view.js (Electron
// floating Pixel window) and re-exported with TypeScript types by
// src/components/chat/pixelEngine.ts (web/mobile/desktop in-app PixelCompanion
// and LiveModeDock). Keep zero runtime dependencies.

export const COMPANION_HEAD_SHAPES = {
  round: {
    outer:
      "M60 8c26 0 44 20 44 48 0 26-18 42-44 42S16 82 16 56c0-28 18-48 44-48z",
    inner:
      "M60 9.2c25.3 0 42.8 19.6 42.8 46.8 0 25.4-17.5 40.8-42.8 40.8S17.2 81.4 17.2 56c0-27.2 17.5-46.8 42.8-46.8z",
  },
  squircle: {
    outer:
      "M60 9C90 9 103 20 103 53C103 86 90 97 60 97C30 97 17 86 17 53C17 20 30 9 60 9Z",
    inner:
      "M60 10.4C89 10.4 101.6 21 101.6 53C101.6 85 89 95.6 60 95.6C31 95.6 18.4 85 18.4 53C18.4 21 31 10.4 60 10.4Z",
  },
  tall: {
    outer:
      "M60 3C84 3 96 23 96 54C96 83 83 100 60 100C37 100 24 83 24 54C24 23 36 3 60 3Z",
    inner:
      "M60 4.4C83 4.4 94.6 24 94.6 54C94.6 82 82 98.6 60 98.6C38 98.6 25.4 82 25.4 54C25.4 24 37 4.4 60 4.4Z",
  },
  wide: {
    outer:
      "M60 16C92 16 110 30 110 56C110 81 92 95 60 95C28 95 10 81 10 56C10 30 28 16 60 16Z",
    inner:
      "M60 17.4C91 17.4 108.6 31 108.6 56C108.6 80 91 93.6 60 93.6C29 93.6 11.4 80 11.4 56C11.4 31 29 17.4 60 17.4Z",
  },
  drop: {
    outer:
      "M60 2C67 16 102 33 102 60C102 85 84 98 60 98C36 98 18 85 18 60C18 33 53 16 60 2Z",
    inner:
      "M60 4C67 17.5 100.6 34 100.6 60C100.6 83.8 83 96.6 60 96.6C37 96.6 19.4 83.8 19.4 60C19.4 34 53 17.5 60 4Z",
  },
  ears: {
    outer:
      "M31 24L23 5L47 15C53 13 67 13 73 15L97 5L89 24C99 34 104 45 104 58C104 83 86 98 60 98C34 98 16 83 16 58C16 45 21 34 31 24Z",
    inner:
      "M32.4 25L25.4 8L47.5 16.5C53.2 14.6 66.8 14.6 72.5 16.5L94.6 8L87.6 25C97.4 34.8 102.6 45.6 102.6 58C102.6 82 85 96.6 60 96.6C35 96.6 17.4 82 17.4 58C17.4 45.6 22.6 34.8 32.4 25Z",
  },
  bean: {
    outer:
      "M68 8C93 8 105 27 103 55C101 84 84 98 56 97C30 96 15 81 17 59C19 40 29 32 35 22C40 13 51 8 68 8Z",
    inner:
      "M68 9.4C92 9.4 103.6 28 101.6 55C99.6 82.8 83 96.6 56 95.6C31 94.6 16.4 80 18.4 59C20.4 40.8 30 33 36.2 23C41.2 14.4 51.8 9.4 68 9.4Z",
  },
  // `extras` are ears, horns and so on, for flat views. In 3D they are real
  // shapes: see src/components/pixel3d/heads.ts.
  alien: {
    outer: "M60 13C94 13 112 29 110 49C108 69 86 99 60 99C34 99 12 69 10 49C8 29 26 13 60 13Z",
    inner: "M60 14.4C93.1 14.4 110.6 29.9 108.7 49.2C106.7 68.6 85.3 97.6 60 97.6C34.7 97.6 13.3 68.6 11.3 49.2C9.4 29.9 26.9 14.4 60 14.4Z",
    extras: "M93.8 -1.2L91.6 -2.4L89.8 -2.6L87.8 -2.1L85.8 -0.8L84.5 1.9L84.6 4.5L80.6 7.6L78.5 10.2L76.6 14.1L74.5 21.1L79.5 22.9L82 14.4L84.2 10.9L87.5 8.1L91.1 8.5L94.2 6.8L95.4 4.6L95.6 2.6L95.1 0.8ZM26.2 -1.2L24.9 0.8L24.4 2.6L24.6 4.6L25.8 6.8L28.4 8.4L30.4 8.6L32.5 8.1L35.8 10.9L38 14.4L40.5 22.9L45.4 21.2L43.4 14.1L41.5 10.2L39.2 7.5L35.4 4.5L35.5 1.9L34.2 -0.8L32.2 -2.1L30.4 -2.6L28.4 -2.4Z",
  },
  robot: {
    outer: "M60 18C90 18 101 23 102 36C103 48 103 66 102 78C101 92 90 97 60 97C30 97 19 92 18 78C17 66 17 48 18 36C19 23 30 18 60 18Z",
    inner: "M60 19.4C89 19.4 99.7 24.2 100.6 36.8C101.6 48.3 101.6 65.7 100.6 77.3C99.7 90.8 89 95.6 60 95.6C31 95.6 20.3 90.8 19.4 77.3C18.4 65.7 18.4 48.3 19.4 36.8C20.3 24.2 31 19.4 60 19.4Z",
    extras: "M100.4 29L99.9 31.1L100 50.2L100.4 51L101.2 50.6L103.1 51L104 50.2L104.2 46.9L107 46.2L108.4 45.1L109 41L108.8 36.1L107.8 34.1L104.2 33.1L104.1 30.4L103.5 29.1ZM16.9 29L16 29.8L15.8 33.1L13.1 33.8L11.6 34.9L11 39L11.2 43.9L12.1 45.8L15.8 46.9L16.4 50.8L19.6 51L20.1 48.9L20 29.8L19.6 29L18.9 29.4ZM59.8 -0.6L57.8 -0.1L55.8 1.2L54.6 3.4L54.4 5.4L55.4 8.2L57.5 10L57.5 22L62.5 22L62.5 10L64.6 8.2L65.6 4.6L65.1 2.8L63.8 0.8L61.6 -0.4Z",
  },
  bunny: {
    outer: "M60 27C86 27 103 41 103 63C103 86 86 98 60 98C34 98 17 86 17 63C17 41 34 27 60 27Z",
    inner: "M60 28.4C85.2 28.4 101.6 41.8 101.6 63C101.6 85.1 85.2 96.6 60 96.6C34.8 96.6 18.4 85.1 18.4 63C18.4 41.8 34.8 28.4 60 28.4Z",
    extras: "M83.6 -1.5L82.1 -1.6L80.1 -0.9L76.1 3L73 8.6L70.6 15.9L69.5 23L69.8 29.9L71.5 35.1L74.4 37.5L75.9 37.6L77.9 36.9L81.9 33L85 27.4L87.4 20.1L88.5 13L88.2 6.1L86.5 0.9L85.2 -0.6ZM36.4 -1.5L33.5 0.9L31.8 6.1L31.5 13L32.6 20.1L35 27.4L38.1 33L42.1 36.9L44.1 37.6L45.6 37.5L47.2 36.6L48.5 35.1L50.2 29.9L50.5 23L49.4 15.9L47 8.6L43.9 3L39.9 -0.9L37.9 -1.6Z",
  },
  bear: {
    outer: "M60 14C88 14 105 31 105 56C105 82 87 98 60 98C33 98 15 82 15 56C15 31 32 14 60 14Z",
    inner: "M60 15.4C87.1 15.4 103.6 31.8 103.6 56C103.6 81.1 86.2 96.6 60 96.6C33.8 96.6 16.4 81.1 16.4 56C16.4 31.8 32.9 15.4 60 15.4Z",
    extras: "M91.2 5L87.2 5.9L82.6 8.9L80 12.9L79 18.9L80 23.1L82.9 27.4L87.2 30.1L92.9 31L97.1 30L101.4 27.1L104 23.1L105 17.2L104 12.9L101.1 8.6L97.1 6ZM27.2 5L23.2 5.9L18.6 8.9L16 12.9L15 18.9L16 23.1L18.9 27.4L23.2 30.1L28.9 31L33.1 30L37.4 27.1L40 23.1L41 17.2L40 12.9L37.1 8.6L33.1 6Z",
  },
  dragon: {
    outer: "M60 15C88 15 105 32 105 57C105 83 87 98 60 98C33 98 15 83 15 57C15 32 32 15 60 15Z",
    inner: "M60 16.4C87.1 16.4 103.6 32.8 103.6 57C103.6 82.1 86.2 96.6 60 96.6C33.8 96.6 16.4 82.1 16.4 57C16.4 32.8 32.9 16.4 60 16.4Z",
    extras: "M59.5 51.5L57.5 51.9L54.2 54.1L52.8 56.6L52.4 59.8L53.5 63.1L55 64.9L57.5 66.4L60.6 66.8L64 65.6L65.8 64.1L67.2 61.6L67.6 58.5L66.5 55.1L65 53.4L62.5 51.9ZM58.5 35.2L55.5 36.5L53.4 38.8L52.4 41.8L52.6 44.4L53.8 46.6L55.8 48.5L58.6 49.6L62.5 49.4L64.2 48.5L66.5 46.2L67.5 43.9L67.4 40.4L66.6 38.8L64.4 36.4L61.5 35.2ZM96.8 35L95.1 37L95.4 44.5L100.4 49.5L102 50.2L103.5 50L106 47.9L110.8 42L111.9 39.8L111.5 37.6L110 36.1L106.4 35.2ZM23.2 35L19.9 34.8L13 35.4L10 36.1L8.5 37.6L8.1 39.8L9 41.6L14 47.9L16.5 50L18 50.2L19.6 49.5L24.6 44.5L25 37.9L24.4 35.9ZM59.2 1.1L58.2 1.9L52.5 15L52.5 20.8L55 22.9L52.8 26L52.4 28.6L53 30.6L54.5 32.4L57.1 33.8L60.5 34.1L64.1 33.2L66 32L67.2 30.1L67.4 26.4L65.1 22.9L67.5 20.8L67.6 15.5L62.1 2.5L61.1 1.2ZM89.2 -1.6L88.1 -1.4L87.4 -0.2L88.6 8.6L88.1 12.1L85.6 15.2L77 23.1L89 30.9L94.2 20.2L96 13.6L95.8 10.4L94.8 7.2L90.2 -1ZM31.2 -1.6L29.8 -1L26 5.8L24 12.1L24.9 18L31 30.9L43 23.1L34.2 15.1L31.9 12.1L31.4 8.6L32.6 -0.2Z",
  },
  mushroom: {
    outer: "M60 20C84 20 95 36 96 58C98 84 86 98 60 98C34 98 22 84 24 58C25 36 36 20 60 20Z",
    inner: "M60 21.4C83.1 21.4 93.7 36.8 94.7 58C96.6 83.1 85 96.6 60 96.6C35 96.6 23.4 83.1 25.3 58C26.3 36.8 36.9 21.4 60 21.4Z",
    extras: "M16.9 21.9L17.2 26.2L20.6 30L28.9 30.8L68.8 31L97.8 30.5L99.4 30L101.8 27.9L103.1 24.4L102.8 19.9L100.4 14.6L95.6 8.6L89.6 4L84.5 1.2L76.9 -1.1L69.8 -2.4L60.8 -3L51.4 -2.5L43.1 -1.1L37.4 0.5L32.8 2.6L26.1 7.1L22.2 10.9L18.4 17Z",
  },
  sprout: {
    outer: "M60 20C80 20 104 36 104 62C104 86 86 98 60 98C34 98 16 86 16 62C16 36 40 20 60 20Z",
    inner: "M60 21.4C79.4 21.4 102.6 36.8 102.6 61.9C102.6 85 85.2 96.6 60 96.6C34.8 96.6 17.4 85 17.4 61.9C17.4 36.8 40.6 21.4 60 21.4Z",
    extras: "M39.4 -6.2L39.2 -4L40.6 0.8L44.2 7.5L46.5 9.6L48.9 10.8L53.4 11.8L57.6 11.5L58.2 18L57.2 23.8L62.8 24.2L63.4 19L62.8 12L67.4 12L70.2 10.8L73.1 6.5L74.5 2L74.4 0.4L72.9 -0.1L68.1 -0.1L63 1.5L61.2 3.8L60.1 6.9L57.5 -0.5L54.4 -3.5L50.9 -5.1L46.2 -6.2L42.8 -6.6Z",
  },
  axolotl: {
    outer: "M60 18C90 18 106 33 106 57C106 81 89 96 60 96C31 96 14 81 14 57C14 33 30 18 60 18Z",
    inner: "M60 19.4C89.1 19.4 104.6 33.9 104.6 57C104.6 80.1 88.1 94.6 60 94.6C31.9 94.6 15.4 80.1 15.4 57C15.4 33.9 30.9 19.4 60 19.4Z",
    extras: "M128.6 39.5L128 38.8L125.5 37.9L126.8 34.9L125.9 32.5L123.8 32L120.8 33.5L119.6 31.9L118.1 31.8L116.1 32.5L113.8 34.4L113 33.1L111.6 32.6L108.6 33.6L105.9 36.4L104.9 39.4L101.2 40.8L100.2 42.2L101.6 43.2L105.2 43.9L107.9 47.5L110.6 49.1L113.8 49.2L115.1 47.2L118.1 48.9L120.8 49L121.9 48.1L122.1 46.9L124.8 47.9L127.4 47L127.8 44.5L125.8 41.8L127.8 40.9ZM-8.6 39.5L-7.8 40.9L-5.8 41.8L-7.8 44.5L-7.4 47L-4.6 47.9L-2.1 46.9L-1.9 48.1L-0.6 49L1.9 48.9L4.9 47.2L6.2 49.2L9.4 49.1L12.1 47.5L14.9 43.9L18.4 43.2L19.8 42.2L18.8 40.8L15.1 39.4L14.1 36.4L11.4 33.6L8.4 32.6L7 33.1L6.2 34.4L4.5 32.9L1.9 31.8L0.2 32L-0.8 33.5L-3.6 32L-5.9 32.5L-6.8 34.9L-5.5 37.9L-8 38.8ZM80.6 12.8L81 15.8L81.9 17.5L84.9 20.5L85 24.8L85.8 25.8L87.5 24.8L89.4 21.6L91.5 21.5L95.2 19.5L95.4 22.9L96.6 25.4L94 30.5L94.2 31.8L95.1 32L97.4 31.4L100.5 29.4L104.1 30.8L108.4 30.5L110.9 29.5L112.9 27.2L112.9 25.9L112.2 25L115.6 24.4L117.9 23.2L119.4 20.9L118.8 19.1L122.1 17.8L123.6 15.6L123.4 13.8L122.1 12.4L118 11.1L119.2 8.6L119.2 7L117.9 6.6L114.9 7.9L113.6 4L112.4 2.8L111 2.4L109.5 2.8L108.4 3.8L106.9 7.5L105.9 6.8L104.6 6.8L103 7.9L102 9.4L100.9 13.8L98.9 13.1L96.9 14.5L95.8 13.8L99.1 10.2L99.4 8.4L98 6.9L99.9 4.8L100.1 2.5L98.2 0.9L94.5 1.6L94.2 -0.6L93.5 -1.9L92.5 -1.6L90.8 0.6L88.2 -1.9L86.1 -2L85.1 -1.2L84.5 0.2L85 3.2L83.4 3.6L82.4 5.2L82.4 7.6L83.4 10.2L81.4 10.9ZM39.4 12.8L38.6 10.9L36.6 10.2L37.6 7.6L37.6 5.2L36.6 3.6L35 3.2L35.5 0.2L34.9 -1.2L33.9 -2L32.2 -2L29.2 0.6L27.4 -1.8L26.6 -1.9L25.8 -0.6L25.5 1.6L21.9 0.9L20.5 1.5L19.9 2.6L20.1 4.8L22 6.9L20.8 8L20.9 10.2L24.2 13.8L23.1 14.5L21.1 13.1L19.1 13.8L18 9.4L17 7.9L15.5 6.8L14.2 6.8L13.1 7.5L11.6 3.8L9.1 2.4L7.6 2.8L6.4 4L5.1 7.9L2.1 6.6L0.8 7L0.8 8.6L2 11.1L-2.2 12.5L-3.4 13.8L-3.6 15.6L-2.1 17.8L1.2 19.1L0.6 20.9L2.1 23.2L4.4 24.4L7.8 25L7.1 25.9L7.1 27.2L9.1 29.5L11.6 30.5L15.9 30.8L19.5 29.4L23 31.5L24.9 32L25.8 31.8L26 30.5L23.4 25.5L24.5 23.4L24.8 19.5L28.5 21.5L30.6 21.6L32.5 24.8L34.4 25.8L35.1 24L35.1 20.5L37.4 18.6L38.5 16.9Z",
  },
  unicorn: {
    outer: "M60 20C87 20 104 35 104 59C104 84 87 98 60 98C33 98 16 84 16 59C16 35 33 20 60 20Z",
    inner: "M60 21.4C86.1 21.4 102.6 35.9 102.6 59C102.6 83.1 86.1 96.6 60 96.6C33.9 96.6 17.4 83.1 17.4 59C17.4 35.9 33.9 21.4 60 21.4Z",
    extras: "M94.1 7L92.2 6.9L88.5 9.4L83.6 14.9L79.1 21.9L79 23.6L79.6 24.9L86.1 30.8L93.8 30.2L95.9 29.4L96.9 28.1L97.5 23.4L97.4 14.9L96.2 9.5L95.4 7.9ZM59.9 -7.1L58.2 -5.6L57.5 -1.4L55.4 3.8L55.6 5.6L51.1 6.5L47.4 8.8L45.2 11.2L44.2 14.9L40.2 20.4L36.4 14.9L31.5 9.4L27.8 6.9L25.9 7L24.8 7.8L23.8 9.5L22.9 13.1L22.5 23.4L23.1 28.1L25.2 30L33.9 30.8L39.4 26L42.1 28.6L46 28.9L49.9 31.1L55.5 32.1L53.4 35.4L53.1 37.2L48.4 39.8L45.5 43.1L44.1 47L44.2 51.8L45.5 54.9L47.8 57.8L51.6 60.2L55.1 61L55.2 66L56.8 69.6L58 71.2L61.5 73.6L64.5 74L66.5 73.6L70 71.2L71.8 68.6L72.9 65.1L72.8 60L71.8 57.4L70 54.8L67.4 52.8L67.9 47.4L72.1 45.8L74.8 43.6L76.6 40.6L77 37.4L76.6 35.4L74.8 32.4L72.1 30.2L68.8 28.8L69.6 28L70.1 26.2L68 21L71.8 19.6L73.9 17.5L74.9 14.9L74.4 11.6L70.9 7.5L68.4 6L64.6 4.9L64.2 2.6L62.5 -1.4L61.8 -5.6L60.8 -6.9Z",
  },
  deer: {
    outer: "M60 22C84 22 101 37 101 60C101 84 86 98 60 98C34 98 19 84 19 60C19 37 36 22 60 22Z",
    inner: "M60 23.4C83.2 23.4 99.6 37.8 99.6 60C99.6 83.1 85.1 96.6 60 96.6C34.9 96.6 20.4 83.1 20.4 60C20.4 37.8 36.8 23.4 60 23.4Z",
    extras: "M108.6 25L107.5 23.2L105 21.9L99 21.4L95.2 22L91.6 23.2L87.9 25.6L86 27.6L85.2 30.5L86.4 32.6L89 34.1L91.9 34.6L97.2 34.4L102.1 32.9L106 30.5L108.5 27.4ZM11.4 25L11.5 27.4L13.9 30.4L17.6 32.8L21.2 34L25 34.6L31.5 34L34 32.2L34.8 30.5L34 27.6L32 25.5L28.1 23.1L23.2 21.6L17.9 21.4L15 21.9L12.4 23.4ZM94.2 -1.1L92.5 -1.4L90.9 -0.1L89 5.8L87.8 7.6L80.8 11.1L79.4 8.1L80 2.1L79.2 1.1L78.1 0.8L76.1 1.8L74.6 6.9L74.8 10.4L76.1 14.9L74 18.5L70.9 26.8L77.1 29.2L79.4 21.9L81.2 17.9L83 16.4L90.6 12.1L92.8 9.6L95.4 1.5L95.1 -0.1ZM25.6 -1L24.9 -0.1L24.6 1.5L27.2 9.6L29.4 12.1L37 16.4L38.8 17.9L40.6 21.9L42.9 29.2L49.1 26.8L46 18.5L43.9 14.9L45.4 9.2L45.4 6.9L43.9 1.8L42 0.8L40.6 1.2L40 2.1L40.6 8.1L39.2 11.1L32.2 7.6L31 5.8L28.8 -0.6L27.5 -1.4Z",
  },
  sheep: {
    outer: "M60 20C86 20 102 36 102 60C102 85 86 98 60 98C34 98 18 85 18 60C18 36 34 20 60 20Z",
    inner: "M60 21.4C85.1 21.4 100.6 36.8 100.6 60C100.6 84.1 85.1 96.6 60 96.6C34.9 96.6 19.4 84.1 19.4 60C19.4 36.8 34.9 21.4 60 21.4Z",
    extras: "M2 35.8L3 39.1L6 42.1L12.6 45.2L17.5 45.9L21.2 48.8L30.4 51L34 50.6L37.9 48.8L41.6 51.2L45.2 52L50.4 51.2L54.2 48.8L56 46.6L57.9 42L57.4 35.8L62.8 35.9L62 40.8L63.5 45.9L65.2 48.2L68.1 50.5L73.2 52L78.4 51.2L82.1 48.8L85.6 50.5L88.4 51L91.5 50.8L94.5 49.5L98.8 48.8L102.5 45.9L107.4 45.2L112.9 42.9L116.4 40L118 36.8L117.5 34.4L115.1 32.6L108.9 32.2L102.6 34.4L100 31.9L97.8 31L97.8 25.5L95.9 21.4L93.6 19.1L89.1 17.2L87.1 14.6L82.5 11.9L80.1 7.9L78.1 5.9L75.1 4L70.9 3L65.2 3.9L61.6 6.1L59.2 6L56.1 4L53 3.1L49 3.1L46.2 3.9L41.6 6.9L38.8 11.5L35.2 12.9L32.9 14.6L30.9 17.2L26.4 19.1L24.1 21.4L22.2 25.5L22.2 31L19.9 32L17.5 34.2L11.9 32.4L6.5 32.2L3.4 33.5Z",
  },
  pineapple: {
    outer: "M60 25C84 25 99 40 99 63C99 86 85 99 60 99C35 99 21 86 21 63C21 40 36 25 60 25Z",
    inner: "M60 26.4C83.1 26.4 97.6 40.8 97.6 63C97.6 85.1 84.1 97.6 60 97.6C35.9 97.6 22.4 85.1 22.4 63C22.4 40.8 36.9 26.4 60 26.4Z",
    extras: "M31.2 8.5L31.1 9.6L32.1 12.6L35.4 19.5L39.2 25.5L42.6 29L46.4 31L52.4 30.6L56.4 31.5L57.6 30.4L60 32L62.4 30.4L63.6 31.5L67.6 30.6L73.6 31L77.2 29.1L80.8 25.5L83.5 21.5L86.4 16.2L88.9 9.6L88.8 8.5L88 7.8L86.4 7.8L77 12.6L77.8 0.1L77.2 -0.6L76 -0.9L71.1 3.9L66 10.9L63.5 -1.5L61.5 -7.5L60.6 -8.8L58.9 -8.2L55.9 1L54 10.9L48.9 3.9L44.1 -0.9L42.8 -0.6L42.2 0.1L43 12.6L39.5 10.4L33.6 7.8L32.2 7.6Z",
  },
  fringe: {
    outer: "M60 17C87.28 17 104 32.77 104 58.5C104 82.99 87.28 98 60 98C32.72 98 16 82.99 16 58.5C16 32.77 32.72 17 60 17Z",
    inner: "M60 18.4C86.41 18.4 102.6 33.64 102.6 58.5C102.6 82.12 86.41 96.6 60 96.6C33.59 96.6 17.4 82.12 17.4 58.5C17.4 33.64 33.59 18.4 60 18.4Z",
    extras: "M13.8 34.6L13.6 40.6L14.2 43.2L16.5 46.5L21.6 50.4L27.1 53L35.6 55.5L45.2 57.2L52.1 57.9L61.8 58.1L73.6 57.4L81.2 56.2L88.6 54.4L96.5 51.4L101.1 48.6L104.2 45.8L105.8 43.2L106.4 40.6L106.2 34.6L104 26.1L101 21L96.2 16L89.1 11L82.1 7.9L73.1 5.4L64.8 4.2L55.2 4.2L46.9 5.4L37.9 7.9L30.2 11.4L23.8 16L18.6 21.5L15.8 26.8Z",
  },
  curls: {
    outer: "M60 17C86.97 17 103.5 32.77 103.5 58.5C103.5 82.99 86.97 98 60 98C33.03 98 16.5 82.99 16.5 58.5C16.5 32.77 33.03 17 60 17Z",
    inner: "M60 18.4C86.1 18.4 102.1 33.64 102.1 58.5C102.1 82.12 86.1 96.6 60 96.6C33.9 96.6 17.9 82.12 17.9 58.5C17.9 33.64 33.9 18.4 60 18.4Z",
    extras: "M7.5 33.4L7.8 37.6L9.6 41.6L12.5 44.2L15.5 45.6L17.9 46L20.9 45.8L23.9 44.5L27.9 45.9L32.6 45.6L36.1 43.9L39.2 40.4L42.2 43.9L44.9 45.2L48.2 46L51.9 45.6L55.5 43.9L57.8 41.6L59.5 38L59.9 33.5L60.2 33.6L60.5 38L62.2 41.6L64.5 43.9L68.1 45.6L71.9 46L75.5 45.1L77.8 43.9L80.8 40.4L83.9 43.9L87.4 45.6L92.1 45.9L96.1 44.5L99.1 45.8L102.2 46L104.9 45.5L108.1 43.9L110.4 41.6L111.9 39L112.5 36.6L112.5 33.4L111.5 30.2L108.1 26.1L106 24.9L106.8 21.8L106.6 19.1L105.1 14.9L102.9 11.9L100.8 10.2L97.6 8.9L93.1 8.6L91.4 2.6L89.4 -0.1L86.4 -2.4L80.9 -4L78 -3.9L75.1 -3L72.2 -3.8L70.5 -6.2L67.2 -9L63.8 -10.5L60.9 -11L56.8 -10.6L52.8 -9L49.5 -6.2L47.8 -3.8L44.9 -3L42 -3.9L38 -3.9L35.2 -3.1L30.9 -0.4L28 3.9L26.9 8.6L23 8.8L20 9.9L15.8 13.5L14.2 16.1L13.4 19.1L13.2 21.8L14 25L11.9 26.1L9.6 28.4L8.1 31Z",
  },
  mohawk: {
    outer: "M60 16C87.59 16 104.5 31.96 104.5 58C104.5 82.8 87.59 98 60 98C32.41 98 15.5 82.8 15.5 58C15.5 31.96 32.41 16 60 16Z",
    inner: "M60 17.4C86.72 17.4 103.1 32.83 103.1 58C103.1 81.93 86.72 96.6 60 96.6C33.28 96.6 16.9 81.93 16.9 58C16.9 32.83 33.28 17.4 60 17.4Z",
    extras: "M65.1 -12.4L63.9 -12.1L62.9 -11.1L58.1 -3.8L50.6 -11.1L48.9 -10.6L48 -6.6L47.9 2.4L49.4 14.8L50.9 20.8L52.6 23.9L52.9 26.8L51.4 30.4L51.2 35.1L52.4 38.2L54.1 40.1L52.1 43.1L51.8 47.4L52.9 50.2L54.5 52.1L57.2 53.8L59.5 54.1L62.8 53.8L64.8 52.8L66.9 50.6L68.2 47.4L67.9 43.1L65.4 39.6L67.6 35.9L67.8 32.5L67 30.4L68.9 27.2L69.6 23.8L69.5 15.9L71 9.5L71.1 1.1L70.1 -4.9L69.5 -5.8L67.9 -6.1L66.5 -10.9Z",
  },
  ponytail: {
    outer: "M60 17.5C87.28 17.5 104 33.17 104 58.75C104 83.09 87.28 98 60 98C32.72 98 16 83.09 16 58.75C16 33.17 32.72 17.5 60 17.5Z",
    inner: "M60 18.9C86.41 18.9 102.6 34.04 102.6 58.75C102.6 82.22 86.41 96.6 60 96.6C33.59 96.6 17.4 82.22 17.4 58.75C17.4 34.04 33.59 18.9 60 18.9Z",
    extras: "M126.8 34.1L124.9 27.4L122.6 23L117.8 16.2L114.4 12.9L110.4 10L106 8L100.6 7L94.4 7.1L91.6 3.6L88.2 2.2L85.9 2.2L82.4 3.6L79.6 7.1L68.5 4.6L55.2 4.2L47.5 5.2L42 6.6L31.1 10.9L26.9 13.5L22.5 17.1L19 21L16.8 24.6L14.4 31.4L13.8 34.6L13.6 40.6L14.2 43.2L15.8 45.8L18.9 48.6L23.5 51.4L31 54.2L38.8 56.2L46.4 57.4L58.2 58.1L67.9 57.9L81.2 56.2L91.4 53.5L97.8 50.8L102 47.9L105.5 43.8L106.4 40.6L106 38.8L106.4 35.8L114.6 37.4L119.2 37.4L125.5 36.4L126.6 35.1Z",
  },
};

export const PIXEL_MOODS = [
  "happy",
  "curious",
  "excited",
  "thinking",
  "focused",
  "proud",
  "warm",
  "dimples",
  "cool",
  "wink",
  "love",
  "shocked",
  "alarm",
  "rushed",
  "nervous",
  "determined",
  "workout",
  "sad",
  "sleepy",
  "flat",
  "bashful",
  "celebrate",
  "peek",
  "rest",
  "content",
  "cozy",
  "smirk",
  "oops",
  "pleading",
  "sideeye",
  "stern",
  "crying",
  "admire",
  "haul",
  "chatty",
];

/** Canonical mood mapping for unified Live Mode across web, mobile, and desktop. */
export function liveMoodForState(state) {
  switch (state) {
    case "speaking":
      return "chatty";
    case "acting":
      return "determined";
    case "tool_calling":
    case "thinking":
    case "connecting":
    case "reconnecting":
      return "thinking";
    case "resume_unavailable":
      return "sad";
    case "error":
      return "oops";
    case "listening":
      return "curious";
    default:
      return "warm";
  }
}

export function defaultMotionForMood(mood) {
  switch (mood) {
    case "excited":
    case "cool":
    case "love":
    case "shocked":
    case "celebrate":
    case "wink":
      return "hop";
    case "proud":
      return "nod";
    case "alarm":
    case "oops":
      return "shake";
    case "flat":
    case "sleepy":
      return "lie";
    default:
      return "";
  }
}

// Memoized geometry caches (pure math, independent of component instances)
let radiusTable = null;
let cachedGridLines = null;
const flattenCache = new Map();
const solidCache = new Map();

function headRadius(y) {
  if (!radiusTable) {
    const cub = (p0, p1, p2, p3) => {
      const o = [];
      for (let i = 0; i <= 60; i++) {
        const t = i / 60;
        const a = (1 - t) ** 3;
        const b = 3 * (1 - t) ** 2 * t;
        const c = 3 * (1 - t) * t * t;
        const d = t ** 3;
        o.push([
          a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0],
          a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1],
        ]);
      }
      return o;
    };
    const P = cub([60, 8], [86, 8], [104, 28], [104, 56]).concat(
      cub([104, 56], [104, 82], [86, 98], [60, 98]).slice(1),
    );
    radiusTable = [];
    for (let k = 0; k <= 360; k++) {
      const yy = 8 + k / 4;
      let best = 0;
      for (let i = 0; i < P.length - 1; i++) {
        const [x0, y0] = P[i];
        const [x1, y1] = P[i + 1];
        if (y1 !== y0 && Math.min(y0, y1) <= yy && yy <= Math.max(y0, y1)) {
          best = Math.max(best, x0 + ((x1 - x0) * (yy - y0)) / (y1 - y0) - 60);
        }
      }
      radiusTable.push(best);
    }
  }
  if (y <= 8 || y >= 98) return 0;
  const k = (y - 8) * 4;
  const i = Math.floor(k);
  const f = k - i;
  return radiusTable[i] + (radiusTable[Math.min(i + 1, 360)] - radiusTable[i]) * f;
}

function viewMatrix(yaw, pitch) {
  const r = Math.PI / 180;
  const el = 15 * r;
  return {
    ca: Math.cos(yaw * r),
    sa: Math.sin(yaw * r),
    cp: Math.cos(pitch * r),
    sp: Math.sin(pitch * r),
    ce: Math.cos(el),
    se: Math.sin(el),
  };
}

function project(v, q) {
  const [X, D, H] = q;
  const X1 = X * v.ca + D * v.sa;
  const D1 = -X * v.sa + D * v.ca;
  const H2 = H * v.cp + D1 * v.sp;
  const D2 = D1 * v.cp - H * v.sp;
  return [60 + X1, 53 - (H2 * v.ce - D2 * v.se), D2 * v.ce + H2 * v.se];
}

function anchorPoint(x, y) {
  const v = viewMatrix(0, 0);
  const X = x - 60;
  const up = 53 - y;
  let H = up;
  let D = 0;
  for (let i = 0; i < 8; i++) {
    const rr = headRadius(53 - H);
    D = Math.sqrt(Math.max(rr * rr - X * X, 0)) + 1.2;
    H = (up + D * v.se) / v.ce;
  }
  return [X, D, H];
}

function pointsToPath(pts, closed, dp, dy = 0, cut = 0) {
  let s = "";
  let pen = false;
  let all = true;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (p[2] > cut) {
      s += (pen ? "L" : "M") + p[0].toFixed(dp) + " " + (p[1] - dy).toFixed(dp);
      pen = true;
    } else {
      pen = false;
      all = false;
    }
  }
  return closed && all && s ? s + "Z" : s;
}

function flattenPath(d) {
  const cached = flattenCache.get(d);
  if (cached) return cached;

  const pts = [];
  let closed = false;
  let x = 0;
  let y = 0;
  let sx = 0;
  let sy = 0;
  let cx = 0;
  let cy = 0;
  let last = "";

  const line = (nx, ny) => {
    const n = Math.max(1, Math.ceil(Math.hypot(nx - x, ny - y) / 2));
    const ox = x;
    const oy = y;
    for (let i = 1; i <= n; i++) {
      pts.push([ox + ((nx - ox) * i) / n, oy + ((ny - oy) * i) / n]);
    }
    x = nx;
    y = ny;
  };

  const cubic = (x1, y1, x2, y2, x3, y3) => {
    const ox = x;
    const oy = y;
    for (let i = 1; i <= 16; i++) {
      const t = i / 16;
      const a = (1 - t) ** 3;
      const b = 3 * (1 - t) ** 2 * t;
      const c = 3 * (1 - t) * t * t;
      const e = t ** 3;
      pts.push([
        a * ox + b * x1 + c * x2 + e * x3,
        a * oy + b * y1 + c * y2 + e * y3,
      ]);
    }
    x = x3;
    y = y3;
  };

  const quad = (x1, y1, x2, y2) => {
    const ox = x;
    const oy = y;
    for (let i = 1; i <= 16; i++) {
      const t = i / 16;
      pts.push([
        (1 - t) ** 2 * ox + 2 * (1 - t) * t * x1 + t * t * x2,
        (1 - t) ** 2 * oy + 2 * (1 - t) * t * y1 + t * t * y2,
      ]);
    }
    x = x2;
    y = y2;
  };

  const arc = (rxIn, ryIn, rot, large, sweep, nx, ny) => {
    let rx = Math.abs(rxIn);
    let ry = Math.abs(ryIn);
    if (!rx || !ry || (nx === x && ny === y)) {
      line(nx, ny);
      return;
    }
    const ph = (rot * Math.PI) / 180;
    const cs = Math.cos(ph);
    const sn = Math.sin(ph);
    const dx = (x - nx) / 2;
    const dy = (y - ny) / 2;
    const x1 = cs * dx + sn * dy;
    const y1 = -sn * dx + cs * dy;
    const lam = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
    if (lam > 1) {
      rx *= Math.sqrt(lam);
      ry *= Math.sqrt(lam);
    }
    const num = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1;
    const den = rx * rx * y1 * y1 + ry * ry * x1 * x1;
    const k = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(num / den, 0));
    const cxp = (k * rx * y1) / ry;
    const cyp = (-k * ry * x1) / rx;
    const mx = cs * cxp - sn * cyp + (x + nx) / 2;
    const my = sn * cxp + cs * cyp + (y + ny) / 2;
    const ang = (ux, uy) => Math.atan2(uy, ux);
    const t0 = ang((x1 - cxp) / rx, (y1 - cyp) / ry);
    let dt = ang((-x1 - cxp) / rx, (-y1 - cyp) / ry) - t0;
    if (sweep && dt < 0) dt += 2 * Math.PI;
    if (!sweep && dt > 0) dt -= 2 * Math.PI;
    const n = Math.max(4, Math.ceil(Math.abs(dt) / (Math.PI / 12)));
    for (let i = 1; i <= n; i++) {
      const t = t0 + (dt * i) / n;
      const ex = rx * Math.cos(t);
      const ey = ry * Math.sin(t);
      pts.push([cs * ex - sn * ey + mx, sn * ex + cs * ey + my]);
    }
    x = nx;
    y = ny;
  };

  const re = /([MmLlHhVvQqTtCcSsAaZz])([^MmLlHhVvQqTtCcSsAaZz]*)/g;
  let m;
  while ((m = re.exec(d))) {
    const cmd = m[1];
    const up = cmd.toUpperCase();
    const rel = cmd !== up;
    const a = (m[2].match(/[+-]?(?:\d*\.\d+|\d+\.?)/g) || []).map(Number);
    const X = (v) => (rel ? x + v : v);
    const Y = (v) => (rel ? y + v : v);
    if (up === "Z") {
      if (pts.length) {
        line(sx, sy);
        pts.pop();
      }
      x = sx;
      y = sy;
      closed = true;
      last = up;
      continue;
    }
    const size = { M: 2, L: 2, H: 1, V: 1, Q: 4, T: 2, C: 6, S: 4, A: 7 }[up] ?? 0;
    if (!size) continue;
    for (let i = 0; i + size <= a.length; i += size) {
      const g = a.slice(i, i + size);
      if (up === "M" && i === 0) {
        x = X(g[0]);
        y = Y(g[1]);
        sx = x;
        sy = y;
        pts.push([x, y]);
        last = "M";
        continue;
      }
      if (up === "M" || up === "L") line(X(g[0]), Y(g[1]));
      else if (up === "H") line(X(g[0]), y);
      else if (up === "V") line(x, Y(g[0]));
      else if (up === "Q") {
        const qx = X(g[0]);
        const qy = Y(g[1]);
        quad(qx, qy, X(g[2]), Y(g[3]));
        cx = qx;
        cy = qy;
      } else if (up === "T") {
        const qx = last === "Q" ? 2 * x - cx : x;
        const qy = last === "Q" ? 2 * y - cy : y;
        quad(qx, qy, X(g[0]), Y(g[1]));
        cx = qx;
        cy = qy;
      } else if (up === "C") {
        const bx = X(g[2]);
        const by = Y(g[3]);
        cubic(X(g[0]), Y(g[1]), bx, by, X(g[4]), Y(g[5]));
        cx = bx;
        cy = by;
      } else if (up === "S") {
        const ax = last === "C" ? 2 * x - cx : x;
        const ay = last === "C" ? 2 * y - cy : y;
        const bx = X(g[0]);
        const by = Y(g[1]);
        cubic(ax, ay, bx, by, X(g[2]), Y(g[3]));
        cx = bx;
        cy = by;
      } else if (up === "A") {
        arc(g[0], g[1], g[2], g[3], g[4], X(g[5]), Y(g[6]));
      }
      last = up === "T" ? "Q" : up === "S" ? "C" : up;
    }
  }

  let x0 = 1e9;
  let x1 = -1e9;
  let y0 = 1e9;
  let y1 = -1e9;
  for (const p of pts) {
    if (p[0] < x0) x0 = p[0];
    if (p[0] > x1) x1 = p[0];
    if (p[1] < y0) y0 = p[1];
    if (p[1] > y1) y1 = p[1];
  }
  const result = { pts, closed, box: [x0, y0, x1, y1] };
  flattenCache.set(d, result);
  return result;
}

function solidPath(d, dy = 0) {
  const key = `${dy}|${d}`;
  const cached = solidCache.get(key);
  if (cached) return cached;
  const f = flattenPath(d);
  const pts = f.pts.map((p) => anchorPoint(p[0], p[1] + dy));
  const mx = (f.box[0] + f.box[2]) / 2;
  const my = (f.box[1] + f.box[3]) / 2;
  const result = {
    pts,
    closed: f.closed,
    loose: Math.abs(mx - 60) > headRadius(my) - 6,
  };
  solidCache.set(key, result);
  return result;
}

function warpPath(d, v, dy = 0) {
  if (!d) return "";
  return d
    .split(/(?=M)/)
    .map((piece) => {
      const s = solidPath(piece, dy);
      return pointsToPath(
        s.pts.map((q) => project(v, q)),
        s.closed,
        2,
        dy,
        0,
      );
    })
    .join("");
}

function shutLines(f) {
  const src = f.eyesFill;
  if (!src) return "";
  return src
    .split(/(?=M)/)
    .map((piece) => {
      const b = flattenPath(piece).box;
      const cy = ((b[1] + b[3]) / 2).toFixed(2);
      return `M${b[0].toFixed(2)} ${cy}L${b[2].toFixed(2)} ${cy}`;
    })
    .join("");
}

function gridLines() {
  if (cachedGridLines) return cachedGridLines;
  const lines = [];
  for (let c = -40; c <= 40; c += 8) {
    const front = [];
    const back = [];
    for (let yy = 8; yy <= 98; yy += 1.5) {
      const rr = headRadius(yy);
      if (rr < Math.abs(c)) continue;
      const d = Math.sqrt(rr * rr - c * c);
      front.push([c, d, 53 - yy]);
      back.unshift([c, -d, 53 - yy]);
    }
    if (front.length > 1) lines.push(front.concat(back, [front[0]]));
  }
  for (let yy = 16; yy <= 96; yy += 8) {
    const rr = headRadius(yy);
    const ring = [];
    for (let i = 0; i <= 64; i++) {
      const a = (2 * Math.PI * i) / 64;
      ring.push([rr * Math.cos(a), rr * Math.sin(a), 53 - yy]);
    }
    lines.push(ring);
  }
  cachedGridLines = lines;
  return lines;
}

function projectGrid(v) {
  let gridFront = "";
  let gridBack = "";
  for (const line of gridLines()) {
    const pts = line.map((q) => project(v, q));
    gridFront += pointsToPath(pts, false, 1);
    gridBack += pointsToPath(
      pts.map((p) => [p[0], p[1], -p[2]]),
      false,
      1,
    );
  }
  return { gridFront, gridBack };
}

const bitCache = new Map();

function pixelBits(mood, tint) {
  const key = `${mood}|${tint}`;
  const cached = bitCache.get(key);
  if (cached) return cached;

  let a = 7 >>> 0;
  for (let i = 0; i < key.length; i++) {
    a = Math.imul(a ^ key.charCodeAt(i), 2654435761) >>> 0;
  }
  const rnd = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const between = (lo, hi) => lo + (hi - lo) * rnd();

  const up = new Set([
    "happy",
    "excited",
    "proud",
    "celebrate",
    "love",
    "admire",
    "chatty",
    "curious",
    "wink",
    "cool",
    "peek",
    "warm",
    "dimples",
    "cozy",
    "smirk",
  ]);
  const low = new Set(["sad", "crying", "sleepy", "rest", "pleading"]);
  const calm = new Set(["thinking", "focused"]);

  let k = {
    n: 8,
    y: [25, 80],
    head: null,
    spread: 10,
    dur: [0.9, 1.6],
    cls: "pxbits",
  };

  if (mood === "flat") {
    k = { n: 0, y: [20, 90], head: null, spread: 0, dur: [2, 3], cls: "pxbit" };
  } else if (up.has(mood)) {
    k = {
      n: 6,
      y: [14, 50],
      head: -90,
      spread: 35,
      dur: [1.8, 3.2],
      cls: "pxbitl",
    };
  } else if (low.has(mood)) {
    k = { n: 3, y: [60, 92], head: 90, spread: 25, dur: [4, 6], cls: "pxbit" };
  } else if (calm.has(mood)) {
    k = { n: 3, y: [12, 40], head: -90, spread: 20, dur: [4, 6], cls: "pxbit" };
  }

  const list = [];
  for (let i = 0; i < k.n; i++) {
    const size = rnd() < 0.5 ? 3 : 4;
    const y = between(k.y[0], k.y[1]);
    const side = rnd() < 0.5 ? -1 : 1;
    const x = 60 + side * (headRadius(y) + 1);
    const out = (Math.atan2(y - 53, x - 60) * 180) / Math.PI;
    const ang = (k.head === null ? out : k.head) + between(-k.spread, k.spread);
    const dur = between(k.dur[0], k.dur[1]);
    list.push({
      tf: `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${ang.toFixed(1)})`,
      un: `rotate(${(-ang).toFixed(1)})`,
      cls: k.cls,
      dur: `${dur.toFixed(2)}s`,
      delay: `${(-between(0, dur)).toFixed(2)}s`,
      o: -size / 2,
      s: size,
      fill: tint,
    });
  }
  bitCache.set(key, list);
  return list;
}

let cachedFaces = null;

function getFaces() {
  if (cachedFaces) return cachedFaces;

  const e = (cx, cy, rx, ry) =>
    `M${cx - rx} ${cy}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0z`;
  const eyes = (rx, ry) => e(46, 54, rx, ry) + e(74, 54, rx, ry);
  const cheeks = e(31, 66, 6, 3.5) + e(89, 66, 6, 3.5);
  const star = (x, y, s) =>
    `M${x} ${y - s}L${x + s * 0.3} ${y - s * 0.3}L${x + s} ${y}L${x + s * 0.3} ${y + s * 0.3}L${x} ${y + s}L${x - s * 0.3} ${y + s * 0.3}L${x - s} ${y}L${x - s * 0.3} ${y - s * 0.3}Z`;
  const heart = (x, y) =>
    `M${x} ${y + 7}c-9-6-9-13-4.5-14 2.2-.5 4 .5 4.5 2.5.5-2 2.3-3 4.5-2.5 4.5 1 4.5 8-4.5 14z`;
  const heartS = (x, y, s) => {
    const n = (v) => +(v * s).toFixed(2);
    return (
      `M${x} ${n(y / s + 7)}c` +
      [
        -9, -6, -9, -13, -4.5, -14, 2.2, -0.5, 4, 0.5, 4.5, 2.5, 0.5, -2, 2.3,
        -3, 4.5, -2.5, 4.5, 1, 4.5, 8, -4.5, 14,
      ]
        .map(n)
        .join(" ") +
      "z"
    );
  };
  const tear = (x, y) => `M${x} ${y}q-4 7 0 11q4-4 0-11z`;
  const lid = (cx, cy, rx, ry, drop, tilt) => {
    const y0 = cy - ry + 2 * ry * drop - cy;
    const A = 1 / (rx * rx) + (tilt * tilt) / (ry * ry);
    const B = (2 * tilt * y0) / (ry * ry);
    const Cc = (y0 * y0) / (ry * ry) - 1;
    const dd = Math.sqrt(Math.max(B * B - 4 * A * Cc, 0));
    const u1 = (-B - dd) / (2 * A);
    const u2 = (-B + dd) / (2 * A);
    const n = (v) => v.toFixed(2);
    const p1 = [cx + u1, cy + y0 + tilt * u1];
    const p2 = [cx + u2, cy + y0 + tilt * u2];
    const top = `M${n(p1[0])} ${n(p1[1])}Q${n((p1[0] + p2[0]) / 2)} ${n((p1[1] + p2[1]) / 2 - 1.2)} ${n(p2[0])} ${n(p2[1])}`;
    return {
      eye: `${top}A${rx} ${ry} 0 ${y0 < 0 ? 1 : 0} 1 ${n(p1[0])} ${n(p1[1])}z`,
      lid: top,
    };
  };
  const lids = (cy, rx, ry, drop, tilt, dx = 0) => {
    const a = lid(46 + dx, cy, rx, ry, drop, tilt);
    const b = lid(74 + dx, cy, rx, ry, drop, -tilt);
    return { eye: a.eye + b.eye, lid: a.lid + b.lid };
  };

  const LC = lids(54, 6, 7, 0.2, 0);
  const LF = lids(54, 6, 7, 0.3, 0);
  const LS = lids(56, 6.5, 6.5, 0.3, 0.3);
  const LD = lids(54, 6, 7, 0.26, 0.26);
  const LSad = lids(54, 6, 7.5, 0.3, -0.26);
  const LSide = lids(56, 7, 6, 0.3, 0, 4);

  const base = {
    label: "",
    brows: "",
    browAnim: "",
    eyesFill: "",
    eyesShut: "",
    eyeAnim: "",
    eyesStroke: "",
    bags: "",
    mouthStroke: "",
    mouthFill: "",
    cheeks: "",
    goldStroke: "",
    bookImg: "",
    extraFill: "",
    extraColor: "#FFFFFF",
    extraEdge: "none",
    extraStroke: "",
  };

  const partial = {
    happy: {
      label: "happy",
      brows: "M37 40q8-6 16-2M67 38q8-4 16 2",
      eyesFill: eyes(6, 8),
      mouthStroke: "M49 67q11 10 22 0",
      cheeks,
    },
    thinking: {
      label: "thinking",
      brows: "M37 38q8-4 16 0M67 41q8-1 16 1",
      eyesFill: e(48, 51, 6, 7.5) + e(76, 51, 6, 7.5),
      mouthStroke: "M52 71q7-3 14 1",
      extraFill: e(102, 24, 3, 3) + e(110, 12, 4.5, 4.5),
      extraColor: "#EEF2FF",
    },
    curious: {
      label: "curious",
      brows: "M37 35q8-7 16-3M67 32q8-4 16 3",
      eyesFill: eyes(7, 9.5),
      mouthFill: e(60, 72, 4, 5),
      cheeks,
    },
    excited: {
      label: "excited",
      brows: "M36 34q9-8 18-2M66 32q9-6 18 2",
      eyesStroke: "M38 57q8-11 16 0M66 57q8-11 16 0",
      mouthFill: "M48 66h24q0 14-12 14t-12-14z",
      cheeks,
      extraFill: star(104, 20, 6) + star(14, 30, 4),
      extraColor: "#FFD27A",
    },
    focused: {
      label: "focused",
      brows: "M37 41q8-3 16-1M67 40q8-2 16 1",
      browAnim: "pxreadbrow",
      eyesFill: LF.eye,
      eyesStroke: LF.lid,
      eyeAnim: "pxscan",
      bookImg: "/assets/pixel/openbook.png",
    },
    proud: {
      label: "proud",
      brows: "M37 40q8-6 16-2M67 38q8-4 16 2",
      eyesStroke: "M40 55q6-6 12 0M68 55q6-6 12 0",
      mouthStroke: "M49 67q12 9 22-2",
      cheeks,
      extraFill: star(102, 18, 5),
      extraColor: "#FFD27A",
    },
    sleepy: {
      label: "sleepy",
      brows: "M38 45h14M68 45h14",
      eyesStroke: "M38 55q8 6 16 0M66 55q8 6 16 0",
      mouthStroke: "M56 71q4 3 8 0",
      extraStroke: "M96 18h8l-8 8h8M106 4h6l-6 6h6",
    },
    oops: {
      label: "worried",
      brows: "M38 41q7-1 15-6M67 35q8 5 15 6",
      eyesFill: eyes(5, 7),
      mouthStroke: "M50 72q2.5-3 5 0t5 0t5 0t5 0",
      extraFill: "M94 26q6 8 0 12q-6-4 0-12z",
      extraColor: "#9DE7FF",
    },
    wink: {
      label: "winking",
      brows: "M37 40q8-6 16-2M67 40q8-2 16 0",
      eyesFill: e(46, 54, 6, 8),
      eyesStroke: "M68 55q6-6 12 0",
      mouthStroke: "M49 67q11 10 22 0",
      cheeks,
    },
    pleading: {
      label: "pleading",
      brows: "M38 42q7-5 15-9M67 33q8 4 15 9",
      eyesFill: e(46, 55, 8, 10) + e(74, 55, 8, 10),
      mouthStroke: "M54 72q6-4 12 0",
      cheeks,
    },
    sideeye: {
      label: "giving side-eye",
      brows: "M37 42h16M67 37q8-4 16 1",
      eyesFill: LSide.eye,
      eyesStroke: LSide.lid,
      mouthStroke: "M54 71h12",
    },
    alarm: {
      label: "sounding the alarm",
      brows: "M37 32q8-6 16-2M67 30q8-4 16 2",
      eyesFill: e(46, 54, 8, 10) + e(74, 54, 8, 10),
      mouthFill: e(60, 71, 4, 5),
      extraFill:
        "M101 4q8 0 8 10v6h3v3h-22v-3h3v-6q0-10 8-10zM98 25h6q0 4-3 4t-3-4z",
      extraColor: "#FFD27A",
      extraStroke: "M89 8q-3 4-2 9M113 8q3 4 2 9",
    },
    nervous: {
      label: "nervous",
      brows: "M38 41q7-4 15-2M67 39q8-3 15 1",
      eyesFill: e(43.5, 55, 6.5, 8) + e(71.5, 55, 6.5, 8),
      mouthStroke: "M49 71q2.75-3 5.5 0t5.5 0t5.5 0t5.5 0",
      extraFill: "M96 24q6 8 0 12q-6-4 0-12z",
      extraColor: "#9DE7FF",
    },
    stern: {
      label: "stern",
      brows: "M37 36l16 8M83 36l-16 8",
      eyesFill: LS.eye,
      eyesStroke: LS.lid,
      mouthStroke: "M52 73q8-5 16 0",
    },
    sad: {
      label: "sad",
      brows: "M38 40q7-1 15-6M67 34q8 5 15 6",
      eyesFill: LSad.eye,
      eyesStroke: LSad.lid,
      mouthStroke: "M51 74q9-7 18 0",
    },
    crying: {
      label: "crying",
      brows: "M38 40q7-1 15-6M67 34q8 5 15 6",
      eyesStroke: "M40 52l7 4-7 4M80 52l-7 4 7 4",
      mouthFill: "M52 74q8-8 16 0q-8 5-16 0z",
      extraFill: tear(38, 62) + tear(82, 62) + tear(36, 80),
      extraColor: "#9DE7FF",
    },
    determined: {
      label: "determined",
      brows: "M37 38l16 6M83 38l-16 6",
      eyesFill: LD.eye,
      eyesStroke: LD.lid,
      mouthStroke: "M50 69q10 7 20 0M50 69h20",
      extraFill:
        "M106 36c-8-3-10-11-5-17 0 4 2 6 4 5 0-6 2-10 6-13-1 5 2 8 4 11 3 5 1 12-9 14z",
      extraColor: "#FFB04A",
      extraEdge: "#FFD27A",
    },
    shocked: {
      label: "shocked",
      brows: "M37 30q8-6 16-2M67 28q8-4 16 2",
      eyesFill: e(46, 54, 8.5, 10.5) + e(74, 54, 8.5, 10.5),
      mouthFill: e(60, 73, 5, 7),
    },
    love: {
      label: "in love",
      mouthStroke: "M49 67q11 10 22 0",
      cheeks,
      extraFill: heartS(46, 48, 1.3) + heartS(74, 48, 1.3) + heart(104, 16),
      extraColor: "#FF6FAE",
    },
    celebrate: {
      label: "celebrating",
      brows: "M36 36q9-8 18-2M66 34q9-6 18 2",
      eyesStroke: "M40 56q6-8 12 0M68 56q6-8 12 0",
      mouthFill: "M47 64h26q0 15-13 15t-13-15z",
      cheeks,
      extraFill:
        star(12, 18, 4) +
        star(108, 14, 5) +
        "M20 34l4-2 1 4-4 2zM100 38l4 1-1 4-4-1zM6 50l4 0 0 4-4 0zM112 52l3-3 3 3-3 3z",
      extraColor: "#FFD27A",
      extraStroke: "M24 8q2 6-2 10M96 4q-2 6 2 10M114 28q-6 0-8 4",
    },
    peek: {
      label: "peeking",
      brows: "M37 41q8-4 16 0M67 41q8-4 16 0",
      eyesFill: eyes(6.5, 8),
      mouthFill: "M48 62h24q0 11-12 11t-12-11z",
      cheeks,
    },
    rushed: {
      label: "running late",
      brows: "M37 43q8-3 16-6M67 37q8 3 16 6",
      eyesFill: e(50, 55, 6.5, 8.5) + e(78, 55, 6.5, 8.5),
      mouthStroke: "M50 69q2.5-3 5 0t5 0t5 0t5 0",
      extraFill: tear(101, 28),
      extraColor: "#9FE8FF",
    },
    admire: {
      label: "admiring",
      brows: "M37 38q8-5 16-2M67 37q8-4 16 1",
      eyesFill: e(42.5, 50.5, 6.5, 8) + e(70.5, 50.5, 6.5, 8),
      mouthFill: e(57, 68, 3, 2.6),
      cheeks,
    },
    rest: {
      label: "resting",
      brows: "M38 45q7-2 14 0M68 45q7-2 14 0",
      eyesStroke: "M38 55q8 6 16 0M66 55q8 6 16 0",
      mouthStroke: "M55 70q5 3 10 0",
      cheeks,
      extraStroke: "M96 18h8l-8 8h8M106 4h6l-6 6h6",
    },
    workout: {
      label: "working hard",
      brows: "M37 38l16 4M83 38l-16 4",
      eyesFill: LD.eye,
      eyesStroke: LD.lid,
      mouthFill: "M52 66h16q0 10-8 10t-8-10z",
      cheeks: e(31, 66, 7, 4) + e(89, 66, 7, 4),
      extraFill: tear(103, 26) + tear(16, 34) + tear(109, 44),
      extraColor: "#9FE8FF",
    },
    haul: {
      label: "hauling",
      brows: "M37 38l16 5M83 38l-16 5",
      eyesStroke: "M39 51l12 5-12 5M81 51l-12 5 12 5",
      mouthFill: "M50 65h20v7H50z",
      mouthStroke: "M55 65v7M60 65v7M65 65v7",
      extraFill: tear(18, 30),
      extraColor: "#9FE8FF",
    },
    chatty: {
      label: "chatting",
      brows: "M37 38q8-5 16-2M67 38q8-5 16 2",
      eyesFill: e(48.5, 57, 6, 7.5) + e(76.5, 57, 6, 7.5),
      mouthFill: e(61, 69, 4.5, 3.5),
      cheeks,
    },
    flat: {
      label: "out of energy",
      eyesFill: e(46, 56, 3, 3) + e(74, 56, 3, 3),
      bags: "M40 62.5q6 3.5 12 0M68 62.5q6 3.5 12 0",
      mouthStroke: "M54 71h12",
    },
    content: {
      label: "content",
      brows: "M38 42q7-4 14-1M68 41q7-3 14 1",
      eyesFill: LC.eye,
      eyesStroke: LC.lid,
      eyeAnim: "pxscan",
      mouthStroke: "M52 68q8 6 16 0",
      cheeks,
    },
    dimples: {
      label: "pleased",
      brows: "M37 40q8-6 16-2M67 38q8-4 16 2",
      eyesFill: eyes(6, 8),
      mouthStroke:
        "M48 66q12 11 24 0M45.6 63.6q-2.4 2.9-.6 6.2M74.4 63.6q2.4 2.9 .6 6.2",
      cheeks,
    },
    cozy: {
      label: "cozy",
      brows: "M38 42q7-4 14-1M68 41q7-3 14 1",
      eyesStroke: "M40 56q6-6 12 0M68 56q6-6 12 0",
      mouthStroke:
        "M51 67q9 8 18 0M48.4 64.8q-2 2.4-.5 5.2M71.6 64.8q2 2.4 .5 5.2",
      cheeks: e(31, 65, 7, 4) + e(89, 65, 7, 4),
    },
    smirk: {
      label: "smirking",
      brows: "M37 41q8-3 16-1M67 36q8-5 16 0",
      eyesFill: eyes(6, 7.5),
      mouthStroke: "M51 70q9 4 16-1q3-2 4-5",
      cheeks: e(89, 66, 6, 3.5),
    },
    bashful: {
      label: "bashful",
      brows: "M38 41q7-4 15-3M67 38q8-1 15 3",
      eyesFill: e(45, 58, 6, 7.5) + e(73, 58, 6, 7.5),
      mouthStroke: "M55 69q5 4 10 0",
      cheeks: e(31, 66, 8, 4.5) + e(89, 66, 8, 4.5),
    },
    warm: {
      label: "warm hello",
      brows: "M37 40q8-5 16-2M67 38q8-3 16 2",
      eyesFill: eyes(6, 7.5),
      mouthFill: "M52 66.5q8 1.6 16 0q-1.2 8-8 8t-8-8z",
      cheeks,
    },
    cool: {
      label: "cool",
      brows: "M35 37q9-3 18-1M67 36q9-2 18 1",
      mouthStroke: "M50 68q12 7 20-3",
      extraFill:
        "M31 43h27v10q0 10-11.5 10h-4q-11.5 0-11.5-10zM62 43h27v10q0 10-11.5 10h-4q-11.5 0-11.5-10zM58 45h4v3h-4zM31 45l-6-2M89 45l6-2",
      extraColor: "#0B1026",
      extraEdge: "#FFFFFF",
    },
  };

  const out = {};
  for (const key of Object.keys(partial)) {
    out[key] = { ...base, ...partial[key] };
  }
  cachedFaces = out;
  return out;
}

const SWIRL_FORMULAS = [
  ["E=mc²", 8, 30, -8],
  ["∫₀¹ x² dx", 62, 2, 0],
  ["P(A|B)=P(B|A)P(A)/P(B)", 62, 104, 0],
  ["π≈3.14159", 104, 16, 10],
  ["x²+y²=r²", 18, 70, -12],
  ["Σ", 96, 46, 0],
  ["√2", 30, 22, 0],
  ["dy/dx", 104, 78, 8],
  ["4/52", 40, 86, 0],
  ["λ", 78, 30, 0],
  ["∞", 14, 48, 0],
  ["f′(x)", 86, 64, -6],
  ["13×4", 50, 40, 0],
  ["≈", 70, 76, 0],
];

let cachedMathBits = null;

function getFocusedMathBits() {
  if (cachedMathBits) return cachedMathBits;
  cachedMathBits = SWIRL_FORMULAS.map((w, i) => {
    const t = w[0];
    const x = w[1];
    const y = w[2];
    const rot = w[3];
    const fs = t.length > 12 ? 5.2 : t.length > 3 ? 7.5 : 11;
    const fill = i % 4 === 1 ? "#FFD27A" : "#FFFFFF";
    const iw = Math.ceil(fs * 0.62 * [...t].length + 4);
    const ih = Math.ceil(fs * 1.5);
    const escaped = t.replace(/&/g, "&amp;").replace(/</g, "&lt;");
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${iw * 4}" height="${ih * 4}" viewBox="0 0 ${iw} ${ih}"><text x="${iw / 2}" y="${ih * 0.68}" font-family="Georgia,Times New Roman,serif" font-style="italic" font-size="${fs}" text-anchor="middle" fill="${fill}">${escaped}</text></svg>`;
    return {
      t,
      x,
      y,
      fs,
      fill,
      o: 0.8,
      rot,
      dx: (i % 2 ? 1 : -1) * (6 + (i % 3) * 3),
      dy: -(6 + (i % 4) * 2),
      dur: 4.2 + (i % 5) * 0.5,
      delay: (-i * 0.41).toFixed(2),
      src: `data:image/svg+xml,${encodeURIComponent(svg)}`,
      iw,
      ih,
      ix: (x - iw / 2).toFixed(1),
      iy: (y - ih * 0.68).toFixed(1),
    };
  });
  return cachedMathBits;
}

const FOCUSED_MATH_LINES = [
  {
    d: "M-6 96q18-40 36 0",
    fill: "#FFFFFF",
    o: 0.55,
    dash: "none",
    dx: 5,
    dy: -6,
    dur: 5,
    delay: -0.8,
  },
  {
    d: "M86 92l18-30l18 30z",
    fill: "#FFD27A",
    o: 0.55,
    dash: "2 2",
    dx: -5,
    dy: -6,
    dur: 5.6,
    delay: -2.6,
  },
  {
    d: "M2 10q10-10 20 0t20 0t20 0",
    fill: "#FFFFFF",
    o: 0.45,
    dash: "none",
    dx: 8,
    dy: -3,
    dur: 6,
    delay: -4,
  },
];

export function computePixelRenderVals(opts) {
  const faces = getFaces();
  const mood = faces[opts.mood] ? opts.mood : "happy";
  const tint = opts.tint ?? "#5CE1E6";
  const size = opts.size || 120;
  const raw = faces[mood];
  const f = {
    label: raw.label,
    brows: raw.brows,
    browAnim: raw.browAnim,
    eyesFill: raw.eyesFill,
    eyesShut: "",
    eyeAnim: raw.eyeAnim,
    eyesStroke: raw.eyesStroke,
    bags: raw.bags,
    mouthStroke: raw.mouthStroke,
    mouthFill: raw.mouthFill,
    cheeks: raw.cheeks,
    goldStroke: raw.goldStroke,
    bookImg: raw.bookImg ? (opts.bookImgSrc ?? raw.bookImg) : "",
  };

  const parts = [];
  const part = (d, cls, fill, extra) => {
    parts.push({
      d,
      cls,
      fill,
      edge: extra?.edge ?? "none",
      sw: extra?.sw ?? 1.6,
      tf: extra?.tf ?? "",
      delay: extra?.delay ?? "0s",
    });
  };
  const fills = raw.extraFill ? raw.extraFill.split(/(?=M)/) : [];
  const strokes = raw.extraStroke ? raw.extraStroke.split(/(?=M)/) : [];
  const col = raw.extraColor;
  const edge = raw.extraEdge;
  const lineStyle = { fill: "none", edge: "#EEF2FF", sw: 2.2 };
  const each = (list, cls, o, gap) => {
    list.forEach((d, i) =>
      part(d, cls, o.fill ?? col, {
        ...o,
        delay: `${(-(gap || 0) * i).toFixed(2)}s`,
      }),
    );
  };

  if (mood === "alarm") {
    part("M101 4q8 0 8 10v6h3v3h-22v-3h3v-6q0-10 8-10z", "pxring", col);
    part("M98 25h6q0 4-3 4t-3-4z", "pxclap", col, { delay: "0.05s" });
    part("M89 8q-3 4-2 9M86 5q-5 6-3.5 14", "pxringl", "none", lineStyle);
    part("M113 8q3 4 2 9M116 5q5 6 3.5 14", "pxringr", "none", lineStyle);
  } else if (mood === "determined" && fills[0]) {
    part(fills[0], "pxflame", col, { edge });
    part(fills[0], "pxflamein", "#FFF0B8", {
      tf: "translate(105.5 35) scale(0.5) translate(-106 -36)",
    });
  } else if (mood === "crying") {
    part("M38 61q-4 7 0 11q4-4 0-11z", "pxtear", col);
    part("M82 61q-4 7 0 11q4-4 0-11z", "pxtear", col, { delay: "-1.3s" });
  } else if (mood === "thinking") {
    fills.forEach((d, i) =>
      part(d, "pxpop", col, { delay: `${(0.35 * i).toFixed(2)}s` }),
    );
  } else if (mood === "sleepy" || mood === "rest") {
    each(strokes, "pxzz", lineStyle, 1.4);
  } else if (mood === "love") {
    each(fills.slice(0, 2), "pxbeat", {}, 0);
    each(fills.slice(2), "pxrise", {}, 0);
  } else if (mood === "celebrate") {
    each(fills.slice(0, 2), "pxtw", {}, 0.8);
    each(fills.slice(2), "pxfall", {}, 0.55);
    each(strokes, "pxsway", lineStyle, 0.4);
  } else if (mood === "cool") {
    each(fills, "", { fill: col, edge }, 0);
    part(
      "M36 44L37 47L40 48L37 49L36 52L35 49L32 48L35 47Z",
      "pxglint",
      "#FFFFFF",
    );
  } else if (
    mood === "oops" ||
    mood === "nervous" ||
    mood === "rushed" ||
    mood === "haul" ||
    mood === "workout"
  ) {
    each(fills, "pxsweat", {}, mood === "workout" ? 0.6 : 0);
  } else {
    each(fills, "pxtw", { edge }, 0.8);
    each(strokes, "", lineStyle, 0);
  }

  const fxFace = [];
  const fxFloat = [];
  for (const q of parts) {
    const firstSub = q.d.split(/(?=M)/)[0] ?? q.d;
    if (solidPath(firstSub).loose) fxFloat.push(q);
    else fxFace.push(q);
  }

  f.eyesShut = shutLines(f);
  const blinks = !!f.eyesShut;
  const turned = opts.yaw !== 0 || opts.pitch !== 0;
  const v = viewMatrix(opts.yaw, opts.pitch);

  if (turned) {
    f.brows = warpPath(f.brows, v);
    f.eyesFill = warpPath(f.eyesFill, v);
    f.eyesStroke = warpPath(f.eyesStroke, v);
    f.bags = warpPath(f.bags, v);
    f.cheeks = warpPath(f.cheeks, v);
    f.eyesShut = warpPath(f.eyesShut, v);
    f.mouthStroke = warpPath(f.mouthStroke, v, 5);
    f.mouthFill = warpPath(f.mouthFill, v, 5);
    for (const p of fxFace) {
      p.d = warpPath(p.d, v);
    }
  }

  const animDelay = `${(-(opts.animPhaseSeconds % 4)).toFixed(3)}s`;
  const fxDelay = `${(-(opts.animPhaseSeconds % 4) + 0.22).toFixed(3)}s`;
  const { gridFront, gridBack } = projectGrid(v);
  const bookOn = !!f.bookImg;

  return {
    uid: opts.uid,
    animDelay,
    fxDelay,
    tint,
    mouth: "#FFFFFF",
    fillId: `${opts.uid}-fill`,
    rimId: `${opts.uid}-rim`,
    w: size,
    h: Math.round((size * 132) / 124),
    label: `Ditto, looking ${f.label}`,
    eyeCls: blinks ? "pxeyeopen" : "",
    shutCls: "pxeyeshut",
    browWidth: 2.8,
    browOpacity: 1,
    cloudDisp: mood === "thinking" ? "inline" : "none",
    bookOn,
    bookHands: bookOn
      ? "M32.3 92a7.5 7.5 0 1 0 15 0a7.5 7.5 0 1 0 -15 0ZM72.5 92a7.5 7.5 0 1 0 15 0a7.5 7.5 0 1 0 -15 0Z"
      : "",
    bookShine: bookOn
      ? "M35.2 89.4a2.2 2.2 0 1 0 4.4 0a2.2 2.2 0 1 0 -4.4 0ZM75.4 89.4a2.2 2.2 0 1 0 4.4 0a2.2 2.2 0 1 0 -4.4 0Z"
      : "",
    gridFront,
    gridBack,
    f,
    fxFace,
    fxFloat,
    bits: pixelBits(mood, tint),
    mathBits: bookOn ? getFocusedMathBits() : [],
    mathLines: bookOn ? FOCUSED_MATH_LINES : [],
  };
}
