// The base map: OpenFreeMap "positron" (no key, OpenStreetMap data) restyled to the app's design tokens at runtime.
// Pure apart from `loadMapStyle`, which fetches the style JSON once per session. Without a network the map falls back to
// `offlineStyle`: a plain background, with the pins and lines still drawn on top.
import { p } from './tokens'

export const openFreeMapStyle = 'https://tiles.openfreemap.org/styles/positron'
const openFreeMapGlyphs = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf'

export type StyleLayer = { id: string; type: string; paint?: Record<string, unknown>; layout?: Record<string, unknown>; [key: string]: unknown }
export type StyleJson = { version: number; layers: StyleLayer[]; sources: Record<string, unknown>; glyphs?: string; sprite?: string; [key: string]: unknown }

/** Land colour: the old schematic backdrop's, so the map keeps the app's soft green-grey. It is also what shows when tiles are missing. */
export const landColor = p.mapbg
const halo = landColor
const casing = '#c9d6cc'
const water = p.mapwater
const waterText = '#4f7189'
const waterLine = '#b7cfe0'

/** Paint overrides by layer id. Anything not listed keeps the style's own paint (fonts and sizes are never touched). */
const paintById: Record<string, Record<string, unknown>> = {
  background: { 'background-color': landColor },
  park: { 'fill-color': p.mappark },
  landcover_wood: { 'fill-color': '#c4dec9' },
  landuse_residential: { 'fill-color': '#e0eae0' },
  water: { 'fill-color': water },
  waterway: { 'line-color': waterLine },
  building: { 'fill-color': '#dbe6dc', 'fill-outline-color': '#cddacf' },
  aeroway_area: { 'fill-color': p.maproad },
  'aeroway-area': { 'fill-color': p.maproad },
  'aeroway-taxiway': { 'line-color': p.maproad },
  'aeroway-runway-casing': { 'line-color': casing },
  'aeroway-runway': { 'line-color': p.maproad },
  road_area_pier: { 'fill-color': p.maproad },
  road_pier: { 'line-color': p.maproad },
  highway_path: { 'line-color': '#f1f6f0', 'line-opacity': 1 },
  highway_minor: { 'line-color': p.maproad, 'line-opacity': 1 },
  highway_major_casing: { 'line-color': casing },
  highway_major_inner: { 'line-color': '#ffffff' },
  highway_major_subtle: { 'line-color': '#d6e1d8' },
  highway_motorway_casing: { 'line-color': '#bccabf' },
  highway_motorway_inner: { 'line-color': '#ffffff' },
  highway_motorway_subtle: { 'line-color': '#d6e1d8' },
  highway_motorway_bridge_casing: { 'line-color': '#bccabf' },
  highway_motorway_bridge_inner: { 'line-color': '#ffffff' },
  tunnel_motorway_casing: { 'line-color': '#d3ded5' },
  tunnel_motorway_inner: { 'line-color': '#eef3ec' },
  railway_transit: { 'line-color': p.rail },
  railway_transit_dashline: { 'line-color': p.maproad },
  railway_service: { 'line-color': p.rail },
  railway_service_dashline: { 'line-color': p.maproad },
  railway: { 'line-color': p.rail },
  railway_dashline: { 'line-color': p.maproad },
  boundary_3: { 'line-color': p.line2 },
  boundary_2: { 'line-color': p.line2 },
  boundary_disputed: { 'line-color': p.line2 },
  waterway_line_label: { 'text-color': waterText, 'text-halo-color': halo },
  water_name_point_label: { 'text-color': waterText, 'text-halo-color': halo },
  water_name_line_label: { 'text-color': waterText, 'text-halo-color': halo },
  'highway-name-path': { 'text-color': p.muted, 'text-halo-color': halo },
  'highway-name-minor': { 'text-color': p.muted, 'text-halo-color': halo },
  'highway-name-major': { 'text-color': p.muted, 'text-halo-color': halo },
  airport: { 'text-color': p.muted, 'text-halo-color': halo },
  label_other: { 'text-color': p.muted, 'text-halo-color': halo },
  label_state: { 'text-color': p.muted, 'text-halo-color': halo },
  label_village: { 'text-color': p.soft, 'text-halo-color': halo },
  label_town: { 'text-color': p.ink, 'text-halo-color': halo },
  label_city: { 'text-color': p.ink, 'text-halo-color': halo },
  label_city_capital: { 'text-color': p.ink, 'text-halo-color': halo },
  label_country_3: { 'text-color': p.muted, 'text-halo-color': halo },
  label_country_2: { 'text-color': p.muted, 'text-halo-color': halo },
  label_country_1: { 'text-color': p.muted, 'text-halo-color': halo },
}

/** A copy of the style with the app's colours applied by layer id; unknown layers (a changed upstream style) are left as they are. */
export function tuneStyle(style: StyleJson): StyleJson {
  return {
    ...style,
    layers: style.layers.map((layer) => {
      const paint = paintById[layer.id]
      return paint ? { ...layer, paint: { ...layer.paint, ...paint } } : layer
    }),
  }
}

/** Plain land-coloured map without any tiles: what an offline device or a failed style request gets. */
export function offlineStyle(): StyleJson {
  return {
    version: 8, sources: {}, glyphs: openFreeMapGlyphs,
    layers: [{ id: 'background', type: 'background', paint: { 'background-color': landColor } }],
  }
}

const isStyle = (value: unknown): value is StyleJson =>
  !!value && typeof value === 'object' && Array.isArray((value as StyleJson).layers) && typeof (value as StyleJson).sources === 'object'

let tuned: StyleJson | null = null
let pending: Promise<StyleJson | null> | null = null

/** The restyled OpenFreeMap style if an earlier request already fetched it (so a new map can start with it at once). */
export const cachedMapStyle = (): StyleJson | null => tuned

/**
 * Fetches and restyles the base style once per session. Resolves to null when it cannot be loaded (offline, blocked, slow,
 * unexpected content), and a later call tries again.
 */
export function loadMapStyle(timeoutMs = 6000): Promise<StyleJson | null> {
  if (tuned) return Promise.resolve(tuned)
  pending ??= (async () => {
    const controller = typeof AbortController === 'undefined' ? null : new AbortController()
    const timer = setTimeout(() => controller?.abort(), timeoutMs)
    try {
      const response = await fetch(openFreeMapStyle, { signal: controller?.signal })
      if (!response.ok) return null
      const json: unknown = await response.json()
      if (!isStyle(json)) return null
      tuned = tuneStyle(json)
      return tuned
    } catch {
      return null
    } finally {
      clearTimeout(timer)
      pending = null
    }
  })()
  return pending
}
