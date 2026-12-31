import {
  type CountryCode,
  parsePhoneNumberFromString,
} from "libphonenumber-js/min"
import { ChevronDown } from "lucide-solid"
import { Component, createSignal, createUniqueId, For, Show } from "solid-js"

import { Input } from "@/components/ui/input"
import { msg, T, useT } from "@/i18n"
import { cn } from "@/lib/utils"

// International phone input: a country selector (flag + dial code) alongside a
// national-number field, composed into a single E.164 string for the caller.
// The country defaults from the browser locale, and pasting/typing a full
// "+..." number re-derives the country from its dial code, so international
// users never have to hunt for their prefix.

interface Country {
  iso: string
  name: string
  dial: string
}

const COUNTRIES: Country[] = [
  { iso: "AF", name: "Afghanistan", dial: "93" },
  { iso: "AL", name: "Albania", dial: "355" },
  { iso: "DZ", name: "Algeria", dial: "213" },
  { iso: "AS", name: "American Samoa", dial: "1" },
  { iso: "AD", name: "Andorra", dial: "376" },
  { iso: "AO", name: "Angola", dial: "244" },
  { iso: "AI", name: "Anguilla", dial: "1" },
  { iso: "AG", name: "Antigua and Barbuda", dial: "1" },
  { iso: "AR", name: "Argentina", dial: "54" },
  { iso: "AM", name: "Armenia", dial: "374" },
  { iso: "AW", name: "Aruba", dial: "297" },
  { iso: "AU", name: "Australia", dial: "61" },
  { iso: "AT", name: "Austria", dial: "43" },
  { iso: "AZ", name: "Azerbaijan", dial: "994" },
  { iso: "BS", name: "Bahamas", dial: "1" },
  { iso: "BH", name: "Bahrain", dial: "973" },
  { iso: "BD", name: "Bangladesh", dial: "880" },
  { iso: "BB", name: "Barbados", dial: "1" },
  { iso: "BY", name: "Belarus", dial: "375" },
  { iso: "BE", name: "Belgium", dial: "32" },
  { iso: "BZ", name: "Belize", dial: "501" },
  { iso: "BJ", name: "Benin", dial: "229" },
  { iso: "BM", name: "Bermuda", dial: "1" },
  { iso: "BT", name: "Bhutan", dial: "975" },
  { iso: "BO", name: "Bolivia", dial: "591" },
  { iso: "BA", name: "Bosnia and Herzegovina", dial: "387" },
  { iso: "BW", name: "Botswana", dial: "267" },
  { iso: "BR", name: "Brazil", dial: "55" },
  { iso: "VG", name: "British Virgin Islands", dial: "1" },
  { iso: "BN", name: "Brunei", dial: "673" },
  { iso: "BG", name: "Bulgaria", dial: "359" },
  { iso: "BF", name: "Burkina Faso", dial: "226" },
  { iso: "BI", name: "Burundi", dial: "257" },
  { iso: "KH", name: "Cambodia", dial: "855" },
  { iso: "CM", name: "Cameroon", dial: "237" },
  { iso: "CA", name: "Canada", dial: "1" },
  { iso: "CV", name: "Cape Verde", dial: "238" },
  { iso: "KY", name: "Cayman Islands", dial: "1" },
  { iso: "CF", name: "Central African Republic", dial: "236" },
  { iso: "TD", name: "Chad", dial: "235" },
  { iso: "CL", name: "Chile", dial: "56" },
  { iso: "CN", name: "China", dial: "86" },
  { iso: "CO", name: "Colombia", dial: "57" },
  { iso: "KM", name: "Comoros", dial: "269" },
  { iso: "CG", name: "Congo", dial: "242" },
  { iso: "CD", name: "Congo (DRC)", dial: "243" },
  { iso: "CR", name: "Costa Rica", dial: "506" },
  { iso: "CI", name: "Côte d'Ivoire", dial: "225" },
  { iso: "HR", name: "Croatia", dial: "385" },
  { iso: "CU", name: "Cuba", dial: "53" },
  { iso: "CW", name: "Curaçao", dial: "599" },
  { iso: "CY", name: "Cyprus", dial: "357" },
  { iso: "CZ", name: "Czechia", dial: "420" },
  { iso: "DK", name: "Denmark", dial: "45" },
  { iso: "DJ", name: "Djibouti", dial: "253" },
  { iso: "DM", name: "Dominica", dial: "1" },
  { iso: "DO", name: "Dominican Republic", dial: "1" },
  { iso: "EC", name: "Ecuador", dial: "593" },
  { iso: "EG", name: "Egypt", dial: "20" },
  { iso: "SV", name: "El Salvador", dial: "503" },
  { iso: "GQ", name: "Equatorial Guinea", dial: "240" },
  { iso: "ER", name: "Eritrea", dial: "291" },
  { iso: "EE", name: "Estonia", dial: "372" },
  { iso: "SZ", name: "Eswatini", dial: "268" },
  { iso: "ET", name: "Ethiopia", dial: "251" },
  { iso: "FJ", name: "Fiji", dial: "679" },
  { iso: "FI", name: "Finland", dial: "358" },
  { iso: "FR", name: "France", dial: "33" },
  { iso: "GF", name: "French Guiana", dial: "594" },
  { iso: "PF", name: "French Polynesia", dial: "689" },
  { iso: "GA", name: "Gabon", dial: "241" },
  { iso: "GM", name: "Gambia", dial: "220" },
  { iso: "GE", name: "Georgia", dial: "995" },
  { iso: "DE", name: "Germany", dial: "49" },
  { iso: "GH", name: "Ghana", dial: "233" },
  { iso: "GI", name: "Gibraltar", dial: "350" },
  { iso: "GR", name: "Greece", dial: "30" },
  { iso: "GL", name: "Greenland", dial: "299" },
  { iso: "GD", name: "Grenada", dial: "1" },
  { iso: "GP", name: "Guadeloupe", dial: "590" },
  { iso: "GU", name: "Guam", dial: "1" },
  { iso: "GT", name: "Guatemala", dial: "502" },
  { iso: "GN", name: "Guinea", dial: "224" },
  { iso: "GW", name: "Guinea-Bissau", dial: "245" },
  { iso: "GY", name: "Guyana", dial: "592" },
  { iso: "HT", name: "Haiti", dial: "509" },
  { iso: "HN", name: "Honduras", dial: "504" },
  { iso: "HK", name: "Hong Kong", dial: "852" },
  { iso: "HU", name: "Hungary", dial: "36" },
  { iso: "IS", name: "Iceland", dial: "354" },
  { iso: "IN", name: "India", dial: "91" },
  { iso: "ID", name: "Indonesia", dial: "62" },
  { iso: "IR", name: "Iran", dial: "98" },
  { iso: "IQ", name: "Iraq", dial: "964" },
  { iso: "IE", name: "Ireland", dial: "353" },
  { iso: "IL", name: "Israel", dial: "972" },
  { iso: "IT", name: "Italy", dial: "39" },
  { iso: "JM", name: "Jamaica", dial: "1" },
  { iso: "JP", name: "Japan", dial: "81" },
  { iso: "JO", name: "Jordan", dial: "962" },
  { iso: "KZ", name: "Kazakhstan", dial: "7" },
  { iso: "KE", name: "Kenya", dial: "254" },
  { iso: "KI", name: "Kiribati", dial: "686" },
  { iso: "KW", name: "Kuwait", dial: "965" },
  { iso: "KG", name: "Kyrgyzstan", dial: "996" },
  { iso: "LA", name: "Laos", dial: "856" },
  { iso: "LV", name: "Latvia", dial: "371" },
  { iso: "LB", name: "Lebanon", dial: "961" },
  { iso: "LS", name: "Lesotho", dial: "266" },
  { iso: "LR", name: "Liberia", dial: "231" },
  { iso: "LY", name: "Libya", dial: "218" },
  { iso: "LI", name: "Liechtenstein", dial: "423" },
  { iso: "LT", name: "Lithuania", dial: "370" },
  { iso: "LU", name: "Luxembourg", dial: "352" },
  { iso: "MO", name: "Macao", dial: "853" },
  { iso: "MG", name: "Madagascar", dial: "261" },
  { iso: "MW", name: "Malawi", dial: "265" },
  { iso: "MY", name: "Malaysia", dial: "60" },
  { iso: "MV", name: "Maldives", dial: "960" },
  { iso: "ML", name: "Mali", dial: "223" },
  { iso: "MT", name: "Malta", dial: "356" },
  { iso: "MH", name: "Marshall Islands", dial: "692" },
  { iso: "MQ", name: "Martinique", dial: "596" },
  { iso: "MR", name: "Mauritania", dial: "222" },
  { iso: "MU", name: "Mauritius", dial: "230" },
  { iso: "MX", name: "Mexico", dial: "52" },
  { iso: "FM", name: "Micronesia", dial: "691" },
  { iso: "MD", name: "Moldova", dial: "373" },
  { iso: "MC", name: "Monaco", dial: "377" },
  { iso: "MN", name: "Mongolia", dial: "976" },
  { iso: "ME", name: "Montenegro", dial: "382" },
  { iso: "MS", name: "Montserrat", dial: "1" },
  { iso: "MA", name: "Morocco", dial: "212" },
  { iso: "MZ", name: "Mozambique", dial: "258" },
  { iso: "MM", name: "Myanmar", dial: "95" },
  { iso: "NA", name: "Namibia", dial: "264" },
  { iso: "NR", name: "Nauru", dial: "674" },
  { iso: "NP", name: "Nepal", dial: "977" },
  { iso: "NL", name: "Netherlands", dial: "31" },
  { iso: "NC", name: "New Caledonia", dial: "687" },
  { iso: "NZ", name: "New Zealand", dial: "64" },
  { iso: "NI", name: "Nicaragua", dial: "505" },
  { iso: "NE", name: "Niger", dial: "227" },
  { iso: "NG", name: "Nigeria", dial: "234" },
  { iso: "KP", name: "North Korea", dial: "850" },
  { iso: "MK", name: "North Macedonia", dial: "389" },
  { iso: "NO", name: "Norway", dial: "47" },
  { iso: "OM", name: "Oman", dial: "968" },
  { iso: "PK", name: "Pakistan", dial: "92" },
  { iso: "PW", name: "Palau", dial: "680" },
  { iso: "PS", name: "Palestine", dial: "970" },
  { iso: "PA", name: "Panama", dial: "507" },
  { iso: "PG", name: "Papua New Guinea", dial: "675" },
  { iso: "PY", name: "Paraguay", dial: "595" },
  { iso: "PE", name: "Peru", dial: "51" },
  { iso: "PH", name: "Philippines", dial: "63" },
  { iso: "PL", name: "Poland", dial: "48" },
  { iso: "PT", name: "Portugal", dial: "351" },
  { iso: "PR", name: "Puerto Rico", dial: "1" },
  { iso: "QA", name: "Qatar", dial: "974" },
  { iso: "RE", name: "Réunion", dial: "262" },
  { iso: "RO", name: "Romania", dial: "40" },
  { iso: "RU", name: "Russia", dial: "7" },
  { iso: "RW", name: "Rwanda", dial: "250" },
  { iso: "KN", name: "Saint Kitts and Nevis", dial: "1" },
  { iso: "LC", name: "Saint Lucia", dial: "1" },
  { iso: "VC", name: "Saint Vincent and the Grenadines", dial: "1" },
  { iso: "WS", name: "Samoa", dial: "685" },
  { iso: "SM", name: "San Marino", dial: "378" },
  { iso: "ST", name: "São Tomé and Príncipe", dial: "239" },
  { iso: "SA", name: "Saudi Arabia", dial: "966" },
  { iso: "SN", name: "Senegal", dial: "221" },
  { iso: "RS", name: "Serbia", dial: "381" },
  { iso: "SC", name: "Seychelles", dial: "248" },
  { iso: "SL", name: "Sierra Leone", dial: "232" },
  { iso: "SG", name: "Singapore", dial: "65" },
  { iso: "SX", name: "Sint Maarten", dial: "1" },
  { iso: "SK", name: "Slovakia", dial: "421" },
  { iso: "SI", name: "Slovenia", dial: "386" },
  { iso: "SB", name: "Solomon Islands", dial: "677" },
  { iso: "SO", name: "Somalia", dial: "252" },
  { iso: "ZA", name: "South Africa", dial: "27" },
  { iso: "KR", name: "South Korea", dial: "82" },
  { iso: "SS", name: "South Sudan", dial: "211" },
  { iso: "ES", name: "Spain", dial: "34" },
  { iso: "LK", name: "Sri Lanka", dial: "94" },
  { iso: "SD", name: "Sudan", dial: "249" },
  { iso: "SR", name: "Suriname", dial: "597" },
  { iso: "SE", name: "Sweden", dial: "46" },
  { iso: "CH", name: "Switzerland", dial: "41" },
  { iso: "SY", name: "Syria", dial: "963" },
  { iso: "TW", name: "Taiwan", dial: "886" },
  { iso: "TJ", name: "Tajikistan", dial: "992" },
  { iso: "TZ", name: "Tanzania", dial: "255" },
  { iso: "TH", name: "Thailand", dial: "66" },
  { iso: "TL", name: "Timor-Leste", dial: "670" },
  { iso: "TG", name: "Togo", dial: "228" },
  { iso: "TO", name: "Tonga", dial: "676" },
  { iso: "TT", name: "Trinidad and Tobago", dial: "1" },
  { iso: "TN", name: "Tunisia", dial: "216" },
  { iso: "TR", name: "Turkey", dial: "90" },
  { iso: "TM", name: "Turkmenistan", dial: "993" },
  { iso: "TC", name: "Turks and Caicos Islands", dial: "1" },
  { iso: "TV", name: "Tuvalu", dial: "688" },
  { iso: "VI", name: "U.S. Virgin Islands", dial: "1" },
  { iso: "UG", name: "Uganda", dial: "256" },
  { iso: "UA", name: "Ukraine", dial: "380" },
  { iso: "AE", name: "United Arab Emirates", dial: "971" },
  { iso: "GB", name: "United Kingdom", dial: "44" },
  { iso: "US", name: "United States", dial: "1" },
  { iso: "UY", name: "Uruguay", dial: "598" },
  { iso: "UZ", name: "Uzbekistan", dial: "998" },
  { iso: "VU", name: "Vanuatu", dial: "678" },
  { iso: "VA", name: "Vatican City", dial: "39" },
  { iso: "VE", name: "Venezuela", dial: "58" },
  { iso: "VN", name: "Vietnam", dial: "84" },
  { iso: "YE", name: "Yemen", dial: "967" },
  { iso: "ZM", name: "Zambia", dial: "260" },
  { iso: "ZW", name: "Zimbabwe", dial: "263" },
]

