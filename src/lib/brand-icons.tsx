// AI provider brand icons from @lobehub/icons-static-svg (installed locally)
// See: https://github.com/lobehub/lobe-icons
// Inlined as raw SVG so `fill="currentColor"` inherits the text color,
// automatically adapting to light/dark mode without CSS filter hacks.

import anthropicSvg from "@lobehub/icons-static-svg/icons/anthropic.svg?raw"
import appleSvg from "@lobehub/icons-static-svg/icons/apple.svg?raw"
import bytedanceSvg from "@lobehub/icons-static-svg/icons/bytedance.svg?raw"
import claudeSvg from "@lobehub/icons-static-svg/icons/claude.svg?raw"
import codexSvg from "@lobehub/icons-static-svg/icons/codex.svg?raw"
import cursorSvg from "@lobehub/icons-static-svg/icons/cursor.svg?raw"
import deepseekSvg from "@lobehub/icons-static-svg/icons/deepseek.svg?raw"
import geminiSvg from "@lobehub/icons-static-svg/icons/gemini.svg?raw"
import githubSvg from "@lobehub/icons-static-svg/icons/github.svg?raw"
import googleColorSvg from "@lobehub/icons-static-svg/icons/google-color.svg?raw"
import googleSvg from "@lobehub/icons-static-svg/icons/google.svg?raw"
import grokSvg from "@lobehub/icons-static-svg/icons/grok.svg?raw"
import inceptionSvg from "@lobehub/icons-static-svg/icons/inception.svg?raw"
import kimiSvg from "@lobehub/icons-static-svg/icons/kimi.svg?raw"
import mistralSvg from "@lobehub/icons-static-svg/icons/mistral-color.svg?raw"
import moonshotSvg from "@lobehub/icons-static-svg/icons/moonshot.svg?raw"
import nvidiaSvg from "@lobehub/icons-static-svg/icons/nvidia.svg?raw"
import openaiSvg from "@lobehub/icons-static-svg/icons/openai.svg?raw"
import openrouterSvg from "@lobehub/icons-static-svg/icons/openrouter.svg?raw"
import qwenSvg from "@lobehub/icons-static-svg/icons/qwen.svg?raw"
import xaiSvg from "@lobehub/icons-static-svg/icons/xai.svg?raw"
import zhipuSvg from "@lobehub/icons-static-svg/icons/zhipu.svg?raw"
import { omit } from "solid-js"
import { msg, useT } from "@/i18n"
import type { JSX } from "@solidjs/web"

// X (formerly Twitter) logo. Inlined as a raw SVG string so it matches the
// `createLobeIcon` pattern used for the other auth providers — lobehub's
// static-svg package does not ship a standalone X/Twitter icon. Uses
// `currentColor` so it inherits light/dark mode from the parent text color.
const twitterSvg = `<svg viewBox="0 0 24 24" fill="currentColor" xmlns="http://www.w3.org/2000/svg"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/></svg>`

// Instagram camera glyph using `currentColor` so it adapts to light/dark mode.
const instagramSvg = `<svg viewBox="0 0 24 24" fill="currentColor" xmlns="http://www.w3.org/2000/svg"><path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0-2.163c-3.259 0-3.667.014-4.947.072-4.358.2-6.78 2.618-6.98 6.98-.059 1.281-.073 1.689-.073 4.948 0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98-1.281-.059-1.69-.073-4.949-.073zm0 5.838c-3.403 0-6.162 2.759-6.162 6.162s2.759 6.163 6.162 6.163 6.162-2.759 6.162-6.163c0-3.403-2.759-6.162-6.162-6.162zm0 10.162c-2.209 0-4-1.79-4-4 0-2.209 1.791-4 4-4s4 1.791 4 4c0 2.21-1.791 4-4 4zm6.406-11.845c-.796 0-1.441.645-1.441 1.44s.645 1.44 1.441 1.44c.795 0 1.439-.645 1.439-1.44s-.644-1.44-1.439-1.44z"/></svg>`

