import type { JSX } from "solid-js"

export type V2IconName =
  | "back"
  | "bell"
  | "bolt"
  | "camera"
  | "chat"
  | "check"
  | "doc"
  | "folder"
  | "forward"
  | "image"
  | "lock"
  | "mic"
  | "people"
  | "plus"
  | "search"
  | "send"
  | "sliders"
  | "user"

const iconPaths: Record<V2IconName, JSX.Element> = {
  back: <path d="M15 5 8 12l7 7" />,
  bell: (
    <>
      <path d="M6.1 16.4v-5.2a5.9 5.9 0 0 1 11.8 0v5.2M4.9 16.4h14.2" />
      <rect class="v2-icon-dot" x="9.9" y="18.6" width="4.2" height="3.4" />
    </>
  ),
  bolt: <path d="m13.4 3.9-7 9.5h5l-.8 6.7 7-9.5h-5z" />,
  camera: (
    <>
      <path d="M4.5 8.1h3.7l1.7-2.5h4.2l1.7 2.5h3.7v10.3h-15z" />
      <circle cx="12" cy="13" r="3.4" />
    </>
  ),
  chat: (
    <>
      <path d="M4.5 4.75h15v12h-9.5l-5.5 4z" />
      <rect class="v2-icon-dot" x="7.2" y="8.95" width="3.6" height="3.6" />
      <rect class="v2-icon-dot" x="13.2" y="8.95" width="3.6" height="3.6" />
    </>
  ),
  check: <path d="m4.75 12.5 5 5 9.5-11" />,
  doc: (
    <>
      <path d="M6.6 4.6h7.6l3.2 3.2v11.6H6.6z" />
      <path d="M14.2 4.6v3.2h3.2" />
    </>
  ),
  folder: <path d="M4.5 6.6h5.4l2 2.4h7.6v9.4h-15z" />,
  forward: <path d="m9 5 7 7-7 7" />,
  image: (
    <>
      <rect x="4.5" y="5.2" width="15" height="13.6" />
      <rect class="v2-icon-dot" x="7.4" y="8" width="3.4" height="3.4" />
      <path d="m6.4 17 4.2-4.2 2.8 2.5 2.2-2.2 2 2" />
    </>
  ),
  lock: (
    <>
      <rect x="4.9" y="11" width="14.2" height="8.4" />
      <path d="M8.4 11V8.6a3.6 3.6 0 0 1 7.2 0V11" />
      <rect class="v2-icon-dot" x="10.1" y="13.6" width="3.8" height="3.8" />
    </>
  ),
  mic: (
    <>
      <rect x="9" y="4.5" width="6" height="9" />
      <path d="M5.9 12.4a6.1 6.1 0 0 0 12.2 0M12 18.5v3" />
    </>
  ),
  people: (
    <>
      <rect class="v2-icon-dot" x="5" y="6.4" width="4.2" height="4.2" />
      <path d="M3 18.8a4.1 4.1 0 0 1 8.2 0" />
      <rect class="v2-icon-dot" x="14.8" y="6.4" width="4.2" height="4.2" />
      <path d="M12.8 18.8a4.1 4.1 0 0 1 8.2 0" />
    </>
  ),
  plus: <path d="M12 4.75v14.5M4.75 12h14.5" />,
  search: (
    <>
      <circle cx="10.8" cy="10.8" r="6.1" />
      <path d="m15.3 15.3 4.3 4.3" />
    </>
  ),
  send: <path d="M12 19.25V5.6m-5.6 5.6L12 5.6l5.6 5.6" />,
  sliders: (
    <>
      <path d="M4.4 6.4h15.2M4.4 12h15.2M4.4 17.6h15.2" />
      <rect class="v2-icon-dot" x="6.4" y="4.15" width="4.5" height="4.5" />
      <rect class="v2-icon-dot" x="13" y="9.75" width="4.5" height="4.5" />
      <rect class="v2-icon-dot" x="8" y="15.35" width="4.5" height="4.5" />
    </>
  ),
  user: (
    <>
      <rect class="v2-icon-dot" x="9.75" y="4.4" width="4.5" height="4.5" />
      <path d="M4.9 19.5a7.1 7.1 0 0 1 14.2 0" />
    </>
  ),
}

