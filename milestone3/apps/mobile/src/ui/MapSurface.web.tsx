import { useEffect, useLayoutEffect, useRef, useState, type ReactElement } from 'react'
import { createPortal } from 'react-dom'
import { Text, View } from 'react-native'
import { AttributionControl, Map as MapLibreMap, Marker, type GeoJSONSource, type LngLatBoundsLike } from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import { arrowLayer, expandCamera, fitTarget, hitLayer, lineFeatures, lineSource, offsetOf, overlayLayers, worldView, type FitTarget } from './mapGeo'
import { cachedMapStyle, loadMapStyle, offlineStyle } from './mapStyle'
import type { LngLat, MapSurfaceProps } from './mapTypes'
import { labelLift, PinDot, PinLabel, pinHit } from './MapPinView'
import { font } from './fonts'
import { p } from './tokens'

// Web implementation of the map: maplibre-gl in a div, pins as DOM markers (React portals, so they are the same components as
// on native), segments as GeoJSON line layers. See MapSurface.native.tsx for the iOS / Android twin.

type Host = { root: HTMLDivElement; dot: HTMLDivElement; label: HTMLDivElement }
const labelMargin = 8
const animateMs = 450
const attributionOpenMs = 5000

export function MapSurface(props: MapSurfaceProps) {
  const { pins, lines, selectedId, onPin, attribution, fitKey, reducedMotion } = props
  const container = useRef<HTMLDivElement>(null)
  const map = useRef<MapLibreMap | null>(null)
  const styleReady = useRef(false)
  const markers = useRef(new Map<string, { marker: Marker; host: Host }>())
  const last = useRef<{ fitKey: string; selectedId: string | null | undefined } | null>(null)
  const latest = useRef(props)
  latest.current = props
  const [hosts, setHosts] = useState<ReadonlyMap<string, Host>>(new Map())
  const [failed, setFailed] = useState(false)

  // One map for the lifetime of the component.
  useEffect(() => {
    const element = container.current
    if (!element) return
    let instance: MapLibreMap
    try {
      instance = new MapLibreMap({
        container: element, style: (cachedMapStyle() ?? offlineStyle()) as never, center: worldView.center, zoom: worldView.zoom,
        attributionControl: false, dragRotate: false, pitchWithRotate: false, touchPitch: false, maxPitch: 0,
        renderWorldCopies: false, fadeDuration: 150,
      })
    } catch {
      // No WebGL: leave the plain background (the parent paints it) and say so.
      setFailed(true)
      return
    }
    instance.touchZoomRotate.disableRotation()
    map.current = instance
    last.current = null
    styleReady.current = false
    let alive = true
    instance.on('style.load', () => { styleReady.current = true; syncOverlay() })
    // Missing tiles, glyphs or sprites (offline, blocked): the plain background stays and the pins and lines are unaffected.
    instance.on('error', () => undefined)
    instance.on('move', clampLabels)
    instance.on('zoom', () => latest.current.onZoom?.(instance.getZoom()))
    instance.on('click', (event) => {
      const target = event.originalEvent.target
      if (target instanceof Element && target.closest('.wm-pin')) return
      const current = latest.current
      if (current.onLine && instance.getLayer(hitLayer)) {
        const { x, y } = event.point
        const hit = instance.queryRenderedFeatures([[x - 8, y - 8], [x + 8, y + 8]], { layers: [hitLayer] })[0]
        if (hit) return current.onLine(String(hit.properties?.id))
      }
      current.onBackground?.()
    })
    if (!cachedMapStyle()) {
      void loadMapStyle().then((style) => {
        if (!alive || !style) return
        styleReady.current = false
        instance.setStyle(style as never, { diff: false })
      })
    }
    syncMarkers()
    return () => {
      alive = false
      markers.current.forEach(({ marker }) => marker.remove())
      markers.current.clear()
      map.current = null
      instance.remove()
      setHosts(new Map())
    }
  }, [])

  // The compact attribution control (ⓘ), in the corner the screen leaves free.
  useEffect(() => {
    const instance = map.current
    if (!instance) return
    const control = new AttributionControl({ compact: true })
    instance.addControl(control, attribution.corner)
    const slot = instance.getContainer().querySelector<HTMLElement>(`.maplibregl-ctrl-${attribution.corner}`)
    if (slot) {
      if (attribution.corner.endsWith('left')) slot.style.left = `${attribution.x}px`
      else slot.style.right = `${attribution.x}px`
      if (attribution.corner.startsWith('top')) slot.style.top = `${attribution.y}px`
      else slot.style.bottom = `${attribution.y}px`
    }
    // The control starts open so the credit is read once; fold it into the ⓘ button after a few seconds (it also folds on the first drag).
    const fold = setTimeout(() => instance.getContainer().querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show'), attributionOpenMs)
    return () => { clearTimeout(fold); if (map.current === instance) instance.removeControl(control) }
  }, [attribution.corner, attribution.x, attribution.y])

  // Pins: one DOM marker each, created and removed as the set changes.
  const pinsSignature = pins.map((pin) => `${pin.id}:${pin.lng},${pin.lat}:${pin.rank}:${pin.diameter}`).join('|')
  useEffect(syncMarkers, [pinsSignature])
  function syncMarkers() {
    const instance = map.current
    if (!instance) return
    const live = markers.current
    const ids = new Set(latest.current.pins.map((pin) => pin.id))
    let changed = false
    for (const [id, entry] of live) {
      if (!ids.has(id)) { entry.marker.remove(); live.delete(id); changed = true }
    }
    for (const pin of latest.current.pins) {
      let entry = live.get(pin.id)
      if (!entry) {
        const host = makeHost()
        entry = { marker: new Marker({ element: host.root, anchor: 'center' }).setLngLat([pin.lng, pin.lat]).addTo(instance), host }
        live.set(pin.id, entry)
        changed = true
      } else {
        entry.marker.setLngLat([pin.lng, pin.lat])
      }
      entry.host.root.style.zIndex = String(2 + pin.rank)
      entry.host.label.style.bottom = `${pinHit / 2 + labelLift(pin)}px`
    }
    if (changed) setHosts(new Map([...live].map(([id, entry]) => [id, entry.host])))
  }

  // Segments: GeoJSON source + layers, re-created whenever a style (re)loads.
  const linesSignature = JSON.stringify(lines) + (props.onLine ? 'tap' : '')
  useEffect(() => syncOverlay(), [linesSignature])
  function syncOverlay() {
    const instance = map.current
    if (!instance || !styleReady.current) return
    const { lines: current, onLine } = latest.current
    const data = lineFeatures(current)
    const source = instance.getSource(lineSource) as GeoJSONSource | undefined
    if (source) source.setData(data as never)
    else instance.addSource(lineSource, { type: 'geojson', data: data as never })
    const layers = overlayLayers(current, { hit: !!onLine })
    const wanted = new Set(layers.map((layer) => layer.id))
    for (const layer of instance.getStyle().layers) {
      if (layer.id.startsWith('wm-') && !wanted.has(layer.id)) instance.removeLayer(layer.id)
    }
    for (const layer of layers) {
      if (!instance.getLayer(layer.id)) instance.addLayer(layer as never, layer.id === arrowLayer ? undefined : instance.getLayer(arrowLayer) ? arrowLayer : undefined)
    }
  }

  // Camera: fit the pins when the set changes (and on first show); ease to the selected pin when selection changes.
  useEffect(() => {
    const instance = map.current
    if (!instance) return
    const before = last.current
    last.current = { fitKey, selectedId }
    const duration = !before || reducedMotion ? 0 : animateMs
    const { padding } = latest.current
    if (!before || before.fitKey !== fitKey) {
      const target = fitTarget(latest.current.pins.map((pin): LngLat => [pin.lng, pin.lat]))
      if (target) fit(instance, target, padding, duration)
      latest.current.onZoom?.(instance.getZoom())
    } else if (selectedId && before.selectedId !== selectedId) {
      const pin = latest.current.pins.find((entry) => entry.id === selectedId)
      if (pin) instance.easeTo({ center: [pin.lng, pin.lat], offset: offsetOf(padding), duration, essential: true })
    }
  }, [fitKey, selectedId, reducedMotion])

  // A tapped bubble frames its pins (zooming in at least one step) so they come apart; a tapped pin goes to the caller.
  function press(id: string) {
    const instance = map.current
    const pin = latest.current.pins.find((entry) => entry.id === id)
    if (!pin?.cluster) return latest.current.onPin?.(id)
    if (!instance) return
    const { padding, reducedMotion: still } = latest.current
    const { clientWidth, clientHeight } = instance.getContainer()
    const { center, zoom } = expandCamera(pin.cluster.points, clientWidth, clientHeight, padding, instance.getZoom())
    instance.easeTo({ center, zoom, offset: offsetOf(padding), duration: still ? 0 : animateMs, essential: true })
  }

  // Keep name bubbles inside the map once React has put them in (and as the map moves, see the 'move' listener).
  useLayoutEffect(clampLabels)

  function clampLabels() {
    const instance = map.current
    if (!instance) return
    const bounds = instance.getContainer().getBoundingClientRect()
    markers.current.forEach(({ host }) => {
      const label = host.label
      if (!label.firstChild) return
      label.style.transform = 'translateX(-50%)'
      const box = label.getBoundingClientRect()
      const shift = Math.max(bounds.left + labelMargin - box.left, Math.min(0, bounds.right - labelMargin - box.right))
      if (shift) label.style.transform = `translateX(-50%) translateX(${shift}px)`
    })
  }

  const byId = new Map(pins.map((pin) => [pin.id, pin]))
  const portals: ReactElement[] = []
  hosts.forEach((host, id) => {
    const pin = byId.get(id)
    if (!pin) return
    portals.push(createPortal(<PinDot pin={pin} onPress={onPin || pin.cluster ? () => press(id) : undefined} />, host.dot, `${id}-dot`))
    if (pin.named) portals.push(createPortal(<PinLabel text={pin.label} />, host.label, `${id}-label`))
  })

  return <View style={{ position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, zIndex: 0 }}>
    <div ref={container} style={{ position: 'absolute', left: 0, top: 0, right: 0, bottom: 0 }} />
    {portals}
    {failed && <View style={{ position: 'absolute', left: 16, right: 16, bottom: 12, alignItems: 'center', pointerEvents: 'none' }}>
      <Text style={[font('body', 400), { fontSize: 12.5, color: p.muted }]}>The map could not start on this device.</Text>
    </View>}
  </View>
}

function makeHost(): Host {
  const root = document.createElement('div')
  root.className = 'wm-pin'
  root.style.cssText = `width:${pinHit}px;height:${pinHit}px;cursor:pointer`
  const dot = document.createElement('div')
  dot.style.cssText = `position:relative;width:${pinHit}px;height:${pinHit}px`
  const label = document.createElement('div')
  label.style.cssText = 'position:absolute;left:50%;transform:translateX(-50%);pointer-events:none;white-space:nowrap'
  root.append(dot, label)
  return { root, dot, label }
}

function fit(instance: MapLibreMap, target: FitTarget, padding: MapSurfaceProps['padding'], duration: number) {
  const { clientWidth, clientHeight } = instance.getContainer()
  if (clientWidth < 2 || clientHeight < 2) return
  if ('bounds' in target) {
    const [west, south, east, north] = target.bounds
    instance.fitBounds([[west, south], [east, north]] as LngLatBoundsLike, { padding, duration, maxZoom: 16, essential: true })
  } else {
    instance.easeTo({ center: target.center, zoom: target.zoom, offset: offsetOf(padding), duration, essential: true })
  }
}
