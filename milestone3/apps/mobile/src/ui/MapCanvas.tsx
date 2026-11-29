import { useMemo, useState, type ReactNode } from 'react'
import { Pressable, Text, View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native'
import Svg, { G, Line, Path, Rect } from 'react-native-svg'
import type { Candidate } from '@waymark/contracts'
import { font } from './fonts'
import { cityLabels, lineBox, pointBefore, project, spread, type Frame, type Insets, type Point } from './geometry'
import { Icon } from './icons'
import { categoryOf, pinColors, p, type CategoryKey } from './tokens'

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
  /** Used for the city labels. */
  city?: string | null
  dimmed?: boolean
  /** AI recommendation: sparkle glyph inside the pin. */
  ai?: boolean
}

export type MapSegment = {
  id: string; from: string; to: string
  /** Group colour; defaults to ink. */
  color?: string
  /** Not yet scheduled / draft leg: drawn in the draft grey. */
  draft?: boolean
  /** Accessibility label for the tappable line, e.g. "Transport from Tamsui Old Street to Fisherman's Wharf". */
  label?: string
}

export type MapCanvasProps = {
  pins: readonly MapPin[]
  selectedId?: string | null
  onPin?(id: string): void
  segments?: readonly MapSegment[]
  selectedSegmentId?: string | null
  /** When given, segments are tappable (44px-wide hit strips under the pins). */
  onSegment?(id: string): void
  /** Tap on empty map (e.g. to clear the selection). */
  onBackground?(): void
  /** Extra room kept free of pins for overlays: the Trip rail (left ~60), a place card (bottom ~180). */
  insets?: Partial<Insets>
  /** City labels in mono caps, shown when pins span two or more cities. Default true. */
  showCityLabels?: boolean
  /** Direction arrows near the end of each segment. Default true. */
  showArrows?: boolean
  /** Minimum distance between pin centres in px before they are spread apart. Default 32. */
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

const hit = 44
const base: Insets = { top: 60, right: 40, bottom: 48, left: 40 }

/**
 * Illustrative map (Map.dc.html / Trip.dc.html): fills its parent, draws water, parks and roads, city labels,
 * category-coloured pins with a white + ink ring, and optional dashed route segments. Pins closer than
 * `minPinDistance` are pushed apart so each stays tappable.
 */
export function MapCanvas({
  pins, selectedId, onPin, segments = [], selectedSegmentId, onSegment, onBackground, insets, showCityLabels = true,
  showArrows = true, minPinDistance = 32, pinSize = 26, selectedPinSize = 32, accessibilityLabel = 'Map', style, children,
}: MapCanvasProps) {
  const [size, setSize] = useState({ width: 0, height: 0 })
  const onLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout
    if (Math.abs(width - size.width) > 0.5 || Math.abs(height - size.height) > 0.5) setSize({ width, height })
  }
  const frame: Frame = useMemo(() => ({
    width: size.width, height: size.height,
    insets: {
      top: base.top + (insets?.top ?? 0), right: base.right + (insets?.right ?? 0),
      bottom: base.bottom + (insets?.bottom ?? 0), left: base.left + (insets?.left ?? 0),
    },
  }), [size.width, size.height, insets?.top, insets?.right, insets?.bottom, insets?.left])
  const points = useMemo(() => {
    if (!size.width || !size.height) return new Map<string, Point>()
    const placed = spread(project(pins, frame), minPinDistance, frame)
    return new Map(pins.map((pin, index) => [pin.id, placed[index]]))
  }, [pins, frame, minPinDistance, size.width, size.height])
  const labels = useMemo(() => showCityLabels
    ? cityLabels(pins.flatMap((pin) => points.has(pin.id) ? [{ ...points.get(pin.id)!, city: pin.city }] : []), frame)
    : [], [pins, points, frame, showCityLabels])

  const lines = segments.flatMap((segment) => {
    const a = points.get(segment.from)
    const b = points.get(segment.to)
    return a && b ? [{ segment, a, b, on: segment.id === selectedSegmentId }] : []
  })
  const focus = lines.find((line) => line.on)
  const lit = (id: string) => !focus || focus.segment.from === id || focus.segment.to === id
  const ordered = [...pins].sort((x, y) => rank(x) - rank(y))
  function rank(pin: MapPin) {
    if (pin.id === selectedId) return 3
    if (focus && lit(pin.id)) return 2
    return pin.ai ? 1 : 0
  }

  return <View accessibilityLabel={accessibilityLabel} onLayout={onLayout} style={[{ flex: 1, overflow: 'hidden', backgroundColor: p.mapbg }, style]}>
    {onBackground
      ? <Pressable accessible={false} onPress={onBackground} style={{ position: 'absolute', left: 0, top: 0, right: 0, bottom: 0 }}><MapBackdrop /></Pressable>
      : <MapBackdrop />}
    {labels.map((label) => <View key={label.text} style={{ position: 'absolute', left: label.x - 80, top: label.y - 9, width: 160, alignItems: 'center', pointerEvents: 'none' }}>
      <Text style={[font('mono', 500), { fontSize: 12, letterSpacing: 1.5, color: p.soft }]}>{label.text}</Text>
    </View>)}
    {lines.length > 0 && size.width > 0 && <Svg width={size.width} height={size.height} style={{ position: 'absolute', left: 0, top: 0, pointerEvents: 'none' }} accessible={false}>
      {lines.map(({ segment, a, b, on }) => <Line key={segment.id} x1={a.x} y1={a.y} x2={b.x} y2={b.y}
        stroke={segment.draft ? p.draft : segment.color ?? p.ink} strokeWidth={on ? 4.5 : 2.6} strokeDasharray={on ? undefined : '7 6'}
        strokeLinecap="round" opacity={focus && !on ? 0.3 : 1} />)}
      {showArrows && lines.map(({ segment, a, b, on }) => {
        const tip = pointBefore(a, b, 22)
        const { angle, length } = lineBox(a, b)
        if (length < 50) return null
        const scale = (on ? 26 : 20) / 24
        return <G key={`${segment.id}-arrow`} opacity={focus && !on ? 0.38 : 1}
          transform={`translate(${tip.x} ${tip.y}) rotate(${angle}) scale(${scale}) translate(-12 -12)`}>
          <Path d="M3 4l19 8-19 8 5-8z" fill={segment.draft ? p.draft : segment.color ?? p.ink} stroke={p.card} strokeWidth={1.8} strokeLinejoin="round" />
        </G>
      })}
    </Svg>}
    {onSegment && lines.map(({ segment, a, b, on }) => {
      const { cx, cy, length, angle } = lineBox(a, b)
      const span = length - hit
      if (span < 12) return null
      return <Pressable key={`${segment.id}-hit`} accessibilityRole="button" accessibilityLabel={segment.label ?? 'Route segment'}
        accessibilityState={{ selected: on }} onPress={() => onSegment(segment.id)}
        style={{ position: 'absolute', left: cx - span / 2, top: cy - hit / 2, width: span, height: hit, transform: [{ rotate: `${angle}deg` }] }} />
    })}
    {ordered.map((pin) => {
      const point = points.get(pin.id)
      if (!point) return null
      const selected = pin.id === selectedId
      const named = selected || (!!focus && lit(pin.id))
      const diameter = selected ? selectedPinSize : pinSize
      const ringWidth = selected || pin.ring ? 3 : 1.5
      const fill = pin.anchor ? p.ink : pin.color ?? pinColors[pin.category ?? 'other']
      return <Pressable key={pin.id} accessibilityRole="button" accessibilityLabel={pin.label} accessibilityState={{ selected }}
        disabled={!onPin} onPress={() => onPin?.(pin.id)}
        style={({ pressed }) => ({
          position: 'absolute', left: point.x - hit / 2, top: point.y - hit / 2, width: hit, height: hit, alignItems: 'center', justifyContent: 'center',
          zIndex: 2 + rank(pin), opacity: (pin.dimmed || !lit(pin.id) ? 0.38 : 1) * (pressed ? 0.75 : 1),
        })}>
        {named && <PinLabel text={pin.label} x={point.x} canvasWidth={size.width} bottom={hit / 2 + diameter / 2 + 5} />}
        <View style={{
          width: diameter + ringWidth * 2, height: diameter + ringWidth * 2, borderRadius: diameter, backgroundColor: pin.ring ?? p.ink,
          alignItems: 'center', justifyContent: 'center',
        }}>
          <View style={{ width: diameter, height: diameter, borderRadius: diameter / 2, borderWidth: 2, borderColor: p.card, backgroundColor: fill, alignItems: 'center', justifyContent: 'center' }}>
            {pin.ai && <Icon name="spark" size={13} color={p.onaccent} strokeWidth={2.4} />}
          </View>
        </View>
      </Pressable>
    })}
    {children}
  </View>
}