export function V2Icon(props: {
  name: V2IconName
  class?: string
  label?: string
}): JSX.Element {
  return (
    <svg
      class={`v2-icon ${props.class ?? ""}`}
      viewBox="0 0 24 24"
      role={props.label ? "img" : undefined}
      aria-label={props.label}
      aria-hidden={props.label ? undefined : "true"}
    >
      {iconPaths[props.name]}
    </svg>
  )
}

export function V2Glyph(props: {
  class?: string
  thinking?: boolean
  label?: string
}): JSX.Element {
  return (
    <svg
      class={`v2-glyph ${props.thinking ? "v2-glyph-thinking" : "v2-glyph-wink"} ${props.class ?? ""}`}
      viewBox="-1.7 -1.5 76 76"
      role={props.label ? "img" : undefined}
      aria-label={props.label}
      aria-hidden={props.label ? undefined : "true"}
    >
      <rect
        class="v2-glyph-dot v2-glyph-dot-1"
        x="0"
        y="19.045"
        width="12.712"
        height="12.712"
      />
      <rect
        class="v2-glyph-dot v2-glyph-dot-2"
        x="0"
        y="40.572"
        width="12.712"
        height="12.712"
      />
      <path
        class="v2-glyph-bowl"
        d="M 17.85 6.49 H 36.11 A 30 30 0 0 1 36.11 66.54 H 17.85"
        stroke-width="13"
      />
    </svg>
  )
}

export function V2Wordmark(props: {
  class?: string
  label?: string
}): JSX.Element {
  return (
    <svg
      class={`v2-wordmark ${props.class ?? ""}`}
      viewBox="0 0 226 76"
      role={props.label ? "img" : undefined}
      aria-label={props.label}
      aria-hidden={props.label ? undefined : "true"}
    >
      <rect
        class="v2-wordmark-dot v2-wordmark-dot-1"
        x="0"
        y="19.045"
        width="12.712"
        height="12.712"
      />
      <rect
        class="v2-wordmark-dot v2-wordmark-dot-2"
        x="0"
        y="40.572"
        width="12.712"
        height="12.712"
      />
      <path
        class="v2-wordmark-stroke v2-wordmark-bowl"
        d="M 17.85 6.49 H 36.11 A 30 30 0 0 1 36.11 66.54 H 17.85"
        stroke-width="13"
        pathLength="1"
      />
      <path
        class="v2-wordmark-stroke v2-wordmark-i"
        d="M 85.92 34.19 V 73.15"
        stroke-width="12.55"
        pathLength="1"
      />
      <path
        class="v2-wordmark-stroke v2-wordmark-t1"
        d="M 114.17 10.55 V 73.03"
        stroke-width="12.71"
        pathLength="1"
      />
      <path
        class="v2-wordmark-stroke v2-wordmark-bar1"
        d="M 98.08 27.72 H 130.53"
        stroke-width="12.71"
        pathLength="1"
      />
      <rect
        class="v2-wordmark-foot v2-wordmark-foot1"
        x="120"
        y="60.31"
        width="10.53"
        height="12.72"
      />
      <path
        class="v2-wordmark-stroke v2-wordmark-t2"
        d="M 153.39 10.55 V 73.03"
        stroke-width="12.71"
        pathLength="1"
      />
      <path
        class="v2-wordmark-stroke v2-wordmark-bar2"
        d="M 137.3 27.72 H 169.75"
        stroke-width="12.71"
        pathLength="1"
      />
      <rect
        class="v2-wordmark-foot v2-wordmark-foot2"
        x="159.22"
        y="60.31"
        width="10.53"
        height="12.72"
      />
      <circle
        class="v2-wordmark-stroke v2-wordmark-o"
        cx="199.255"
        cy="49.788"
        r="19.02"
        stroke-width="13.88"
        pathLength="1"
      />
    </svg>
  )
}
