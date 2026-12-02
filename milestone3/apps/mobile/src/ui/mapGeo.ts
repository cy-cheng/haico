// Pure map maths and the GeoJSON / layer definitions for the segment overlay (no React, no map library: unit tested).
import type { Insets, LngLat, SurfaceLine } from './mapTypes'
import { p } from './tokens'

/** Room kept free around the pins before a caller's `insets` are added: top has the legend chips, the rest breathing room. */
export const baseInsets: Insets = { top: 60, right: 40, bottom: 48, left: 40 }

export function totalInsets(extra?: Partial<Insets>): Insets {
  return {
    top: baseInsets.top + (extra?.top ?? 0), right: baseInsets.right + (extra?.right ?? 0),
    bottom: baseInsets.bottom + (extra?.bottom ?? 0), left: baseInsets.left + (extra?.left ?? 0),
  }
}

/** Shrinks opposite insets proportionally so they never use more than `share` of the map (MapLibre rejects padding that leaves no room). */
export function clampInsets(insets: Insets, width: number, height: number, share = 0.7): Insets {
  const pair = (a: number, b: number, size: number): [number, number] => {
    const limit = Math.max(0, size * share)
    return a + b > limit && a + b > 0 ? [a * limit / (a + b), b * limit / (a + b)] : [a, b]
  }
  const [left, right] = pair(insets.left, insets.right, width)
  const [top, bottom] = pair(insets.top, insets.bottom, height)
  return { top, right, bottom, left }
}

/** Where the camera centre must go, relative to the map centre, so a point lands in the middle of the padded area. */
export const offsetOf = (insets: Insets): [number, number] => [(insets.left - insets.right) / 2, (insets.top - insets.bottom) / 2]

/** Smallest visible span in degrees, so a few pins in one block do not zoom to street level. */
export const minimumSpan = 0.006
/** Zoom used for a single pin. */
export const singlePinZoom = 14
/** Used before there is anything to show: the whole world. */
export const worldView = { center: [0, 20] as LngLat, zoom: 1 }

export type FitTarget = { bounds: [number, number, number, number] } | { center: LngLat; zoom: number }

/** What the camera should show for these pins (west, south, east, north), or null when there are none. */
export function fitTarget(points: readonly LngLat[]): FitTarget | null {
  if (!points.length) return null
  const lngs = points.map((point) => point[0])
  const lats = points.map((point) => point[1])
  let [west, east, south, north] = [Math.min(...lngs), Math.max(...lngs), Math.min(...lats), Math.max(...lats)]
  if (points.length === 1) return { center: [west, south], zoom: singlePinZoom }
  const grow = (low: number, high: number): [number, number] => {
    const missing = minimumSpan - (high - low)
    return missing > 0 ? [low - missing / 2, high + missing / 2] : [low, high]
  }
  ;[west, east] = grow(west, east)
  ;[south, north] = grow(south, north)
  return { bounds: [west, south, east, north] }
}

/** True for a coordinate pair a map can place. */
export const placeable = (lat: unknown, lng: unknown): boolean =>
  typeof lat === 'number' && typeof lng === 'number' && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180

// ---------------------------------------------------------------------------------------------------------------
// Segment overlay: one GeoJSON source and a handful of layers. Dash patterns are not data-driven in MapLibre, so
// lines are grouped by (dash, width) and each group gets its own layer; colour and opacity are read from the feature.

export const lineSource = 'wm-lines'
export const hitLayer = 'wm-hit'
export const arrowLayer = 'wm-arrows'
const hitWidth = 28

export type LineFeatureCollection = {
  type: 'FeatureCollection'
  features: { type: 'Feature'; geometry: { type: 'LineString'; coordinates: LngLat[] }; properties: { id: string; color: string; opacity: number; group: string; arrow: number; size: number } }[]
}

const groupOf = (line: Pick<SurfaceLine, 'dash' | 'width'>) => `${line.dash ?? 'solid'}@${line.width}`

