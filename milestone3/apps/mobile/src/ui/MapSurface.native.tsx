import { useEffect, useMemo, useRef, useState } from 'react'
import { View } from 'react-native'
import { Camera, GeoJSONSource, Layer, Map as MapLibreMap, Marker, type CameraRef, type LayerProps, type LngLatBounds } from '@maplibre/maplibre-react-native'
import { expandCamera, fitTarget, lineFeatures, lineSource, overlayLayers, worldView, type FitTarget } from './mapGeo'
import { cachedMapStyle, landColor, loadMapStyle, offlineStyle, type StyleJson } from './mapStyle'
import type { LngLat, MapSurfaceProps } from './mapTypes'
import { labelLift, PinDot, PinLabel } from './MapPinView'

// iOS / Android implementation of the map: @maplibre/maplibre-react-native (new architecture), pins as Markers (React views),
// segments as a GeoJSON source with line layers. See MapSurface.web.tsx for the web twin.

const animateMs = 450
/** A tap on a pin can also reach the map underneath; taps on the map within this window after a pin tap are ignored. */
const pinTapWindowMs = 400

const attributionAt = ({ corner, x, y }: MapSurfaceProps['attribution']) => {
  const [dx, dy] = [8 + x, 8 + y]
  switch (corner) {
    case 'top-left': return { top: dy, left: dx }
    case 'top-right': return { top: dy, right: dx }
    case 'bottom-left': return { bottom: dy, left: dx }
    case 'bottom-right': return { bottom: dy, right: dx }
  }
}

const cameraFor = (target: FitTarget | null, padding: MapSurfaceProps['padding']) => {
  if (!target) return { center: worldView.center, zoom: worldView.zoom, padding }
  return 'bounds' in target ? { bounds: target.bounds as LngLatBounds, padding } : { center: target.center, zoom: target.zoom, padding }
}

export function MapSurface({ pins, lines, selectedId, onPin, onLine, onBackground, padding, attribution, fitKey, reducedMotion, size, onZoom }: MapSurfaceProps) {
  // The style is fetched (and restyled) once per session. Until it settles, or if it cannot be had, the plain background shows.
  const [style, setStyle] = useState<StyleJson | null>(cachedMapStyle)
  useEffect(() => {
    if (style) return
    let alive = true
    void loadMapStyle().then((loaded) => { if (alive) setStyle(loaded ?? offlineStyle()) })
    return () => { alive = false }
  }, [style])

  const camera = useRef<CameraRef>(null)
  const last = useRef({ fitKey, selectedId })
  const pinTap = useRef(0)
  const zoom = useRef<number | null>(null)
  const onRegion = ({ nativeEvent }: { nativeEvent: { zoom: number } }) => { zoom.current = nativeEvent.zoom; onZoom?.(nativeEvent.zoom) }

  // A tapped bubble frames its pins (zooming in at least one step) so they come apart; a tapped pin goes to the caller.
  const press = (pin: MapSurfaceProps['pins'][number]) => {
    pinTap.current = Date.now()
    if (!pin.cluster) return onPin?.(pin.id)
    const { center, zoom: next } = expandCamera(pin.cluster.points, size.width, size.height, padding, zoom.current ?? 0)
    try {
      camera.current?.easeTo({ center, zoom: next, padding, duration: reducedMotion ? 0 : animateMs, easing: 'ease' })
    } catch {
      // Camera not mounted yet.
    }
  }
  const latest = useRef({ pins, padding })
  latest.current = { pins, padding }

  const target = useMemo(() => fitTarget(pins.map((pin): LngLat => [pin.lng, pin.lat])), [fitKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const initial = useMemo(() => cameraFor(target, padding), [target]) // eslint-disable-line react-hooks/exhaustive-deps

  // Camera: fit the pins when the set changes; ease to the selected pin when selection changes.
  useEffect(() => {
    const before = last.current
    last.current = { fitKey, selectedId }
    const duration = reducedMotion ? 0 : animateMs
    try {
      if (before.fitKey !== fitKey) {
        if (!target) return
        if ('bounds' in target) camera.current?.fitBounds(target.bounds, { padding, duration, easing: 'ease' })
        else camera.current?.easeTo({ center: target.center, zoom: target.zoom, padding, duration, easing: 'ease' })
      } else if (selectedId && before.selectedId !== selectedId) {
        const pin = latest.current.pins.find((entry) => entry.id === selectedId)
        if (pin) camera.current?.easeTo({ center: [pin.lng, pin.lat], padding, duration, easing: 'ease' })
      }
    } catch {
      // The native camera is not mounted yet (the map is still laying out); it starts from `initial` anyway.
    }
  }, [fitKey, selectedId, reducedMotion]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!style) return <View style={{ position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, backgroundColor: landColor }} />

  const layers = overlayLayers(lines, { hit: !!onLine })
  return <MapLibreMap style={{ position: 'absolute', left: 0, top: 0, right: 0, bottom: 0 }} mapStyle={style as never}
    touchRotate={false} touchPitch={false} compass={false} logo={false} scaleBar={false} attribution attributionPosition={attributionAt(attribution)}
    onRegionIsChanging={onRegion} onRegionDidChange={onRegion}
    onPress={() => { if (Date.now() - pinTap.current > pinTapWindowMs) onBackground?.() }}>
    <Camera ref={camera} initialViewState={initial} />
    {lines.length > 0 && <GeoJSONSource id={lineSource} data={lineFeatures(lines) as never}
      onPress={onLine ? (event) => {
        const id = event.nativeEvent.features.find((feature) => feature.properties?.id != null)?.properties?.id
        if (id == null) return
        event.stopPropagation()
        onLine(String(id))
      } : undefined}>
      {layers.map((layer) => <Layer key={layer.id} {...(layer as unknown as LayerProps)} />)}
    </GeoJSONSource>}
    {pins.map((pin) => <Marker key={pin.id} id={pin.id} lngLat={[pin.lng, pin.lat]} anchor="center"
      onPress={onPin || pin.cluster ? () => press(pin) : undefined}>
      <PinDot pin={pin} />
    </Marker>)}
    {pins.filter((pin) => pin.named).map((pin) => <Marker key={`${pin.id}-label`} id={`${pin.id}-label`} lngLat={[pin.lng, pin.lat]} anchor="bottom" offset={[0, -labelLift(pin)]}>
      <PinLabel text={pin.label} />
    </Marker>)}
  </MapLibreMap>
}