// Microsoft's four-square logo. Kept in its brand colours like the other
// third-party identity marks; lobehub's static-svg package has no Microsoft
// sign-in mark.
const microsoftColorSvg = `<svg viewBox="0 0 21 21" xmlns="http://www.w3.org/2000/svg"><path fill="#F25022" d="M1 1h9v9H1z"/><path fill="#7FBA00" d="M11 1h9v9h-9z"/><path fill="#00A4EF" d="M1 11h9v9H1z"/><path fill="#FFB900" d="M11 11h9v9h-9z"/></svg>`

// Slack's full-color symbol. Third-party identity marks retain their brand
// colors even when the surrounding Ditto controls are monochrome.
const slackColorSvg = `<svg viewBox="0 0 106.7 106.7" xmlns="http://www.w3.org/2000/svg"><path fill="#E01E5A" d="M25.9 61.4c0 7.1-5.8 12.9-12.9 12.9S0 68.5 0 61.4s5.8-12.9 12.9-12.9h13v12.9zm6.5 0c0-7.1 5.8-12.9 12.9-12.9s12.9 5.8 12.9 12.9v32.4c0 7.1-5.8 12.9-12.9 12.9s-12.9-5.8-12.9-12.9V61.4z"/><path fill="#36C5F0" d="M45.3 25.9c-7.1 0-12.9-5.8-12.9-12.9S38.2 0 45.3 0s12.9 5.8 12.9 12.9v13h-12.9zm0 6.5c7.1 0 12.9 5.8 12.9 12.9s-5.8 12.9-12.9 12.9H12.9C5.8 58.2 0 52.4 0 45.3s5.8-12.9 12.9-12.9h32.4z"/><path fill="#2EB67D" d="M80.8 45.3c0-7.1 5.8-12.9 12.9-12.9s12.9 5.8 12.9 12.9-5.8 12.9-12.9 12.9H80.8V45.3zm-6.5 0c0 7.1-5.8 12.9-12.9 12.9s-12.9-5.8-12.9-12.9V12.9C48.5 5.8 54.3 0 61.4 0s12.9 5.8 12.9 12.9v32.4z"/><path fill="#ECB22E" d="M61.4 80.8c7.1 0 12.9 5.8 12.9 12.9s-5.8 12.9-12.9 12.9-12.9-5.8-12.9-12.9V80.8h12.9zm0-6.5c-7.1 0-12.9-5.8-12.9-12.9s5.8-12.9 12.9-12.9h32.4c7.1 0 12.9 5.8 12.9 12.9s-5.8 12.9-12.9 12.9H61.4z"/></svg>`

// OpenCode logo. Sourced from https://github.com/anomalyco/opencode/tree/dev/packages/console/app/src/asset/brand
// Modified to use `currentColor` for automatic light/dark mode adaptation.
const opencodeSvg = `<svg viewBox="0 0 240 300" fill="none" xmlns="http://www.w3.org/2000/svg"><g clip-path="url(#clip0_1401_86283)"><mask id="mask0_1401_86283" style="mask-type:luminance" maskUnits="userSpaceOnUse" x="0" y="0" width="240" height="300"><path d="M240 0H0V300H240V0Z" fill="white"/></mask><g mask="url(#mask0_1401_86283)"><path d="M180 240H60V120H180V240Z" fill="currentColor" opacity="0.5"/><path d="M180 60H60V240H180V60ZM240 300H0V0H240V300Z" fill="currentColor"/></g></g><defs><clipPath id="clip0_1401_86283"><rect width="240" height="300" fill="white"/></clipPath></defs></svg>`

