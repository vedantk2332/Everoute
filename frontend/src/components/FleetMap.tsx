import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { LocateFixed, MapPin, Navigation, X, Zap } from 'lucide-react';
import type { ChargingSlot, ChargingStation, GeoPoint, OrderRecord, SimVehicle } from '../types';
import { solveLabelPositions, type LabelInput, type PlacedLabel, type ScreenRect } from '../utils/labelPlacement';
import {
  fallbackPolyline,
  fetchRoadRoute,
  getCachedRoadRoute,
  routeKeyForWaypoints,
  splitPolylineAtProgress,
  type RoadRouteResult,
} from '../utils/routing';
import { SocBar } from './SocGauge';
import { StatusBadge } from './StatusBadge';

// Only the 5 essential Nagpur locality names (real coordinates, subtle non-interactive reference labels)
const KEY_LOCALITIES: { name: string; lat: number; lng: number }[] = [
  { name: 'Sitabuldi', lat: 21.1482, lng: 79.0912 },
  { name: 'Dharampeth', lat: 21.1415, lng: 79.0578 },
  { name: 'Ramdaspeth', lat: 21.1322, lng: 79.0736 },
  { name: 'Civil Lines', lat: 21.1564, lng: 79.0692 },
  { name: 'Dhantoli', lat: 21.1305, lng: 79.0862 },
];

interface FleetMapProps {
  depot: GeoPoint;
  vehicles: SimVehicle[];
  orders: OrderRecord[];
  stations: ChargingStation[];
  chargingSchedules?: ChargingSlot[];
  selectedVehicleCode: string | null;
  onSelectVehicle: (code: string | null) => void;
  embedded?: boolean;
  fullHeight?: boolean;
  mapHeightClass?: string;
  resizeSignal?: boolean | number;
  title?: string;
  subtitle?: string;
  simulationActive?: boolean;
}

interface EvLabelMeta {
  code: string;
  color: string;
  soc: number;
  statusText: string;
  isLow: boolean;
  isSelected: boolean;
  dimmed: boolean;
}

function getEvCompactStatus(v: SimVehicle): { text: string; isLow: boolean; colorTone: string } {
  if (v.status === 'Charging') return { text: 'Charging', isLow: false, colorTone: '#0284c7' };
  if (v.low_battery_warning) return { text: 'Low', isLow: true, colorTone: '#dc2626' };
  if (v.status === 'On Delivery') return { text: 'Delivering', isLow: false, colorTone: v.route_color };
  if (v.status === 'Assigned' || Boolean(v.group_id)) return { text: 'Assigned', isLow: false, colorTone: '#b45309' };
  return { text: 'Ready', isLow: false, colorTone: '#15803d' };
}

function estimateLabelWidth(code: string, soc: number, statusText: string): number {
  const txt = `${code} · ${soc}% · ${statusText}`;
  return Math.max(100, Math.round(txt.length * 5.8 + 20));
}

function getAnchorShift(hasRoute: boolean, dupIdx: number): [number, number] {
  if (hasRoute) {
    if (dupIdx === 0) return [0, 0];
    return dupIdx === 1 ? [16, -12] : [-16, 12];
  }
  const ring: [number, number][] = [
    [24, -14],
    [24, 16],
    [-24, -14],
    [-24, 16],
    [0, -28],
  ];
  return ring[dupIdx % ring.length];
}