/** Name label above a pin. Centred on the pin, then nudged sideways so it stays inside the canvas (8px margin). */
function PinLabel({ text, x, canvasWidth, bottom }: { text: string; x: number; canvasWidth: number; bottom: number }) {
  const [width, setWidth] = useState(0)
  const margin = 8
  const half = width / 2
  const shift = width && canvasWidth ? Math.max(margin - (x - half), Math.min(0, canvasWidth - margin - (x + half))) : 0
  return <View style={{ position: 'absolute', left: -110, right: -110, bottom, alignItems: 'center', pointerEvents: 'none' }}>
    <View onLayout={(event) => { const next = event.nativeEvent.layout.width; if (Math.abs(next - width) > 0.5) setWidth(next) }}
      style={{ transform: [{ translateX: shift }] }}>
      <Text numberOfLines={1} style={[font('body', 700), { backgroundColor: p.ink, color: p.bg, fontSize: 12.5, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 10, overflow: 'hidden', maxWidth: 220 }]}>{text}</Text>
    </View>
  </View>
}

/** The static map art: land, river, parks and a road grid. `strip` is the 180px route strip from Transit.dc.html. */
export function MapBackdrop({ variant = 'full' }: { variant?: 'full' | 'strip' }) {
  if (variant === 'strip') return <Svg width="100%" height="100%" viewBox="0 0 390 180" preserveAspectRatio="none" style={{ position: 'absolute', left: 0, top: 0 }} accessible={false}>
    <Rect width="390" height="180" fill={p.mapbg} />
    <Path d="M-10 60 C 80 40, 150 100, 240 80 S 350 50, 400 70 L400 94 C 350 74, 260 114, 240 104 S 90 68, -10 86 Z" fill={p.mapwater} />
    <Rect x="250" y="112" width="80" height="44" rx="8" fill={p.mappark} />
    <Rect x="30" y="122" width="64" height="40" rx="8" fill={p.mappark} />
    <Path d="M0 34H390M0 112H390M60 0V180M150 0V180M240 0V180M330 0V180" stroke={p.maproad} strokeWidth={6} fill="none" />
    <Path d="M0 146H390M100 0V180M190 0V180M285 0V180" stroke={p.maproad} strokeWidth={2} fill="none" />
  </Svg>
  return <Svg width="100%" height="100%" viewBox="0 0 390 700" preserveAspectRatio="none" style={{ position: 'absolute', left: 0, top: 0 }} accessible={false}>
    <Rect width="390" height="700" fill={p.mapbg} />
    <Path d="M-10 520 C 60 470, 120 560, 200 520 S 330 450, 400 480 L400 540 C 330 500, 240 590, 200 580 S 70 520, -10 590 Z" fill={p.mapwater} />
    <Rect x="250" y="250" width="100" height="70" rx="12" fill={p.mappark} />
    <Rect x="30" y="140" width="80" height="60" rx="12" fill={p.mappark} />
    <Rect x="150" y="30" width="90" height="50" rx="12" fill={p.mappark} />
    <Path d="M0 90H390M0 230H390M0 340H390M0 440H390M60 0V700M150 0V700M240 0V700M330 0V700" stroke={p.maproad} strokeWidth={7} fill="none" />
    <Path d="M0 170H390M0 290H390M0 390H390M105 0V700M195 0V700M285 0V700" stroke={p.maproad} strokeWidth={3} fill="none" />
    <Path d="M0 120 390 330M120 0 330 700" stroke={p.maproad} strokeWidth={5} fill="none" />
  </Svg>
}