// GM logo from the official saygm.com header SVG.
const gmSvg = `<svg viewBox="0 0 72.029 49.5" xmlns="http://www.w3.org/2000/svg"><path d="M 2.045 41.11 L 10.221 41.11 C 13.33 41.11 16.266 39.699 18.224 37.281 C 20.009 35.122 22.168 33.279 24.615 31.869 C 25.219 31.523 25.824 31.207 26.457 30.919 C 27.868 30.285 29.336 29.767 30.891 29.422 C 32.503 29.048 34.201 28.846 35.957 28.846 L 36.044 28.846 C 37.771 28.846 39.47 29.048 41.111 29.422 C 42.665 29.767 44.133 30.285 45.544 30.919 C 46.177 31.207 46.782 31.523 47.386 31.869 C 49.834 33.279 51.993 35.122 53.778 37.281 C 55.735 39.699 58.672 41.11 61.781 41.11 L 69.957 41.11 C 71.108 41.11 72.029 40.189 72.029 39.037 L 72.029 32.963 C 72.029 31.811 71.108 30.89 69.957 30.89 L 50.438 30.89 C 49.661 30.89 49.258 29.94 49.834 29.393 L 63.652 15.575 C 64.458 14.768 64.458 13.473 63.652 12.667 L 59.276 8.406 C 58.47 7.6 57.175 7.6 56.368 8.406 L 42.55 22.225 C 42.003 22.772 41.053 22.397 41.053 21.62 L 41.053 2.073 C 41.053 0.921 40.132 0 38.98 0 L 32.935 0 C 31.783 0 30.862 0.921 30.862 2.073 L 30.862 21.591 C 30.862 22.369 29.912 22.772 29.365 22.196 L 15.546 8.377 C 14.74 7.571 13.445 7.571 12.639 8.377 L 8.378 12.696 C 7.572 13.502 7.572 14.797 8.378 15.603 L 22.197 29.422 C 22.744 29.969 22.369 30.919 21.592 30.919 L 2.073 30.919 C 0.922 30.919 0.001 31.84 0.001 32.992 L 0.001 39.037 C -0.028 40.16 0.893 41.11 2.045 41.11 Z" fill="currentColor" fill-rule="nonzero"></path><circle cx="36.014" cy="42.3" r="7.2" fill="currentColor"></circle></svg>`

// Chutes logo from the official chutes.ai header SVG.
const chutesSvg = `<svg viewBox="0 0 62 41" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M38.01 39.6943C37.1263 41.1364 35.2525 41.4057 34.0442 40.2642L28.6738 35.1904C27.4656 34.049 27.4843 32.0273 28.7133 30.9115L34.1258 25.9979C40.1431 20.5352 48.069 18.406 55.6129 20.2255L59.6853 21.2078C59.8306 21.2428 59.9654 21.3165 60.0771 21.422C60.6663 21.9787 60.3364 23.0194 59.552 23.078L59.465 23.0845C52.0153 23.6409 45.1812 27.9913 40.9759 34.8542L38.01 39.6943Z" fill="currentColor"></path><path d="M15.296 36.5912C14.1726 37.8368 12.2763 37.7221 11.2913 36.349L0.547139 21.3709C-0.432786 20.0048 -0.0547272 18.0273 1.34794 17.1822L22.7709 4.27482C29.6029 0.158495 37.7319 -0.277291 44.8086 3.0934L60.3492 10.4956C60.5897 10.6101 60.7997 10.7872 60.9599 11.0106C61.8149 12.2025 60.8991 13.9056 59.5058 13.7148L50.2478 12.4467C42.8554 11.4342 35.4143 14.2848 30.1165 20.1587L15.296 36.5912Z" fill="currentColor"></path></svg>`

// Engy logo from the official engy.ai mark (three staggered bars).
const engySvg = `<svg viewBox="205 246 614 533" fill="none" xmlns="http://www.w3.org/2000/svg"><rect x="205" y="246" width="472" height="132" rx="66" fill="currentColor"/><rect x="347" y="444" width="472" height="134" rx="67" fill="currentColor"/><rect x="205" y="647" width="472" height="132" rx="66" fill="currentColor"/></svg>`

// Bittensor (TAO) symbol. Uses `currentColor` so it adapts to light/dark mode.
const taoSvg = `<svg viewBox="116 116 210 210" xmlns="http://www.w3.org/2000/svg"><path fill="currentColor" fill-rule="evenodd" d="M153.733 124.867c-7.066 1.866-14.133 6.933-18.4 12.933-2.8 3.867-6.666 14.267-6.666 18.133 0 1.334 7.066 1.734 37.333 1.734h37.333v66.4c0 74.533.134 75.866 8.934 84.933 7.466 7.6 15.066 10.533 27.733 10.533 8.533.134 12-.533 17.2-3.066l6.533-3.2-5.6-1.734c-7.6-2.266-11.6-5.066-14.4-10.266-2.133-3.867-2.533-10-3.066-60.267-.667-49.467-1.067-56.533-3.067-61.067-3.467-7.6-11.467-15.6-18.933-19.066l-6.667-3.2h34.8c41.467 0 45.467-.8 55.2-10.667 6-5.867 10.667-15.733 10.667-22.267 0-2.533-149.6-2.4-158.934.134Z"/></svg>`

