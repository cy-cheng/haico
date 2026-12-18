// Design tokens from the M2 Claude Design canvas (green palette). Pure data so tests can import it.
import type { Member, Reaction } from '@waymark/contracts'

export const p = {
  accent: '#1d6b4b', onaccent: '#ffffff', link: '#1d6b4b',
  bg: '#f2f6f1', card: '#ffffff', card2: '#e2ece3',
  ink: '#13261d', muted: '#5a6d62', soft: '#40524a',
  line: '#d2dfd4', line2: '#a9bdaf', rail: '#c3d4c7', draft: '#b4bfb8',
  mapbg: '#e6eee6', maproad: '#fafcf9', mapwater: '#cfe0ec', mappark: '#cfe6d2',
  hl: '#d4ecdc', hl2: '#8fd0a9',
  // Placeholder text inside inputs (design: input::placeholder).
  placeholder: '#6b7a71',
  // Warnings, removals and destructive actions.
  warn: '#b93a22', warnInk: '#8f2a16', warnBg: '#f8d9d1',
  // Changed values in a proposal diff.
  amber: '#8a5a00',
  // Status dot ("Connected", Waymark bot) and its chip.
  teal: '#14988a', tealBg: '#cdeae6', tealInk: '#0b5f56',
  // Confirmed check badge on member avatars.
  confirm: '#248046',
  // Map pin label text and scrim.
  scrim: 'rgba(19, 38, 29, 0.5)',
  // Neutral status dot (paused / not collecting).
  idle: '#8a948e',
  // "Located" confirmation (check and place text once a needs-details place is fixed).
  located: '#0b6b61',
} as const

/** The one shadow recipe (ink at the given alpha): `shadow(offsetY, blur, alpha)`. */
export const shadow = (offsetY: number, blur: number, alpha: number) => `0 ${offsetY}px ${blur}px rgba(19, 38, 29, ${alpha})`

export type CategoryKey = 'food' | 'shop' | 'spot' | 'stay' | 'other'
export type Category = {
  key: CategoryKey; label: string
  /** Chip background and text. */ bg: string; fg: string
  /** Pin fill and rail bar colour. */ pin: string
  /** Two stripe colours for the placeholder thumbnail tile. */ tint: readonly [string, string]
}

export const categories: Record<CategoryKey, Category> = {
  food: { key: 'food', label: 'Food', bg: '#f8d9d1', fg: '#8f2a16', pin: '#e4573d', tint: ['#f8d9d1', '#fbeae5'] },
  shop: { key: 'shop', label: 'Shops', bg: '#fbe6b8', fg: '#6e4600', pin: '#efa12a', tint: ['#fbe6b8', '#fdf3da'] },
  spot: { key: 'spot', label: 'Sights', bg: '#cdeae6', fg: '#0b5f56', pin: '#14988a', tint: ['#cdeae6', '#e6f4f2'] },
  stay: { key: 'stay', label: 'Stay', bg: '#e6d6f0', fg: '#5f2d80', pin: '#8d4fb0', tint: ['#e6d6f0', '#f3eaf8'] },
  // Not in the design; used for tags such as "Transit" so they still read as a neutral place.
  other: { key: 'other', label: 'Place', bg: '#e2ece3', fg: '#40524a', pin: '#5a6d62', tint: ['#e2ece3', '#eef4ef'] },
}

const tagMatchers: [CategoryKey, RegExp][] = [
  ['food', /^(food|restaurant|cafe|café|bar|eat|eats|dining|market)s?$/i],
  ['shop', /^(shop|shops|shopping|store|souvenirs?)$/i],
  ['stay', /^(stay|hotel|lodging|accommodation|hostel|ryokan)s?$/i],
  ['spot', /^(sights?|spots?|sightseeing|attractions?|landmarks?|temples?|shrines?|parks?|museums?|views?)$/i],
]

