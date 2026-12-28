export type LatLng = {
  lat: number
  lng: number
}

export type NavPhase = 'IDLE' | 'DRIVING' | 'OFF_ROUTE' | 'RECALCULATING' | 'ARRIVED'

export type ProviderId = 'valhalla' | 'osrm' | 'mock'

export type Maneuver = {
  id: string
  instruction: string
  lat: number
  lng: number
  along: number
}

export type RoutePlan = {
  provider: ProviderId
  coords: LatLng[]
  cumulative: number[]
  distance: number
  duration: number
  maneuvers: Maneuver[]
}

export type GpsFix = {
  lat: number
  lng: number
  heading: number | null
  speed: number | null
  accuracy: number
  timestamp: number
}

export type Destination = {
  name: string
  lat: number
  lng: number
}
