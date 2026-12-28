import { cumulativeDistances, nearestOnRoute } from '../geo'
import type { LatLng, Maneuver, ProviderId, RoutePlan } from '../types'

export function buildRoutePlan(
  provider: ProviderId,
  coords: LatLng[],
  distance: number,
  duration: number,
  rawManeuvers: Array<{ instruction: string; lat: number; lng: number }>,
): RoutePlan {
  if (coords.length < 2) {
    throw new Error('المسار لا يحتوي على نقاط كافية.')
  }

  const cumulative = cumulativeDistances(coords)
  const maneuvers: Maneuver[] = rawManeuvers.map((step, index) => {
    const proj = nearestOnRoute({ lat: step.lat, lng: step.lng }, coords, cumulative)
    return {
      id: `${provider}-${index}-${step.instruction}`,
      instruction: step.instruction,
      lat: step.lat,
      lng: step.lng,
      along: proj.along,
    }
  })

  return {
    provider,
    coords,
    cumulative,
    distance: distance || cumulative[cumulative.length - 1],
    duration,
    maneuvers,
  }
}