/** Category for a candidate's tags. The first tag that matches a design category wins. */
export function categoryOf(tags?: readonly string[] | null): Category {
  for (const tag of tags ?? []) {
    const match = tagMatchers.find(([, pattern]) => pattern.test(tag.trim()))
    if (match) return categories[match[0]]
  }
  const first = tags?.find((tag) => tag.trim())
  return first ? { ...categories.other, label: first.trim() } : categories.other
}

/** Pin fills keyed by category (Map.dc.html COL). */
export const pinColors: Record<CategoryKey, string> = {
  food: categories.food.pin, shop: categories.shop.pin, spot: categories.spot.pin, stay: categories.stay.pin, other: categories.other.pin,
}

/** Split-day group colours (Trip.dc.html LA / LB): branch 0, branch 1. */
export const groupColors = ['#3a62d6', '#c2417f'] as const

/** Member avatar colours in trip member order (Manage.dc.html: Mia, Alex, Ben, Yuki), then extras. */
export const memberColors = ['#b93a22', '#2a4bb0', '#0b6b61', '#6f3a8f', '#8a5a00', '#c2417f', '#3a62d6', '#5f2d80'] as const
export const pendingMemberColor = '#9aa39e'

export function memberColor(members: readonly Member[], memberId: string) {
  const index = members.findIndex((member) => member.id === memberId)
  return memberColors[(index < 0 ? hash(memberId) : index) % memberColors.length]
}

export const initialOf = (name: string) => (name.trim()[0] ?? '?').toUpperCase()

function hash(value: string) {
  let total = 0
  for (const char of value) total = (total * 31 + char.charCodeAt(0)) >>> 0
  return total
}

/** Reaction glyph circles (PlaceSheet.dc.html VK), in display order. */
export const reactionOrder: readonly Reaction[] = ['heart', 'check', 'minus', 'cross']
export const reactionStyles: Record<Reaction, { label: string; bg: string; glyph: string; fill: string; strokeWidth: number; d: string }> = {
  heart: { label: 'Must go', bg: '#e4573d', glyph: '#f6f0e3', fill: '#f6f0e3', strokeWidth: 2,
    d: 'M19 14c1.5-1.5 3-3.2 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.8 0-3 .5-4.5 2-1.5-1.5-2.7-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4 3 5.5l7 7Z' },
  check: { label: 'Want to', bg: '#14988a', glyph: '#f6f0e3', fill: 'none', strokeWidth: 3, d: 'M20 6 9 17l-5-5' },
  minus: { label: 'No opinion', bg: '#b9ae9b', glyph: '#23201b', fill: 'none', strokeWidth: 3, d: 'M5 12h14' },
  cross: { label: 'Skip', bg: '#23201b', glyph: '#f6f0e3', fill: 'none', strokeWidth: 3, d: 'M18 6 6 18M6 6l12 12' },
}
/** "Not yet" column in the votes sheet: dashed ring with a dot. */
export const reactionPending = { label: 'Not yet', ring: '#6b6357', d: 'M5 12h.01', strokeWidth: 2 } as const

export function reactionCounts(votes: readonly { value: Reaction }[]): Record<Reaction, number> {
  const counts: Record<Reaction, number> = { heart: 0, check: 0, minus: 0, cross: 0 }
  for (const vote of votes) counts[vote.value] += 1
  return counts
}

/** Transport mode colours (Transit.dc.html MODE). */
export const modeColors = {
  rail: '#3a62d6', bus: '#0b6b61', walk: '#6b7a71', taxi: '#c98512', bike: '#6f3a8f', drive: '#23201b', scooter: '#a4481a', transit: '#3a62d6',
} as const

/** Font family names registered by useWaymarkFonts (one family per weight, so never set fontWeight with them). */
export const fontFamilies = {
  title: { 600: 'Fraunces_600SemiBold', 700: 'Fraunces_700Bold' },
  body: { 400: 'NotoSans_400Regular', 500: 'NotoSans_500Medium', 700: 'NotoSans_700Bold' },
  mono: { 400: 'IBMPlexMono_400Regular', 500: 'IBMPlexMono_500Medium' },
} as const
