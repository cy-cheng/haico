// Shared, React-free types for the map: the public props of MapCanvas and what MapCanvas hands to the platform surface.
import type { CategoryKey } from './tokens'

export type Corner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'
export type Insets = { top: number; right: number; bottom: number; left: number }
/** [longitude, latitude], the order MapLibre uses. */
export type LngLat = [number, number]

export type MapPin = {
  id: string; label: string; lat: number; lng: number
  /** Fill colour comes from the category (Food red, Sights teal, Shops amber, Stay purple). */
  category?: CategoryKey
  /** Overrides the category fill. */
  color?: string
  /** Group colour ring (split days); drawn 3px wide instead of the 1.5px ink ring. */
  ring?: string
  /** Start/end anchor such as the hotel or a station: ink fill. */
  anchor?: boolean
  /** The city the place is in. Informational: the base map draws its own place names. */
  city?: string | null
  dimmed?: boolean
  /** AI recommendation: sparkle glyph inside the pin. */
  ai?: boolean
  /** Always show the name bubble, not only while the pin is selected (for example the two ends of a transport leg). */
  named?: boolean
}

export type MapSegment = {
  id: string; from: string; to: string
  /** Group colour; defaults to ink. */
  color?: string
  /** Not yet scheduled / draft leg: drawn in the draft grey. */
  draft?: boolean
  /** Accessibility label for the tappable line, e.g. "Transport from Tamsui Old Street to Fisherman's Wharf". */
  label?: string
  /** Dash pattern in px as in SVG stroke-dasharray ("10 7"). Undefined: the default "7 6"; null: a solid line. */
  dash?: string | null
  /** Line width in px. Default 2.6 (4.5 while selected). */
  width?: number
}

/** What a pin looks like once MapCanvas has resolved selection, group focus and colours. */
export type SurfacePin = {
  id: string; label: string; lat: number; lng: number
  diameter: number; ringWidth: number; ringColor: string; fill: string
  ai: boolean; selected: boolean
  /** Show the name bubble above the pin. */
  named: boolean
  /** 0.38 while dimmed or outside the selected segment, else 1. */
  opacity: number
  /** Stacking: 3 selected, 2 on the selected segment, 1 AI pick, 0 the rest. */
  rank: number
  /** Set when this is a bubble standing for several pins that overlap at the current zoom; tapping it zooms in on them. */
  cluster?: { ids: string[]; points: LngLat[] }
}

/** A straight line between two pins, ready to draw. */
export type SurfaceLine = {
  id: string; from: LngLat; to: LngLat
  color: string; width: number
  /** Dash pattern in px ("7 6"), or null for solid. */
  dash: string | null
  opacity: number
  arrow: boolean
}

/** The contract between MapCanvas and its platform implementations (MapSurface.web.tsx, MapSurface.native.tsx). */
export type MapSurfaceProps = {
  pins: readonly SurfacePin[]
  lines: readonly SurfaceLine[]
  selectedId?: string | null
  onPin?(id: string): void
  /** When given, lines are tappable. */
  onLine?(id: string): void
  /** Tap on empty map. */
  onBackground?(): void
  /** Room to keep free of pins for overlays, already limited to the map's size. */
  padding: Insets
  /** Where the attribution (OpenFreeMap, OpenStreetMap contributors) sits: a corner, moved in by x / y px so it clears overlays. */
  attribution: { corner: Corner; x: number; y: number }
  /** Changes when the set (or positions) of pins changes: the camera then fits them again. */
  fitKey: string
  /** The map's size in px (MapCanvas measures it), used to frame a tapped bubble's pins. */
  size: { width: number; height: number }
  /** Called with the camera zoom whenever it changes (pins are grouped by zoom). */
  onZoom?(zoom: number): void
  reducedMotion: boolean
}
