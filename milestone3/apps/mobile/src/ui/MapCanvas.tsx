import { useState, type ReactNode } from 'react'
import { Pressable, View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native'
import type { Candidate } from '@waymark/contracts'
import { clampInsets, clusterPins, placeable, quantizeZoom, totalInsets } from './mapGeo'
import { landColor } from './mapStyle'
import { MapSurface } from './MapSurface'
import type { Corner, Insets, MapPin, MapSegment, SurfaceLine, SurfacePin } from './mapTypes'
import { useReducedMotion } from './motion'
import { categoryOf, pinColors, p } from './tokens'

export type { Insets, MapPin, MapSegment } from './mapTypes'

export type MapCanvasProps = {
  pins: readonly MapPin[]
  selectedId?: string | null
  onPin?(id: string): void
  segments?: readonly MapSegment[]
  selectedSegmentId?: string | null
  /** When given, segments are tappable (a 44px-wide strip along the line, under the pins). */
  onSegment?(id: string): void
  /** Tap on empty map (e.g. to clear the selection). */
  onBackground?(): void
  /** Extra room kept free of pins for overlays: the Trip rail (left ~60), a place card (bottom ~180). Added to a 60/40/48/40 margin. */
  insets?: Partial<Insets>
  /** Ignored: the base map draws its own city names. Kept so existing callers compile. */
  showCityLabels?: boolean
  /** Corner for the map attribution (a small ⓘ that opens "OpenFreeMap · © OpenStreetMap contributors"). Default bottom-right, moved in by `insets` so overlays do not cover it. */
  attribution?: Corner
  /** Direction arrows along each segment. Default true. */
  showArrows?: boolean
  /** Ignored: pins sit at their real positions and are never nudged apart; pins that overlap at the current zoom are grouped into a numbered bubble instead. Kept so existing callers compile. */
  minPinDistance?: number
  pinSize?: number
  selectedPinSize?: number
  accessibilityLabel?: string
  style?: StyleProp<ViewStyle>
  /** Overlays (rail, legend chips, cards). Position them absolutely. */
  children?: ReactNode
}

/** Pins for candidates that have coordinates (category from tags, city from the place). */
export function candidatePins(candidates: readonly Candidate[]): MapPin[] {
  return candidates.flatMap((candidate) => candidate.place?.coordinates ? [{
    id: candidate.id, label: candidate.label, ...candidate.place.coordinates,
    category: categoryOf(candidate.tags).key, city: candidate.place.city ?? null,
  }] : [])
}

const dimmed = 0.38

/**
 * A real map (OpenFreeMap tiles through MapLibre: maplibre-gl on the web, @maplibre/maplibre-react-native on iOS and Android)
 * that fills its parent. Category-coloured pins with a white + ink ring and dashed route segments are drawn on top at their
 * true coordinates; the camera fits the pins and eases to the selected one. Pins without coordinates are skipped.
 */
export function MapCanvas({
  pins, selectedId, onPin, segments = [], selectedSegmentId, onSegment, onBackground, insets, showArrows = true, attribution = 'bottom-right',
  pinSize = 26, selectedPinSize = 32, accessibilityLabel = 'Map', style, children,
}: MapCanvasProps) {
  const reducedMotion = useReducedMotion()
  const [size, setSize] = useState({ width: 0, height: 0 })
  // Camera zoom, rounded to a step so pins are regrouped a few times per pinch rather than on every frame. Null until the map reports it.
  const [zoom, setZoom] = useState<number | null>(null)
  const onZoom = (value: number) => setZoom(quantizeZoom(value))
  const onLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout
    if (Math.abs(width - size.width) > 0.5 || Math.abs(height - size.height) > 0.5) setSize({ width, height })
  }
  const padding = clampInsets(totalInsets(insets), size.width, size.height)

  const placed = pins.filter((pin) => placeable(pin.lat, pin.lng))
  const byId = new Map(placed.map((pin) => [pin.id, pin]))
  const drawn = segments.flatMap((segment) => {
    const a = byId.get(segment.from)
    const b = byId.get(segment.to)
    return a && b ? [{ segment, a, b, on: segment.id === selectedSegmentId }] : []
  })
  const focus = drawn.find((line) => line.on)
  const lit = (id: string) => !focus || focus.segment.from === id || focus.segment.to === id
  const rank = (pin: MapPin) => pin.id === selectedId ? 3 : focus && lit(pin.id) ? 2 : pin.ai ? 1 : 0

  // Pins that would overlap at this zoom become one bubble. The selected pin, the ends of the selected segment and named pins
  // always stay visible on their own; higher-ranked pins seed the groups.
  const { singles, groups } = clusterPins([...placed].sort((x, y) => rank(y) - rank(x)), zoom,
    (pin) => pin.id === selectedId || !!pin.named || rank(pin) >= 2)
  const fillOf = (pin: MapPin) => pin.anchor ? p.ink : pin.color ?? pinColors[pin.category ?? 'other']
  const bubbles: SurfacePin[] = groups.map(({ members, lat, lng }) => {
    const fills = new Set(members.map(fillOf))
    const names = members.map((member) => member.label)
    return {
      id: `cluster:${members.map((member) => member.id).join(',')}`, lat, lng, selected: false, named: false, ai: false, rank: 0,
      label: `${members.length} places: ${names.slice(0, 4).join(', ')}${names.length > 4 ? ', …' : ''}. Zoom in`,
      diameter: Math.min(40, 28 + 3 * Math.log2(members.length)), ringWidth: 2.5,
      ringColor: fills.size === 1 ? [...fills][0] : p.ink, fill: p.card,
      opacity: members.every((member) => member.dimmed || !lit(member.id)) ? dimmed : 1,
      cluster: { ids: members.map((member) => member.id), points: members.map((member): [number, number] => [member.lng, member.lat]) },
    }
  })

  const surfacePins: SurfacePin[] = singles.map((pin): SurfacePin => {
    const selected = pin.id === selectedId
    const diameter = selected ? selectedPinSize : pinSize
    return {
      id: pin.id, label: pin.label, lat: pin.lat, lng: pin.lng, diameter, selected,
      ringWidth: selected || pin.ring ? 3 : 1.5, ringColor: pin.ring ?? p.ink,
      fill: fillOf(pin),
      ai: !!pin.ai, named: selected || !!pin.named || (!!focus && lit(pin.id)),
      opacity: pin.dimmed || !lit(pin.id) ? dimmed : 1, rank: rank(pin),
    }
  }).concat(bubbles).sort((x, y) => x.rank - y.rank)
  const lines: SurfaceLine[] = drawn.map(({ segment, a, b, on }) => ({
    id: segment.id, from: [a.lng, a.lat], to: [b.lng, b.lat],
    color: segment.draft ? p.draft : segment.color ?? p.ink,
    width: on ? 4.5 : segment.width ?? 2.6, dash: on ? null : segment.dash === undefined ? '7 6' : segment.dash,
    opacity: focus && !on ? 0.3 : 1, arrow: showArrows,
  }))
  const fitKey = placed.map((pin) => `${pin.id}:${pin.lat.toFixed(5)},${pin.lng.toFixed(5)}`).sort().join('|')

  return <View accessibilityLabel={accessibilityLabel} onLayout={onLayout} style={[{ flex: 1, overflow: 'hidden', backgroundColor: landColor }, style]}>
    {size.width > 0 && size.height > 0 && <MapSurface pins={surfacePins} lines={lines} selectedId={selectedId} onPin={onPin}
      onLine={onSegment} onBackground={onBackground} padding={padding} attribution={{ corner: attribution, x: insets?.[attribution.endsWith('left') ? 'left' : 'right'] ?? 0, y: insets?.[attribution.startsWith('top') ? 'top' : 'bottom'] ?? 0 }} fitKey={fitKey} reducedMotion={reducedMotion}
      size={size} onZoom={onZoom} />}
    {/* The map draws the lines itself, so each tappable one also gets a screen-reader / keyboard button. */}
    {onSegment && drawn.map(({ segment, on }) => <Pressable key={segment.id} accessibilityRole="button" accessibilityLabel={segment.label ?? 'Route segment'}
      accessibilityState={{ selected: on }} onPress={() => onSegment(segment.id)}
      style={{ position: 'absolute', left: 0, top: 0, width: 1, height: 1, opacity: 0.01 }} />)}
    {children}
  </View>
}