// Several countries share a dial code (all of NANP is +1); when deriving the
// country from a pasted number, pick the most likely holder of the code.
const PREFERRED_FOR_DIAL: Record<string, string> = {
  "1": "US",
  "7": "RU",
  "39": "IT",
  "44": "GB",
  "262": "RE",
  "590": "GP",
  "599": "CW",
}

const findCountry = (iso: string): Country | undefined =>
  COUNTRIES.find((c) => c.iso === iso)

function flagEmoji(iso: string): string {
  return String.fromCodePoint(
    ...[...iso].map((ch) => 0x1f1a5 + ch.charCodeAt(0))
  )
}

// Best-guess default from the browser locale, falling back to US.
function localeCountry(): Country {
  let region: string | undefined
  try {
    region = new Intl.Locale(navigator.language).maximize().region
  } catch {
    region = navigator.language.split("-")[1]?.toUpperCase()
  }
  return (region && findCountry(region)) || findCountry("US")!
}

// Split a full international number ("+12055407422", "0044...") into its
// country and national remainder by longest-dial-code match.
function splitInternational(
  raw: string
): { country: Country; national: string } | null {
  let digits = raw.replace(/\D/g, "")
  if (raw.trim().startsWith("00")) digits = digits.slice(2)
  if (!digits) return null
  for (let len = Math.min(3, digits.length); len >= 1; len--) {
    const dial = digits.slice(0, len)
    const matches = COUNTRIES.filter((c) => c.dial === dial)
    if (matches.length === 0) continue
    const country =
      matches.find((c) => c.iso === PREFERRED_FOR_DIAL[dial]) ?? matches[0]
    return { country, national: digits.slice(len) }
  }
  return null
}