// Instant (Bittensor SN46) symbol from the official instantnetwork.ai favicon
// (instant-symbol-circle-20261004), without its white circle backdrop.
const instantSvg = `<svg viewBox="0 0 262 213" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M159.104 0C184.713 7.42186e-05 205.473 20.7599 205.473 46.3682C205.473 48.7351 205.293 51.0605 204.951 53.332C208.332 52.5473 211.856 52.1328 215.476 52.1328C241.084 52.1329 261.844 72.8927 261.844 98.501C261.844 124.109 241.084 144.869 215.476 144.869C214.765 144.869 214.058 144.852 213.355 144.82V144.86H167.935L155.83 166.359H184.52L145.945 212.004H114.037L132.293 169.625H85.4609L90.1885 144.86H47.2168C46.9345 144.865 46.6516 144.869 46.3682 144.869C46.0847 144.869 45.8018 144.865 45.5195 144.86H43.6426V144.786C19.303 143.375 7.1576e-05 123.194 0 98.501C0 72.8926 20.7598 52.1328 46.3682 52.1328C49.9861 52.1328 53.5072 52.5472 56.8867 53.3311C56.5447 51.0599 56.3672 48.7347 56.3672 46.3682C56.3672 20.7598 77.127 0 102.735 0C113.338 3.07295e-05 123.108 3.56151 130.919 9.5498C138.73 3.561 148.501 0 159.104 0ZM95.0078 76.0078V101.343H120.343V76.0078H95.0078ZM140.135 101.343H165.471V76.0078H140.135V101.343Z" fill="currentColor"/></svg>`

// QwenCloud symbol extracted from the official qwencloud.com header SVG
// (O1CN01SuIK6l1PPZ8wnefSt_!!6000000001833-55-tps-158-28.svg /
// O1CN01FxM4fV22z4rr5xJN0_!!6000000007190-55-tps-158-28.svg), using
// `currentColor` for light/dark mode adaptation.
const qwencloudSvg = `<svg viewBox="-0.92 -0.5 29 29" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M26.631,16.092L22.863,13.917C22.956,13.757,23.007,13.572,23.007,13.382L23.007,12.217C23.007,11.834,22.803,11.48,22.472,11.288L21.463,10.707C21.132,10.514,20.723,10.514,20.392,10.707L17.304,12.489C16.973,12.682,16.769,13.035,16.769,13.418L16.769,14.583C16.769,14.965,16.973,15.319,17.304,15.511L24.551,19.696C24.883,19.888,25.291,19.888,25.622,19.696L26.631,19.114C26.962,18.922,27.166,18.568,27.166,18.186L27.166,17.021C27.166,16.638,26.962,16.285,26.631,16.092Z" fill="currentColor"/><path d="M21.919,3.745L18.151,5.921C18.059,5.762,17.925,5.624,17.759,5.528L16.75,4.947C16.418,4.754,16.01,4.754,15.679,4.947L14.67,5.528C14.339,5.72,14.135,6.074,14.135,6.456L14.135,10.022C14.135,10.404,14.339,10.758,14.67,10.95L15.679,11.532C16.01,11.724,16.418,11.724,16.75,11.532L23.997,7.347C24.328,7.155,24.532,6.801,24.532,6.419L24.532,5.254C24.532,4.871,24.328,4.518,23.997,4.325L22.988,3.744C22.657,3.552,22.249,3.552,21.918,3.744L21.919,3.745Z" fill="currentColor"/><path d="M8.873,1.654L8.873,6.005C8.687,6.005,8.502,6.053,8.337,6.149L7.328,6.731C6.997,6.923,6.793,7.277,6.793,7.659L6.793,8.824C6.793,9.207,6.997,9.56,7.328,9.753L10.417,11.535C10.748,11.727,11.156,11.727,11.487,11.535L12.496,10.954C12.827,10.761,13.032,10.408,13.032,10.025L13.032,1.654C13.032,1.271,12.827,0.918,12.496,0.726L11.487,0.144C11.156,-0.048,10.748,-0.048,10.417,0.144L9.408,0.726C9.077,0.918,8.873,1.271,8.873,1.654Z" fill="currentColor"/><path d="M0.535,11.907L4.303,14.083C4.211,14.243,4.159,14.428,4.159,14.618L4.159,15.783C4.159,16.166,4.363,16.519,4.694,16.712L5.703,17.293C6.034,17.485,6.443,17.485,6.774,17.293L9.862,15.511C10.194,15.318,10.398,14.965,10.398,14.582L10.398,13.417C10.398,13.035,10.194,12.681,9.862,12.489L2.615,8.304C2.284,8.112,1.875,8.112,1.544,8.304L0.535,8.886C0.204,9.078,0,9.432,0,9.814L0,10.979C0,11.362,0.204,11.715,0.535,11.907Z" fill="currentColor"/><path d="M5.247,24.253L9.015,22.077C9.107,22.237,9.241,22.374,9.408,22.47L10.417,23.052C10.748,23.244,11.156,23.244,11.487,23.052L12.496,22.47C12.827,22.278,13.031,21.924,13.031,21.542L13.031,17.976C13.031,17.594,12.827,17.24,12.496,17.048L11.487,16.466C11.156,16.274,10.748,16.274,10.417,16.466L3.169,20.651C2.838,20.843,2.634,21.197,2.634,21.579L2.634,22.744C2.634,23.127,2.838,23.481,3.169,23.673L4.178,24.254C4.509,24.447,4.918,24.447,5.249,24.254L5.247,24.253Z" fill="currentColor"/><path d="M18.296,26.346L18.296,21.995C18.481,21.995,18.666,21.947,18.831,21.851L19.84,21.269C20.171,21.077,20.375,20.724,20.375,20.341L20.375,19.176C20.375,18.793,20.171,18.44,19.84,18.248L16.752,16.465C16.42,16.273,16.012,16.273,15.681,16.465L14.672,17.047C14.341,17.239,14.137,17.592,14.137,17.975L14.137,26.344C14.137,26.727,14.341,27.081,14.672,27.273L15.681,27.854C16.012,28.047,16.42,28.047,16.752,27.854L17.76,27.273C18.092,27.081,18.296,26.727,18.296,26.344L18.296,26.346Z" fill="currentColor"/></svg>`

