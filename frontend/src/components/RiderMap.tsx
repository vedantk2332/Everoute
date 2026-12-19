import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import type { GeoPoint, SimVehicle } from '../types';
import {
  fallbackPolyline,
  fetchRoadRoute,
  getCachedRoadRoute,
  splitPolylineAtProgress,
  type RoadRouteResult,
} from '../utils/routing';

interface RiderMapProps {
  depot: GeoPoint;
  vehicle: SimVehicle;
}

export const RiderMap: React.FC<RiderMapProps> = ({ depot, vehicle }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const fallbackTileRef = useRef(false);
  const lastFitKeyRef = useRef<string | null>(null);

  const [roadRoute, setRoadRoute] = useState<RoadRouteResult | null>(null);
  const [loadingRoute, setLoadingRoute] = useState(false);

  const waypoints = useMemo<GeoPoint[]>(
    () => (vehicle.route_waypoints && vehicle.route_waypoints.length >= 2 ? vehicle.route_waypoints : []),
    [vehicle.route_waypoints]
  );

  const routeKey = useMemo(
    () => waypoints.map((p) => `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`).join(';'),
    [waypoints]
  );

  const loadRoadGeometry = useCallback(async (force = false) => {
    if (waypoints.length < 2) {
      setRoadRoute(null);
      return;
    }
    if (!force) {
      const cached = getCachedRoadRoute(waypoints);
      if (cached) {
        setRoadRoute(cached);
        return;
      }
    }
    setLoadingRoute(true);
    try {
      const res = await fetchRoadRoute(waypoints);
      setRoadRoute(res);
    } finally {
      setLoadingRoute(false);
    }
  }, [waypoints]);

  useEffect(() => {
    loadRoadGeometry(false);
  }, [routeKey, loadRoadGeometry]);

  // Initialize crisp, clutter-free light map (Esri World_Light_Gray_Base with OSM fallback)
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current, {
      center: [depot.lat, depot.lng],
      zoom: 13,
      scrollWheelZoom: true,
      zoomControl: true,
    });
    const esri = L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}',
      {
        attribution: 'Tiles &copy; Esri',
        maxNativeZoom: 16,
        maxZoom: 18,
        className: 'everoute-canvas-tiles',
      }
    ).addTo(map);
    esri.on('tileerror', () => {
      if (fallbackTileRef.current) return;
      fallbackTileRef.current = true;
      map.removeLayer(esri);
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap',
        maxZoom: 18,
        className: 'everoute-osm-fallback',
      }).addTo(map);
    });
    layerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    const ro = new ResizeObserver(() => map.invalidateSize({ animate: false }));
    ro.observe(containerRef.current);

    return () => {
      ro.disconnect();
      map.remove();
      mapRef.current = null;
      layerRef.current = null;
      lastFitKeyRef.current = null;
    };
  }, [depot.lat, depot.lng]);

  // Render clean road-following route, distinct Pickup/Destination pins & EV marker locked to road geometry
  useEffect(() => {
    const group = layerRef.current;
    const map = mapRef.current;
    if (!group || !map) return;
    group.clearLayers();

    const color = vehicle.route_color || '#0f766e';
    const hasRoute = waypoints.length >= 2;
    let evLatLng: [number, number] = [vehicle.current_location.lat, vehicle.current_location.lng];

    if (hasRoute) {
      const geom = roadRoute || fallbackPolyline(waypoints);
      const isOsrm = geom.source === 'osrm';
      const { traveled, remaining, point } = splitPolylineAtProgress(geom.coords, vehicle.progress_percent);
      evLatLng = point;

      // Remaining route segment (solid subtle dashed if OSRM unavailable to avoid implying road geometry!)
      if (remaining.length >= 2) {
        L.polyline(remaining, {
          color: isOsrm ? color : '#94a3b8',
          weight: isOsrm ? 4 : 2.5,
          opacity: isOsrm ? 0.45 : 0.7,
          dashArray: isOsrm ? '7 7' : '4 8',
          lineCap: 'round',
          lineJoin: 'round',
        }).addTo(group);
      }

      // Travelled road-following segment
      if (traveled.length >= 2) {
        L.polyline(traveled, {
          color: isOsrm ? color : '#64748b',
          weight: isOsrm ? 5 : 3,
          opacity: isOsrm ? 0.95 : 0.8,
          lineCap: 'round',
          lineJoin: 'round',
        }).addTo(group);
      }

      // Fit bounds once per route change (do not yank camera on every tick!)
      if (lastFitKeyRef.current !== routeKey && geom.coords.length >= 2) {
        lastFitKeyRef.current = routeKey;
        map.fitBounds(L.latLngBounds(geom.coords), { padding: [46, 46], maxZoom: 15 });
      }
    } else if (lastFitKeyRef.current !== 'idle') {
      lastFitKeyRef.current = 'idle';
      map.setView([vehicle.current_location.lat || depot.lat, vehicle.current_location.lng || depot.lng], 13);
    }

    // Distinct Pickup marker (exact route pickup point, NOT hardcoded depot!)
    const pickupWp =
      waypoints.find(
        (wp) => wp.role === 'pickup' || (typeof wp.label === 'string' && wp.label.toLowerCase().startsWith('pickup:'))
      ) || (hasRoute ? waypoints[0] : null);
    const pickupLat = pickupWp ? pickupWp.lat : depot.lat;
    const pickupLng = pickupWp ? pickupWp.lng : depot.lng;
    const pickupLabel = pickupWp?.label ? pickupWp.label.replace(/^Pickup:\s*/i, '') : depot.name;

    const pickupIcon = L.divIcon({
      className: 'er-r-pickup',
      html: `<div style="display:flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:8px;background:#0f766e;color:#fff;font-size:11px;font-weight:900;border:2px solid #fff;box-shadow:0 3px 10px rgba(15,118,110,0.35);">P</div>`,
      iconSize: [28, 28],
      iconAnchor: [14, 14],
    });
    L.marker([pickupLat, pickupLng], { icon: pickupIcon, zIndexOffset: 300 })
      .bindPopup(`<div style="font-size:11.5px;"><strong>Pickup</strong><br/>${pickupLabel}</div>`)
      .addTo(group);

    // Distinct Destination marker (exact delivery destination from route!)
    const destWp =
      waypoints.find((wp) => wp.role === 'destination') ||
      vehicle.destination ||
      (hasRoute ? waypoints[waypoints.length - 1] : null);
    if (destWp) {
      const destLabel = (destWp.label || 'Destination').replace(/^Drop:\s*/i, '');
      const destIcon = L.divIcon({
        className: 'er-r-dest',
        html: `<div style="display:flex;align-items:center;justify-content:center;width:26px;height:26px;border-radius:9999px;background:#fff;color:${color};font-weight:900;font-size:12px;border:3px solid ${color};box-shadow:0 3px 10px rgba(15,23,42,0.22);">★</div>`,
        iconSize: [26, 26],
        iconAnchor: [13, 13],
      });
      L.marker([destWp.lat, destWp.lng], { icon: destIcon, zIndexOffset: 320 })
        .bindPopup(`<div style="font-size:11.5px;"><strong>Destination</strong><br/>${destLabel}${vehicle.group_id ? `<br/>${vehicle.group_id}` : ''}</div>`)
        .addTo(group);
    }

    // Clean EV marker locked to the road polyline
    const evIcon = L.divIcon({
      className: 'er-r-ev',
      html: `<div style="display:flex;align-items:center;justify-content:center;width:32px;height:32px;border-radius:9999px;background:${color};color:#fff;font-weight:800;font-size:11px;border:2.5px solid #fff;box-shadow:0 4px 12px rgba(15,23,42,0.3);">${vehicle.code}</div>`,
      iconSize: [32, 32],
      iconAnchor: [16, 16],
    });
    L.marker(evLatLng, { icon: evIcon, zIndexOffset: 500 })
      .bindPopup(
        `<div style="font-size:11.5px;">
          <strong>${vehicle.code} · ${vehicle.status}</strong><br/>
          Battery: ${vehicle.current_battery_percent.toFixed(1)}% · ${vehicle.progress_percent.toFixed(0)}%
        </div>`
      )
      .addTo(group);
  }, [depot, vehicle, waypoints, roadRoute, routeKey]);

  const routingFailed = waypoints.length >= 2 && roadRoute?.source === 'fallback' && !loadingRoute;

  return (
    <div className="calm-card overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-5 py-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900">Your Road Route Map</h2>
          <p className="text-[11px] text-slate-500">
            {hasText(roadRoute, waypoints.length, loadingRoute)}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {routingFailed && (
            <button
              type="button"
              onClick={() => loadRoadGeometry(true)}
              className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-[10.5px] font-semibold text-amber-800 ring-1 ring-amber-200 hover:bg-amber-100"
            >
              <AlertTriangle className="h-3 w-3" /> Road routing unavailable · Retry
            </button>
          )}
          <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700 tabular-nums">
            {loadingRoute && <RefreshCw className="h-3 w-3 animate-spin" />}
            {vehicle.progress_percent.toFixed(0)}% complete
          </span>
        </div>
      </div>
      <div className="p-2.5">
        <div ref={containerRef} className="h-[340px] w-full rounded-xl bg-slate-100" />
      </div>
      <div className="flex flex-wrap items-center gap-4 border-t border-slate-100 px-5 py-2 text-[10.5px] font-medium text-slate-500">
        <span className="inline-flex items-center gap-1.5"><span className="inline-flex h-3.5 w-3.5 items-center justify-center rounded bg-teal-700 text-[8px] font-bold text-white">P</span> Pickup</span>
        <span className="inline-flex items-center gap-1.5"><span className="text-slate-700 font-bold">★</span> Destination</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-4 rounded-full bg-slate-700" /> Travelled</span>
        <span className="inline-flex items-center gap-1.5"><span className="w-4 border-t-2 border-dashed border-slate-400" /> Remaining</span>
      </div>
    </div>
  );
};

function hasText(roadRoute: RoadRouteResult | null, wpLen: number, loading: boolean): string {
  if (wpLen < 2) return 'No active delivery route assigned';
  if (loading) return 'Calculating road-following route via OSRM…';
  if (roadRoute?.source === 'osrm') {
    return `OSRM road route${roadRoute.distanceKm ? ` · ${roadRoute.distanceKm} km` : ''} · Simulated EV tracking`;
  }
  return 'Could not reach OSRM road service — showing approximate path until connection resumes';
}
