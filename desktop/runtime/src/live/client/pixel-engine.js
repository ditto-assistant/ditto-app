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
    extras: "M39 17.5L44 16L45.5 21L40.5 23ZM37 12.5L41.5 10L44 16L39 17.5ZM34 9.5L37 5.5L41.5 10L37 12.5ZM29.5 5.5L32.5 2.5L37 5.5L34 9.5ZM29.5 2.5L30 2L32.5 2.5L29.5 5.5L29 4.5ZM24.5 2.5L25.5 -0.5L26.5 -1.5L29.5 -2.5L32 -2L34.5 -0.5L35.5 2.5L35.5 3.5L34.5 6.5L32 8L29.5 8.5L26.5 7.5L25.5 6.5L24.5 3.5ZM74.5 21L76 16L81 17.5L79.5 23ZM76 16L78.5 10L83 12.5L81 17.5ZM78.5 10L83 5.5L86 9.5L83 12.5ZM83 5.5L87.5 2.5L90.5 5.5L86 9.5ZM87.5 2.5L90 2L90.5 2.5L91 4.5L90.5 5.5ZM84.5 2.5L85.5 -0.5L88 -2L90.5 -2.5L93.5 -1.5L94.5 -0.5L95.5 2.5L95.5 3.5L94.5 6.5L93.5 7.5L90.5 8.5L88 8L85.5 6.5L84.5 3.5Z",
  },
  robot: {
    outer: "M60 18C90 18 101 23 102 36C103 48 103 66 102 78C101 92 90 97 60 97C30 97 19 92 18 78C17 66 17 48 18 36C19 23 30 18 60 18Z",
    inner: "M60 19.4C89 19.4 99.7 24.2 100.6 36.8C101.6 48.3 101.6 65.7 100.6 77.3C99.7 90.8 89 95.6 60 95.6C31 95.6 20.3 90.8 19.4 77.3C18.4 65.7 18.4 48.3 19.4 36.8C20.3 24.2 31 19.4 60 19.4Z",
    extras: "M57.5 18.5L62.5 18.5L62.5 22L57.5 22ZM57.5 15L62.5 15L62.5 18.5L57.5 18.5ZM57.5 11.5L62.5 11.5L62.5 15L57.5 15ZM57.5 8L62.5 8L62.5 11.5L57.5 11.5ZM57.5 8L58.5 5.5L61.5 5.5L62.5 8ZM54.5 4.5L55.5 1.5L56.5 0.5L59.5 -0.5L60.5 -0.5L63.5 0.5L64.5 1.5L65.5 4.5L65.5 5.5L64.5 8.5L63.5 9.5L60.5 10.5L59.5 10.5L56.5 9.5L55.5 8.5L54.5 5.5ZM15 30.5L16 25.5L17.5 24L20.5 23.5L21.5 24.5L22.5 26.5L22.5 33.5L21.5 40L20.5 40.5L16.5 39.5L15.5 36.5ZM97.5 26.5L98.5 24.5L99.5 23.5L102.5 24L104 25.5L105 30.5L104.5 36.5L103.5 39.5L99.5 40.5L98.5 40L97.5 33.5Z",
  },
  bunny: {
    outer: "M60 27C86 27 103 41 103 63C103 86 86 98 60 98C34 98 17 86 17 63C17 41 34 27 60 27Z",
    inner: "M60 28.4C85.2 28.4 101.6 41.8 101.6 63C101.6 85.1 85.2 96.6 60 96.6C34.8 96.6 18.4 85.1 18.4 63C18.4 41.8 34.8 28.4 60 28.4Z",
    extras: "M31.5 7.5L32.5 3.5L33.5 0.5L35.5 -1L37.5 -1.5L40 -0.5L42.5 1.5L45 4.5L47 9L50 18.5L50.5 28.5L49.5 32.5L48.5 35.5L46.5 37L44.5 37.5L42 36.5L39.5 34.5L37 31.5L35 27L32 17.5ZM70 18.5L73 9L75 4.5L77.5 1.5L80 -0.5L82.5 -1.5L84.5 -1L86.5 0.5L87.5 3.5L88.5 7.5L88 17.5L85 27L83 31.5L80.5 34.5L78 36.5L75.5 37.5L73.5 37L71.5 35.5L70.5 32.5L69.5 28.5Z",
  },
  bear: {
    outer: "M60 14C88 14 105 31 105 56C105 82 87 98 60 98C33 98 15 82 15 56C15 31 32 14 60 14Z",
    inner: "M60 15.4C87.1 15.4 103.6 31.8 103.6 56C103.6 81.1 86.2 96.6 60 96.6C33.8 96.6 16.4 81.1 16.4 56C16.4 31.8 32.9 15.4 60 15.4Z",
    extras: "M15 18L15.5 14.5L16.5 11.5L19 9L21.5 6.5L26.5 5L29.5 5L34.5 6.5L39.5 11.5L40.5 14.5L41 18L40.5 21.5L39.5 24.5L36 28.5L31.5 30.5L28 31L24.5 30.5L21.5 29.5L19 27L16.5 24.5L15.5 21.5ZM79 18L79.5 14.5L80.5 11.5L85.5 6.5L90.5 5L93.5 5L98.5 6.5L101 9L103.5 11.5L104.5 14.5L105 18L104.5 21.5L103.5 24.5L101 27L98.5 29.5L95.5 30.5L92 31L88.5 30.5L85.5 29.5L81.5 26L79.5 21.5Z",
  },
  dragon: {
    outer: "M60 15C88 15 105 32 105 57C105 83 87 98 60 98C33 98 15 83 15 57C15 32 32 15 60 15Z",
    inner: "M60 16.4C87.1 16.4 103.6 32.8 103.6 57C103.6 82.1 86.2 96.6 60 96.6C33.8 96.6 16.4 82.1 16.4 57C16.4 32.8 32.9 16.4 60 16.4Z",
    extras: "M28 24.5L37 17.5L43 23L31 31ZM24.5 16L32.5 13L37 17.5L28 24.5ZM24 13L25 8.5L26 6.5L31.5 8L32.5 13L24.5 16ZM26 6.5L29.5 -0.5L32.5 0.5L31.5 8ZM29.5 -0.5L30 -1L31.5 -1.5L32 -1L32.5 0.5ZM77 23L83 17.5L92 24.5L89 31ZM83 17.5L87.5 13L95.5 16L92 24.5ZM87.5 13L88.5 8L94 6.5L95 8.5L96 13L95.5 16ZM87.5 0.5L90.5 -0.5L94 6.5L88.5 8ZM88 -1L88.5 -1.5L90 -1L90.5 -0.5L87.5 0.5ZM13.5 22L14.5 20.5L16 19.5L18.5 20L30 23L31.5 24L32 25.5L31.5 28L29 33.5L23.5 37L21.5 37.5L20 37L18.5 36L14 25ZM88 25.5L88.5 24L90 23L101.5 20L104 19.5L105.5 20.5L106.5 22L106 25L101.5 36L100 37L98.5 37.5L96.5 37L91 33.5L88.5 28ZM52.5 15.5L57 4L59 0.5L61 0.5L63 4L67.5 15.5L67.5 17L66 18.5L60 20L54 18.5L52.5 17ZM52.5 22.5L52.5 20.5L57.5 11L59 9.5L61 9.5L62.5 11L67.5 20.5L67.5 22.5L67 24.5L65 26L63 27L59 27.5L55 26L53 24.5ZM52.5 38L53 34.5L55 32.5L57 31.5L61 31L65 32.5L67 34.5L67.5 38L67.5 40L65.5 43L63.5 44L59 45L54.5 43L52.5 40ZM52.5 57L52.5 54.5L54 52.5L55.5 51L59 49.5L61 49.5L64.5 51L66 52.5L67.5 54.5L67.5 57L67.5 59.5L66 61.5L64.5 63L62.5 64.5L60 64.5L57.5 64.5L55.5 63L54 61.5L52.5 59.5Z",
  },
  mushroom: {
    outer: "M60 20C84 20 95 36 96 58C98 84 86 98 60 98C34 98 22 84 24 58C25 36 36 20 60 20Z",
    inner: "M60 21.4C83.1 21.4 93.7 36.8 94.7 58C96.6 83.1 85 96.6 60 96.6C35 96.6 23.4 83.1 25.3 58C26.3 36.8 36.9 21.4 60 21.4Z",
    extras: "M18.5 24L19.5 19L22.5 12.5L25 9L29.5 6L41 1.5L48 0.5L60 -0.5L72 0.5L79 1.5L91 6L95 9L97.5 12.5L100.5 19L101.5 24L100.5 27.5L98 29.5L60 30L22 29.5L19.5 27.5Z",
  },
  sprout: {
    outer: "M60 20C80 20 104 36 104 62C104 86 86 98 60 98C34 98 16 86 16 62C16 36 40 20 60 20Z",
    inner: "M60 21.4C79.4 21.4 102.6 36.8 102.6 61.9C102.6 85 85.2 96.6 60 96.6C34.8 96.6 17.4 85 17.4 61.9C17.4 36.8 40.6 21.4 60 21.4Z",
    extras: "M57.5 24L57.5 20L63 20.5L62.5 24ZM57.5 20L58 16.5L63 16.5L63 20.5ZM58 13L63 12.5L63 16.5L58 16.5ZM57.5 9L62.5 9L63 12.5L58 13ZM57.5 9L58 8L60 6.5L61 7L62.5 9ZM37.5 1.5L38 0L41 -1.5L46.5 -1L52 1L57 4.5L59.5 8L59.5 9.5L59 11L58 12L53.5 12.5L47.5 11L42 8.5L38.5 4.5ZM60.5 6L63 2.5L68 -1L73.5 -3L79 -3.5L82 -2L82.5 -0.5L81.5 2.5L78 6.5L72.5 9L66.5 10.5L62 10L61 9L60.5 7.5Z",
  },
  axolotl: {
    outer: "M60 18C90 18 106 33 106 57C106 81 89 96 60 96C31 96 14 81 14 57C14 33 30 18 60 18Z",
    inner: "M60 19.4C89.1 19.4 104.6 33.9 104.6 57C104.6 80.1 88.1 94.6 60 94.6C31.9 94.6 15.4 80.1 15.4 57C15.4 33.9 30.9 19.4 60 19.4Z",
    extras: "M25.5 23L33.5 17.5L37.5 22L31.5 26.5L28.5 28ZM22.5 17L30.5 13.5L33.5 17.5L25.5 23ZM21 10.5L28.5 8.5L30.5 13.5L22.5 17ZM20 5L26 3L28.5 8.5L21 11ZM20 2.5L21 1L23.5 0.5L25 1.5L26 3L20 5ZM19 27.5L25.5 20.5L30.5 24L26 29.5L23.5 32ZM14.5 22L21.5 17L25.5 20.5L19.5 27.5ZM11.5 16L18.5 12.5L21.5 17L15 22ZM9 10.5L15 7.5L18.5 12.5L11.5 16ZM8.5 8L9.5 6.5L12 5.5L13.5 6L15 7.5L9 10.5ZM15.5 35L20.5 27L26 29.5L22.5 36L20 38.5ZM10.5 31L16.5 24.5L21 27L16 35.5ZM7 25.5L13.5 21L17 24.5L11 31ZM4.5 21L9.5 17L13.5 21.5L7 26ZM3.5 18.5L4.5 17L6.5 15.5L8 16L9.5 17L4.5 21ZM82.5 22L86.5 17.5L94.5 23L91.5 28L88.5 26.5ZM86.5 17.5L89.5 13.5L97.5 17L94.5 23ZM89.5 13.5L91.5 8.5L99 10.5L97.5 17ZM91.5 8.5L94 3L100 5L99 11ZM94 3L95 1.5L96.5 0.5L99 1L100 2.5L100 5ZM89.5 24L94.5 20.5L101 27.5L96.5 32L94 29.5ZM94.5 20.5L98.5 17L105.5 22L100.5 27.5ZM98.5 17L101.5 12.5L108.5 16L105 22ZM101.5 12.5L105 7.5L111 10.5L108.5 16ZM105 7.5L106.5 6L108 5.5L110.5 6.5L111.5 8L111 10.5ZM94 29.5L99.5 27L104.5 35L100 38.5L97.5 36ZM99 27L103.5 24.5L109.5 31L104 35.5ZM103 24.5L106.5 21L113 25.5L109 31ZM106.5 21.5L110.5 17L115.5 21L113 26ZM110.5 17L112 16L113.5 15.5L115.5 17L116.5 18.5L115.5 21Z",
  },
  unicorn: {
    outer: "M60 20C87 20 104 35 104 59C104 84 87 98 60 98C33 98 16 84 16 59C16 35 33 20 60 20Z",
    inner: "M60 21.4C86.1 21.4 102.6 35.9 102.6 59C102.6 83.1 86.1 96.6 60 96.6C33.9 96.6 17.4 83.1 17.4 59C17.4 35.9 33.9 21.4 60 21.4Z",
    extras: "M51 25L58.5 1L59.5 0L60.5 0L61.5 1L69 25L69 26.5L68 27.5L66 28.5L58.5 29.5L54 28.5L52 27.5L51 26.5ZM24 14.5L25.5 9.5L26.5 8.5L28.5 8.5L32.5 11L38.5 17.5L41 22L41 24L40 26L35 30.5L28 30.5L26 29.5L25 28L24 23ZM79 22L81.5 17.5L87.5 11L91.5 8.5L93.5 8.5L94.5 9.5L96 14.5L96 23L95 28L94 29.5L92 30.5L85 30.5L80 26L79 24Z",
  },
  deer: {
    outer: "M60 22C84 22 101 37 101 60C101 84 86 98 60 98C34 98 19 84 19 60C19 37 36 22 60 22Z",
    inner: "M60 23.4C83.2 23.4 99.6 37.8 99.6 60C99.6 83.1 85.1 96.6 60 96.6C34.9 96.6 20.4 83.1 20.4 60C20.4 37.8 36.8 23.4 60 23.4Z",
    extras: "M40.5 21L46 18.5L49 26.5L43 29.5ZM36 16L39 11L42.5 13.5L46 18.5L40.5 21ZM28 11L32 7.5L39 11L36 16L30.5 13ZM25 2L29 0L32 7.5L28 11L26 6.5ZM25 -0.5L26 -1.5L28.5 -1L29 0L25 2ZM38.5 14L39.5 11L44.5 13L43.5 16ZM39.5 11L40.5 8.5L45.5 9.5L44.5 13ZM40.5 8.5L40.5 6.5L45 5.5L45.5 9.5ZM40 3.5L44 2.5L45 5.5L40.5 6.5ZM40 2.5L41.5 1L42.5 1L44 2.5L40 3.5ZM11.5 26L11.5 24.5L14.5 22L20 21.5L26 22.5L31.5 25L34.5 28.5L34.5 30L34.5 31.5L31.5 34L26 34.5L20 33.5L14.5 31L11.5 27.5ZM71 26.5L74 18.5L79.5 21L77 29.5ZM74 18.5L77.5 13.5L81 11L84 16L79.5 21ZM81 11L88 7.5L92 11L89.5 13L84 16ZM88 7.5L91 0L95 2L94 6.5L92 11ZM91 0L91.5 -1L94 -1.5L95 -0.5L95 2ZM75.5 13L80.5 11L81.5 14L76.5 16ZM74.5 9.5L79.5 8.5L80.5 11L75.5 13ZM75 5.5L79.5 6.5L79.5 8.5L74.5 9.5ZM75 5.5L76 2.5L80 3.5L79.5 6.5ZM76 2.5L77.5 1L78.5 1L80 2.5L80 3.5ZM85.5 30L85.5 28.5L88.5 25L94 22.5L100 21.5L105.5 22L108.5 24.5L108.5 26L108.5 27.5L105.5 31L100 33.5L94 34.5L88.5 34L85.5 31.5Z",
  },
  sheep: {
    outer: "M60 20C86 20 102 36 102 60C102 85 86 98 60 98C34 98 18 85 18 60C18 36 34 20 60 20Z",
    inner: "M60 21.4C85.1 21.4 100.6 36.8 100.6 60C100.6 84.1 85.1 96.6 60 96.6C34.9 96.6 19.4 84.1 19.4 60C19.4 36.8 34.9 21.4 60 21.4Z",
    extras: "M47 17.5L48.5 12.5L53.5 7.5L58.5 6L61.5 6L66.5 7.5L71.5 12.5L73 17.5L73 20.5L71.5 25.5L66.5 30.5L63.5 31.5L60 32L56.5 31.5L53.5 30.5L48.5 25.5L47 20.5ZM33 21.5L34 19L35.5 16.5L37.5 14.5L40 13L44 12L47 12.5L49.5 13.5L52.5 16.5L54 19L55 23L54 27L52.5 29.5L49.5 32.5L47 33.5L44 34L41 33.5L38.5 32.5L36 31L34 27L33 24.5ZM65 23L66 19L67.5 16.5L70.5 13.5L73 12.5L76 12L80 13L82.5 14.5L84.5 16.5L86 19L87 21.5L87 24.5L86 27L84 31L81.5 32.5L79 33.5L76 34L73 33.5L70.5 32.5L67.5 29.5L66 27ZM38 16L38.5 12.5L39.5 9.5L44.5 4.5L49.5 3L52.5 3L57.5 4.5L62.5 9.5L64 14.5L64 17.5L62.5 22.5L57.5 27.5L54.5 28.5L51 29L47.5 28.5L44.5 27.5L40.5 24L38.5 19.5ZM57 14.5L58.5 9.5L63.5 4.5L68.5 3L71.5 3L76.5 4.5L81.5 9.5L82.5 12.5L83 16L82.5 19.5L81.5 22.5L78 26.5L73.5 28.5L70 29L66.5 28.5L63.5 27.5L58.5 22.5L57 17.5ZM22 28L22.5 25L23.5 22.5L25 20L29 18L31.5 17L34.5 17L37 18L39.5 19.5L41.5 21.5L43 24L44 26.5L44 29.5L43 32L41 36L38.5 37.5L36 38.5L33 39L30 38.5L27.5 37.5L25 36L23.5 33.5L22.5 31ZM76 26.5L77 24L78.5 21.5L80.5 19.5L83 18L85.5 17L88.5 17L91 18L95 20L96.5 22.5L97.5 25L98 28L97.5 31L96.5 33.5L95 36L92.5 37.5L90 38.5L87 39L84 38.5L81.5 37.5L79 36L77 32L76 29.5ZM29 24L29.5 20.5L30.5 17.5L35.5 12.5L40.5 11L43.5 11L48.5 12.5L53.5 17.5L55 22.5L55 25.5L53.5 30.5L51 33L48.5 35.5L45.5 36.5L42 37L38.5 36.5L35.5 35.5L33 33L30.5 30.5L29.5 27.5ZM65 22.5L66.5 17.5L71.5 12.5L76.5 11L79.5 11L84.5 12.5L89.5 17.5L90.5 20.5L91 24L90.5 27.5L89.5 30.5L87 33L84.5 35.5L81.5 36.5L78 37L74.5 36.5L71.5 35.5L69 33L66.5 30.5L65 25.5ZM46 22L46.5 18.5L49 13.5L51.5 11L56.5 8.5L60 8L63.5 8.5L68.5 11L71 13.5L73.5 18.5L74 22L73.5 25.5L72 29L68.5 33L63.5 35.5L60 36L56.5 35.5L51.5 33L48 29L46.5 25.5ZM9 30.5L11 27.5L15.5 25L21 24L26 24.5L30 26.5L31 28L31 29.5L29 32.5L24.5 35L19 36L14 35.5L10 33.5L9 32ZM89 28L90 26.5L94 24.5L99 24L104.5 25L109 27.5L111 30.5L111 32L110 33.5L106 35.5L101 36L95.5 35L91 32.5L89 29.5Z",
  },
  pineapple: {
    outer: "M60 25C84 25 99 40 99 63C99 86 85 99 60 99C35 99 21 86 21 63C21 40 36 25 60 25Z",
    inner: "M60 26.4C83.1 26.4 97.6 40.8 97.6 63C97.6 85.1 84.1 97.6 60 97.6C35.9 97.6 22.4 85.1 22.4 63C22.4 40.8 36.9 26.4 60 26.4Z",
    extras: "M53 17.5L54 12L57 3.5L58.5 0.5L60 0L61.5 0.5L63 3.5L66 12L67 17.5L67 22.5L66 27L64.5 28.5L60 32L55.5 28.5L54 27L53 22.5ZM59.5 24.5L60.5 20.5L63 16.5L70 9L75 6.5L76.5 7.5L77 13L75 23L72.5 28L70 30L68 31L63 31L60 27ZM43.5 7.5L45 6.5L50 9L57 16.5L59.5 20.5L60.5 24.5L60 27L57 31L52 31L50 30L47.5 28L45 23L43 13ZM66 22L68 19.5L72.5 16.5L78.5 15L83.5 14.5L84.5 15.5L85 17L83.5 22L80.5 27L76.5 30.5L73.5 32L65.5 30ZM35 17L35.5 15.5L36.5 14.5L41.5 15L47.5 16.5L52 19.5L54 22L54.5 30L46.5 32L43.5 30.5L39.5 27L36.5 22ZM59.5 24.5L59.5 22.5L62 18.5L65 16L68.5 14L73 13L74 14L75 19L74 25L72.5 28L69 31L66.5 31L62 30.5L60 27ZM46 14L47 13L51.5 14L55 16L58 18.5L60.5 22.5L60.5 24.5L60 27L58 30.5L53.5 31L51 31L47.5 28L46 25L45 19ZM53 21L54.5 17L57.5 12L60 11L62.5 12L65.5 17L67 21L67 26L65.5 28.5L62 31L59.5 31L56 30L54.5 28.5L53 26Z",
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