/** True when the composed value looks like a plausible E.164 number. */
export function isLikelyE164(value: string): boolean {
  if (!/^\+[1-9]\d{5,14}$/.test(value)) return false
  // NANP numbers have exactly ten national digits. The generic length check
  // accepted a doubled country code (+11...) and incomplete numbers.
  if (value.startsWith("+1")) return /^\+1[2-9]\d{2}[2-9]\d{6}$/.test(value)
  // Elsewhere, the length has to be one that country uses (DITTO-3977).
  return parsePhoneNumberFromString(value)?.isPossible() ?? false
}

/**
 * Country-aware phone input. Emits the composed E.164 string ("+12055407422")
 * via onChange on every edit, or "" while the national part is empty.
 */
export const PhoneInput: Component<{
  onChange: (e164: string) => void
  disabled?: boolean
}> = (props) => {
  const [country, setCountry] = createSignal<Country>(localeCountry())
  const [national, setNational] = createSignal("")
  const t = useT()
  const errorId = createUniqueId()
  // Judge the number only once the person has left the field, then keep the
  // message in step with what they type until it is right.
  const [leftField, setLeftField] = createSignal(false)
  const invalid = () => {
    if (!leftField() || !national().trim()) return false
    // An unrecognized international number stays in the field as typed.
    if (/^(\+|00)/.test(national().trim())) return true
    return !isLikelyE164(compose(country(), national()))
  }

  const compose = (c: Country, nat: string) => {
    const digits = nat.replace(/\D/g, "")
    return digits ? `+${c.dial}${digits}` : ""
  }
  const emit = (c: Country, nat: string) => props.onChange(compose(c, nat))

  const onNationalInput = (value: string) => {
    // A full international number (typed, pasted, or autofilled) re-derives
    // the country instead of double-prefixing the dial code.
    if (value.trim().startsWith("+") || value.trim().startsWith("00")) {
      const split = splitInternational(value)
      if (split) {
        setCountry(split.country)
        setNational(split.national)
        emit(split.country, split.national)
        return
      }
      // Do not prepend the selected dial code to an unrecognized international
      // number. Keep the text editable, but block submission.
      setNational(value)
      props.onChange("")
      return
    }
    const digits = value.replace(/\D/g, "")
    // Country metadata distinguishes a pasted dial code from a national
    // number that happens to begin with the same digits. Normalize only when
    // the parser recognizes a possible number for the selected country.
    const parsed = parsePhoneNumberFromString(
      digits,
      country().iso as CountryCode
    )
    const nationalValue =
      parsed?.isPossible() &&
      parsed.countryCallingCode === country().dial &&
      digits !== parsed.nationalNumber
        ? parsed.nationalNumber
        : value
    setNational(nationalValue)
    emit(country(), nationalValue)
  }

  return (
    <div class="flex flex-col gap-1">
      <div class="flex gap-2">
        <div
          class={cn(
            "border-border dark:bg-input/30 relative flex h-9 shrink-0 items-center gap-1.5 rounded-md border bg-transparent px-2.5 shadow-xs transition-[color,box-shadow]",
            "focus-within:border-ring focus-within:ring-ring/50 focus-within:ring-[3px]",
            props.disabled && "pointer-events-none opacity-50"
          )}
        >
          <span aria-hidden="true" class="text-base leading-none">
            {flagEmoji(country().iso)}
          </span>
          <span class="text-sm tabular-nums">+{country().dial}</span>
          <ChevronDown
            class="text-muted-foreground h-3.5 w-3.5"
            aria-hidden="true"
          />
          {/* Real <select> stretched invisibly over the trigger: native picker
            UX on mobile, full keyboard/screen-reader support for free. */}
          <select
            class="absolute inset-0 h-full w-full cursor-pointer opacity-0"
            aria-label="Country"
            disabled={props.disabled}
            onChange={(e) => {
              const next = findCountry(e.currentTarget.value)
              if (!next) return
              setCountry(next)
              // Rejected international input stays rejected when the selector
              // changes; emit() would otherwise turn it into a national number.
              const currentNational = national().trim()
              if (
                currentNational.startsWith("+") ||
                currentNational.startsWith("00")
              ) {
                props.onChange("")
                return
              }
              emit(next, national())
            }}
          >
            <For each={COUNTRIES}>
              {(c) => (
                <option value={c.iso} selected={c.iso === country().iso}>
                  {c.name} (+{c.dial})
                </option>
              )}
            </For>
          </select>
        </div>
        <Input
          type="tel"
          value={national()}
          onInput={(e) => onNationalInput(e.currentTarget.value)}
          placeholder="555 123 4567"
          autocomplete="tel-national"
          disabled={props.disabled}
          onBlur={() => setLeftField(true)}
          aria-label={t(msg("Phone number"))}
          aria-invalid={invalid() ? "true" : undefined}
          aria-describedby={invalid() ? errorId : undefined}
        />
      </div>
      <Show when={invalid()}>
        <p id={errorId} role="alert" class="text-xs text-destructive">
          <T>Enter a complete phone number.</T>
        </p>
      </Show>
    </div>
  )
}
