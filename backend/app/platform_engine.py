"""Everoute Unified Platform Engine — single source of truth.

Combines BOTH:
1. Normal Working Mode: Automated order intake, Haversine geographical order grouping,
   Nearest-Neighbor + 2-opt route sequencing heuristic, full round-trip + deadline
   EV/Rider decision engine with per-EV rejection matrix, Rider accept/decline with
   auto-reassignment, strict lifecycle (Arrived -> Delivered), issue reporting,
   charging safeguards, battery intelligence, configurable business impact (INR),
   honest CO2 accounting (India CEA grid factor), and operational analytics.
2. Guided Interactive Simulation Mode: Reuses the exact same rules and data
   transitions with thread-safe locking, atomic persistence, and tick cooldown.
"""

import json
import os
import tempfile
import threading
import time
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional, Set, Tuple

from sqlalchemy.orm import Session

from .domain import (
    AVG_URBAN_SPEED_KMPH,
    BASELINE_CO2_KG_PER_KM,
    BATTERY_ROUTINE_CAP_PCT,
    DAYS_PER_MONTH,
    DAYS_PER_YEAR,
    DECLINE_REASONS,
    DEPOT,
    ELECTRICITY_RATE_INR_PER_KWH,
    EV_MAINTENANCE_INR_PER_KM,
    EV_ROUTE_COLORS,
    GROUP_MAX_ORDERS,
    GROUP_MAX_RADIUS_KM,
    INCOMING_ORDER_POOL,
    INDIA_GRID_CO2_KG_PER_KWH,
    INTEGRATION_STATUS,
    ISSUE_TYPES,
    LOW_BATTERY_THRESHOLD_PCT,
    PETROL_MAINTENANCE_INR_PER_KM,
    PETROL_PRICE_INR_PER_LITER,
    PETROL_SCOOTER_LITERS_PER_KM,
    PREP_MINUTES,
    RIDER_AVAILABILITY_STATES,
    SAFETY_BUFFER_PCT,
    SHIFTS_PER_DAY,
    SIM_STEP_PROGRESS_PCT,
    SIM_TICK_INTERVAL_SECONDS,
    SIMULATION_CLOCK_START_MIN,
    SIMULATION_NOTICE,
    STOP_HANDOFF_MINUTES,
    area_info,
    battery_drop_for_distance,
    battery_pct_per_km,
    haversine_km,
    hhmm_to_minutes,
    interpolate_polyline,
    minutes_to_hhmm,
    road_distance_km,
    station_coords,
    vehicle_code,
)
from .models import ChargingSchedule, ChargingStation, Delivery, RiderLocation, Route, User, Vehicle
from .ws_hub import ws_hub

STATE_FILE = Path(__file__).resolve().parent / "platform_state.json"
MAX_EVENTS = 60
MIN_SIM_STEP_COOLDOWN_SEC = 0.6

DEFAULT_BUSINESS_ASSUMPTIONS: Dict[str, Any] = {
    "fleet_size": 5,
    "avg_daily_deliveries": 40,
    "operating_km_per_shift": None,  # None = auto-derived from current live shift routes
    "electricity_rate_inr_per_kwh": ELECTRICITY_RATE_INR_PER_KWH,
    "petrol_price_inr_per_liter": PETROL_PRICE_INR_PER_LITER,
    "ev_efficiency_kwh_per_km": 0.051,
    "petrol_liters_per_km": PETROL_SCOOTER_LITERS_PER_KM,
    "ev_maintenance_inr_per_km": EV_MAINTENANCE_INR_PER_KM,
    "petrol_maintenance_inr_per_km": PETROL_MAINTENANCE_INR_PER_KM,
    "shifts_per_day": SHIFTS_PER_DAY,
    "operating_days_per_month": DAYS_PER_MONTH,
    "operating_days_per_year": DAYS_PER_YEAR,
}

SIM_STORY_STEPS = [
    "Fleet & Nagpur hub initialized (E1–E5 + 5 riders).",
    "Simulated POS & online orders arrived automatically.",
    "Nearby orders grouped using geographical distance & payload checks.",
    "Routes sequenced via Nearest-Neighbor + 2-opt heuristic (round-trip validated).",
    "Eligible EVs + Available riders evaluated (battery reserve, payload & deadline).",
    "Rider receives order invitation with Accept / Decline options.",
    "Rider accepts assignment (or declines for exception → auto-reassigned).",
    "Rider starts delivery — EV glides along Nagpur route & battery drains.",
    "EV reaches drop location (Arrived) — rider confirms handoff (Delivered).",
    "Low-battery EV charges safely to 80% health cap; business analytics update live.",
]


def _hhmmss() -> str:
    return datetime.now().strftime("%H:%M:%S")


def _sequence_round_trip_km(order_list: List[Delivery]) -> Tuple[float, float, float]:
    """Return (outbound_km, return_to_hub_km, round_trip_km) for an exact sequence."""
    if not order_list:
        return 0.0, 0.0, 0.0
    cur_lat, cur_lng = DEPOT["lat"], DEPOT["lng"]
    outbound = 0.0
    for idx, o in enumerate(order_list):
        info = area_info(o.customer_zone)
        leg = o.distance_from_shop_km if idx == 0 else road_distance_km(cur_lat, cur_lng, info["lat"], info["lng"])
        outbound += leg
        cur_lat, cur_lng = info["lat"], info["lng"]
    ret_km = road_distance_km(cur_lat, cur_lng, DEPOT["lat"], DEPOT["lng"])
    return round(outbound, 2), round(ret_km, 2), round(outbound + ret_km, 2)


def _two_opt_improve(order_list: List[Delivery]) -> List[Delivery]:
    """Deterministic 2-opt swap refinement minimizing total round-trip distance.

    NOTE: Nearest-Neighbor + 2-opt is a fast deterministic heuristic, NOT a
    guarantee of global optimality for large TSP instances.
    """
    if len(order_list) < 3:
        return list(order_list)
    best = list(order_list)
    _, _, best_dist = _sequence_round_trip_km(best)
    improved = True
    passes = 0
    while improved and passes < 12:
        improved = False
        passes += 1
        for i in range(len(best) - 1):
            for j in range(i + 1, len(best)):
                cand = best[:i] + list(reversed(best[i : j + 1])) + best[j + 1 :]
                _, _, cand_dist = _sequence_round_trip_km(cand)
                if cand_dist + 1e-6 < best_dist:
                    best = cand
                    best_dist = cand_dist
                    improved = True
    return best


def _optimize_route(order_list: List[Delivery]) -> Dict[str, Any]:
    """Sequence deliveries using Nearest-Neighbor + 2-opt with honest before/after metrics."""
    original_ids = [o.delivery_id for o in order_list]
    orig_out, orig_ret, orig_round = _sequence_round_trip_km(order_list)

    # Naive separate-delivery baseline (each order dispatched individually from depot & back)
    separate_outbound_km = round(sum(o.distance_from_shop_km for o in order_list), 2)
    separate_round_trip_km = round(sum(o.distance_from_shop_km * 2.0 for o in order_list), 2)

    # Step 1: Nearest-Neighbor construction starting at Sitabuldi Hub
    unvisited = list(order_list)
    nn_ordered: List[Delivery] = []
    cur_lat, cur_lng = DEPOT["lat"], DEPOT["lng"]
    while unvisited:
        best = min(
            unvisited,
            key=lambda o: road_distance_km(
                cur_lat, cur_lng, area_info(o.customer_zone)["lat"], area_info(o.customer_zone)["lng"]
            ),
        )
        info = area_info(best.customer_zone)
        nn_ordered.append(best)
        unvisited.remove(best)
        cur_lat, cur_lng = info["lat"], info["lng"]

    # Step 2: 2-opt local refinement
    ordered = _two_opt_improve(nn_ordered)
    opt_out, opt_ret, opt_round = _sequence_round_trip_km(ordered)

    waypoints: List[Dict[str, Any]] = [{"lat": DEPOT["lat"], "lng": DEPOT["lng"], "label": DEPOT["name"]}]
    for o in ordered:
        info = area_info(o.customer_zone)
        waypoints.append({"lat": info["lat"], "lng": info["lng"], "label": info["area"], "order_id": o.delivery_id})

    # Compare optimized grouped round-trip vs naive separate round-trip (real calculated savings)
    saved_vs_separate = round(max(0.0, separate_round_trip_km - opt_round), 2)
    reduction_vs_separate_pct = round((saved_vs_separate / max(0.01, separate_round_trip_km)) * 100.0, 1)
    saved_vs_input_seq = round(max(0.0, orig_round - opt_round), 2)

    # Duration estimate (prep + urban travel + per-stop handoff)
    travel_minutes = (opt_out / max(1.0, AVG_URBAN_SPEED_KMPH)) * 60.0
    est_duration_min = int(round(PREP_MINUTES + travel_minutes + STOP_HANDOFF_MINUTES * len(ordered)))
    earliest_deadline = min((o.deadline_time for o in ordered), default="19:30")
    eta_time = minutes_to_hhmm(SIMULATION_CLOCK_START_MIN + est_duration_min)
    deadline_min = hhmm_to_minutes(earliest_deadline)
    slack_min = deadline_min - (SIMULATION_CLOCK_START_MIN + est_duration_min)
    deadline_feasible = slack_min >= -2  # allow tiny 2-min rounding tolerance

    return {
        "ordered": ordered,
        "waypoints": waypoints,
        "original_order_ids": original_ids,
        "original_outbound_km": orig_out,
        "original_return_km": orig_ret,
        "original_sequence_round_trip_km": orig_round,
        "naive_distance_km": separate_outbound_km,
        "separate_round_trip_km": separate_round_trip_km,
        "total_distance_km": opt_out,
        "return_to_hub_km": opt_ret,
        "round_trip_distance_km": opt_round,
        "distance_saved_km": saved_vs_separate,
        "reduction_pct": reduction_vs_separate_pct,
        "sequence_improvement_km": saved_vs_input_seq,
        "estimated_duration_minutes": est_duration_min,
        "earliest_deadline": earliest_deadline,
        "eta_time": eta_time,
        "slack_minutes": slack_min,
        "deadline_feasible": deadline_feasible,
        "optimization_method": "Nearest-Neighbor + 2-opt heuristic",
    }


