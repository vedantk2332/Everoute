import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import type { CustomerOrder } from '../types';
import {
  fallbackPolyline,
  fetchRoadRoute,
  getCachedRoadRoute,
  splitPolylineAtProgress,
  type RoadRouteResult,
} from '../utils/routing';

interface CustomerTrackingMapProps {
  order: CustomerOrder;
  heightClass?: string;
}

export const CustomerTrackingMap: React.FC<CustomerTrackingMapProps> = ({
  order,
  heightClass = 'h-[360px]',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const didFitRef = useRef<string | null>(null);
  const fallbackRef = useRef(false);

  const [roadRoute, setRoadRoute] = useState<RoadRouteResult | null>(null);

  // Fetch cached OSRM road-following geometry for the active order route
  useEffect(() => {
    const wps =
      order.route && order.route.length >= 2
        ? order.route
        : [
            { lat: order.pickup_lat, lng: order.pickup_lng, label: order.pickup_name },
            { lat: order.delivery_lat, lng: order.delivery_lng, label: order.delivery_area },
          ];
    const cached = getCachedRoadRoute(wps);
    if (cached) {
      setRoadRoute(cached);
      return;
    }
    let cancelled = false;
    fetchRoadRoute(wps).then((res) => {
      if (!cancelled) setRoadRoute(res);
    });
    return () => {
      cancelled = true;
    };
  }, [order.order_code, order.route, order.pickup_lat, order.pickup_lng, order.delivery_lat, order.delivery_lng, order.pickup_name, order.delivery_area]);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current, {
      center: [order.pickup_lat, order.pickup_lng],
      zoom: 13,
      zoomControl: true,
      scrollWheelZoom: true,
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
      if (fallbackRef.current) return;
      fallbackRef.current = true;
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
      didFitRef.current = null;
    };
  }, [order.pickup_lat, order.pickup_lng]);

  useEffect(() => {
    const group = layerRef.current;
    const map = mapRef.current;
    if (!group || !map) return;
    group.clearLayers();

    const wps =
      order.route && order.route.length >= 2
        ? order.route
        : [
            { lat: order.pickup_lat, lng: order.pickup_lng, label: order.pickup_name },
            { lat: order.delivery_lat, lng: order.delivery_lng, label: order.delivery_area },
          ];
    const geom = roadRoute || fallbackPolyline(wps);
    const { traveled, remaining, point } = splitPolylineAtProgress(geom.coords, order.progress_percent);

    // Remaining dashed route in soft cyan
    if (remaining.length >= 2) {
      L.polyline(remaining, {
        color: '#2dd4bf',
        weight: 4,
        opacity: 0.65,
        dashArray: '7 7',
        lineCap: 'round',
        lineJoin: 'round',
      }).addTo(group);
    }
    // Travelled solid route in vibrant emerald/mint
    if (traveled.length >= 2) {
      L.polyline(traveled, {
        color: '#10b981',
        weight: 5,
        opacity: 0.95,
        lineCap: 'round',
        lineJoin: 'round',
      }).addTo(group);
    }

    // Pickup marker
    const pickupIcon = L.divIcon({
      className: 'ct-pickup',
      html: `<div style="display:flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:9px;background:#0f172a;color:#2dd4bf;font-size:9px;font-weight:900;border:2px solid #2dd4bf;box-shadow:0 4px 12px rgba(15,23,42,0.35);">HUB</div>`,
      iconSize: [28, 28],
      iconAnchor: [14, 14],
    });
    L.marker([order.pickup_lat, order.pickup_lng], { icon: pickupIcon })
      .bindPopup(`<strong>Pickup</strong><br/>${order.pickup_name}`)
      .addTo(group);

    // Customer destination marker
    const destIcon = L.divIcon({
      className: 'ct-dest',
      html: `<div style="display:flex;align-items:center;justify-content:center;width:26px;height:26px;border-radius:9999px;background:#10b981;color:#052e16;font-size:12px;font-weight:900;border:2.5px solid #fff;box-shadow:0 4px 14px rgba(16,185,129,0.5);">★</div>`,
      iconSize: [26, 26],
      iconAnchor: [13, 13],
    });
    L.marker([order.delivery_lat, order.delivery_lng], { icon: destIcon })
      .bindPopup(`<strong>Drop · ${order.delivery_area}</strong><br/>${order.delivery_address}`)
      .addTo(group);

    // Moving EV scooter marker (uses road-locked point when routed, else live rider coords)
    if (order.rider) {
      const evPos: [number, number] =
        order.progress_percent > 0 && order.progress_percent <= 100
          ? point
          : [order.rider.lat, order.rider.lng];
      const scooterIcon = L.divIcon({
        className: 'ct-ev',
        html: `<div style="position:relative;display:flex;align-items:center;justify-content:center;width:36px;height:36px;border-radius:9999px;background:#0f172a;color:#5eead4;font-size:10px;font-weight:900;border:2.5px solid #2dd4bf;box-shadow:0 0 0 6px rgba(45,212,191,0.28),0 6px 18px rgba(15,23,42,0.45);">${order.rider.vehicle_code || 'EV'}</div>`,
        iconSize: [36, 36],
        iconAnchor: [18, 18],
      });
      L.marker(evPos, { icon: scooterIcon, zIndexOffset: 500 })
        .bindPopup(
          `<div style="font-size:11.5px;"><strong>${order.rider.name} · ${order.rider.vehicle_code || 'EV'}</strong><br/>Battery: ${order.rider.battery_percent.toFixed(0)}%<br/>Progress: ${order.progress_percent.toFixed(0)}%</div>`
        )
        .addTo(group);
    }

    if (didFitRef.current !== order.order_code) {
      didFitRef.current = order.order_code;
      const boundsPts: [number, number][] = geom.coords.length >= 2
        ? geom.coords
        : [
            [order.pickup_lat, order.pickup_lng],
            [order.delivery_lat, order.delivery_lng],
          ];
      map.fitBounds(L.latLngBounds(boundsPts), { padding: [44, 44], maxZoom: 14 });
    }
  }, [order, roadRoute]);

  return (
    <div className="relative overflow-hidden rounded-2xl border border-teal-500/25 bg-[#0a1220]">
      <div ref={containerRef} className={`${heightClass} w-full`} />
      <div className="pointer-events-none absolute right-3 top-3 z-[400] inline-flex items-center gap-1.5 rounded-full border border-teal-400/30 bg-[#070d18]/90 px-2.5 py-1 text-[10px] font-semibold text-teal-200 backdrop-blur-md">
        <span className="h-1.5 w-1.5 rounded-full bg-teal-400 animate-pulse-soft" />
        {roadRoute?.source === 'osrm' ? 'OSRM Road · Simulated GPS' : 'Simulated Tracking'}
      </div>
      <div className="pointer-events-none absolute bottom-3 left-3 z-[400] flex flex-wrap items-center gap-3 rounded-xl border border-white/10 bg-[#070d18]/88 px-3 py-1.5 text-[11px] font-semibold text-slate-100 backdrop-blur-md tabular-nums">
        <span>Remaining: <strong className="text-teal-300">{order.remaining_distance_km.toFixed(2)} km</strong></span>
        <span className="text-slate-600">|</span>
        <span>ETA: <strong className="text-emerald-300">{order.eta_minutes > 0 ? `~${order.eta_minutes} min` : 'Arrived'}</strong></span>
        <span className="text-slate-600">|</span>
        <span>Progress: <strong className="text-white">{order.progress_percent.toFixed(0)}%</strong></span>
      </div>
    </div>
  );
};