export function lineFeatures(lines: readonly SurfaceLine[]): LineFeatureCollection {
  return {
    type: 'FeatureCollection',
    features: lines.map((line) => ({
      type: 'Feature', geometry: { type: 'LineString', coordinates: [line.from, line.to] },
      properties: { id: line.id, color: line.color, opacity: line.opacity, group: groupOf(line), arrow: line.arrow ? 1 : 0, size: line.width > 3 ? 26 : 20 },
    })),
  }
}

/** SVG-style px dash pattern ("7 6") as MapLibre expects it: multiples of the line width. */
export function dashArray(dash: string, width: number): number[] {
  return dash.split(/[\s,]+/).filter(Boolean).map((part) => Math.round(Number(part) / width * 1000) / 1000)
}

export type OverlayLayer = {
  id: string; type: 'line' | 'symbol'; source: string; filter?: unknown[]
  layout: Record<string, unknown>; paint: Record<string, unknown>
}

/** Layers for the lines, bottom to top: the invisible tap target (when `hit`), one layer per dash group, then the direction arrows. */
export function overlayLayers(lines: readonly SurfaceLine[], { hit }: { hit: boolean }): OverlayLayer[] {
  const layers: OverlayLayer[] = []
  if (hit && lines.length) {
    layers.push({
      id: hitLayer, type: 'line', source: lineSource, layout: { 'line-cap': 'round' },
      paint: { 'line-color': '#000000', 'line-width': hitWidth, 'line-opacity': 0.01 },
    })
  }
  const groups = new Map<string, { dash: string | null; width: number }>()
  for (const line of lines) groups.set(groupOf(line), { dash: line.dash, width: line.width })
  for (const [group, { dash, width }] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
    layers.push({
      id: `wm-line-${group.replace(/[^a-z0-9]+/gi, '_')}`, type: 'line', source: lineSource, filter: ['==', ['get', 'group'], group],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': ['get', 'color'], 'line-width': width, 'line-opacity': ['get', 'opacity'],
        ...(dash ? { 'line-dasharray': dashArray(dash, width) } : null),
      },
    })
  }
  if (lines.some((line) => line.arrow)) {
    layers.push({
      id: arrowLayer, type: 'symbol', source: lineSource, filter: ['==', ['get', 'arrow'], 1],
      // A bold ">" laid along the line's middle is a direction arrow that needs no image asset; keep-upright off so it points
      // forwards on lines that run west.
      layout: {
        'symbol-placement': 'line-center', 'text-field': '>', 'text-font': ['Noto Sans Bold'], 'text-size': ['get', 'size'],
        'text-keep-upright': false, 'text-rotation-alignment': 'map', 'text-pitch-alignment': 'map',
        'text-allow-overlap': true, 'text-ignore-placement': true,
      },
      paint: { 'text-color': ['get', 'color'], 'text-opacity': ['get', 'opacity'], 'text-halo-color': p.card, 'text-halo-width': 1.8 },
    })
  }
  return layers
}

// ---------------------------------------------------------------------------------------------------------------
// Pin clustering: pins that would overlap at the current zoom are drawn as one numbered bubble. Distances are measured in
// Web Mercator pixels (MapLibre's 512px world at zoom 0), so the grouping depends on the zoom only, not on panning.

/** Pins closer than this many px (centre to centre) at the current zoom are grouped. A pin is ~29px across. */
export const clusterRadius = 38
/** From this zoom on nothing is grouped, so tapping a bubble always ends with its pins shown (even ones at the same spot). */
export const maxClusterZoom = 17
/** Zoom is rounded down to this step before grouping, so a pinch does not regroup the pins on every frame. */
export const clusterZoomStep = 0.25

const worldPx = (zoom: number) => 512 * 2 ** zoom
const mercatorY = (lat: number) => {
  const phi = Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI / 180
  return (1 - Math.log(Math.tan(phi) + 1 / Math.cos(phi)) / Math.PI) / 2
}
/** [longitude, latitude] as px in a 512 * 2^zoom world. */
export const project = ([lng, lat]: LngLat, zoom: number): [number, number] => [(lng + 180) / 360 * worldPx(zoom), mercatorY(lat) * worldPx(zoom)]

export const quantizeZoom = (zoom: number) => Math.floor(zoom / clusterZoomStep) * clusterZoomStep

