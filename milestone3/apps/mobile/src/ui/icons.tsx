import Svg, { Path, type SvgProps } from 'react-native-svg'
import { p } from './tokens'

// Lucide-style stroke icons copied from the design artboards (viewBox 0 0 24 24, round caps and joins).
// Circles are written as two arcs so every icon is a single path.
const circle = (x: number, y: number, r: number) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`
const star = 'M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z'

export const iconPaths = {
  /** AI: four-point star with a small plus (TabBar, AskBar FAB). */
  sparkle: `${star}M20 3v4M22 5h-4`,
  /** AI: star only (avatars, collapse button, AI summary, AI pins). */
  spark: star,
  chat: 'M7.9 20A9 9 0 1 0 4 16.1L2 22Z',
  map: `M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z${circle(12, 10, 3)}`,
  pin: `M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z${circle(12, 10, 3)}`,
  trip: `${circle(6, 19, 3)}M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15${circle(18, 5, 3)}`,
  manage: 'M21 4h-7M10 4H3M21 12h-9M8 12H3M21 20h-5M12 20H3M14 2v4M8 10v4M16 18v4',
  history: 'M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8M3 3v5h5M12 7v5l4 2',
  chevronLeft: 'm15 18-6-6 6-6',
  chevronRight: 'm9 18 6-6-6-6',
  chevronDown: 'm6 9 6 6 6-6',
  chevronUp: 'm18 15-6-6-6 6',
  arrowRight: 'M5 12h14M13 6l6 6-6 6',
  send: 'M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11zM21.854 2.147l-10.94 10.939',
  search: `${circle(11, 11, 8)}M21 21l-4.3-4.3`,
  filter: 'M10 20a1 1 0 0 0 .553.895l2 1A1 1 0 0 0 14 21v-7a2 2 0 0 1 .517-1.341L21.74 4.67A1 1 0 0 0 21 3H3a1 1 0 0 0-.742 1.67l7.225 7.989A2 2 0 0 1 10 14z',
  /** City picker (crosshair). */
  city: `${circle(12, 12, 7)}${circle(12, 12, 2.5)}M12 2v3M12 19v3M2 12h3M19 12h3`,
  close: 'M18 6 6 18M6 6l12 12',
  check: 'M20 6 9 17l-5-5',
  plus: 'M5 12h14M12 5v14',
  minus: 'M5 12h14',
  edit: 'M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z',
  trash: 'M3 6h18M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2M10 11v6M14 11v6',
  /** Save a recommended place (bookmark with plus). */
  save: 'm19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16ZM12 7v6M9 10h6',
  external: 'M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6',
  link: 'M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71',
  /** Re-analyze a failed import. */
  refresh: 'M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8M21 3v5h-5M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16M8 16H3v5',
  warning: 'M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z',
  members: `M18 21a8 8 0 0 0-16 0${circle(10, 8, 5)}M22 20c0-3.37-2-6.5-4-8a5 5 0 0 0-.45-8.3`,
  hash: 'M4 9h16M4 15h16M10 3 8 21M16 3l-2 18',
  /** Partial ring; rotate it for a busy step. */
  spinner: 'M21 12a9 9 0 1 1-6.2-8.55',
  pause: 'M8 5v14M16 5v14',
  /** Date picker. */
  calendar: 'M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z',
  /** Time zone picker. */
  globe: `${circle(12, 12, 10)}M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10Z`,
  /** Saved-places list (Map bottom sheet). */
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  download: 'M12 3v12M7 10l5 5 5-5M5 21h14',
  /** Drag handle (six dots). */
  grip: [circle(9, 5, 1), circle(9, 12, 1), circle(9, 19, 1), circle(15, 5, 1), circle(15, 12, 1), circle(15, 19, 1)].join(''),
  /** No matching routes. */
  blocked: `${circle(12, 12, 9)}M5.6 5.6l12.8 12.8`,
  heart: 'M19 14c1.5-1.5 3-3.2 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.8 0-3 .5-4.5 2-1.5-1.5-2.7-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4 3 5.5l7 7Z',
  // Transport modes (Transit.dc.html MODE).
  train: 'M4 15.5V6a4 4 0 0 1 4-4h8a4 4 0 0 1 4 4v9.5a3.5 3.5 0 0 1-3.5 3.5h-9A3.5 3.5 0 0 1 4 15.5ZM4 11h16M8 19l-2 3M16 19l2 3',
  walk: `${circle(12, 5, 1)}M9 20l3-6 3 6M6 8l6 2 6-2M12 10v4`,
  bus: `M8 6v6M15 6v6M2 12h19.6M18 18h3s.5-1.7.8-2.8c.1-.4.2-.8.2-1.2 0-.4-.1-.8-.2-1.2l-1.4-5C20.1 6.8 19.1 6 18 6H4a2 2 0 0 0-2 2v10h3M9 18h5${circle(7, 18, 2)}${circle(16, 18, 2)}`,
  taxi: 'M10 2h4M21 8l-2 2-1.5-3.7A2 2 0 0 0 15.6 5H8.4a2 2 0 0 0-1.9 1.3L5 10 3 8M7 14h.01M17 14h.01M5 10h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2ZM5 18v2M19 18v2',
  bike: `${circle(18.5, 17.5, 3.5)}${circle(5.5, 17.5, 3.5)}${circle(15, 5, 1)}M12 17.5V14l-3-3 4-3 2 3h2`,
  scooter: `${circle(5, 17, 3)}${circle(19, 17, 3)}M8 17h7l3-10M15 7h4M5 14l2.5-4H12`,
  drive: `M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2M9 17h6${circle(7, 17, 2)}${circle(17, 17, 2)}`,
} as const

export type IconName = keyof typeof iconPaths

/** Icon for a transport mode from the contract (`transit` draws the train). */
export const modeIcon = (mode: string): IconName =>
  mode === 'rail' || mode === 'transit' ? 'train' : mode === 'walk' || mode === 'bus' || mode === 'taxi' || mode === 'bike' || mode === 'drive' || mode === 'scooter' ? mode : 'train'

export type IconProps = Omit<SvgProps, 'color'> & {
  name: IconName; size?: number; color?: string; strokeWidth?: number; fill?: string
}

/** Decorative stroke icon. Give the pressable around it the accessibility label. */
export function Icon({ name, size = 20, color = p.ink, strokeWidth = 2, fill = 'none', ...props }: IconProps) {
  return <Svg width={size} height={size} viewBox="0 0 24 24" accessible={false} pointerEvents="none" {...props}>
    <Path d={iconPaths[name]} fill={fill} stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
}
