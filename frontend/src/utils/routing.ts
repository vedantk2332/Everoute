import type { GeoPoint } from '../types';

export interface RoadRouteResult {
  coords: [number, number][]; // [lat, lng][]
  source: 'osrm' | 'fallback';
  distanceKm?: number;
}

const CACHE_PREFIX = 'everoute_osrm_v1:';
const memoryCache = new Map<string, RoadRouteResult>();
const inflight = new Map<string, Promise<RoadRouteResult>>();

// Short negative-cache backoff so offline environments don't spam failed requests
let osrmCooldownUntil = 0;

function routeKey(waypoints: GeoPoint[]): string {
  return waypoints.map((p) => `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`).join(';');
}

function readSessionCache(key: string): RoadRouteResult | null {
  try {
    const raw = window.sessionStorage.getItem(CACHE_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as RoadRouteResult;
    if (Array.isArray(parsed.coords) && parsed.coords.length >= 2 && parsed.source === 'osrm') {
      return parsed;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function writeSessionCache(key: string, val: RoadRouteResult): void {
  if (val.source !== 'osrm') return;
  try {
    window.sessionStorage.setItem(CACHE_PREFIX + key, JSON.stringify(val));
  } catch {
    // ignore quota errors
  }
}

export function fallbackPolyline(waypoints: GeoPoint[]): RoadRouteResult {
  return {
    coords: waypoints.map((p) => [p.lat, p.lng] as [number, number]),
    source: 'fallback',
  };
}

export function getCachedRoadRoute(waypoints: GeoPoint[]): RoadRouteResult | null {
  if (waypoints.length < 2) return null;
  const key = routeKey(waypoints);
  const mem = memoryCache.get(key);
  if (mem) return mem;
  const stored = readSessionCache(key);
  if (stored) {
    memoryCache.set(key, stored);
    return stored;
  }
  return null;
}

/**
 * Fetches road-following driving geometry from public OSRM (OpenStreetMap).
 * Gracefully falls back to straight waypoint segments if unreachable/rate-limited.
 */
export async function fetchRoadRoute(waypoints: GeoPoint[]): Promise<RoadRouteResult> {
  if (waypoints.length < 2) {
    return fallbackPolyline(waypoints);
  }

  const key = routeKey(waypoints);
  const cached = getCachedRoadRoute(waypoints);
  if (cached) return cached;

  if (Date.now() < osrmCooldownUntil) {
    return fallbackPolyline(waypoints);
  }

  const pending = inflight.get(key);
  if (pending) return pending;

  const coordsParam = waypoints.map((p) => `${p.lng},${p.lat}`).join(';');
  const url = `https://router.project-osrm.org/route/v1/driving/${coordsParam}?overview=full&geometries=geojson`;

  const req = (async (): Promise<RoadRouteResult> => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 4500);
    try {
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok) throw new Error(`OSRM HTTP ${res.status}`);
      const json = await res.json();
      const route = json?.routes?.[0];
      const rawCoords: [number, number][] | undefined = route?.geometry?.coordinates;
      if (!rawCoords || rawCoords.length < 2) {
        throw new Error('OSRM returned empty geometry');
      }
      const latLngs: [number, number][] = rawCoords.map(([lng, lat]) => [lat, lng]);
      const result: RoadRouteResult = {
        coords: latLngs,
        source: 'osrm',
        distanceKm: typeof route.distance === 'number' ? Math.round((route.distance / 1000) * 100) / 100 : undefined,
      };
      memoryCache.set(key, result);
      writeSessionCache(key, result);
      return result;
    } catch {
      // Cool down briefly before retrying OSRM if offline or blocked
      osrmCooldownUntil = Date.now() + 20_000;
      return fallbackPolyline(waypoints);
    } finally {
      window.clearTimeout(timeout);
      inflight.delete(key);
    }
  })();

  inflight.set(key, req);
  return req;
}

function haversineKm(a: [number, number], b: [number, number]): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b[0] - a[0]);
  const dLng = toRad(b[1] - a[1]);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
}

/**
 * Splits a road-following polyline cleanly at progressPct (0..100), returning:
 * - traveled: completed polyline segment ending at the interpolated EV position
 * - remaining: upcoming polyline segment starting at the interpolated EV position
 * - point: exact [lat, lng] position so the EV marker NEVER drifts off the road
 */
export function splitPolylineAtProgress(
  coords: [number, number][],
  progressPct: number
): {
  traveled: [number, number][];
  remaining: [number, number][];
  point: [number, number];
} {
  if (coords.length === 0) {
    return { traveled: [], remaining: [], point: [21.1458, 79.0882] };
  }
  if (coords.length === 1) {
    return { traveled: coords, remaining: coords, point: coords[0] };
  }

  const pct = Math.max(0, Math.min(100, progressPct));
  if (pct <= 0) {
    return { traveled: [coords[0]], remaining: coords, point: coords[0] };
  }
  if (pct >= 100) {
    return { traveled: coords, remaining: [coords[coords.length - 1]], point: coords[coords.length - 1] };
  }

  const segLens: number[] = [];
  let total = 0;
  for (let i = 0; i < coords.length - 1; i++) {
    const len = haversineKm(coords[i], coords[i + 1]);
    segLens.push(len);
    total += len;
  }

  const target = (pct / 100) * (total || 1);
  let acc = 0;

  for (let i = 0; i < segLens.length; i++) {
    const slen = segLens[i];
    if (acc + slen >= target || i === segLens.length - 1) {
      const local = Math.max(0, Math.min(1, (target - acc) / Math.max(slen, 1e-9)));
      const p1 = coords[i];
      const p2 = coords[i + 1];
      const pt: [number, number] = [
        p1[0] + (p2[0] - p1[0]) * local,
        p1[1] + (p2[1] - p1[1]) * local,
      ];
      return {
        traveled: [...coords.slice(0, i + 1), pt],
        remaining: [pt, ...coords.slice(i + 1)],
        point: pt,
      };
    }
    acc += slen;
  }

  return { traveled: coords, remaining: [coords[coords.length - 1]], point: coords[coords.length - 1] };
}

export function routeKeyForWaypoints(waypoints: GeoPoint[]): string {
  return routeKey(waypoints);
}
