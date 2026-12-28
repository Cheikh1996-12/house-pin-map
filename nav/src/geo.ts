import type { LatLng } from './types'

const EARTH_M = 6371000

export function toRad(deg: number): number {
  return (deg * Math.PI) / 180
}

export function toDeg(rad: number): number {
  return (rad * 180) / Math.PI
}

export function distanceMeters(a: LatLng, b: LatLng): number {
  const dLat = toRad(b.lat - a.lat)
  const dLng = toRad(b.lng - a.lng)
  const lat1 = toRad(a.lat)
  const lat2 = toRad(b.lat)
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2
  return 2 * EARTH_M * Math.asin(Math.min(1, Math.sqrt(h)))
}

export function bearingDegrees(a: LatLng, b: LatLng): number {
  const lat1 = toRad(a.lat)
  const lat2 = toRad(b.lat)
  const dLng = toRad(b.lng - a.lng)
  const y = Math.sin(dLng) * Math.cos(lat2)
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng)
  return (toDeg(Math.atan2(y, x)) + 360) % 360
}

export function destinationPoint(origin: LatLng, bearing: number, meters: number): LatLng {
  const ang = meters / EARTH_M
  const brng = toRad(bearing)
  const lat1 = toRad(origin.lat)
  const lng1 = toRad(origin.lng)
  const lat2 = Math.asin(
    Math.sin(lat1) * Math.cos(ang) + Math.cos(lat1) * Math.sin(ang) * Math.cos(brng),
  )
  const lng2 =
    lng1 +
    Math.atan2(
      Math.sin(brng) * Math.sin(ang) * Math.cos(lat1),
      Math.cos(ang) - Math.sin(lat1) * Math.sin(lat2),
    )
  return { lat: toDeg(lat2), lng: toDeg(lng2) }
}

export function cumulativeDistances(coords: LatLng[]): number[] {
  const cum = [0]
  for (let i = 1; i < coords.length; i += 1) {
    cum.push(cum[i - 1] + distanceMeters(coords[i - 1], coords[i]))
  }
  return cum
}

export type RouteProjection = {
  point: LatLng
  along: number
  distance: number
  heading: number
  index: number
}

export function nearestOnRoute(fix: LatLng, coords: LatLng[], cumulative: number[]): RouteProjection {
  let best: RouteProjection = {
    point: coords[0],
    along: 0,
    distance: distanceMeters(fix, coords[0]),
    heading: coords.length > 1 ? bearingDegrees(coords[0], coords[1]) : 0,
    index: 0,
  }

  for (let i = 0; i < coords.length - 1; i += 1) {
    const a = coords[i]
    const b = coords[i + 1]
    const projected = projectOnSegment(fix, a, b)
    const dist = distanceMeters(fix, projected.point)
    if (dist < best.distance) {
      const segLen = cumulative[i + 1] - cumulative[i]
      best = {
        point: projected.point,
        along: cumulative[i] + projected.t * segLen,
        distance: dist,
        heading: bearingDegrees(a, b),
        index: i,
      }
    }
  }

  return best
}

function projectOnSegment(p: LatLng, a: LatLng, b: LatLng): { point: LatLng; t: number } {
  const ax = a.lng
  const ay = a.lat
  const bx = b.lng
  const by = b.lat
  const dx = bx - ax
  const dy = by - ay
  const len2 = dx * dx + dy * dy
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.lng - ax) * dx + (p.lat - ay) * dy) / len2))
  return { point: { lat: ay + dy * t, lng: ax + dx * t }, t }
}

export function pointAlongRoute(coords: LatLng[], cumulative: number[], along: number): { point: LatLng; heading: number } {
  const total = cumulative[cumulative.length - 1] ?? 0
  const target = Math.max(0, Math.min(total, along))
  for (let i = 0; i < coords.length - 1; i += 1) {
    if (cumulative[i + 1] >= target) {
      const span = cumulative[i + 1] - cumulative[i] || 1
      const t = (target - cumulative[i]) / span
      return {
        point: {
          lat: coords[i].lat + (coords[i + 1].lat - coords[i].lat) * t,
          lng: coords[i].lng + (coords[i + 1].lng - coords[i].lng) * t,
        },
        heading: bearingDegrees(coords[i], coords[i + 1]),
      }
    }
  }
  const last = coords[coords.length - 1]
  const prev = coords[Math.max(0, coords.length - 2)]
  return { point: last, heading: bearingDegrees(prev, last) }
}

export function formatDistance(meters: number): string {
  if (meters < 1000) return `${Math.round(meters)} م`
  return `${(meters / 1000).toFixed(meters < 10000 ? 1 : 0)} كم`
}

export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds))
  const mins = Math.round(total / 60)
  if (mins < 60) return `${mins} د`
  const hours = Math.floor(mins / 60)
  const rest = mins % 60
  return `${hours} س ${rest} د`
}

export function formatEta(secondsFromNow: number): string {
  const eta = new Date(Date.now() + Math.max(0, secondsFromNow) * 1000)
  return eta.toLocaleTimeString('ar', { hour: '2-digit', minute: '2-digit' })
}
