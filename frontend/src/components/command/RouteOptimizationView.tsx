import React, { useMemo, useState } from 'react';
import { CheckCircle2, Layers, Sparkles, XCircle } from 'lucide-react';
import type {
  CustomerOrder,
  DashboardData,
  SmartDispatchResponse,
} from '../../types';
import { FleetMap } from '../FleetMap';

interface RouteOptimizationViewProps {
  data: DashboardData;
  customerOrders: CustomerOrder[];
  dispatchEval: SmartDispatchResponse | null;
  busy: boolean;
  onOptimize: () => Promise<void>;
  onGroupNearby: () => Promise<void>;
  onGenerateCustomerRoute: (orderCode: string) => Promise<void>;
  onSelectVehicle: (code: string | null) => void;
  selectedVehicleCode: string | null;
}

const TRAFFIC_MULTIPLIER: Record<string, number> = {
  Light: 0.85,
  Normal: 1.0,
  'Evening Peak': 1.32,
};

export const RouteOptimizationView: React.FC<RouteOptimizationViewProps> = ({
  data,
  customerOrders,
  dispatchEval,
  busy,
  onOptimize,
  onGroupNearby,
  onGenerateCustomerRoute,
  onSelectVehicle,
  selectedVehicleCode,
}) => {
  const [vehicleCode, setVehicleCode] = useState<string>(
    selectedVehicleCode || data.vehicles[0]?.code || 'E1'
  );
  const [destination, setDestination] = useState<string>('AUTO');
  const [traffic, setTraffic] = useState<string>('Normal');
  const [priority, setPriority] = useState<string>('Balanced');

  const destinationOptions = useMemo(() => {
    const items: { value: string; label: string; distKm: number; orderCode?: string }[] = [
      { value: 'AUTO', label: 'All pending orders (smart batching)', distKm: 0 },
    ];
    customerOrders
      .filter((o) => o.status !== 'DELIVERED' && o.status !== 'CANCELLED')
      .forEach((o) => {
        items.push({
          value: `cust:${o.order_code}`,
          label: `${o.order_code} · ${o.delivery_area}`,
          distKm: o.distance_km || 3.5,
          orderCode: o.order_code,
        });
      });
    data.orders
      .filter((o) => o.lifecycle !== 'Delivered')
      .forEach((o) => {
        items.push({
          value: `ord:${o.delivery_id}`,
          label: `Order #${o.delivery_id} · ${o.customer_zone}`,
          distKm: o.distance_from_shop_km || 3.5,
        });
      });
    return items;
  }, [customerOrders, data.orders]);

  const activeVehicle = data.vehicles.find((v) => v.code === vehicleCode) || data.vehicles[0];
  const activeDest = destinationOptions.find((d) => d.value === destination) || destinationOptions[0];

  const previewStats = useMemo(() => {
    if (!activeVehicle) return null;
    const baseKm =
      activeDest.distKm > 0
        ? activeDest.distKm * 2
        : activeVehicle.total_distance_km > 0
        ? activeVehicle.total_distance_km
        : dispatchEval?.target_distance_km || 6.4;
    const mult = TRAFFIC_MULTIPLIER[traffic] ?? 1.0;
    const estEnergyKwh = Number((baseKm * activeVehicle.efficiency_kwh_per_km * (priority === 'Lowest Energy' ? 0.94 : 1)).toFixed(2));
    const estDropPct = Number(((estEnergyKwh / Math.max(0.5, activeVehicle.battery_capacity_kwh)) * 100).toFixed(1));
    const reserveAfterPct = Number(Math.max(0, activeVehicle.current_battery_percent - estDropPct).toFixed(1));
    const etaMin = Math.max(8, Math.round(baseKm * 3.4 * mult * (priority === 'Fastest' ? 0.9 : 1)));
    return {
      distanceKm: Number(baseKm.toFixed(1)),
      estEnergyKwh,
      estDropPct,
      reserveAfterPct,
      etaMin,
      feasible: reserveAfterPct >= (data.battery_model.low_battery_threshold_pct || 20),
    };
  }, [activeVehicle, activeDest, traffic, priority, dispatchEval, data.battery_model.low_battery_threshold_pct]);

  const handlePlanSubmit = async () => {
    onSelectVehicle(vehicleCode);
    if (destination.startsWith('cust:')) {
      await onGenerateCustomerRoute(destination.replace('cust:', ''));
    } else {
      await onOptimize();
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-[28px] font-bold tracking-tight text-[#16201b] leading-tight">
          Route optimization
        </h2>
        <p className="mt-1 text-sm text-[#637069]">
          Plan energy-efficient Nagpur delivery routes with 20% battery reserve checks.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left Section: Plan a Route */}
        <div className="rounded-2xl border border-[#e5e7df] bg-white p-6 space-y-5 lg:col-span-5 self-start">
          <div>
            <h3 className="text-base font-bold text-[#16201b]">Plan a Route</h3>
            <p className="mt-0.5 text-xs text-[#637069]">
              Select a vehicle, target stop, and optimization preference.
            </p>
          </div>

          <div className="space-y-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-[#2d3933]">Vehicle</span>
              <select
                value={vehicleCode}
                onChange={(e) => {
                  setVehicleCode(e.target.value);
                  onSelectVehicle(e.target.value);
                }}
                className="h-10 w-full rounded-xl border border-[#e5e7df] bg-[#fafbf8] px-3 text-sm text-[#16201b] focus:border-[#14211b] focus:outline-none"
              >
                {data.vehicles.map((v) => (
                  <option key={v.code} value={v.code}>
                    {v.code} · {v.model_name} ({v.current_battery_percent.toFixed(0)}% · {v.rider_name})
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-[#2d3933]">Destination</span>
              <select
                value={destination}
                onChange={(e) => setDestination(e.target.value)}
                className="h-10 w-full rounded-xl border border-[#e5e7df] bg-[#fafbf8] px-3 text-sm text-[#16201b] focus:border-[#14211b] focus:outline-none"
              >
                {destinationOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block space-y-1.5">
                <span className="text-xs font-semibold text-[#2d3933]">Traffic assumption</span>
                <select
                  value={traffic}
                  onChange={(e) => setTraffic(e.target.value)}
                  className="h-10 w-full rounded-xl border border-[#e5e7df] bg-[#fafbf8] px-3 text-sm text-[#16201b] focus:border-[#14211b] focus:outline-none"
                >
                  <option value="Light">Light</option>
                  <option value="Normal">Normal</option>
                  <option value="Evening Peak">Evening Peak</option>
                </select>
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-semibold text-[#2d3933]">Priority</span>
                <select
                  value={priority}
                  onChange={(e) => setPriority(e.target.value)}
                  className="h-10 w-full rounded-xl border border-[#e5e7df] bg-[#fafbf8] px-3 text-sm text-[#16201b] focus:border-[#14211b] focus:outline-none"
                >
                  <option value="Balanced">Balanced</option>
                  <option value="Fastest">Fastest</option>
                  <option value="Lowest Energy">Lowest Energy</option>
                </select>
              </label>
            </div>
          </div>

          {/* Live Feasibility Snapshot */}
          {previewStats && (
            <div className="grid grid-cols-2 gap-2.5 rounded-xl bg-[#f6f7f2] p-3.5 text-xs tabular-nums">
              <div>
                <div className="text-[11px] text-[#6d7a73]">Round-trip est.</div>
                <div className="mt-0.5 text-base font-bold text-[#16201b]">{previewStats.distanceKm} km</div>
              </div>
              <div>
                <div className="text-[11px] text-[#6d7a73]">Est. ETA</div>
                <div className="mt-0.5 text-base font-bold text-[#16201b]">{previewStats.etaMin} min</div>
              </div>
              <div>
                <div className="text-[11px] text-[#6d7a73]">Energy needed</div>
                <div className="mt-0.5 text-base font-bold text-[#16201b]">{previewStats.estEnergyKwh} kWh</div>
              </div>
              <div>
                <div className="text-[11px] text-[#6d7a73]">Battery after trip</div>
                <div
                  className={`mt-0.5 text-base font-bold ${
                    previewStats.feasible ? 'text-[#286643]' : 'text-[#a63a2e]'
                  }`}
                >
                  {previewStats.reserveAfterPct}%
                </div>
              </div>
            </div>
          )}

          <div className="flex flex-wrap gap-2.5 pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={handlePlanSubmit}
              className="flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-[#d8b35e] px-4 py-2.5 text-sm font-semibold text-[#111d18] shadow-sm transition hover:bg-[#c9a24b] disabled:opacity-50"
            >
              <Sparkles className="h-4 w-4" />
              Optimize route
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={onGroupNearby}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#e5e7df] bg-white px-3.5 py-2.5 text-xs font-semibold text-[#2a3630] hover:bg-[#f6f7f2] disabled:opacity-50"
            >
              <Layers className="h-3.5 w-3.5" /> Batch Orders
            </button>
          </div>

          {dispatchEval && (
            <div className="border-t border-[#eceee7] pt-4 space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#6e7a73]">
                Rule-Based Evaluation · {dispatchEval.target_label}
              </div>
              <p className="text-xs leading-relaxed text-[#4f5d56]">{dispatchEval.why_selected}</p>
              <div className="flex flex-wrap gap-1.5 pt-1">
                {dispatchEval.candidates.slice(0, 5).map((c) => (
                  <span
                    key={c.vehicle_code}
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                      c.selected
                        ? 'bg-[#e9f4ec] text-[#286643]'
                        : c.eligible
                        ? 'bg-[#f4f5f0] text-[#45524b]'
                        : 'bg-[#fbeae7] text-[#a63a2e]'
                    }`}
                  >
                    {c.eligible ? <CheckCircle2 className="h-3 w-3" /> : <XCircle className="h-3 w-3" />}
                    {c.vehicle_code} · {c.battery_percent.toFixed(0)}%
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Right Section: Route Preview using ORIGINAL UNTOUCHED FleetMap */}
        <div className="rounded-2xl border border-[#e5e7df] bg-white p-5 space-y-3 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-bold text-[#16201b]">Route Preview</h3>
              <p className="text-xs text-[#637069]">
                Nagpur road network · {activeVehicle ? `Focused on ${activeVehicle.code}` : 'All active EVs'}
              </p>
            </div>
            <span className="rounded-full bg-[#e9f4ec] px-3 py-1 text-[11px] font-semibold text-[#286643] tabular-nums">
              Saved {(data.analytics.total_distance_saved_km ?? 0).toFixed(2)} km ({data.analytics.route_reduction_pct ?? 0}%)
            </span>
          </div>

          <div className="h-[460px] w-full overflow-hidden rounded-xl border border-[#e5e7df]">
            <FleetMap
              embedded
              depot={data.depot}
              vehicles={data.vehicles}
              orders={data.orders}
              stations={data.charging_stations}
              chargingSchedules={data.charging_schedules}
              selectedVehicleCode={selectedVehicleCode}
              onSelectVehicle={(code) => {
                onSelectVehicle(code);
                if (code) setVehicleCode(code);
              }}
              simulationActive={data.simulation.running}
              mapHeightClass="h-[460px]"
            />
          </div>
        </div>
      </div>
    </div>
  );
};