export type ClusterInput = { id: string; lat: number; lng: number }
export type PinGroup<T extends ClusterInput> = { members: T[]; lat: number; lng: number; bounds: [number, number, number, number] }

/**
 * Groups pins that would overlap at `zoom` (greedy, in the given order: earlier pins seed groups). Pins in `keep` are never
 * grouped (the selected pin, the ends of the selected segment, named pins). Every returned group has two or more members;
 * `singles` are the pins drawn as they are.
 */
export function clusterPins<T extends ClusterInput>(pins: readonly T[], zoom: number | null, keep: (pin: T) => boolean = () => false, radius = clusterRadius): { singles: T[]; groups: PinGroup<T>[] } {
  if (zoom == null || zoom >= maxClusterZoom || pins.length < 2) return { singles: [...pins], groups: [] }
  const seeds: { x: number; y: number; members: T[] }[] = []
  const singles: T[] = []
  for (const pin of pins) {
    if (keep(pin)) { singles.push(pin); continue }
    const [x, y] = project([pin.lng, pin.lat], zoom)
    let best: (typeof seeds)[number] | null = null
    let bestDistance = radius
    for (const seed of seeds) {
      const distance = Math.hypot(seed.x - x, seed.y - y)
      if (distance < bestDistance) { best = seed; bestDistance = distance }
    }
    if (best) best.members.push(pin)
    else seeds.push({ x, y, members: [pin] })
  }
  const groups: PinGroup<T>[] = []
  for (const { members } of seeds) {
    if (members.length === 1) { singles.push(members[0]); continue }
    const lngs = members.map((member) => member.lng)
    const lats = members.map((member) => member.lat)
    groups.push({
      members, lng: lngs.reduce((a, b) => a + b, 0) / lngs.length, lat: lats.reduce((a, b) => a + b, 0) / lats.length,
      bounds: [Math.min(...lngs), Math.min(...lats), Math.max(...lngs), Math.max(...lats)],
    })
  }
  return { singles, groups }
}

/** Zoom at which `bounds` (west, south, east, north) just fit inside the padded map, capped at `maxZoom`. */
export function zoomForBounds([west, south, east, north]: [number, number, number, number], width: number, height: number, padding: Insets, maxZoom = maxClusterZoom): number {
  const [x0, y1] = project([west, south], 0)
  const [x1, y0] = project([east, north], 0)
  const room = (size: number) => Math.max(1, size)
  const scaleX = x1 - x0 > 0 ? room(width - padding.left - padding.right) / (x1 - x0) : Infinity
  const scaleY = y1 - y0 > 0 ? room(height - padding.top - padding.bottom) / (y1 - y0) : Infinity
  return Math.min(maxZoom, Math.log2(Math.min(scaleX, scaleY)))
}

/**
 * Where to move the camera when a bubble is tapped: one step past the zoom at which its pins come apart (so the streets
 * around stay in view rather than jumping to street level), never so far that they no longer all fit, and always at least
 * one step in. Pins at one spot go straight to the zoom where nothing is grouped.
 */
export function expandCamera(points: readonly LngLat[], width: number, height: number, padding: Insets, currentZoom: number): { center: LngLat; zoom: number } {
  const lngs = points.map((point) => point[0])
  const lats = points.map((point) => point[1])
  const bounds: [number, number, number, number] = [Math.min(...lngs), Math.min(...lats), Math.max(...lngs), Math.max(...lats)]
  const members = points.map(([lng, lat], index) => ({ id: String(index), lng, lat }))
  let split = maxClusterZoom
  for (let zoom = quantizeZoom(currentZoom) + clusterZoomStep; zoom < maxClusterZoom; zoom += clusterZoomStep) {
    const { groups } = clusterPins(members, zoom)
    if (groups.length !== 1 || groups[0].members.length !== members.length) { split = zoom; break }
  }
  const fit = zoomForBounds(bounds, width, height, padding, Infinity) - 0.5
  const zoom = Math.min(maxClusterZoom, fit, Math.max(currentZoom + 1, split + 1))
  return { center: [(bounds[0] + bounds[2]) / 2, (bounds[1] + bounds[3]) / 2], zoom }
}