// Ditto Router "Switchstream" mark: three lanes merging into one point
// (brand-kit round 4 #06, chosen for the model picker in DITTO-2770).
// Traced from the 1254px source and baked into a padded 24-unit square.
const dittoRouterSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor"><path d="M1 4.34C1 5.34 1.01 5.58 1.04 5.74C1.22 6.61 1.91 7.28 2.83 7.49C3.05 7.54 3.15 7.54 6.2 7.56C8.29 7.57 9.41 7.59 9.57 7.61C11.54 7.85 12.67 8.41 14.17 9.87C15.59 11.25 16.78 11.89 18.52 12.21L18.82 12.27L18.61 12.3C17.06 12.53 15.78 13.16 14.29 14.44C12.8 15.72 11.58 16.31 9.9 16.55C9.53 16.6 9.41 16.6 6.27 16.62C3.37 16.63 3.01 16.64 2.85 16.67C1.95 16.89 1.35 17.43 1.07 18.24C1.02 18.42 1.02 18.44 1.01 19.64L1 20.86L4.89 20.85C9.28 20.84 9.08 20.85 9.95 20.61C11.53 20.19 12.36 19.6 14.85 17.13C17.33 14.67 18.29 14.18 20.96 13.98C22.41 13.87 22.99 13.38 22.98 12.25C22.98 11.14 22.4 10.66 20.93 10.55C17.96 10.33 16.93 9.74 14.54 6.88C12.51 4.47 11.53 3.71 9.89 3.33C9.15 3.15 9.46 3.16 5.02 3.15L1 3.14L1 4.34ZM2.42 11.34L2.43 12.47L2.49 12.65C2.71 13.25 3.19 13.68 3.87 13.86L4.12 13.93L7.4 13.94C9.64 13.94 10.77 13.94 10.98 13.92C13.49 13.69 13.69 11.19 11.26 10.41C10.64 10.21 10.94 10.23 6.43 10.22L2.41 10.21L2.42 11.34Z"/></svg>`

