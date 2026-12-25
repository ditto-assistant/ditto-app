import { cn } from "@/lib/cn"
import WordmarkOutline from "./WordmarkOutline"

/** Lexend SemiBold's M, A and N, with the wordmark's rounded corners. */
const M =
  "M119 0Q91 0 91 28L91 672Q91 700 119 700L200 700Q228 700 242.7 676.1L438 358L636.2 676.2Q651 700 679 700L754 700Q782 700 782 672L782 28Q782 0 754 0L663 0Q635 0 635 28L635 439L483.2 203.5Q468 180 440 180L430 180Q402 180 387 203.6L238 438L238 28Q238 0 210 0Z"
const A =
  "M35 0Q7 0 17.2 26.1L271.8 673.9Q282 700 310 700L388 700Q416 700 426.2 673.9L678.8 26.1Q689 0 661 0L563 0Q535 0 525.2 26.2L480 147L211 147L165.8 26.2Q156 0 128 0ZM257 267L346 530L436 267Z"
const N =
  "M119 0Q91 0 91 28L91 672Q91 700 119 700L197 700Q225 700 241.7 677.5L564 242L564 672Q564 700 592 700L683 700Q711 700 711 672L711 28Q711 0 683 0L603 0Q575 0 558.2 22.4L238 450.5L238 28Q238 0 210 0Z"
/** The wordmark's own I. */
const I =
  "M99 0H397Q423 0 423 26V106Q423 132 397 132H339Q323 132 323 148V552Q323 568 339 568H397Q423 568 423 594V674Q423 700 397 700H99Q73 700 73 674V594Q73 568 99 568H157Q173 568 173 552V148Q173 132 157 132H99Q73 132 73 106V26Q73 0 99 0Z"

/** Where DITTO starts, after MAIN and the space between the words. */
const DITTO_X = 2828

/** "MAIN DITTO" as one line of the brand wordmark. Size it with CSS. */
export default function MainDittoWordmark(props: {
  label: string
  class?: string
}) {
  return (
    <svg
      viewBox={`0 0 ${DITTO_X + 3077} 732`}
      preserveAspectRatio="xMinYMid meet"
      class={cn("ditto-wordmark", props.class)}
      fill="currentColor"
      role="img"
      aria-label={props.label}
      data-ditto-wordmark="main"
    >
      <g transform="translate(0 718) scale(1 -1)" fill-rule="evenodd">
        <path transform="translate(-91 0)" d={M} />
        <path transform="translate(719 0)" d={A} />
        <path transform="translate(1380 0)" d={I} />
        <path transform="translate(1787 0)" d={N} />
      </g>
      <g transform={`translate(${DITTO_X} 0)`}>
        <WordmarkOutline />
      </g>
    </svg>
  )
}
