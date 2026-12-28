import type { Destination, LatLng, ProviderId, RoutePlan } from '../types'

export type RouteRequest = {
  origin: LatLng
  destination: Destination
  signal?: AbortSignal
}

export interface RoutingProvider {
  id: ProviderId
  label: string
  route(request: RouteRequest): Promise<RoutePlan>
}