interface IconProps extends JSX.HTMLAttributes<HTMLSpanElement> {
  size?: number | string
}

// Inlines SVG markup so `fill="currentColor"` works natively.
// The icon color follows the parent's CSS `color` property,
// so light/dark mode transitions happen automatically.
function createLobeIcon(svgContent: string, name: string) {
  return (props: IconProps) => {
    const t = useT()
    const local = props
    const rest = omit(props, "size", "class")

    return (
      <span
        innerHTML={svgContent}
        class={`${local.class || ""} [&>svg]:h-full [&>svg]:w-full`}
        style={{
          display: "inline-flex",
          "align-items": "center",
          "justify-content": "center",
          "vertical-align": "middle",
          // Only set inline dimensions when `size` is explicitly passed.
          // Otherwise, let CSS classes (w-4 h-4, w-full h-full, etc.) control sizing.
          ...(local.size != null
            ? {
                width:
                  typeof local.size === "number"
                    ? `${local.size}px`
                    : local.size,
                height:
                  typeof local.size === "number"
                    ? `${local.size}px`
                    : local.size,
              }
            : {}),
        }}
        role="img"
        aria-label={t(msg("{{name}} logo"), { name })}
        {...rest}
      />
    )
  }
}

// Auth provider icons
export const SiApple = createLobeIcon(appleSvg, "Apple")
export const SiGithub = createLobeIcon(githubSvg, "GitHub")
// Firebase still identifies this provider as `twitter.com`, but the
// user-facing brand is X. Keep the export name aligned with the Firebase
// provider id so future maintainers can trace it back.
export const SiTwitter = createLobeIcon(twitterSvg, "X")
export const SiInstagram = createLobeIcon(instagramSvg, "Instagram")
export const SiMicrosoft = createLobeIcon(microsoftColorSvg, "Microsoft")
export const SiTao = createLobeIcon(taoSvg, "TAO")

// AI provider icons (companies)
export const SiOpenai = createLobeIcon(openaiSvg, "OpenAI")
export const SiOpenrouter = createLobeIcon(openrouterSvg, "OpenRouter")
export const SiAnthropic = createLobeIcon(anthropicSvg, "Anthropic")
export const SiClaude = createLobeIcon(claudeSvg, "Claude")
export const SiGM = createLobeIcon(gmSvg, "GM")
export const SiChutes = createLobeIcon(chutesSvg, "Chutes")
export const SiEngy = createLobeIcon(engySvg, "Engy")
export const SiInstant = createLobeIcon(instantSvg, "Instant")
// Ditto's own mark for Auto, where Ditto picks the model.
export const SiDittoRouter = createLobeIcon(dittoRouterSvg, "Ditto Router")
export const SiCursor = createLobeIcon(cursorSvg, "Cursor")
export const SiGoogle = createLobeIcon(googleSvg, "Google")
export const SiGoogleColor = createLobeIcon(googleColorSvg, "Google")
export const SiSlackColor = createLobeIcon(slackColorSvg, "Slack")
export const SiX = createLobeIcon(xaiSvg, "xAI")
export const SiMistral = createLobeIcon(mistralSvg, "Mistral")
export const SiMoonshot = createLobeIcon(moonshotSvg, "Moonshot")
export const SiQwen = createLobeIcon(qwenSvg, "Qwen")
export const SiQwenCloud = createLobeIcon(qwencloudSvg, "QwenCloud")
export const SiDeepseek = createLobeIcon(deepseekSvg, "DeepSeek")
export const SiNvidia = createLobeIcon(nvidiaSvg, "NVIDIA")
export const SiBytedance = createLobeIcon(bytedanceSvg, "ByteDance")
export const SiInception = createLobeIcon(inceptionSvg, "Inception")
export const SiZhipu = createLobeIcon(zhipuSvg, "Zhipu AI")

// AI model icons (products)
export const SiGemini = createLobeIcon(geminiSvg, "Gemini")
export const SiKimi = createLobeIcon(kimiSvg, "Kimi")
export const SiGrok = createLobeIcon(grokSvg, "Grok")

// AI code editors and tools
export const SiOpencode = createLobeIcon(opencodeSvg, "OpenCode")
export const SiCodex = createLobeIcon(codexSvg, "Codex")