export const FleetMap: React.FC<FleetMapProps> = ({
  depot,
  vehicles,
  orders,
  stations,
  chargingSchedules = [],
  selectedVehicleCode,
  onSelectVehicle,
  embedded = false,
  fullHeight = false,
  mapHeightClass = 'h-[420px]',
  resizeSignal,
  title = 'Live Fleet Map',
  subtitle = 'Nagpur, Maharashtra',
  simulationActive = true,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const localityLayerRef = useRef<L.LayerGroup | null>(null);
  const tileFallbackUsedRef = useRef(false);
  const didInitialFitRef = useRef(false);

  const [roadRoutes, setRoadRoutes] = useState<Record<string, RoadRouteResult>>({});
  const [placedLabels, setPlacedLabels] = useState<PlacedLabel[]>([]);
  const [mapSize, setMapSize] = useState<{ width: number; height: number }>({ width: 0, height: 0 });
  const [layoutTick, setLayoutTick] = useState(0);

  const activeRouteSpecs = useMemo(
    () =>
      vehicles
        .filter((v) => v.route_waypoints && v.route_waypoints.length >= 2)
        .map((v) => ({
          code: v.code,
          key: routeKeyForWaypoints(v.route_waypoints),
          waypoints: v.route_waypoints,
        })),
    [vehicles]
  );

  useEffect(() => {
    let cancelled = false;
    activeRouteSpecs.forEach((spec) => {
      if (roadRoutes[spec.key]) return;
      const cached = getCachedRoadRoute(spec.waypoints);
      if (cached) {
        setRoadRoutes((prev) => (prev[spec.key] ? prev : { ...prev, [spec.key]: cached }));
        return;
      }
      fetchRoadRoute(spec.waypoints).then((res) => {
        if (cancelled) return;
        setRoadRoutes((prev) => (prev[spec.key]?.source === 'osrm' ? prev : { ...prev, [spec.key]: res }));
      });
    });
    return () => {
      cancelled = true;
    };
  }, [activeRouteSpecs, roadRoutes]);

  const routeSourceStatus = useMemo<'osrm' | 'fallback' | 'none'>(() => {
    if (activeRouteSpecs.length === 0) return 'none';
    return activeRouteSpecs.some((s) => roadRoutes[s.key]?.source === 'osrm') ? 'osrm' : 'fallback';
  }, [activeRouteSpecs, roadRoutes]);

  const chargingByVehicle = useMemo(() => {
    const m: Record<string, ChargingSlot> = {};
    chargingSchedules.forEach((s) => {
      if (s.status === 'Charging' || s.status === 'Scheduled') m[s.vehicle_code] = s;
    });
    return m;
  }, [chargingSchedules]);

  const schedulesByStation = useMemo(() => {
    const m: Record<string, ChargingSlot[]> = {};
    chargingSchedules.forEach((s) => {
      if (s.status === 'Charging' || s.status === 'Scheduled') {
        (m[s.station_name] ||= []).push(s);
      }
    });
    return m;
  }, [chargingSchedules]);

  const stationByName = useMemo(() => {
    const m: Record<string, ChargingStation> = {};
    stations.forEach((st) => {
      m[st.station_name] = st;
    });
    return m;
  }, [stations]);

  const orderById = useMemo(() => {
    const m: Record<number, OrderRecord> = {};
    orders.forEach((o) => {
      m[o.delivery_id] = o;
    });
    return m;
  }, [orders]);

  const evRenderData = useMemo(() => {
    const coordGroups = new Map<string, number>();
    return vehicles.map((v) => {
      const hasRoute = Boolean(v.route_waypoints && v.route_waypoints.length >= 2);
      const isActiveRoute = v.status === 'On Delivery';
      let latLng: [number, number] = [v.current_location.lat, v.current_location.lng];
      let coords: [number, number][] = [];
      let traveled: [number, number][] = [];
      let remaining: [number, number][] = [];

      if (hasRoute) {
        const key = routeKeyForWaypoints(v.route_waypoints);
        const geom = roadRoutes[key] || fallbackPolyline(v.route_waypoints);
        coords = geom.coords;
        const split = splitPolylineAtProgress(coords, v.progress_percent);
        traveled = split.traveled;
        remaining = split.remaining;
        latLng = split.point;
      }

      const coordKey = `${latLng[0].toFixed(4)},${latLng[1].toFixed(4)}`;
      const dupIdx = coordGroups.get(coordKey) ?? 0;
      coordGroups.set(coordKey, dupIdx + 1);

      return { vehicle: v, hasRoute, isActiveRoute, latLng, dupIdx, coords, traveled, remaining };
    });
  }, [vehicles, roadRoutes]);

  // Initialize Leaflet map with watermark-free Esri World_Light_Gray_Base (muted grey-green, crisp white roads, subtle parks)
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current, {
      center: [21.140, 79.074],
      zoom: 13,
      scrollWheelZoom: true,
      zoomControl: false,
    });

    L.control.zoom({ position: 'bottomright' }).addTo(map);

    // Custom subtle pane for the 5 key locality labels (above tiles, below routes & markers)
    const localityPane = map.createPane('localityPane');
    localityPane.style.zIndex = '250';
    localityPane.style.pointerEvents = 'none';

    const esriGray = L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}',
      {
        attribution: 'Tiles &copy; Esri',
        maxNativeZoom: 16,
        maxZoom: 18,
        className: 'everoute-canvas-tiles',
      }
    ).addTo(map);

    // Graceful fallback to muted OpenStreetMap if Esri is unreachable (never CARTO)
    esriGray.on('tileerror', () => {
      if (tileFallbackUsedRef.current) return;
      tileFallbackUsedRef.current = true;
      map.removeLayer(esriGray);
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap',
        maxZoom: 18,
        className: 'everoute-osm-fallback',
      }).addTo(map);
    });

    localityLayerRef.current = L.layerGroup().addTo(map);
    layerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    const triggerLayout = () => setLayoutTick((t) => t + 1);
    map.on('move zoom zoomend moveend resize', triggerLayout);

    const ro = new ResizeObserver(() => {
      map.invalidateSize({ animate: false });
      triggerLayout();
    });
    ro.observe(containerRef.current);

    return () => {
      ro.disconnect();
      map.off('move zoom zoomend moveend resize', triggerLayout);
      map.remove();
      mapRef.current = null;
      layerRef.current = null;
      localityLayerRef.current = null;
      didInitialFitRef.current = false;
    };
  }, []);

  // Place ONLY the 5 minimal Nagpur locality labels cleanly in the background pane
  useEffect(() => {
    const locGroup = localityLayerRef.current;
    if (!locGroup) return;
    locGroup.clearLayers();
    KEY_LOCALITIES.forEach((loc) => {
      const icon = L.divIcon({
        className: 'er-locality',
        html: `<div style="pointer-events:none;white-space:nowrap;font-size:10px;font-weight:600;letter-spacing:0.08em;text-transform:uppercase;color:rgba(71,85,105,0.62);text-shadow:0 0 4px rgba(233,238,234,0.95),0 0 8px rgba(233,238,234,0.9);transform:translate(-50%,-50%);">${loc.name}</div>`,
        iconSize: [0, 0],
        iconAnchor: [0, 0],
      });
      L.marker([loc.lat, loc.lng], {
        icon,
        pane: 'localityPane',
        interactive: false,
        keyboard: false,
      }).addTo(locGroup);
    });
  }, []);

  const fitAllBounds = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    const pts: [number, number][] = [[depot.lat, depot.lng]];
    evRenderData.forEach((item) => {
      pts.push(item.latLng);
      item.vehicle.route_waypoints?.forEach((wp) => pts.push([wp.lat, wp.lng]));
    });
    orders.forEach((o) => {
      if (o.lifecycle !== 'Delivered') pts.push([o.lat, o.lng]);
    });
    stations.forEach((st) => pts.push([st.lat, st.lng]));
    if (pts.length >= 2) {
      map.fitBounds(L.latLngBounds(pts), { padding: [52, 52], maxZoom: 14, animate: true });
    }
  }, [depot, evRenderData, orders, stations]);

  useEffect(() => {
    if (!mapRef.current) return;
    const t1 = window.setTimeout(() => {
      mapRef.current?.invalidateSize({ animate: false });
      setLayoutTick((t) => t + 1);
    }, 60);
    const t2 = window.setTimeout(() => {
      mapRef.current?.invalidateSize({ animate: false });
      if (resizeSignal && !didInitialFitRef.current) {
        didInitialFitRef.current = true;
        fitAllBounds();
      }
      setLayoutTick((t) => t + 1);
    }, 340);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [resizeSignal, fitAllBounds]);

  // Render Hub, Charging Stations, Delivery Points, Clean Routes & Colour-Coded EV Dots
  useEffect(() => {
    const group = layerRef.current;
    if (!group) return;
    group.clearLayers();

    const popupOpts: L.PopupOptions = {
      autoPan: true,
      autoPanPadding: [28, 28],
      maxWidth: 225,
      closeButton: true,
    };

    // Hub
    const depotIcon = L.divIcon({
      className: 'er-hub',
      html: `<div style="display:flex;align-items:center;justify-content:center;width:24px;height:24px;border-radius:7px;background:#0f172a;color:#fff;font-size:8px;font-weight:800;letter-spacing:0.05em;border:2px solid #fff;">HUB</div>`,
      iconSize: [24, 24],
      iconAnchor: [12, 12],
    });
    L.marker([depot.lat, depot.lng], { icon: depotIcon, zIndexOffset: 200 })
      .bindPopup(
        `<div style="font-size:11px;line-height:1.45;">
          <div style="font-weight:700;color:#0f172a;">${depot.name}</div>
          <div style="color:#64748b;font-size:10px;">${depot.address}</div>
        </div>`,
        popupOpts
      )
      .addTo(group);

    // Charging Stations
    stations.forEach((st) => {
      const slots = schedulesByStation[st.station_name] || [];
      const available = Math.max(0, st.total_ports - slots.length);
      const availColor = available === 0 ? '#dc2626' : slots.length > 0 ? '#b45309' : '#15803d';

      const icon = L.divIcon({
        className: 'er-ch',
        html: `<div class="er-ch-pin" style="display:flex;align-items:center;justify-content:center;width:23px;height:23px;border-radius:6px;background:#0f172a;color:#38bdf8;font-size:11px;border:2px solid #fff;cursor:pointer;">⚡</div>`,
        iconSize: [23, 23],
        iconAnchor: [11.5, 11.5],
      });

      const slotInfo =
        slots.length > 0
          ? slots
              .map(
                (s) =>
                  `<div style="margin-top:4px;padding:3px 6px;border-radius:5px;background:#f0f9ff;border:1px solid #bae6fd;font-size:9.5px;color:#0c4a6e;"><strong>${s.vehicle_code}</strong> · Port ${s.port_number} · ${s.start_time}–${s.end_time}</div>`
              )
              .join('')
          : `<div style="margin-top:4px;font-size:9.5px;color:#15803d;font-weight:600;">All ${st.total_ports} ports free</div>`;

      L.marker([st.lat, st.lng], { icon, zIndexOffset: 280 })
        .bindPopup(
          `<div style="font-size:11px;line-height:1.4;min-width:170px;">
            <div style="font-weight:700;color:#0f172a;">CS-${st.station_id} · ${st.station_name}</div>
            <div style="color:#64748b;font-size:10px;">${st.location}</div>
            <div style="margin-top:4px;display:flex;justify-content:space-between;font-size:10px;border-top:1px solid #e2e8f0;padding-top:3px;">
              <span>${st.charger_type} · ${st.power_kw} kW</span>
              <strong style="color:${availColor};">${available}/${st.total_ports} free</strong>
            </div>
            ${slotInfo}
          </div>`,
          popupOpts
        )
        .addTo(group);
    });

    // Completed Deliveries
    orders
      .filter((o) => o.lifecycle === 'Delivered')
      .forEach((o) => {
        const icon = L.divIcon({
          className: 'er-done',
          html: `<div style="display:flex;align-items:center;justify-content:center;width:16px;height:16px;border-radius:9999px;background:#16a34a;color:#fff;font-size:9px;font-weight:900;border:2px solid #fff;cursor:pointer;">✓</div>`,
          iconSize: [16, 16],
          iconAnchor: [8, 8],
        });
        L.marker([o.lat, o.lng], { icon, zIndexOffset: 170 })
          .bindPopup(
            `<div style="font-size:11px;line-height:1.45;">
              <div style="font-weight:700;color:#0f172a;">Order #${o.delivery_id}</div>
              <div style="color:#15803d;font-size:9.5px;font-weight:700;text-transform:uppercase;">Completed</div>
              <div style="color:#334155;">${o.customer_zone} · ${o.assigned_vehicle_code || '—'}</div>
            </div>`,
            popupOpts
          )
          .addTo(group);
      });

    // Pending Orders
    orders
      .filter((o) => !o.assigned_vehicle_code && o.lifecycle !== 'Delivered')
      .forEach((o) => {
        const icon = L.divIcon({
          className: 'er-ord-pending',
          html: `<div style="width:12px;height:12px;border-radius:9999px;background:#f59e0b;border:2px solid #fff;cursor:pointer;"></div>`,
          iconSize: [12, 12],
          iconAnchor: [6, 6],
        });
        L.marker([o.lat, o.lng], { icon, zIndexOffset: 220 })
          .bindPopup(
            `<div style="font-size:11px;line-height:1.45;">
              <div style="font-weight:700;color:#0f172a;">Order #${o.delivery_id}</div>
              <div style="color:#b45309;font-size:9.5px;font-weight:700;text-transform:uppercase;">Pending</div>
              <div style="color:#334155;">${o.customer_zone} · ${o.box_count} boxes · Due ${o.deadline_time}</div>
            </div>`,
            popupOpts
          )
          .addTo(group);
      });

    // Clean Road-Following Routes with Rounded Caps/Joins
    evRenderData.forEach(({ vehicle: v, hasRoute, isActiveRoute, coords, traveled, remaining }) => {
      const color = v.route_color;
      const isSelected = selectedVehicleCode === v.code;
      const dimmed = Boolean(selectedVehicleCode && !isSelected);
      const chargeSlot = chargingByVehicle[v.code];

      if (hasRoute && coords.length >= 2) {
        if (isActiveRoute) {
          if (remaining.length >= 2) {
            L.polyline(remaining, {
              color,
              weight: isSelected ? 4 : 3.2,
              opacity: dimmed ? 0.16 : 0.42,
              lineCap: 'round',
              lineJoin: 'round',
            }).addTo(group);
          }
          if (traveled.length >= 2) {
            L.polyline(traveled, {
              color,
              weight: isSelected ? 5 : 4,
              opacity: dimmed ? 0.22 : 0.95,
              lineCap: 'round',
              lineJoin: 'round',
            }).addTo(group);
          }
        } else {
          L.polyline(coords, {
            color,
            weight: isSelected ? 4 : 3,
            opacity: dimmed ? 0.16 : 0.8,
            dashArray: '6 7',
            lineCap: 'round',
            lineJoin: 'round',
          }).addTo(group);
        }

        // Distinct Pickup (P) and Destination (D/★) markers — never confuse pickup and drop!
        v.route_waypoints.slice(1).forEach((wp, stopIdx) => {
          const linkedOrder = wp.order_id ? orderById[wp.order_id] : undefined;
          const isPickupWp =
            wp.role === 'pickup' ||
            (typeof wp.label === 'string' && wp.label.toLowerCase().startsWith('pickup:'));
          const borderStyle = isActiveRoute ? `2.5px solid ${color}` : `2px dashed ${color}`;
          const markerHtml = isPickupWp
            ? `<div style="display:flex;align-items:center;justify-content:center;width:21px;height:21px;border-radius:6px;background:#0f766e;color:#fff;font-weight:900;font-size:10px;border:2px solid #fff;opacity:${dimmed ? 0.3 : 1};cursor:pointer;box-shadow:0 2px 6px rgba(15,118,110,0.4);">P</div>`
            : `<div style="display:flex;align-items:center;justify-content:center;width:21px;height:21px;border-radius:9999px;background:#fff;color:${color};font-weight:800;font-size:10px;border:${borderStyle};opacity:${dimmed ? 0.28 : 1};cursor:pointer;">${wp.role === 'destination' ? '★' : stopIdx + 1}</div>`;
          const stopIcon = L.divIcon({
            className: isPickupWp ? 'er-pickup' : 'er-stop',
            html: markerHtml,
            iconSize: [21, 21],
            iconAnchor: [10.5, 10.5],
          });
          const pickupWp = v.route_waypoints.find((p) => p.role === 'pickup' || (typeof p.label === 'string' && p.label.toLowerCase().startsWith('pickup:')));
          const destWp = v.route_waypoints[v.route_waypoints.length - 1];
          L.marker([wp.lat, wp.lng], { icon: stopIcon, zIndexOffset: isSelected ? 640 : isPickupWp ? 260 : 250 })
            .bindPopup(
              `<div style="font-size:11px;line-height:1.45;">
                <div style="font-weight:700;color:#0f172a;">${isPickupWp ? 'Pickup Point' : (linkedOrder ? `Order #${linkedOrder.delivery_id}` : `Destination`)} · ${v.code}</div>
                <div style="color:${isPickupWp ? '#0f766e' : color};font-size:9.5px;font-weight:700;text-transform:uppercase;">${isPickupWp ? 'PICKUP' : (isActiveRoute ? 'ACTIVE DESTINATION' : 'ASSIGNED DESTINATION')}</div>
                <div style="color:#334155;font-weight:600;">${wp.label}</div>
                ${pickupWp && destWp && pickupWp !== destWp ? `<div style="margin-top:3px;font-size:9.5px;color:#64748b;">${pickupWp.label} → ${destWp.label}</div>` : ''}
              </div>`,
              popupOpts
            )
            .addTo(group);
        });
      } else if (chargeSlot) {
        const st = stationByName[chargeSlot.station_name];
        if (st) {
          L.polyline(
            [
              [v.current_location.lat, v.current_location.lng],
              [st.lat, st.lng],
            ],
            {
              color: '#0284c7',
              weight: 1.6,
              opacity: dimmed ? 0.1 : 0.5,
              dashArray: '3 5',
              lineCap: 'round',
            }
          ).addTo(group);
        }
      }
    });

    // EV Markers (glow ring ONLY for special low-battery status)
    evRenderData.forEach(({ vehicle: v, hasRoute, latLng, dupIdx, isActiveRoute }) => {
      const color = v.route_color;
      const isSelected = selectedVehicleCode === v.code;
      const dimmed = Boolean(selectedVehicleCode && !isSelected);
      const isLow = v.low_battery_warning;
      const [anchorShiftX, anchorShiftY] = getAnchorShift(hasRoute, dupIdx);

      const pulseHalo = isLow
        ? `<span class="animate-live-beacon" style="position:absolute;inset:-4px;border-radius:9999px;background:rgba(220,38,38,0.4);pointer-events:none;"></span>`
        : '';

      const borderStyle = isSelected ? '2.5px solid #0f172a' : '2px solid #ffffff';

      const evIcon = L.divIcon({
        className: 'er-ev',
        html: `<div class="er-ev-dot" style="position:relative;display:flex;align-items:center;justify-content:center;width:24px;height:24px;border-radius:9999px;background:${color};color:#fff;font-size:9px;font-weight:800;border:${borderStyle};opacity:${dimmed ? 0.4 : 1};cursor:pointer;transform:translate(${anchorShiftX}px,${anchorShiftY}px);">${pulseHalo}<span style="position:relative;">${v.code}</span></div>`,
        iconSize: [24, 24],
        iconAnchor: [12, 12],
      });

      const marker = L.marker(latLng, {
        icon: evIcon,
        zIndexOffset: isSelected ? 960 : isActiveRoute ? 620 : isLow ? 480 : 320,
      }).addTo(group);

      marker.on('click', () => onSelectVehicle(v.code));
    });
  }, [depot, evRenderData, orders, stations, schedulesByStation, chargingByVehicle, stationByName, orderById, selectedVehicleCode, onSelectVehicle]);

  // Collision-free screen-space EV labels & leader lines
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const size = map.getSize();
    if (size.x < 80 || size.y < 80) return;
    setMapSize({ width: size.x, height: size.y });

    const obstacles: ScreenRect[] = [];
    const hubPt = map.latLngToContainerPoint([depot.lat, depot.lng]);
    obstacles.push({ x: hubPt.x - 16, y: hubPt.y - 16, w: 32, h: 32 });

    stations.forEach((st) => {
      const p = map.latLngToContainerPoint([st.lat, st.lng]);
      obstacles.push({ x: p.x - 15, y: p.y - 15, w: 30, h: 30 });
    });

    orders.forEach((o) => {
      const p = map.latLngToContainerPoint([o.lat, o.lng]);
      obstacles.push({ x: p.x - 12, y: p.y - 12, w: 24, h: 24 });
    });

    const labelInputs: LabelInput[] = [];
    const routePts: { x: number; y: number }[] = [];

    evRenderData.forEach(({ vehicle: v, hasRoute, latLng, dupIdx, coords }) => {
      const [anchorShiftX, anchorShiftY] = getAnchorShift(hasRoute, dupIdx);
      const basePt = map.latLngToContainerPoint(latLng);
      const ax = basePt.x + anchorShiftX;
      const ay = basePt.y + anchorShiftY;

      obstacles.push({ x: ax - 15, y: ay - 15, w: 30, h: 30 });

      const status = getEvCompactStatus(v);
      const soc = Math.round(v.current_battery_percent);
      labelInputs.push({
        id: v.code,
        anchorX: ax,
        anchorY: ay,
        width: estimateLabelWidth(v.code, soc, status.text),
        height: 21,
        priority: selectedVehicleCode === v.code ? 100 : v.low_battery_warning ? 60 : v.status === 'On Delivery' ? 40 : 20,
      });

      if (coords.length > 1) {
        const stride = Math.max(1, Math.floor(coords.length / 18));
        for (let i = 0; i < coords.length; i += stride) {
          const rp = map.latLngToContainerPoint(coords[i]);
          routePts.push({ x: rp.x, y: rp.y });
        }
      }
    });

    setPlacedLabels(
      solveLabelPositions(labelInputs, obstacles, routePts, { width: size.x, height: size.y })
    );
  }, [depot, evRenderData, orders, stations, selectedVehicleCode, layoutTick]);

  const labelMetaByCode = useMemo(() => {
    const m: Record<string, EvLabelMeta & { colorTone: string }> = {};
    vehicles.forEach((v) => {
      const st = getEvCompactStatus(v);
      const isSelected = selectedVehicleCode === v.code;
      m[v.code] = {
        code: v.code,
        color: v.route_color,
        soc: Math.round(v.current_battery_percent),
        statusText: st.text,
        isLow: st.isLow,
        colorTone: st.colorTone,
        isSelected,
        dimmed: Boolean(selectedVehicleCode && !isSelected),
      };
    });
    return m;
  }, [vehicles, selectedVehicleCode]);

  const selected = vehicles.find((v) => v.code === selectedVehicleCode) || null;
  const selectedChargeSlot = selected ? chargingByVehicle[selected.code] : undefined;
  const selectedRouteGeom =
    selected && selected.route_waypoints.length >= 2
      ? roadRoutes[routeKeyForWaypoints(selected.route_waypoints)]
      : undefined;

  return (
    <div
      className={`${embedded ? 'bg-white' : 'rounded-xl border border-[#e3e7e4] bg-white'} ${
        fullHeight ? 'flex h-full min-h-0 flex-col' : ''
      } overflow-hidden`}
    >
      {/* Simple Clean Map Header */}
      <div className="shrink-0 flex items-center justify-between gap-3 border-b border-slate-100 bg-white px-4 py-2.5 sm:px-5">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold tracking-tight text-slate-900">{title}</h3>
          <p className="text-[11px] text-slate-500">{subtitle}</p>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <span
            className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200/80 bg-emerald-50/70 px-2.5 py-0.5 text-[10.5px] font-medium text-emerald-800"
            title={
              routeSourceStatus === 'osrm'
                ? 'Road routes via OSRM · Vehicle positions simulated'
                : 'Vehicle positions simulated'
            }
          >
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse-soft" />
            {vehicles.length} EVs · {simulationActive ? 'Simulated' : 'Tracking'}
          </span>
          <button
            type="button"
            onClick={fitAllBounds}
            title="Fit all EVs in view"
            aria-label="Fit all EVs in view"
            className="flex h-6 w-6 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-500 transition hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900"
          >
            <LocateFixed className="h-3 w-3" />
          </button>
        </div>
      </div>

      {/* Main Map Area */}
      <div className={`relative ${fullHeight ? 'flex-1 min-h-[340px]' : ''} p-2`}>
        <div className={`relative ${fullHeight ? 'h-full min-h-[320px]' : mapHeightClass} w-full overflow-hidden rounded-xl border border-[#e3e8e4]`}>
          <div ref={containerRef} className="h-full w-full rounded-xl bg-[#e9eeea]" />

          {/* Subtle Leader Lines */}
          {mapSize.width > 0 && (
            <svg
              className="pointer-events-none absolute inset-0 z-[360] h-full w-full"
              viewBox={`0 0 ${mapSize.width} ${mapSize.height}`}
              aria-hidden="true"
            >
              {placedLabels.map((lbl) => {
                const meta = labelMetaByCode[lbl.id];
                if (!meta || lbl.leaderDistance < 14) return null;
                return (
                  <line
                    key={lbl.id}
                    x1={lbl.anchorX}
                    y1={lbl.anchorY}
                    x2={lbl.linkX}
                    y2={lbl.linkY}
                    stroke={meta.color}
                    strokeWidth={1.25}
                    strokeOpacity={meta.dimmed ? 0.16 : 0.6}
                    strokeDasharray={lbl.leaderDistance > 36 ? '3 2.5' : undefined}
                    strokeLinecap="round"
                  />
                );
              })}
            </svg>
          )}

          {/* Non-Overlapping EV Labels */}
          <div className="pointer-events-none absolute inset-0 z-[380]">
            {placedLabels.map((lbl) => {
              const meta = labelMetaByCode[lbl.id];
              if (!meta) return null;
              return (
                <button
                  key={lbl.id}
                  type="button"
                  onClick={() => onSelectVehicle(meta.isSelected ? null : meta.code)}
                  style={{
                    left: `${lbl.x}px`,
                    top: `${lbl.y}px`,
                    borderColor: meta.isSelected ? meta.color : meta.isLow ? '#fca5a5' : '#dde3df',
                    opacity: meta.dimmed ? 0.32 : 1,
                  }}
                  className="pointer-events-auto absolute inline-flex h-[21px] items-center gap-1 whitespace-nowrap rounded-full border bg-white/94 px-2 text-[9.5px] font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                >
                  <span
                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{ backgroundColor: meta.color }}
                  />
                  <span className="font-bold text-slate-900">{meta.code}</span>
                  <span className="text-slate-300">·</span>
                  <span className={`tabular-nums ${meta.isLow ? 'font-bold text-rose-600' : 'text-slate-700'}`}>
                    {meta.soc}%
                  </span>
                  <span className="text-slate-300">·</span>
                  <span style={{ color: meta.colorTone }}>{meta.statusText}</span>
                </button>
              );
            })}
          </div>

          {/* Minimal North Indicator */}
          <div
            className="pointer-events-none absolute right-2.5 top-2.5 z-[410] flex flex-col items-center justify-center rounded-md border border-[#dde3df] bg-white/88 px-1.5 py-1 text-[8px] font-bold leading-none text-slate-600"
            aria-hidden="true"
            title="North"
          >
            <span className="text-[8px] text-slate-800">N</span>
            <span className="mt-0.5 text-[9px] leading-none text-slate-400">▲</span>
          </div>

          {/* Compact Selected-EV Card */}
          {selected && (
            <div className="absolute bottom-3 left-3 right-3 sm:right-auto sm:w-[258px] z-[450] rounded-xl border border-[#dde3df] bg-white/96 p-3 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[9.5px] font-bold text-white"
                    style={{ backgroundColor: selected.route_color }}
                  >
                    {selected.code}
                  </span>
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-slate-900 leading-tight">{selected.model_name}</div>
                    <div className="truncate text-[10px] text-slate-500">{selected.rider_name}</div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onSelectVehicle(null)}
                  className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                  aria-label="Close EV details"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="flex items-center justify-between text-[11px]">
                <StatusBadge status={selected.status} />
                <span className={`font-semibold tabular-nums ${selected.low_battery_warning ? 'text-rose-600' : 'text-emerald-700'}`}>
                  {selected.current_battery_percent.toFixed(1)}%
                </span>
              </div>
              <SocBar soc={selected.current_battery_percent} />

              <div className="space-y-1 rounded-lg bg-[#f6f8f6] px-2.5 py-1.5 text-[10px] text-slate-600">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-400">Pickup</span>
                  <span className="truncate font-medium text-teal-800">
                    {(
                      selected.route_waypoints?.find(
                        (wp) => wp.role === 'pickup' || (typeof wp.label === 'string' && wp.label.toLowerCase().startsWith('pickup:'))
                      )?.label ||
                      (selected.group_id ? selected.route_waypoints?.[0]?.label : undefined) ||
                      depot.name ||
                      'Sitabuldi Hub'
                    ).replace(/^Pickup:\s*/i, '')}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-400">Destination</span>
                  <span className="truncate font-medium text-slate-800">
                    {(selected.destination?.label || (selectedChargeSlot ? selectedChargeSlot.station_name : 'Idle / No active drop')).replace(/^Drop:\s*/i, '')}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-400">Current</span>
                  <span className="truncate font-medium text-slate-600">
                    {selected.current_location.label || 'At Hub'}
                  </span>
                </div>
                {selected.group_id ? (
                  <div className="flex items-center justify-between gap-2 border-t border-slate-200/70 pt-1 tabular-nums">
                    <span className="text-slate-400">{selected.group_id}</span>
                    <span className="font-semibold text-slate-800">
                      {selected.progress_percent.toFixed(0)}% · {selected.remaining_distance_km} km
                    </span>
                  </div>
                ) : (
                  <div className="flex items-center gap-1 border-t border-slate-200/70 pt-1 text-slate-500">
                    <Navigation className="h-3 w-3 shrink-0" />
                    <span className="truncate">
                      {selectedChargeSlot
                        ? `Charging: ${selectedChargeSlot.station_name}`
                        : `Max ${selected.max_payload_boxes} boxes`}
                    </span>
                  </div>
                )}
              </div>

              {selected.low_battery_warning && (
                <div className="flex items-center gap-1.5 rounded-md bg-rose-50 px-2 py-1 text-[10px] font-medium text-rose-700 border border-rose-200/70">
                  <Zap className="h-3 w-3 shrink-0" />
                  Low battery (≤20%)
                </div>
              )}

              {selected.assigned_order_ids && selected.assigned_order_ids.length > 0 && (
                <div className="flex items-center justify-between gap-2 text-[10px] text-slate-600">
                  <span className="truncate">
                    <MapPin className="mr-0.5 inline h-3 w-3 text-emerald-600" />
                    {selected.assigned_order_ids.map((id) => `#${id}`).join(', ')}
                  </span>
                  {selectedRouteGeom?.source === 'osrm' && selectedRouteGeom.distanceKm ? (
                    <span className="shrink-0 text-[9.5px] font-medium text-slate-500 tabular-nums">
                      {selectedRouteGeom.distanceKm} km road
                    </span>
                  ) : null}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Simple Minimal Legend */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-white px-4 py-2 text-[10.5px] text-slate-600 sm:px-5">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-blue-600" />
            EV
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-4 rounded-full bg-slate-700" />
            Active route
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 border-t-2 border-dashed border-slate-400" />
            Pending route
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-flex h-3.5 w-3.5 items-center justify-center rounded bg-slate-900 text-[8px] text-sky-400">⚡</span>
            Charging station
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2 w-2 rounded-full bg-amber-500" />
            Delivery
          </span>
        </div>

        <span className="hidden sm:inline text-[10px] text-slate-400">
          {routeSourceStatus === 'osrm' ? 'Road routes · Simulated state' : 'Simulated state'}
        </span>
      </div>
    </div>
  );
};
