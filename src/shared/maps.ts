// Maps/places: distance, ranking, and route totals from caller-supplied
// data. Pure logic, no network and no map tiles. Unknown values (rating,
// open state, travel time) stay unknown — never invented or zero-filled.

export interface LatLng {
  lat: number;
  lng: number;
}

export interface Place {
  id: string;
  name: string;
  at: LatLng;
  rating: number | null;
  openNow: boolean | null;
}

function checkPoint(p: LatLng): void {
  if (!Number.isFinite(p.lat) || p.lat < -90 || p.lat > 90) throw new Error('invalid latitude');
  if (!Number.isFinite(p.lng) || p.lng < -180 || p.lng > 180) throw new Error('invalid longitude');
}

export function distanceMeters(a: LatLng, b: LatLng): number {
  checkPoint(a);
  checkPoint(b);
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export interface RankedPlace extends Place {
  distanceMeters: number;
}

/**
 * Nearest first. Closed places drop out only when open state is known;
 * unknown open state is kept and stays null. Rating breaks near-ties
 * (within 100 m) only when both ratings are known.
 */
export function rankPlaces(places: Place[], from: LatLng, limit = 10): RankedPlace[] {
  if (!(limit > 0)) throw new Error('limit must be positive');
  return places
    .filter((p) => p.openNow !== false)
    .map((p) => ({ ...p, distanceMeters: distanceMeters(from, p.at) }))
    .sort((a, b) => {
      if (Math.abs(a.distanceMeters - b.distanceMeters) <= 100 && a.rating !== null && b.rating !== null) {
        return b.rating - a.rating;
      }
      return a.distanceMeters - b.distanceMeters;
    })
    .slice(0, limit);
}

export interface RouteLeg {
  toId: string;
  distanceMeters: number;
  durationSeconds: number | null;
}

export function routeTotals(legs: RouteLeg[]): {
  distanceMeters: number;
  durationSeconds: number | null;
  unknownDurationLegs: number;
} {
  let distance = 0;
  let duration = 0;
  let unknown = 0;
  for (const leg of legs) {
    if (!(leg.distanceMeters >= 0)) throw new Error('leg distance must be non-negative');
    distance += leg.distanceMeters;
    if (leg.durationSeconds === null) unknown += 1;
    else duration += leg.durationSeconds;
  }
  // Any unknown leg makes the total duration unknown, not partial-as-total.
  return { distanceMeters: distance, durationSeconds: unknown > 0 ? null : duration, unknownDurationLegs: unknown };
}

export function formatDistance(meters: number): string {
  if (!(meters >= 0)) throw new Error('distance must be non-negative');
  return meters < 1000 ? `${Math.round(meters)} m` : `${(meters / 1000).toFixed(1)} km`;
}
