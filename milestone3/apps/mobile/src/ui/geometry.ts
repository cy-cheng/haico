// Pure layout maths for the illustrative map canvas (no React Native imports, so it is unit tested).

export type GeoPoint = { lat: number; lng: number }
export type Point = { x: number; y: number }
export type Insets = { top: number; right: number; bottom: number; left: number }
export type Frame = { width: number; height: number; insets: Insets }

/** Smallest span in degrees, so a few pins in one block do not zoom to street level. */
const minimumSpan = 0.004
/** How far one axis may be stretched relative to the other to use a tall phone screen. */
const maxStretch = 2

/**
 * Places coordinates inside the frame's inner box (frame minus insets). North is up. Longitude is scaled by
 * cos(latitude), then each axis is fitted separately but never stretched more than `maxStretch` times the other.
 */
export function project(points: readonly GeoPoint[], frame: Frame): Point[] {
  if (!points.length) return []
  const { width, height, insets } = frame
  const innerW = Math.max(1, width - insets.left - insets.right)
  const innerH = Math.max(1, height - insets.top - insets.bottom)
  const meanLat = points.reduce((total, point) => total + point.lat, 0) / points.length
  const k = Math.cos(meanLat * Math.PI / 180)
  const us = points.map((point) => point.lng * k)
  const vs = points.map((point) => -point.lat)
  const [minU, maxU, minV, maxV] = [Math.min(...us), Math.max(...us), Math.min(...vs), Math.max(...vs)]
  const spanU = Math.max(maxU - minU, minimumSpan)
  const spanV = Math.max(maxV - minV, minimumSpan)
  let sx = innerW / spanU
  let sy = innerH / spanV
  if (sx > sy * maxStretch) sx = sy * maxStretch
  if (sy > sx * maxStretch) sy = sx * maxStretch
  const cx = insets.left + innerW / 2
  const cy = insets.top + innerH / 2
  const midU = (minU + maxU) / 2
  const midV = (minV + maxV) / 2
  return points.map((_, index) => ({ x: cx + (us[index] - midU) * sx, y: cy + (vs[index] - midV) * sy }))
}

/**
 * Pushes points apart until no two are closer than `minDistance` (or the iteration budget runs out), keeping
 * them inside the frame's inner box. Deterministic, so pins do not jump between renders.
 */
export function spread(points: readonly Point[], minDistance: number, frame: Frame, iterations = 60): Point[] {
  const out = points.map((point) => ({ ...point }))
  const { width, height, insets } = frame
  const clamp = (point: Point) => {
    point.x = Math.min(Math.max(point.x, insets.left), Math.max(insets.left, width - insets.right))
    point.y = Math.min(Math.max(point.y, insets.top), Math.max(insets.top, height - insets.bottom))
  }
  for (let pass = 0; pass < iterations; pass += 1) {
    let moved = false
    for (let i = 0; i < out.length; i += 1) {
      for (let j = i + 1; j < out.length; j += 1) {
        let dx = out[j].x - out[i].x
        let dy = out[j].y - out[i].y
        const distance = Math.hypot(dx, dy)
        if (distance >= minDistance - 0.01) continue
        if (distance < 0.01) {
          // Identical points: fan them out on a golden-angle spiral.
          const angle = (i * 7 + j * 13) * 2.399963
          dx = Math.cos(angle)
          dy = Math.sin(angle)
        } else {
          dx /= distance
          dy /= distance
        }
        const push = (minDistance - distance) / 2
        out[i].x -= dx * push
        out[i].y -= dy * push
        out[j].x += dx * push
        out[j].y += dy * push
        moved = true
      }
    }
    out.forEach(clamp)
    if (!moved) break
  }
  return out
}

export type CityLabel = { text: string; x: number; y: number }

/**
 * One label per city, placed just beyond its pins on the side away from the other cities (as in Map.dc.html,
 * where New Taipei sits above its pins and Taipei below). Only drawn when the pins span two or more cities.
 */
export function cityLabels(points: readonly (Point & { city?: string | null })[], frame: Frame, gap = 28): CityLabel[] {
  const groups = new Map<string, Point[]>()
  for (const point of points) {
    if (!point.city) continue
    groups.set(point.city, [...(groups.get(point.city) ?? []), point])
  }
  if (groups.size < 2) return []
  const all = [...groups.values()].flat()
  const centerY = all.reduce((total, point) => total + point.y, 0) / all.length
  return [...groups].map(([text, group]) => {
    const x = group.reduce((total, point) => total + point.x, 0) / group.length
    const y = group.reduce((total, point) => total + point.y, 0) / group.length
    const above = y < centerY
    const edge = above ? Math.min(...group.map((point) => point.y)) - gap : Math.max(...group.map((point) => point.y)) + gap
    return {
      text,
      x: Math.min(Math.max(x, 36), Math.max(36, frame.width - 36)),
      y: Math.min(Math.max(edge, 12), Math.max(12, frame.height - 12)),
    }
  })
}

/** Centre, length and angle (degrees) of the line a → b, for rotated hit areas. */
export function lineBox(a: Point, b: Point) {
  const dx = b.x - a.x
  const dy = b.y - a.y
  return { cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, length: Math.hypot(dx, dy), angle: Math.atan2(dy, dx) * 180 / Math.PI }
}

/** Point `offset` back from b along a → b (where the direction arrow sits). */
export function pointBefore(a: Point, b: Point, offset: number): Point {
  const length = Math.hypot(b.x - a.x, b.y - a.y)
  if (length < 0.01) return { ...b }
  const t = Math.max(0, (length - offset) / length)
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
}