class PlatformEngine:
    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._last_sim_step_mono: float = 0.0

        self.sim_mode_active: bool = False
        self.sim_running: bool = False
        self.sim_tick: int = 0
        self.sim_story_index: int = 0
        self.intake_cursor: int = 0
        self.next_group_num: int = 1
        self.next_event_id: int = 1
        self.next_issue_id: int = 1

        self.order_meta: Dict[str, Dict[str, Any]] = {}
        self.groups: Dict[str, Dict[str, Any]] = {}
        self.ev_meta: Dict[str, Dict[str, Any]] = {}
        self.rider_meta: Dict[str, Dict[str, Any]] = {}
        self.assignment_history: List[Dict[str, Any]] = []
        self.issues: List[Dict[str, Any]] = []
        self.events: List[Dict[str, Any]] = []
        self.alerted_low_battery: List[str] = []
        self.total_reassignments: int = 0
        self.last_decline_ev_exclusions: Dict[str, List[str]] = {}
        self.business_assumptions: Dict[str, Any] = dict(DEFAULT_BUSINESS_ASSUMPTIONS)

    def log_event(
        self,
        message: str,
        level: str = "info",
        category: str = "system",
        ev_code: Optional[str] = None,
        order_id: Optional[int] = None,
        group_id: Optional[str] = None,
        rider_id: Optional[int] = None,
    ) -> Dict[str, Any]:
        with self._lock:
            if self.events and self.events[0]["message"] == message:
                return self.events[0]
            entry = {
                "id": self.next_event_id,
                "timestamp": _hhmmss(),
                "level": level,
                "category": category,
                "vehicle_code": ev_code,
                "order_id": order_id,
                "group_id": group_id,
                "rider_id": rider_id,
                "message": message,
            }
            self.next_event_id += 1
            self.events.insert(0, entry)
            self.events = self.events[:MAX_EVENTS]
            return entry

    def save(self) -> None:
        with self._lock:
            data = {
                "sim_mode_active": self.sim_mode_active,
                "sim_running": self.sim_running,
                "sim_tick": self.sim_tick,
                "sim_story_index": self.sim_story_index,
                "intake_cursor": self.intake_cursor,
                "next_group_num": self.next_group_num,
                "next_event_id": self.next_event_id,
                "next_issue_id": self.next_issue_id,
                "order_meta": self.order_meta,
                "groups": self.groups,
                "ev_meta": self.ev_meta,
                "rider_meta": self.rider_meta,
                "assignment_history": self.assignment_history,
                "issues": self.issues,
                "events": self.events,
                "alerted_low_battery": self.alerted_low_battery,
                "total_reassignments": self.total_reassignments,
                "last_decline_ev_exclusions": self.last_decline_ev_exclusions,
                "business_assumptions": self.business_assumptions,
            }
            payload = json.dumps(data, indent=2)
            try:
                fd, tmp_path = tempfile.mkstemp(prefix=".everoute_state_", suffix=".tmp", dir=str(STATE_FILE.parent))
                try:
                    with os.fdopen(fd, "w", encoding="utf-8") as fh:
                        fh.write(payload)
                    os.replace(tmp_path, STATE_FILE)
                except Exception:
                    if os.path.exists(tmp_path):
                        os.unlink(tmp_path)
                    raise
            except Exception:
                pass

    def load(self) -> bool:
        with self._lock:
            if not STATE_FILE.exists():
                return False
            try:
                raw = json.loads(STATE_FILE.read_text(encoding="utf-8"))
                self.sim_mode_active = bool(raw.get("sim_mode_active", False))
                self.sim_running = bool(raw.get("sim_running", False))
                self.sim_tick = int(raw.get("sim_tick", 0))
                self.sim_story_index = int(raw.get("sim_story_index", 0))
                self.intake_cursor = int(raw.get("intake_cursor", 0))
                self.next_group_num = int(raw.get("next_group_num", 1))
                self.next_event_id = int(raw.get("next_event_id", 1))
                self.next_issue_id = int(raw.get("next_issue_id", 1))
                self.order_meta = dict(raw.get("order_meta", {}))
                self.groups = dict(raw.get("groups", {}))
                self.ev_meta = dict(raw.get("ev_meta", {}))
                self.rider_meta = dict(raw.get("rider_meta", {}))
                self.assignment_history = list(raw.get("assignment_history", []))
                self.issues = list(raw.get("issues", []))
                self.events = list(raw.get("events", []))
                self.alerted_low_battery = list(raw.get("alerted_low_battery", []))
                self.total_reassignments = int(raw.get("total_reassignments", 0))
                self.last_decline_ev_exclusions = dict(raw.get("last_decline_ev_exclusions", {}))
                loaded_assump = dict(DEFAULT_BUSINESS_ASSUMPTIONS)
                if isinstance(raw.get("business_assumptions"), dict):
                    loaded_assump.update(raw["business_assumptions"])
                self.business_assumptions = loaded_assump
                return True
            except Exception:
                return False

    def init_state(self, db: Session, is_demo_reset: bool = False) -> None:
        with self._lock:
            self._last_sim_step_mono = 0.0
            self.sim_mode_active = False
            self.sim_running = False
            self.sim_tick = 0
            self.sim_story_index = 0
            self.intake_cursor = 0
            self.next_group_num = 1
            self.next_event_id = 1
            self.next_issue_id = 1
            self.order_meta = {}
            self.groups = {}
            self.ev_meta = {}
            self.rider_meta = {}
            self.assignment_history = []
            self.issues = []
            self.events = []
            self.alerted_low_battery = []
            self.total_reassignments = 0
            self.last_decline_ev_exclusions = {}
            self.business_assumptions = dict(DEFAULT_BUSINESS_ASSUMPTIONS)

            evs = db.query(Vehicle).order_by(Vehicle.vehicle_id).all()
            riders = db.query(User).filter(User.role == "rider").order_by(User.user_id).all()
            orders = db.query(Delivery).order_by(Delivery.delivery_id).all()
            rider_by_ev = {u.assigned_vehicle_id: u for u in riders}
            ev_by_id = {v.vehicle_id: v for v in evs}
            orders_by_ev = {o.assigned_vehicle_id: o for o in orders if o.assigned_vehicle_id}

            # Match exact Nagpur starting positions in seed.ensure_rider_locations()
            start_positions = {
                1: {"lat": area_info("Dharampeth")["lat"], "lng": area_info("Dharampeth")["lng"], "label": "Dharampeth Station"},
                2: {"lat": area_info("Sadar")["lat"], "lng": area_info("Sadar")["lng"], "label": "Sadar Bazar"},
                3: {"lat": area_info("Gokulpeth")["lat"], "lng": area_info("Gokulpeth")["lng"], "label": "Gokulpeth"},
                4: {"lat": DEPOT["lat"] + 0.0025, "lng": DEPOT["lng"] + 0.0022, "label": DEPOT["name"]},
                5: {"lat": DEPOT["lat"] - 0.0012, "lng": DEPOT["lng"] - 0.0010, "label": "Sitabuldi Charging Bay"},
            }

            for u in riders:
                ev_id = u.assigned_vehicle_id
                v_obj = ev_by_id.get(ev_id)
                has_ord = ev_id in orders_by_ev
                avail, reason = "Available", None
                if v_obj and v_obj.current_soc_percent <= LOW_BATTERY_THRESHOLD_PCT:
                    avail, reason = "Temporarily Unavailable", f"Assigned EV ({vehicle_code(ev_id)}) battery below 20% safety threshold"
                elif has_ord and v_obj and v_obj.status == "On Delivery":
                    avail, reason = "Busy", "Currently executing delivery"
                elif has_ord:
                    avail, reason = "Available", "Invitation pending acceptance"
                self.rider_meta[str(u.user_id)] = {
                    "user_id": u.user_id,
                    "name": u.name,
                    "assigned_vehicle_id": ev_id,
                    "assigned_vehicle_code": vehicle_code(ev_id) if ev_id else None,
                    "availability": avail,
                    "availability_reason": reason,
                    "completed_count": 0,
                    "accepted_count": 1 if (has_ord and v_obj and v_obj.status == "On Delivery") else 0,
                    "declined_count": 0,
                    "distance_km": 0.0,
                }

            for o in orders:
                if o.status == "On Delivery":
                    stage, src = "On Delivery", "POS_Sim"
                elif o.status == "Assigned":
                    stage, src = "Awaiting Rider Acceptance", "Online_Sim"
                else:
                    stage, src = "Incoming", ("POS_Sim" if o.delivery_id % 2 == 0 else "Online_Sim")
                self.order_meta[str(o.delivery_id)] = {
                    "lifecycle": stage,
                    "source": src,
                    "instructions": "Ring doorbell once; call on arrival" if o.delivery_id % 2 else "Leave safely at main gate",
                    "group_id": None,
                    "sequence_index": 1 if o.assigned_vehicle_id else None,
                    "assignment_reason": None,
                }

            preset_progress = {1: 45.0, 2: 30.0, 3: 0.0, 4: 0.0, 5: 0.0}
            preset_initial = {v.vehicle_id: v.current_soc_percent for v in evs}

            for v in evs:
                vcode = vehicle_code(v.vehicle_id)
                o = orders_by_ev.get(v.vehicle_id)
                prog = preset_progress.get(v.vehicle_id, 0.0) if o else 0.0
                if o:
                    opt = _optimize_route([o])
                    wps = opt["waypoints"]
                    total_km = opt["total_distance_km"]
                    gid = f"GRP-{self.next_group_num}"
                    self.next_group_num += 1
                    _, rt_drop = battery_drop_for_distance(opt["round_trip_distance_km"], v.battery_capacity_kwh, v.efficiency_kwh_per_km)
                    reason = (
                        f"{vcode} selected: Available, initial SOC {preset_initial[v.vehicle_id]:.0f}% "
                        f"(round-trip {opt['round_trip_distance_km']} km uses ~{rt_drop:.1f}% — meets 20%+5% reserve), "
                        f"fits {o.box_count}/{v.max_payload_boxes} boxes."
                    )
                    self.groups[gid] = {
                        "group_id": gid,
                        "order_ids": [o.delivery_id],
                        "original_order_ids": opt["original_order_ids"],
                        "zones": [o.customer_zone],
                        "total_boxes": o.box_count,
                        "total_distance_km": total_km,
                        "return_to_hub_km": opt["return_to_hub_km"],
                        "round_trip_distance_km": opt["round_trip_distance_km"],
                        "naive_distance_km": opt["naive_distance_km"],
                        "separate_round_trip_km": opt["separate_round_trip_km"],
                        "original_sequence_round_trip_km": opt["original_sequence_round_trip_km"],
                        "distance_saved_km": opt["distance_saved_km"],
                        "reduction_pct": opt["reduction_pct"],
                        "estimated_duration_minutes": opt["estimated_duration_minutes"],
                        "earliest_deadline": opt["earliest_deadline"],
                        "eta_time": opt["eta_time"],
                        "deadline_feasible": opt["deadline_feasible"],
                        "optimization_method": opt["optimization_method"],
                        "waypoints": wps,
                        "vehicle_code": vcode,
                        "rider_name": rider_by_ev[v.vehicle_id].name if v.vehicle_id in rider_by_ev else None,
                        "explanation": f"Single order #{o.delivery_id} ({o.customer_zone}, {total_km} km outbound / {opt['round_trip_distance_km']} km round-trip) assigned to {vcode}.",
                        "decision_summary": reason,
                        "decision_matrix": [],
                    }
                    self.order_meta[str(o.delivery_id)]["group_id"] = gid
                    travelled = round((prog / 100.0) * total_km, 2)
                    prev_pos = interpolate_polyline(wps, max(0.0, prog - SIM_STEP_PROGRESS_PCT))
                    curr_pos = interpolate_polyline(wps, prog)
                    dest = wps[-1]
                    self.order_meta[str(o.delivery_id)]["assignment_reason"] = reason
                else:
                    gid, wps, total_km, travelled = None, [], 0.0, 0.0
                    prev_pos = dict(start_positions.get(v.vehicle_id, {"lat": DEPOT["lat"], "lng": DEPOT["lng"], "label": DEPOT["name"]}))
                    curr_pos = dict(prev_pos)
                    dest, reason = None, None

                used_kwh, used_pct = battery_drop_for_distance(travelled, v.battery_capacity_kwh, v.efficiency_kwh_per_km)
                low = v.current_soc_percent <= LOW_BATTERY_THRESHOLD_PCT
                self.ev_meta[vcode] = {
                    "initial_battery_percent": preset_initial.get(v.vehicle_id, v.current_soc_percent),
                    "progress_percent": prog,
                    "total_distance_km": total_km,
                    "distance_travelled_km": travelled,
                    "remaining_distance_km": round(max(0.0, total_km - travelled), 2),
                    "estimated_consumed_kwh": used_kwh,
                    "estimated_consumed_pct": used_pct,
                    "previous_location": prev_pos,
                    "current_location": curr_pos,
                    "destination": dest,
                    "route_waypoints": wps,
                    "group_id": gid,
                    "assignment_reason": reason,
                    "low_battery_warning": low,
                    "low_battery_reason": (
                        f"{vcode} is at {v.current_soc_percent:.1f}% battery (below 20% safety threshold). Recharge to 80% before dispatch."
                        if low else None
                    ),
                }
                if low:
                    self.alerted_low_battery.append(vcode)

            self.assignment_history = []
            for o in orders:
                if o.assigned_vehicle_id:
                    r_u = rider_by_ev.get(o.assigned_vehicle_id)
                    self.assignment_history.append({
                        "timestamp": _hhmmss(),
                        "order_id": o.delivery_id,
                        "group_id": self.order_meta[str(o.delivery_id)].get("group_id") or f"ORD-{o.delivery_id}",
                        "vehicle_code": vehicle_code(o.assigned_vehicle_id),
                        "rider_name": r_u.name if r_u else "Rider",
                        "action": "Accepted" if o.status == "On Delivery" else "Invited",
                        "reason": "Active fleet delivery" if o.status == "On Delivery" else "Awaiting rider acceptance",
                    })

            self.log_event("Warning: E5 battery is 18.0% (below 20% safety threshold). Charging booked at Sitabuldi Fast Bay Port 1.", level="warning", category="battery", ev_code="E5", rider_id=6)
            self.log_event("E1 (Dharampeth), E2 (Sadar), E3 (Gokulpeth) & E4 (Sitabuldi) are ALL Available for proximity-based assignment.", level="success", category="system")
            self.log_event("Everoute Nagpur operational workspace ready." if is_demo_reset else "Everoute Nagpur operational workspace initialized.", level="success", category="system")
            self.save()

    def ensure_ready(self, db: Session) -> None:
        with self._lock:
            if len(self.ev_meta) == 5 and len(self.rider_meta) > 0:
                return
            if not self.load() or len(self.ev_meta) != 5 or len(self.rider_meta) == 0:
                self.init_state(db)

    def intake_orders(self, db: Session, count: int = 2, custom_order: Optional[Dict[str, Any]] = None) -> List[Dict[str, Any]]:
        with self._lock:
            self.ensure_ready(db)
            created = []
            items = [custom_order] if custom_order else [
                INCOMING_ORDER_POOL[(self.intake_cursor + i) % len(INCOMING_ORDER_POOL)]
                for i in range(max(1, min(4, count)))
            ]
            if not custom_order:
                self.intake_cursor = (self.intake_cursor + len(items)) % len(INCOMING_ORDER_POOL)

            for item in items:
                zone_raw = str(item.get("customer_zone", "Dharampeth")).strip()
                info = area_info(zone_raw)
                boxes = int(item.get("box_count", 2))
                if boxes < 1 or boxes > 20:
                    raise ValueError("box_count must be between 1 and 20.")
                dist_km = float(item.get("distance_from_shop_km", info["distance_km"]))
                if dist_km <= 0 or dist_km > 50:
                    raise ValueError("distance_from_shop_km must be between 0 and 50 km.")
                d = Delivery(
                    customer_zone=info["area"],
                    distance_from_shop_km=round(dist_km, 2),
                    box_count=boxes,
                    deadline_time=str(item.get("deadline_time", "18:50")),
                    status="Pending",
                )
                db.add(d)
                db.flush()
                src = str(item.get("source", "POS_Sim"))
                self.order_meta[str(d.delivery_id)] = {
                    "lifecycle": "Incoming",
                    "source": src,
                    "instructions": str(item.get("instructions", "Standard contactless delivery")),
                    "group_id": None,
                    "sequence_index": None,
                    "assignment_reason": None,
                }
                created.append({"delivery_id": d.delivery_id, "zone": d.customer_zone, "source": src, "boxes": d.box_count})
                self.log_event(f"New order #{d.delivery_id} received via {src} ({d.customer_zone}, {d.box_count} boxes, {d.distance_from_shop_km} km).", level="info", category="intake", order_id=d.delivery_id)
            db.commit()
            self.save()
            return created

    def group_pending_orders(self, db: Session) -> List[Dict[str, Any]]:
        with self._lock:
            self.ensure_ready(db)
            pending = db.query(Delivery).filter(Delivery.status == "Pending", Delivery.assigned_vehicle_id.is_(None)).order_by(Delivery.delivery_id.asc()).all()
            ungrouped = [
                o for o in pending
                if not self.order_meta.get(str(o.delivery_id), {}).get("group_id")
                or self.groups.get(self.order_meta[str(o.delivery_id)]["group_id"], {}).get("vehicle_code") is None
            ]
            stale_gids = [gid for gid, g in self.groups.items() if g.get("vehicle_code") is None]
            for gid in stale_gids:
                for oid in self.groups[gid]["order_ids"]:
                    if str(oid) in self.order_meta:
                        self.order_meta[str(oid)]["group_id"] = None
                        self.order_meta[str(oid)]["sequence_index"] = None
                del self.groups[gid]

            if not ungrouped:
                return []

            max_payload = max((v.max_payload_boxes for v in db.query(Vehicle).all()), default=10)
            remaining = list(ungrouped)
            new_groups: List[Dict[str, Any]] = []

            while remaining:
                seed_order = remaining.pop(0)
                s_info = area_info(seed_order.customer_zone)
                cluster = [seed_order]
                boxes = seed_order.box_count
                still_left = []
                for cand in remaining:
                    c_info = area_info(cand.customer_zone)
                    dist_between = haversine_km(s_info["lat"], s_info["lng"], c_info["lat"], c_info["lng"])
                    if len(cluster) < GROUP_MAX_ORDERS and dist_between <= GROUP_MAX_RADIUS_KM and (boxes + cand.box_count) <= max_payload:
                        cluster.append(cand)
                        boxes += cand.box_count
                    else:
                        still_left.append(cand)
                remaining = still_left

                opt = _optimize_route(cluster)
                ordered = opt["ordered"]
                gid = f"GRP-{self.next_group_num}"
                self.next_group_num += 1
                zones = list(dict.fromkeys(o.customer_zone for o in ordered))

                explanation = (
                    f"Grouped {len(ordered)} nearby orders ({', '.join(zones)}) within {GROUP_MAX_RADIUS_KM} km using {opt['optimization_method']}. "
                    f"Round-trip: {opt['round_trip_distance_km']} km vs {opt['separate_round_trip_km']} km separate "
                    f"(saved {opt['distance_saved_km']} km / {opt['reduction_pct']}%). Est. {opt['estimated_duration_minutes']} min (ETA {opt['eta_time']})."
                    if len(ordered) > 1
                    else f"Individual order #{ordered[0].delivery_id} ({zones[0]}, {opt['total_distance_km']} km outbound / {opt['round_trip_distance_km']} km round-trip) — no nearby orders within {GROUP_MAX_RADIUS_KM} km."
                )
                if len(ordered) > 1:
                    self.log_event(
                        f"Orders {', '.join('#' + str(o.delivery_id) for o in ordered)} grouped into {gid} ({', '.join(zones)}) — saved {opt['distance_saved_km']} km ({opt['reduction_pct']}%) round-trip.",
                        level="success", category="grouping", group_id=gid,
                    )

                g_record = {
                    "group_id": gid,
                    "order_ids": [o.delivery_id for o in ordered],
                    "original_order_ids": opt["original_order_ids"],
                    "zones": zones,
                    "total_boxes": boxes,
                    "total_distance_km": opt["total_distance_km"],
                    "return_to_hub_km": opt["return_to_hub_km"],
                    "round_trip_distance_km": opt["round_trip_distance_km"],
                    "naive_distance_km": opt["naive_distance_km"],
                    "separate_round_trip_km": opt["separate_round_trip_km"],
                    "original_sequence_round_trip_km": opt["original_sequence_round_trip_km"],
                    "distance_saved_km": opt["distance_saved_km"],
                    "reduction_pct": opt["reduction_pct"],
                    "estimated_duration_minutes": opt["estimated_duration_minutes"],
                    "earliest_deadline": opt["earliest_deadline"],
                    "eta_time": opt["eta_time"],
                    "deadline_feasible": opt["deadline_feasible"],
                    "optimization_method": opt["optimization_method"],
                    "waypoints": opt["waypoints"],
                    "vehicle_code": None,
                    "rider_name": None,
                    "explanation": explanation,
                    "decision_summary": None,
                    "decision_matrix": [],
                }
                self.groups[gid] = g_record
                new_groups.append(g_record)

                for idx, o in enumerate(ordered, start=1):
                    o.route_sequence_order = idx
                    meta = self.order_meta.setdefault(str(o.delivery_id), {"source": "POS_Sim", "instructions": ""})
                    meta["group_id"] = gid
                    meta["sequence_index"] = idx
                    meta["lifecycle"] = "Pending Allocation" if meta.get("lifecycle") not in ("Reassignment Required",) else "Reassignment Required"

            db.commit()
            self.save()
            return new_groups

    def _evaluate_candidates(
        self,
        db: Session,
        g: Dict[str, Any],
        preferred_ev_code: Optional[str] = None,
        exclude_rider_ids: Optional[Set[int]] = None,
    ) -> Tuple[List[Dict[str, Any]], List[Tuple[Tuple, Vehicle, Optional[User], float, float, float]]]:
        """Evaluate every EV against all hard constraints and return structured matrix."""
        evs = db.query(Vehicle).order_by(Vehicle.vehicle_id).all()
        riders = db.query(User).filter(User.role == "rider").all()
        rider_by_ev = {u.assigned_vehicle_id: u for u in riders}
        excluded_rids = set(exclude_rider_ids or set())
        for oid in g["order_ids"]:
            for rid_str in self.last_decline_ev_exclusions.get(str(oid), []):
                excluded_rids.add(int(rid_str))

        round_trip_km = float(g.get("round_trip_distance_km") or round(g["total_distance_km"] * 2.0, 2))
        outbound_km = float(g["total_distance_km"])
        deadline_ok = bool(g.get("deadline_feasible", True))
        min_required_soc = LOW_BATTERY_THRESHOLD_PCT + SAFETY_BUFFER_PCT  # 25.0%

        code_filter = preferred_ev_code.strip().upper() if preferred_ev_code else None
        matrix: List[Dict[str, Any]] = []
        eligible: List[Tuple[Tuple, Vehicle, Optional[User], float, float, float]] = []

        for v in evs:
            vcode = vehicle_code(v.vehicle_id)
            if code_filter and vcode != code_filter:
                continue
            rider = rider_by_ev.get(v.vehicle_id)
            r_avail = self.rider_meta.get(str(rider.user_id), {}).get("availability", "Available") if rider else "Unavailable"
            est_out_kwh, est_out_drop = battery_drop_for_distance(outbound_km, v.battery_capacity_kwh, v.efficiency_kwh_per_km)
            est_rt_kwh, est_rt_drop = battery_drop_for_distance(round_trip_km, v.battery_capacity_kwh, v.efficiency_kwh_per_km)
            est_rem_soc = round(v.current_soc_percent - est_rt_drop, 1)
            cur = self.ev_meta.get(vcode, {}).get("current_location", DEPOT)
            dist_to_hub = round(haversine_km(cur["lat"], cur["lng"], DEPOT["lat"], DEPOT["lng"]), 2)

            checks = {
                "vehicle_available": v.status == "Available",
                "rider_available": bool(rider and rider.user_id not in excluded_rids and r_avail == "Available"),
                "battery_above_threshold": v.current_soc_percent > LOW_BATTERY_THRESHOLD_PCT,
                "payload_ok": v.max_payload_boxes >= g["total_boxes"],
                "round_trip_reserve_ok": est_rem_soc >= min_required_soc,
                "deadline_feasible": deadline_ok,
            }
            reasons: List[str] = []
            if not checks["vehicle_available"]:
                reasons.append(f"Vehicle unavailable ({v.status})")
            if not rider:
                reasons.append("No rider assigned")
            elif rider.user_id in excluded_rids:
                reasons.append(f"Rider {rider.name} previously declined this order")
            elif r_avail != "Available":
                reasons.append(f"Rider {rider.name} is {r_avail}")
            if not checks["battery_above_threshold"]:
                reasons.append(f"Low battery ({v.current_soc_percent:.1f}% ≤ {LOW_BATTERY_THRESHOLD_PCT:.0f}% threshold)")
            if not checks["payload_ok"]:
                reasons.append(f"Payload exceeded ({v.max_payload_boxes} < {g['total_boxes']} boxes)")
            if checks["battery_above_threshold"] and not checks["round_trip_reserve_ok"]:
                reasons.append(
                    f"Round-trip reserve violated (est. {est_rem_soc:.1f}% remaining < {min_required_soc:.0f}% min reserve after {round_trip_km} km)"
                )
            if not checks["deadline_feasible"]:
                reasons.append(
                    f"Delivery deadline infeasible (ETA {g.get('eta_time')} past {g.get('earliest_deadline')})"
                )

            passed = all(checks.values())
            matrix.append({
                "vehicle_code": vcode,
                "model_name": v.model_name,
                "rider_name": rider.name if rider else "Unassigned",
                "rider_availability": r_avail,
                "current_soc_percent": round(v.current_soc_percent, 1),
                "distance_to_hub_km": dist_to_hub,
                "est_outbound_kwh": est_out_kwh,
                "est_outbound_drop_pct": est_out_drop,
                "est_round_trip_kwh": est_rt_kwh,
                "est_round_trip_drop_pct": est_rt_drop,
                "est_remaining_soc_pct": est_rem_soc,
                "min_required_soc_pct": min_required_soc,
                "max_payload_boxes": v.max_payload_boxes,
                "required_boxes": g["total_boxes"],
                "checks": checks,
                "passed": passed,
                "selected": False,
                "rejection_reasons": reasons,
            })
            if passed:
                score = (dist_to_hub, est_rt_kwh, -v.current_soc_percent, v.vehicle_id)
                eligible.append((score, v, rider, est_rt_kwh, est_rt_drop, est_out_drop))

        eligible.sort(key=lambda item: item[0])
        return matrix, eligible

    def allocate_group(
        self,
        db: Session,
        group_id: str,
        preferred_ev_code: Optional[str] = None,
        exclude_rider_ids: Optional[Set[int]] = None,
    ) -> Tuple[bool, str]:
        with self._lock:
            self.ensure_ready(db)
            g = self.groups.get(group_id)
            if not g:
                return False, f"Group {group_id} not found."
            if g.get("vehicle_code"):
                return False, f"{group_id} is already assigned to {g['vehicle_code']}."

            if preferred_ev_code:
                code_u = preferred_ev_code.strip().upper()
                valid_codes = {vehicle_code(v.vehicle_id) for v in db.query(Vehicle).all()}
                if code_u not in valid_codes:
                    return False, f"Vehicle {code_u} does not exist."

            orders = db.query(Delivery).filter(Delivery.delivery_id.in_(g["order_ids"])).all()
            matrix, eligible = self._evaluate_candidates(db, g, preferred_ev_code, exclude_rider_ids)
            g["decision_matrix"] = matrix

            if not eligible:
                summary_reasons = [f"{row['vehicle_code']}: {', '.join(row['rejection_reasons'])}" for row in matrix]
                msg = f"{group_id} kept pending — " + ("; ".join(summary_reasons) if summary_reasons else "no feasible EV + Rider combination available.")
                g["decision_summary"] = msg
                for o in orders:
                    self.order_meta[str(o.delivery_id)]["lifecycle"] = "Pending Allocation"
                self.log_event(msg, level="warning", category="allocation", group_id=group_id)
                self.save()
                return False, msg

            _, chosen, rider, est_rt_kwh, est_rt_drop, est_out_drop = eligible[0]
            vcode = vehicle_code(chosen.vehicle_id)
            rider_name = rider.name if rider else "Unassigned"
            round_trip_km = float(g.get("round_trip_distance_km") or round(g["total_distance_km"] * 2.0, 2))
            rem_soc = round(chosen.current_soc_percent - est_rt_drop, 1)

            for row in matrix:
                if row["vehicle_code"] == vcode:
                    row["selected"] = True

            rejected_short = [
                f"{row['vehicle_code']} ({row['rejection_reasons'][0]})"
                for row in matrix if not row["passed"] and row["rejection_reasons"]
            ]
            reason = (
                f"{vcode} ({rider_name}) selected: Available, SOC {chosen.current_soc_percent:.1f}% "
                f"(round-trip {round_trip_km} km uses ~{est_rt_drop:.1f}% / {est_rt_kwh:.2f} kWh, est. {rem_soc:.1f}% left ≥ 25% reserve), "
                f"fits {g['total_boxes']}/{chosen.max_payload_boxes} boxes, ETA {g.get('eta_time', '—')}."
                + (f" Rejected: {', '.join(rejected_short[:3])}." if rejected_short else "")
            )
            g["decision_summary"] = reason

            chosen.status = "Assigned"
            for o in orders:
                o.assigned_vehicle_id = chosen.vehicle_id
                o.status = "Assigned"
                self.order_meta[str(o.delivery_id)]["lifecycle"] = "Awaiting Rider Acceptance"
                self.order_meta[str(o.delivery_id)]["assignment_reason"] = reason

            db.query(Route).filter(Route.vehicle_id == chosen.vehicle_id).delete()
            db.add(Route(
                vehicle_id=chosen.vehicle_id,
                total_distance_km=round_trip_km,
                estimated_energy_kwh=est_rt_kwh,
                estimated_battery_drop_percent=est_rt_drop,
                is_optimized=True,
            ))
            db.commit()

            g["vehicle_code"], g["rider_name"] = vcode, rider_name
            self.ev_meta[vcode] = {
                "initial_battery_percent": round(chosen.current_soc_percent, 1),
                "progress_percent": 0.0,
                "total_distance_km": g["total_distance_km"],
                "distance_travelled_km": 0.0,
                "remaining_distance_km": g["total_distance_km"],
                "estimated_consumed_kwh": 0.0,
                "estimated_consumed_pct": 0.0,
                "previous_location": dict(g["waypoints"][0]),
                "current_location": dict(g["waypoints"][0]),
                "destination": dict(g["waypoints"][-1]),
                "route_waypoints": g["waypoints"],
                "group_id": group_id,
                "assignment_reason": reason,
                "low_battery_warning": chosen.current_soc_percent <= LOW_BATTERY_THRESHOLD_PCT,
                "low_battery_reason": None,
            }
            if rider:
                self.assignment_history.insert(0, {
                    "timestamp": _hhmmss(),
                    "order_id": g["order_ids"][0],
                    "group_id": group_id,
                    "vehicle_code": vcode,
                    "rider_name": rider_name,
                    "action": "Invited",
                    "reason": reason,
                })

            msg = f"{group_id} ({', '.join('#' + str(i) for i in g['order_ids'])}) offered to {vcode} / {rider_name}. Awaiting rider acceptance."
            self.log_event(msg, level="success", category="rider", ev_code=vcode, group_id=group_id, rider_id=rider.user_id if rider else None)
            self.save()
            return True, msg

    def auto_dispatch_all(self, db: Session) -> Tuple[List[str], List[str]]:
        with self._lock:
            self.group_pending_orders(db)
            assigned, pending_notes = [], []
            for gid, g in list(self.groups.items()):
                if g.get("vehicle_code"):
                    continue
                ok, msg = self.allocate_group(db, gid)
                (assigned.append(gid) if ok else pending_notes.append(msg))
            return assigned, pending_notes

    def set_rider_availability(self, db: Session, user: User, availability: str, reason: Optional[str] = None) -> Tuple[bool, str]:
        with self._lock:
            self.ensure_ready(db)
            if availability not in RIDER_AVAILABILITY_STATES:
                return False, f"Invalid availability '{availability}'."
            meta = self.rider_meta[str(user.user_id)]
            meta["availability"] = availability
            meta["availability_reason"] = reason
            # Sync directly into SQLite RiderLocation so customer order dispatch obeys the same state!
            rloc = db.query(RiderLocation).filter(RiderLocation.rider_user_id == user.user_id).first()
            if rloc:
                if availability in ("Temporarily Unavailable", "Emergency Unavailable"):
                    rloc.is_online = False
                    if not rloc.active_order_code:
                        rloc.availability = "OFFLINE"
                elif availability == "Busy":
                    rloc.is_online = True
                    rloc.availability = "BUSY"
                else:
                    rloc.is_online = True
                    rloc.availability = "BUSY" if rloc.active_order_code else "AVAILABLE"
                db.commit()
            msg = f"Rider {user.name} ({meta.get('assigned_vehicle_code')}) is now {availability}" + (f" ({reason})." if reason else ".")
            self.log_event(msg, level="warning" if "Unavailable" in availability else "info", category="rider", ev_code=meta.get("assigned_vehicle_code"), rider_id=user.user_id)
            self.save()
            ws_hub.broadcast("ecosystem_update", {"event": "rider_availability", "rider_id": user.user_id, "availability": availability}, roles={"manager"}, user_ids={user.user_id})
            return True, msg

    def rider_accept(self, db: Session, user: User, group_id: str) -> Tuple[bool, str]:
        with self._lock:
            self.ensure_ready(db)
            g = self.groups.get(group_id)
            vcode = vehicle_code(user.assigned_vehicle_id) if user.assigned_vehicle_id else None
            if not g or g.get("vehicle_code") != vcode:
                return False, f"{group_id} is not offered to your EV ({vcode})."
            stages = {self.order_meta.get(str(oid), {}).get("lifecycle") for oid in g["order_ids"]}
            if "Awaiting Rider Acceptance" not in stages:
                return False, f"{group_id} is not awaiting acceptance."
            for oid in g["order_ids"]:
                self.order_meta[str(oid)]["lifecycle"] = "Accepted"
            rm = self.rider_meta[str(user.user_id)]
            rm["availability"], rm["availability_reason"] = "Busy", f"Accepted {group_id}"
            rm["accepted_count"] = rm.get("accepted_count", 0) + 1
            self.assignment_history.insert(0, {"timestamp": _hhmmss(), "order_id": g["order_ids"][0], "group_id": group_id, "vehicle_code": vcode, "rider_name": user.name, "action": "Accepted", "reason": "Rider confirmed acceptance"})
            msg = f"{user.name} ({vcode}) accepted {group_id}. Ready to start delivery."
            self.log_event(msg, level="success", category="rider", ev_code=vcode, group_id=group_id, rider_id=user.user_id)
            self.save()
            return True, msg

    def rider_decline(self, db: Session, user: User, group_id: str, reason: str) -> Tuple[bool, str]:
        with self._lock:
            self.ensure_ready(db)
            if reason not in DECLINE_REASONS:
                return False, "Please pick a valid decline reason."
            g = self.groups.get(group_id)
            vcode = vehicle_code(user.assigned_vehicle_id) if user.assigned_vehicle_id else None
            if not g or g.get("vehicle_code") != vcode:
                return False, f"{group_id} is not assigned to your EV ({vcode})."
            stages = {self.order_meta.get(str(oid), {}).get("lifecycle") for oid in g["order_ids"]}
            if not (stages & {"Awaiting Rider Acceptance", "Accepted"}):
                return False, f"{group_id} cannot be declined once delivery has started."

            v = db.query(Vehicle).filter(Vehicle.vehicle_id == user.assigned_vehicle_id).first()
            if v:
                v.status = "Available"
            for oid in g["order_ids"]:
                o = db.query(Delivery).filter(Delivery.delivery_id == oid).first()
                if o:
                    o.assigned_vehicle_id, o.status = None, "Pending"
                self.order_meta[str(oid)]["lifecycle"] = "Reassignment Required"
                excl = self.last_decline_ev_exclusions.setdefault(str(oid), [])
                if str(user.user_id) not in excl:
                    excl.append(str(user.user_id))

            g["vehicle_code"], g["rider_name"] = None, None
            self.ev_meta[vcode].update({"group_id": None, "progress_percent": 0.0, "total_distance_km": 0.0, "distance_travelled_km": 0.0, "remaining_distance_km": 0.0, "destination": None, "route_waypoints": [], "assignment_reason": None})

            rm = self.rider_meta[str(user.user_id)]
            rm["declined_count"] = rm.get("declined_count", 0) + 1
            rm["availability"] = "Emergency Unavailable" if reason in ("Emergency", "Health or safety concern") else ("Temporarily Unavailable" if reason in ("Vehicle issue", "Personal unavailability") else "Available")
            rm["availability_reason"] = reason
            self.assignment_history.insert(0, {"timestamp": _hhmmss(), "order_id": g["order_ids"][0], "group_id": group_id, "vehicle_code": vcode, "rider_name": user.name, "action": "Declined", "reason": reason})
            db.commit()

            self.log_event(f"{user.name} ({vcode}) declined {group_id} (Reason: {reason}). Returned to dispatch for reassignment.", level="warning", category="rider", ev_code=vcode, group_id=group_id, rider_id=user.user_id)
            self.total_reassignments += 1
            ok, reassign_msg = self.allocate_group(db, group_id, exclude_rider_ids={user.user_id})
            full_msg = f"Declined by {user.name} ({reason}). " + (f"Automatically reassigned: {reassign_msg}" if ok else f"Order kept safe as Reassignment Required — {reassign_msg}")
            self.save()
            return True, full_msg

    def rider_start_delivery(self, db: Session, user: User) -> Tuple[bool, str]:
        with self._lock:
            self.ensure_ready(db)
            if user.role != "rider":
                return False, "Only the assigned rider can start a delivery."
            v = db.query(Vehicle).filter(Vehicle.vehicle_id == user.assigned_vehicle_id).first()
            vcode = vehicle_code(v.vehicle_id) if v else None
            t = self.ev_meta.get(vcode, {}) if vcode else {}
            g = self.groups.get(t.get("group_id") or "")
            if not v or not g:
                return False, f"No active delivery group is assigned to {vcode}."
            stages = {self.order_meta.get(str(oid), {}).get("lifecycle") for oid in g["order_ids"]}
            if not (stages & {"Accepted", "Ready for Pickup", "Picked Up"}):
                return False, f"Please accept {g['group_id']} before starting delivery."
            if v.current_soc_percent <= LOW_BATTERY_THRESHOLD_PCT:
                return False, f"Cannot start: {vcode} battery ({v.current_soc_percent:.1f}%) is below 20% safety threshold."

            v.status = "On Delivery"
            for oid in g["order_ids"]:
                o = db.query(Delivery).filter(Delivery.delivery_id == oid).first()
                if o:
                    o.status = "On Delivery"
                self.order_meta[str(oid)]["lifecycle"] = "On Delivery"
            self.rider_meta[str(user.user_id)]["availability"] = "Busy"
            self.rider_meta[str(user.user_id)]["availability_reason"] = f"On Delivery ({g['group_id']})"
            self._apply_ev_progress(v, t, max(8.0, t.get("progress_percent", 0.0)))
            db.commit()
            msg = f"Delivery started by rider {user.name} ({vcode}) for {g['group_id']} ({', '.join(g['zones'])})."
            self.log_event(msg, level="info", category="delivery", ev_code=vcode, group_id=g["group_id"], rider_id=user.user_id)
            self.save()
            return True, msg

    def rider_confirm_arrival(self, db: Session, user: User) -> Tuple[bool, str]:
        with self._lock:
            self.ensure_ready(db)
            v = db.query(Vehicle).filter(Vehicle.vehicle_id == user.assigned_vehicle_id).first()
            vcode = vehicle_code(v.vehicle_id) if v else None
            t = self.ev_meta.get(vcode, {}) if vcode else {}
            g = self.groups.get(t.get("group_id") or "")
            if not v or not g or v.status != "On Delivery":
                return False, f"{vcode} must be On Delivery to confirm arrival."
            self._apply_ev_progress(v, t, 100.0)
            for oid in g["order_ids"]:
                self.order_meta[str(oid)]["lifecycle"] = "Arrived"
            db.commit()
            msg = f"{vcode} ({user.name}) arrived at destination for {g['group_id']}. Waiting for customer handoff confirmation."
            self.log_event(msg, level="info", category="delivery", ev_code=vcode, group_id=g["group_id"], rider_id=user.user_id)
            self.save()
            return True, msg

    def rider_complete_delivery(self, db: Session, user: User) -> Tuple[bool, str]:
        with self._lock:
            self.ensure_ready(db)
            v = db.query(Vehicle).filter(Vehicle.vehicle_id == user.assigned_vehicle_id).first()
            vcode = vehicle_code(v.vehicle_id) if v else None
            t = self.ev_meta.get(vcode, {}) if vcode else {}
            g = self.groups.get(t.get("group_id") or "")
            if not v or not g:
                return False, f"No active delivery found for {vcode}."
            stages = {self.order_meta.get(str(oid), {}).get("lifecycle") for oid in g["order_ids"]}
            if not (stages & {"On Delivery", "Arrived", "Delivery Issue"}):
                return False, "Delivery must be started before marking Delivered."

            self._apply_ev_progress(v, t, 100.0)
            for oid in g["order_ids"]:
                o = db.query(Delivery).filter(Delivery.delivery_id == oid).first()
                if o:
                    o.status = "Delivered"
                self.order_meta[str(oid)]["lifecycle"] = "Delivered"

            rm = self.rider_meta[str(user.user_id)]
            rm["completed_count"] = rm.get("completed_count", 0) + len(g["order_ids"])
            rm["distance_km"] = round(rm.get("distance_km", 0.0) + g["total_distance_km"], 2)
            rm["availability"] = "Temporarily Unavailable" if v.current_soc_percent <= LOW_BATTERY_THRESHOLD_PCT else "Available"
            rm["availability_reason"] = f"{vcode} battery below 20% — charge needed" if v.current_soc_percent <= LOW_BATTERY_THRESHOLD_PCT else None

            v.status = "Available"
            db.commit()
            t.update({"group_id": None, "route_waypoints": [], "destination": None, "progress_percent": 0.0, "total_distance_km": 0.0, "remaining_distance_km": 0.0, "current_location": {"lat": DEPOT["lat"], "lng": DEPOT["lng"], "label": DEPOT["name"]}, "previous_location": {"lat": DEPOT["lat"], "lng": DEPOT["lng"], "label": DEPOT["name"]}, "assignment_reason": None})
            self._sync_low_battery(v, t)
            msg = f"{user.name} ({vcode}) completed delivery for {g['group_id']} ({', '.join(g['zones'])}). Battery remaining: {v.current_soc_percent:.1f}%."
            self.log_event(msg, level="success", category="delivery", ev_code=vcode, group_id=g["group_id"], rider_id=user.user_id)
            self.save()
            return True, msg

    def report_issue(self, db: Session, user: User, issue_type: str, note: str) -> Tuple[bool, str]:
        with self._lock:
            self.ensure_ready(db)
            if issue_type not in ISSUE_TYPES:
                return False, "Please select a valid issue type."
            vcode = vehicle_code(user.assigned_vehicle_id) if user.assigned_vehicle_id else None
            gid = self.ev_meta.get(vcode, {}).get("group_id") if vcode else None
            entry = {"id": self.next_issue_id, "timestamp": _hhmmss(), "rider_id": user.user_id, "rider_name": user.name, "vehicle_code": vcode, "group_id": gid, "issue_type": issue_type, "note": note.strip() or issue_type, "status": "Open"}
            self.next_issue_id += 1
            self.issues.insert(0, entry)
            if gid and gid in self.groups:
                for oid in self.groups[gid]["order_ids"]:
                    self.order_meta[str(oid)]["lifecycle"] = "Delivery Issue"
            msg = f"Issue reported by {user.name} ({vcode}): {issue_type} — {entry['note']}"
            self.log_event(msg, level="error", category="issue", ev_code=vcode, group_id=gid, rider_id=user.user_id)
            self.save()
            return True, msg

    def _apply_ev_progress(self, v: Vehicle, t: Dict[str, Any], new_pct: float) -> None:
        wps = t.get("route_waypoints", [])
        total_km = float(t.get("total_distance_km", 0.0))
        old_km = float(t.get("distance_travelled_km", 0.0))
        clamped = round(max(0.0, min(100.0, new_pct)), 1)
        new_km = round((clamped / 100.0) * total_km, 2)
        delta_km = max(0.0, new_km - old_km)
        _, delta_pct = battery_drop_for_distance(delta_km, v.battery_capacity_kwh, v.efficiency_kwh_per_km)
        v.current_soc_percent = round(max(0.0, v.current_soc_percent - delta_pct), 1)
        used_kwh, used_pct = battery_drop_for_distance(new_km, v.battery_capacity_kwh, v.efficiency_kwh_per_km)
        t["previous_location"] = dict(t.get("current_location") or interpolate_polyline(wps, max(0.0, clamped - SIM_STEP_PROGRESS_PCT)))
        t["current_location"] = interpolate_polyline(wps, clamped)
        t["progress_percent"] = clamped
        t["distance_travelled_km"] = new_km
        t["remaining_distance_km"] = round(max(0.0, total_km - new_km), 2)
        t["estimated_consumed_kwh"] = used_kwh
        t["estimated_consumed_pct"] = used_pct
        self._sync_low_battery(v, t)

    def _sync_low_battery(self, v: Vehicle, t: Dict[str, Any]) -> None:
        vcode = vehicle_code(v.vehicle_id)
        if v.current_soc_percent <= LOW_BATTERY_THRESHOLD_PCT:
            t["low_battery_warning"] = True
            t["low_battery_reason"] = f"{vcode} battery is {v.current_soc_percent:.1f}% (below 20% safety threshold)."
            if vcode not in self.alerted_low_battery:
                self.alerted_low_battery.append(vcode)
                self.log_event(f"Warning: {vcode} reached {v.current_soc_percent:.1f}% battery (below 20% safety threshold).", level="warning", category="battery", ev_code=vcode)
        else:
            t["low_battery_warning"] = False
            t["low_battery_reason"] = None
            if vcode in self.alerted_low_battery:
                self.alerted_low_battery.remove(vcode)

    def step_simulation(self, db: Session, force: bool = False) -> Dict[str, Any]:
        with self._lock:
            self.ensure_ready(db)
            now_mono = time.monotonic()
            if not force and self.sim_running and (now_mono - self._last_sim_step_mono) < MIN_SIM_STEP_COOLDOWN_SEC:
                return {"tick": self.sim_tick, "moved": [], "arrived": [], "running": self.sim_running, "throttled": True}
            self._last_sim_step_mono = now_mono

            moved, arrived = [], []
            for v in db.query(Vehicle).order_by(Vehicle.vehicle_id).all():
                if v.status != "On Delivery":
                    continue
                vcode = vehicle_code(v.vehicle_id)
                t = self.ev_meta.get(vcode, {})
                g = self.groups.get(t.get("group_id") or "")
                if not g:
                    continue
                target = min(100.0, t.get("progress_percent", 0.0) + SIM_STEP_PROGRESS_PCT)
                self._apply_ev_progress(v, t, target)
                moved.append(vcode)
                if target >= 100.0:
                    arrived.append(vcode)
                    for oid in g["order_ids"]:
                        if self.order_meta.get(str(oid), {}).get("lifecycle") == "On Delivery":
                            self.order_meta[str(oid)]["lifecycle"] = "Arrived"
                    self.log_event(f"{vcode} arrived at {', '.join(g['zones'])} ({g['group_id']}). Awaiting rider handoff confirmation.", level="info", category="delivery", ev_code=vcode, group_id=g["group_id"])
            if moved:
                self.sim_tick += 1
                self.sim_story_index = min(len(SIM_STORY_STEPS) - 1, self.sim_story_index + 1)
                db.commit()
            elif self.sim_running:
                self.sim_running = False
                self.log_event("Simulation paused — no EVs are currently moving.", level="info", category="simulation")
            self.save()
            return {"tick": self.sim_tick, "moved": moved, "arrived": arrived, "running": self.sim_running, "throttled": False}

    def charge_ev(self, db: Session, code: str) -> Tuple[bool, str]:
        with self._lock:
            self.ensure_ready(db)
            vcode = code.strip().upper()
            vid = int(vcode[1:]) if vcode.startswith("E") and vcode[1:].isdigit() else -1
            v = db.query(Vehicle).filter(Vehicle.vehicle_id == vid).first()
            if not v:
                return False, f"Vehicle {code} not found."
            if v.status == "On Delivery":
                return False, f"Cannot charge {vcode} while it is actively On Delivery."
            old_soc = v.current_soc_percent
            v.current_soc_percent = BATTERY_ROUTINE_CAP_PCT
            t = self.ev_meta.setdefault(vcode, {})
            t.update({"initial_battery_percent": BATTERY_ROUTINE_CAP_PCT, "estimated_consumed_kwh": 0.0, "estimated_consumed_pct": 0.0, "distance_travelled_km": 0.0})
            self._sync_low_battery(v, t)
            rider = db.query(User).filter(User.assigned_vehicle_id == v.vehicle_id).first()
            if rider and str(rider.user_id) in self.rider_meta and v.status == "Available":
                if self.rider_meta[str(rider.user_id)].get("availability") == "Temporarily Unavailable":
                    self.rider_meta[str(rider.user_id)]["availability"] = "Available"
                    self.rider_meta[str(rider.user_id)]["availability_reason"] = None
            for s in db.query(ChargingSchedule).filter(ChargingSchedule.vehicle_id == v.vehicle_id, ChargingSchedule.status.in_(["Scheduled", "Charging"])).all():
                s.status = "Completed"
            db.commit()
            msg = f"Charging completed: {vcode} moved from {old_soc:.1f}% to 80% (capped to protect battery life)."
            self.log_event(msg, level="success", category="battery", ev_code=vcode)
            self.save()
            return True, msg

    def drain_ev(self, db: Session, code: str, target: float = 18.0) -> Tuple[bool, str]:
        with self._lock:
            self.ensure_ready(db)
            if target < 5.0 or target > 100.0:
                return False, "target_percent must be between 5 and 100."
            vcode = code.strip().upper()
            vid = int(vcode[1:]) if vcode.startswith("E") and vcode[1:].isdigit() else -1
            v = db.query(Vehicle).filter(Vehicle.vehicle_id == vid).first()
            if not v:
                return False, f"Vehicle {code} not found."
            v.current_soc_percent = round(max(5.0, min(v.current_soc_percent, target)), 1)
            self._sync_low_battery(v, self.ev_meta.setdefault(vcode, {}))
            db.commit()
            self.save()
            return True, f"Simulated battery drop on {vcode} → {v.current_soc_percent:.1f}% (below 20% safety threshold)."

    def update_business_assumptions(self, db: Session, updates: Dict[str, Any], reset: bool = False) -> Dict[str, Any]:
        with self._lock:
            self.ensure_ready(db)
            if reset:
                self.business_assumptions = dict(DEFAULT_BUSINESS_ASSUMPTIONS)
                self.log_event("Business intelligence assumptions reset to Nagpur benchmark defaults.", level="info", category="system")
            else:
                for k, val in updates.items():
                    if k not in DEFAULT_BUSINESS_ASSUMPTIONS or val is None:
                        continue
                    self.business_assumptions[k] = val
                self.log_event("Business intelligence assumptions updated — financial KPIs recalculated.", level="info", category="system")
            self.save()
            return dict(self.business_assumptions)

    def compute_business_and_sustainability(self, orders: List[Delivery], vehicles: List[Vehicle]) -> Dict[str, Any]:
        a = dict(DEFAULT_BUSINESS_ASSUMPTIONS)
        a.update(self.business_assumptions or {})

        grouped_km = sum(g.get("round_trip_distance_km", g.get("total_distance_km", 0.0) * 2.0) for g in self.groups.values())
        separate_km = sum(g.get("separate_round_trip_km", g.get("naive_distance_km", 0.0) * 2.0) for g in self.groups.values())
        ungrouped_km = sum(
            o.distance_from_shop_km * 2.0
            for o in orders
            if not self.order_meta.get(str(o.delivery_id), {}).get("group_id")
        )
        measured_shift_ev_km = round(max(1.0, grouped_km + ungrouped_km), 2)
        measured_shift_base_km = round(max(measured_shift_ev_km, separate_km + ungrouped_km), 2)
        grouping_saving_ratio = max(0.0, (measured_shift_base_km - measured_shift_ev_km) / max(1.0, measured_shift_base_km))

        # Apply configurable operating km override if provided
        if a.get("operating_km_per_shift") and float(a["operating_km_per_shift"]) > 0:
            shift_ev_km = round(float(a["operating_km_per_shift"]), 2)
            shift_base_km = round(shift_ev_km / max(0.1, (1.0 - grouping_saving_ratio)), 2)
        else:
            shift_ev_km = measured_shift_ev_km
            shift_base_km = measured_shift_base_km

        eff = float(a["ev_efficiency_kwh_per_km"])
        elec_rate = float(a["electricity_rate_inr_per_kwh"])
        petrol_rate = float(a["petrol_price_inr_per_liter"])
        petrol_lkm = float(a["petrol_liters_per_km"])
        ev_maint = float(a["ev_maintenance_inr_per_km"])
        petrol_maint = float(a["petrol_maintenance_inr_per_km"])
        shifts_per_day = int(a["shifts_per_day"])
        days_m = int(a["operating_days_per_month"])
        days_y = int(a["operating_days_per_year"])
        daily_deliveries = max(1, int(a["avg_daily_deliveries"]))

        shift_ev_kwh = round(shift_ev_km * eff, 3)
        ev_energy_cost = round(shift_ev_kwh * elec_rate, 2)
        ev_maint_cost = round(shift_ev_km * ev_maint, 2)
        shift_ev_cost = round(ev_energy_cost + ev_maint_cost, 2)

        petrol_fuel_cost = round(shift_base_km * petrol_lkm * petrol_rate, 2)
        petrol_maint_cost = round(shift_base_km * petrol_maint, 2)
        shift_base_cost = round(petrol_fuel_cost + petrol_maint_cost, 2)

        daily_ev = round(shift_ev_cost * shifts_per_day, 2)
        daily_base = round(shift_base_cost * shifts_per_day, 2)
        monthly_ev = round(daily_ev * days_m, 0)
        monthly_base = round(daily_base * days_m, 0)
        monthly_save = round(max(0.0, monthly_base - monthly_ev), 0)
        ann_ev = round(daily_ev * days_y, 0)
        ann_base = round(daily_base * days_y, 0)
        ann_save = round(max(0.0, ann_base - ann_ev), 0)

        base_co2 = round(shift_base_km * BASELINE_CO2_KG_PER_KM, 3)
        ev_co2 = round(shift_ev_kwh * INDIA_GRID_CO2_KG_PER_KWH, 3)
        avoided_co2 = round(max(0.0, base_co2 - ev_co2), 3)

        return {
            "business_assumptions": {
                **a,
                "effective_shift_ev_km": shift_ev_km,
                "effective_shift_baseline_km": shift_base_km,
                "measured_shift_ev_km": measured_shift_ev_km,
            },
            "business_impact": {
                "label": "Calculated Estimate / Projection (configurable Nagpur benchmarks — not audited commercial savings)",
                "shift_baseline_cost_inr": shift_base_cost,
                "shift_ev_cost_inr": shift_ev_cost,
                "shift_energy_cost_inr": ev_energy_cost,
                "shift_ev_maintenance_cost_inr": ev_maint_cost,
                "shift_petrol_fuel_cost_inr": petrol_fuel_cost,
                "shift_petrol_maintenance_cost_inr": petrol_maint_cost,
                "daily_ev_cost_inr": daily_ev,
                "daily_baseline_cost_inr": daily_base,
                "monthly_ev_cost_inr": monthly_ev,
                "monthly_baseline_cost_inr": monthly_base,
                "monthly_savings_inr": monthly_save,
                "annual_baseline_cost_inr": ann_base,
                "annual_projected_cost_inr": ann_ev,
                "annual_estimated_savings_inr": ann_save,
                "savings_percent": round((ann_save / max(1.0, ann_base)) * 100.0, 1),
                "cost_per_delivery_inr": round(daily_ev / daily_deliveries, 2),
                "petrol_cost_per_delivery_inr": round(daily_base / daily_deliveries, 2),
                "cost_per_km_inr": round(shift_ev_cost / max(0.1, shift_ev_km), 2),
                "petrol_cost_per_km_inr": round(shift_base_cost / max(0.1, shift_base_km), 2),
                "distance_avoided_shift_km": round(max(0.0, shift_base_km - shift_ev_km), 2),
                "grouping_distance_saving_pct": round(grouping_saving_ratio * 100.0, 1),
                "formula": "Annual Savings = (Baseline km × [Petrol ₹/km + Maint ₹/km] − [EV kWh × ₹/kWh + EV km × Maint ₹/km]) × Shifts/Day × Days/Yr",
                "assumptions": f"₹{elec_rate}/kWh EV · ₹{petrol_rate}/L petrol ({petrol_lkm} L/km) · {eff} kWh/km · {daily_deliveries} orders/day · {shifts_per_day} shifts/day · {days_y} days/yr",
            },
            "sustainability": {
                "label": "Calculated Estimate (India CEA grid factor — EVs are NOT zero-emission)",
                "shift_baseline_co2_kg": base_co2,
                "shift_ev_co2_kg": ev_co2,
                "shift_co2_avoided_kg": avoided_co2,
                "shift_ev_kwh": shift_ev_kwh,
                "shift_km": shift_ev_km,
                "monthly_co2_avoided_kg": round(avoided_co2 * shifts_per_day * days_m, 1),
                "annual_co2_avoided_kg": round(avoided_co2 * shifts_per_day * days_y, 1),
                "formula": "Avoided = (Baseline km × 0.074 kg/km) − (EV kWh × 0.716 kg/kWh)",
                "baseline_factor_kg_per_km": BASELINE_CO2_KG_PER_KM,
                "grid_factor_kg_per_kwh": INDIA_GRID_CO2_KG_PER_KWH,
            },
        }

    def build_dashboard(self, db: Session) -> Dict[str, Any]:
        with self._lock:
            self.ensure_ready(db)
            evs = db.query(Vehicle).order_by(Vehicle.vehicle_id).all()
            riders = db.query(User).filter(User.role == "rider").order_by(User.user_id).all()
            orders = db.query(Delivery).order_by(Delivery.delivery_id).all()
            stations_orm = db.query(ChargingStation).order_by(ChargingStation.station_id).all()
            schedules_orm = db.query(ChargingSchedule).order_by(ChargingSchedule.start_time).all()
            rider_by_ev = {u.assigned_vehicle_id: u for u in riders}

            ev_out = []
            for v in evs:
                vcode = vehicle_code(v.vehicle_id)
                t = self.ev_meta.get(vcode, {})
                r = rider_by_ev.get(v.vehicle_id)
                rm = self.rider_meta.get(str(r.user_id), {}) if r else {}
                gid = t.get("group_id")
                g = self.groups.get(gid) if gid else None
                rem_km = round(t.get("remaining_distance_km", 0.0), 2)
                eta_min = int(round((rem_km / max(1.0, AVG_URBAN_SPEED_KMPH)) * 60.0)) if rem_km > 0 else 0
                ev_out.append({
                    "vehicle_id": v.vehicle_id, "code": vcode, "model_name": v.model_name,
                    "max_payload_boxes": v.max_payload_boxes, "battery_capacity_kwh": v.battery_capacity_kwh,
                    "initial_battery_percent": round(t.get("initial_battery_percent", v.current_soc_percent), 1),
                    "current_battery_percent": round(v.current_soc_percent, 1),
                    "efficiency_kwh_per_km": v.efficiency_kwh_per_km,
                    "consumption_pct_per_km": battery_pct_per_km(v.battery_capacity_kwh, v.efficiency_kwh_per_km),
                    "estimated_consumed_kwh": round(t.get("estimated_consumed_kwh", 0.0), 3),
                    "estimated_consumed_pct": round(t.get("estimated_consumed_pct", 0.0), 1),
                    "status": v.status, "rider_name": r.name if r else "Unassigned",
                    "rider_availability": rm.get("availability", "Available") if r else "Unavailable",
                    "rider_availability_reason": rm.get("availability_reason"),
                    "route_color": EV_ROUTE_COLORS.get(vcode, "#475569"),
                    "group_id": gid,
                    "assigned_order_ids": g["order_ids"] if g else [],
                    "eta_minutes": eta_min,
                    "eta_time": g.get("eta_time") if g else None,
                    "progress_percent": round(t.get("progress_percent", 0.0), 1),
                    "total_distance_km": round(t.get("total_distance_km", 0.0), 2),
                    "distance_travelled_km": round(t.get("distance_travelled_km", 0.0), 2),
                    "remaining_distance_km": rem_km,
                    "previous_location": t.get("previous_location", DEPOT),
                    "current_location": t.get("current_location", DEPOT),
                    "destination": t.get("destination"),
                    "route_waypoints": t.get("route_waypoints", []),
                    "assignment_reason": t.get("assignment_reason"),
                    "low_battery_warning": v.current_soc_percent <= LOW_BATTERY_THRESHOLD_PCT,
                    "low_battery_reason": t.get("low_battery_reason"),
                })

            orders_out = []
            for o in orders:
                info = area_info(o.customer_zone)
                meta = self.order_meta.get(str(o.delivery_id), {})
                orders_out.append({
                    "delivery_id": o.delivery_id, "customer_zone": o.customer_zone,
                    "address": info["address"], "lat": info["lat"], "lng": info["lng"],
                    "distance_from_shop_km": o.distance_from_shop_km, "box_count": o.box_count,
                    "deadline_time": o.deadline_time, "status": o.status,
                    "lifecycle": meta.get("lifecycle", o.status), "source": meta.get("source", "POS_Sim"),
                    "instructions": meta.get("instructions", ""), "group_id": meta.get("group_id"),
                    "sequence_index": meta.get("sequence_index"),
                    "assigned_vehicle_code": vehicle_code(o.assigned_vehicle_id) if o.assigned_vehicle_id else None,
                    "assignment_reason": meta.get("assignment_reason"),
                })

            stations_out = [{"station_id": s.station_id, "station_name": s.station_name, "location": s.location, "total_ports": s.total_ports, "charger_type": s.charger_type, "power_kw": s.power_kw, **station_coords(s.station_name)} for s in stations_orm]
            st_map = {s.station_id: s for s in stations_orm}
            schedules_out = [{"schedule_id": cs.schedule_id, "vehicle_code": vehicle_code(cs.vehicle_id), "station_name": st_map[cs.station_id].station_name if cs.station_id in st_map else "Station", "port_number": cs.port_number, "start_time": cs.start_time, "end_time": cs.end_time, "start_soc_percent": round(cs.start_soc_percent, 1), "target_soc_percent": round(cs.target_soc_percent, 1), "status": cs.status} for cs in schedules_orm]

            riders_list = list(self.rider_meta.values())
            acc_t = sum(r.get("accepted_count", 0) for r in riders_list)
            dec_t = sum(r.get("declined_count", 0) for r in riders_list)
            impact = self.compute_business_and_sustainability(orders, evs)

            total_saved_km = round(sum(float(g.get("distance_saved_km", 0.0)) for g in self.groups.values()), 2)
            total_sep_km = round(sum(float(g.get("separate_round_trip_km", 0.0)) for g in self.groups.values()), 2)

            return {
                "simulation": {
                    "mode_active": self.sim_mode_active, "running": self.sim_running,
                    "tick_count": self.sim_tick, "story_index": self.sim_story_index,
                    "story_step": SIM_STORY_STEPS[self.sim_story_index], "story_steps": SIM_STORY_STEPS,
                    "step_percent": SIM_STEP_PROGRESS_PCT, "tick_interval_seconds": SIM_TICK_INTERVAL_SECONDS,
                    "notice": SIMULATION_NOTICE,
                },
                "battery_model": {
                    "formula": "Battery Used (%) = (Distance Travelled × kWh/km) ÷ Battery Capacity × 100",
                    "low_battery_threshold_pct": LOW_BATTERY_THRESHOLD_PCT,
                    "routine_charge_cap_pct": BATTERY_ROUTINE_CAP_PCT,
                    "safety_buffer_pct": SAFETY_BUFFER_PCT,
                },
                "depot": DEPOT,
                "vehicles": ev_out,
                "riders": riders_list,
                "orders": orders_out,
                "groups": list(self.groups.values()),
                "charging_stations": stations_out,
                "charging_schedules": schedules_out,
                "assignment_history": self.assignment_history[:25],
                "issues": self.issues[:20],
                "events": self.events,
                "analytics": {
                    "total_orders": len(orders_out),
                    "delivered_orders": sum(1 for o in orders_out if o["lifecycle"] == "Delivered"),
                    "pending_orders": sum(1 for o in orders_out if o["assigned_vehicle_code"] is None and o["lifecycle"] != "Delivered"),
                    "grouped_orders": sum(len(g["order_ids"]) for g in self.groups.values() if len(g["order_ids"]) > 1),
                    "total_distance_saved_km": total_saved_km,
                    "route_reduction_pct": round((total_saved_km / max(0.01, total_sep_km)) * 100.0, 1) if total_sep_km else 0.0,
                    "avg_delivery_distance_km": round(sum(o["distance_from_shop_km"] for o in orders_out) / max(1, len(orders_out)), 2),
                    "avg_duration_minutes": round((sum(o["distance_from_shop_km"] for o in orders_out) / max(1, len(orders_out))) * 3.1 + 4, 0),
                    "fleet_utilisation_pct": round((sum(1 for v in ev_out if v["status"] in ("Assigned", "On Delivery")) / max(1, len(ev_out))) * 100.0, 0),
                    "ev_availability_pct": round((sum(1 for v in ev_out if v["status"] == "Available" and not v["low_battery_warning"]) / max(1, len(ev_out))) * 100.0, 0),
                    "rider_availability_pct": round((sum(1 for r in riders_list if r["availability"] == "Available") / max(1, len(riders_list))) * 100.0, 0),
                    "charging_utilisation_pct": round((sum(1 for s in schedules_out if s["status"] in ("Scheduled", "Charging")) / max(1, sum(st["total_ports"] for st in stations_out))) * 100.0, 0),
                    "rider_acceptance_rate_pct": round((acc_t / max(1, acc_t + dec_t)) * 100.0, 1),
                    "reassignment_frequency": self.total_reassignments,
                    "open_issues": sum(1 for i in self.issues if i["status"] == "Open"),
                    "low_battery_count": sum(1 for v in ev_out if v["low_battery_warning"]),
                },
                **impact,
                "integrations": INTEGRATION_STATUS,
                "enums": {
                    "rider_availability": list(RIDER_AVAILABILITY_STATES),
                    "decline_reasons": list(DECLINE_REASONS),
                    "issue_types": list(ISSUE_TYPES),
                },
            }

    def build_rider_view(self, db: Session, user: User, preview_ev_code: Optional[str] = None) -> Dict[str, Any]:
        dash = self.build_dashboard(db)
        if user.role == "manager" and preview_ev_code:
            target_ev = next((v for v in dash["vehicles"] if v["code"] == preview_ev_code.upper()), dash["vehicles"][0])
            rider_record = next((r for r in dash["riders"] if r["assigned_vehicle_code"] == preview_ev_code.upper()), dash["riders"][0])
        else:
            target_ev = next((v for v in dash["vehicles"] if v["vehicle_id"] == user.assigned_vehicle_id), dash["vehicles"][0])
            rider_record = self.rider_meta.get(str(user.user_id), dash["riders"][0])

        active_group = self.groups.get(target_ev["group_id"]) if target_ev.get("group_id") else None
        group_orders = sorted([o for o in dash["orders"] if active_group and o["delivery_id"] in active_group["order_ids"]], key=lambda o: o.get("sequence_index") or 99)

        return {
            "simulation": dash["simulation"],
            "depot": DEPOT,
            "rider": rider_record,
            "vehicle": target_ev,
            "active_group": active_group,
            "group_orders": group_orders,
            "invitation_pending": bool(group_orders and any(o["lifecycle"] == "Awaiting Rider Acceptance" for o in group_orders)),
            "accepted": bool(group_orders and any(o["lifecycle"] in ("Accepted", "Ready for Pickup", "Picked Up") for o in group_orders)),
            "arrived": bool(group_orders and any(o["lifecycle"] == "Arrived" for o in group_orders)),
            "completed_orders": [o for o in dash["orders"] if o["assigned_vehicle_code"] == target_ev["code"] and o["lifecycle"] == "Delivered"],
            "charging_slot": next((s for s in dash["charging_schedules"] if s["vehicle_code"] == target_ev["code"] and s["status"] in ("Scheduled", "Charging")), None),
            "charging_stations": dash["charging_stations"],
            "delivery_updates": [e for e in self.events if e.get("vehicle_code") == target_ev["code"] or e.get("rider_id") == rider_record.get("user_id")][:18],
            "issues": [i for i in self.issues if i.get("vehicle_code") == target_ev["code"]],
            "assignment_history": [h for h in self.assignment_history if h.get("vehicle_code") == target_ev["code"]],
            "battery_model": dash["battery_model"],
            "enums": dash["enums"],
            "is_preview": user.role == "manager",
        }


engine_store = PlatformEngine()
