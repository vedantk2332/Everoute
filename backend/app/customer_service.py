"""Connected EV Delivery Ecosystem Service.

Single shared backend logic connecting:
1. Customer Dashboard (place multi-item orders, live tracking, history, notifications)
2. Rider Dashboard (online toggle, accept/reject order requests, delivery simulation)
3. Manager Dashboard (live visibility of all customer orders, assignments, riders & batteries)

All state is persisted in SQLite and pushed in real time via WebSocket (ws_hub).
"""

import json
import os
import threading
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Set, Tuple

from sqlalchemy.orm import Session

from .domain import (
    AVG_URBAN_SPEED_KMPH,
    DEPOT,
    NAGPUR_AREAS,
    battery_drop_for_distance,
    haversine_km,
    interpolate_polyline,
    road_distance_km,
    vehicle_code,
)
from .models import (
    CustomerOrder,
    CustomerOrderItem,
    Notification,
    RiderAssignment,
    RiderLocation,
    Route,
    User,
    Vehicle,
)
from .platform_engine import engine_store
from .seed import ensure_demo_customers, ensure_rider_locations
from .ws_hub import ws_hub

_assign_lock = threading.RLock()

# Configurable via environment variables
BATTERY_SAFETY_RESERVE_PCT = float(os.environ.get("EVEROUTE_BATTERY_RESERVE_PCT", "20.0"))
CUST_SIM_INTERVAL_SEC = float(os.environ.get("EVEROUTE_CUST_SIM_INTERVAL_SEC", "1.0"))
CUST_SIM_MIN_DURATION_SEC = 12.0   # Guarantee every journey takes >= 10s (min 12s)
CUST_SIM_MAX_DURATION_SEC = 36.0   # Keep longer demos smooth & watchable
CUST_SIM_SEC_PER_KM = 3.5          # Proportional speed for longer routes
CUST_SIM_STEP_PCT = 8.0            # Fallback step used only when distance is zero

PICKUP_STORES: List[Dict[str, Any]] = [
    {
        "id": "sitabuldi-hub",
        "name": "Everoute Sitabuldi Hub",
        "address": "Sitabuldi Main Road, Nagpur",
        "lat": DEPOT["lat"],
        "lng": DEPOT["lng"],
    },
    {
        "id": "dharampeth-mart",
        "name": "Dharampeth Fresh Mart",
        "address": "West High Court Rd, Dharampeth",
        "lat": NAGPUR_AREAS["Dharampeth"]["lat"],
        "lng": NAGPUR_AREAS["Dharampeth"]["lng"],
    },
    {
        "id": "sadar-kitchen",
        "name": "Sadar Gourmet Kitchen",
        "address": "Mount Road, Sadar Bazar",
        "lat": NAGPUR_AREAS["Sadar"]["lat"],
        "lng": NAGPUR_AREAS["Sadar"]["lng"],
    },
]

DELIVERY_AREAS: List[Dict[str, Any]] = [
    {"name": k, "address": v["address"], "lat": v["lat"], "lng": v["lng"]}
    for k, v in NAGPUR_AREAS.items()
] + [
    {"name": "Ramdaspeth", "address": "Central Bazar Rd, Ramdaspeth", "lat": 21.1322, "lng": 79.0736},
    {"name": "Dhantoli", "address": "Humpyard Rd, Dhantoli", "lat": 21.1305, "lng": 79.0862},
]

CATALOG_ITEMS: List[Dict[str, Any]] = [
    {"sku": "EV-BOX-1", "name": "Farm Fresh Organic Basket", "price": 349.0, "category": "Grocery"},
    {"sku": "EV-BOX-2", "name": "Margherita Artisan Pizza", "price": 299.0, "category": "Hot Food"},
    {"sku": "EV-BOX-3", "name": "Paneer Tikka Bowl", "price": 249.0, "category": "Hot Food"},
    {"sku": "EV-BOX-4", "name": "Cold-Pressed Orange Juice (2x)", "price": 180.0, "category": "Beverage"},
    {"sku": "EV-BOX-5", "name": "Daily Essentials Kit", "price": 499.0, "category": "Essentials"},
    {"sku": "EV-BOX-6", "name": "Pharmacy Express Pack", "price": 220.0, "category": "Wellness"},
]

ACTIVE_ORDER_STATUSES = {
    "ORDER_PLACED",
    "FINDING_RIDER",
    "RIDER_ASSIGNED",
    "ORDER_ACCEPTED",
    "PICKUP_COMPLETED",
    "OUT_FOR_DELIVERY",
    "RIDER_REJECTED",
    "ASSIGNMENT_FAILED",
}

ACTIVE_RIDER_ORDER_STATUSES = {
    "RIDER_ASSIGNED",
    "ORDER_ACCEPTED",
    "PICKUP_COMPLETED",
    "OUT_FOR_DELIVERY",
}


def _now_utc() -> datetime:
    return datetime.now(timezone.utc)


def _iso(dt: Optional[datetime]) -> Optional[str]:
    if not dt:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc).isoformat()
    return dt.isoformat()


def _create_notification(
    db: Session,
    role: str,
    title: str,
    message: str,
    user_id: Optional[int] = None,
    order_code: Optional[str] = None,
    level: str = "info",
) -> Notification:
    # Deduplicate identical notifications emitted within 30 seconds (prevents refresh/retry spam)
    cutoff = _now_utc() - timedelta(seconds=30)
    existing = (
        db.query(Notification)
        .filter(
            Notification.role == role,
            Notification.user_id == user_id,
            Notification.order_code == order_code,
            Notification.title == title,
            Notification.message == message,
            Notification.created_at >= cutoff,
        )
        .first()
    )
    if existing:
        return existing
    n = Notification(
        user_id=user_id,
        role=role,
        order_code=order_code,
        title=title,
        message=message,
        level=level,
        is_read=False,
        created_at=_now_utc(),
    )
    db.add(n)
    db.flush()
    return n


def _emit_notification(n: Notification) -> None:
    payload = serialize_notification(n)
    if n.role == "manager":
        ws_hub.broadcast("notification", payload, roles={"manager"})
    elif n.user_id:
        ws_hub.broadcast("notification", payload, user_ids={n.user_id})


def _emit_ecosystem_sync(order_code: Optional[str] = None, rider_id: Optional[int] = None, customer_id: Optional[int] = None) -> None:
    user_ids: Set[int] = set()
    if rider_id:
        user_ids.add(rider_id)
    if customer_id:
        user_ids.add(customer_id)
    ws_hub.broadcast(
        "ecosystem_update",
        {"order_code": order_code, "rider_id": rider_id, "customer_id": customer_id, "ts": _iso(_now_utc())},
        user_ids=user_ids if user_ids else None,
        roles={"manager"} if user_ids else {"manager", "rider"},
    )


def _sync_ev_route_state(
    db: Session,
    order: CustomerOrder,
    rider: User,
    vehicle: Vehicle,
    waypoints: List[Dict[str, Any]],
    current_lat: float,
    current_lng: float,
    ev_status: str,
    reason: str,
) -> None:
    """Keep Vehicle, SQLite Route table, and platform_engine ev_meta/rider_meta 100% locked to CustomerOrder."""
    engine_store.ensure_ready(db)
    vcode = vehicle_code(vehicle.vehicle_id)
    total_km = round(float(order.distance_km or 0.0), 2)
    prog = round(max(0.0, min(100.0, float(order.progress_percent or 0.0))), 1)
    travelled_km = round((prog / 100.0) * total_km, 2)
    rem_km = round(max(0.0, total_km - travelled_km), 2)
    est_kwh, est_drop = battery_drop_for_distance(total_km, vehicle.battery_capacity_kwh, vehicle.efficiency_kwh_per_km)
    used_kwh, used_pct = battery_drop_for_distance(travelled_km, vehicle.battery_capacity_kwh, vehicle.efficiency_kwh_per_km)

    vehicle.status = ev_status
    # Persist single authoritative EV-specific route row (ORDER -> RIDER -> EV -> ROUTE -> STOPS)
    db.query(Route).filter(Route.vehicle_id == vehicle.vehicle_id).delete()
    db.add(
        Route(
            vehicle_id=vehicle.vehicle_id,
            total_distance_km=total_km,
            estimated_energy_kwh=est_kwh,
            estimated_battery_drop_percent=est_drop,
            is_optimized=True,
        )
    )

    prev_meta = engine_store.ev_meta.get(vcode, {})
    prev_pos = prev_meta.get("current_location") or {"lat": current_lat, "lng": current_lng, "label": f"Pickup: {order.pickup_name}"}
    if prog >= 100.0:
        loc_label = f"Delivered · {order.delivery_area}"
    elif prog >= 50.0:
        loc_label = f"En route to {order.delivery_area}"
    elif prog >= 15.0:
        loc_label = f"At/leaving {order.pickup_name}"
    else:
        loc_label = f"Heading to Pickup: {order.pickup_name}"
    curr_pos = {"lat": round(current_lat, 6), "lng": round(current_lng, 6), "label": loc_label}
    dest_pos = waypoints[-1] if waypoints else {"lat": order.delivery_lat, "lng": order.delivery_lng, "label": f"Drop: {order.delivery_area}", "role": "destination"}

    engine_store.ev_meta[vcode] = {
        "initial_battery_percent": prev_meta.get("initial_battery_percent", round(vehicle.current_soc_percent, 1)) if prev_meta.get("group_id") == order.order_code else round(vehicle.current_soc_percent, 1),
        "progress_percent": prog,
        "total_distance_km": total_km,
        "distance_travelled_km": travelled_km,
        "remaining_distance_km": rem_km,
        "estimated_consumed_kwh": used_kwh,
        "estimated_consumed_pct": used_pct,
        "previous_location": prev_pos,
        "current_location": curr_pos,
        "destination": dest_pos,
        "route_waypoints": waypoints,
        "group_id": order.order_code,
        "assignment_reason": reason,
        "low_battery_warning": vehicle.current_soc_percent <= BATTERY_SAFETY_RESERVE_PCT,
        "low_battery_reason": (
            f"{vcode} battery is {vehicle.current_soc_percent:.1f}% (below {BATTERY_SAFETY_RESERVE_PCT:.0f}% safety threshold)."
            if vehicle.current_soc_percent <= BATTERY_SAFETY_RESERVE_PCT else None
        ),
    }
    if str(rider.user_id) in engine_store.rider_meta:
        engine_store.rider_meta[str(rider.user_id)]["availability"] = "Busy"
        engine_store.rider_meta[str(rider.user_id)]["availability_reason"] = f"{order.order_code} ({order.status})"
    engine_store.save()


def _clear_ev_route_state(
    db: Session,
    vehicle_id: Optional[int],
    rider_user_id: Optional[int],
    final_lat: Optional[float] = None,
    final_lng: Optional[float] = None,
    final_label: str = "Idle at last drop",
    rider_avail: str = "Available",
    rider_reason: Optional[str] = None,
    expected_order_code: Optional[str] = None,
) -> None:
    """Release EV & route state only when it belongs to the cleared customer order."""
    if not vehicle_id:
        return
    engine_store.ensure_ready(db)
    vcode = vehicle_code(vehicle_id)
    cur_meta = engine_store.ev_meta.get(vcode, {})
    if expected_order_code and cur_meta.get("group_id") and cur_meta.get("group_id") != expected_order_code:
        return

    vehicle = db.query(Vehicle).filter(Vehicle.vehicle_id == vehicle_id).first()
    if vehicle:
        vehicle.status = "Available"
    db.query(Route).filter(Route.vehicle_id == vehicle_id).delete()

    pos = {
        "lat": round(final_lat if final_lat is not None else DEPOT["lat"], 6),
        "lng": round(final_lng if final_lng is not None else DEPOT["lng"], 6),
        "label": final_label,
    }
    cur_meta.update({
        "group_id": None,
        "route_waypoints": [],
        "destination": None,
        "progress_percent": 0.0,
        "total_distance_km": 0.0,
        "distance_travelled_km": 0.0,
        "remaining_distance_km": 0.0,
        "assignment_reason": None,
        "current_location": pos,
        "previous_location": pos,
    })
    engine_store.ev_meta[vcode] = cur_meta
    if rider_user_id and str(rider_user_id) in engine_store.rider_meta:
        engine_store.rider_meta[str(rider_user_id)]["availability"] = rider_avail
        engine_store.rider_meta[str(rider_user_id)]["availability_reason"] = rider_reason
    engine_store.save()


def serialize_notification(n: Notification) -> Dict[str, Any]:
    return {
        "id": n.id,
        "user_id": n.user_id,
        "role": n.role,
        "order_code": n.order_code,
        "title": n.title,
        "message": n.message,
        "level": n.level,
        "is_read": n.is_read,
        "created_at": _iso(n.created_at),
    }


MAX_ACTIVE_ORDERS_PER_RIDER = 2
MAX_GROUP_ORDERS = 3
CUSTOMER_GROUP_PICKUP_RADIUS_KM = 1.5
CUSTOMER_GROUP_DEST_RADIUS_KM = 2.2
MIN_PICKUP_DEST_SEPARATION_KM = 0.08


def _valid_coord(lat: float, lng: float) -> bool:
    return -90.0 <= lat <= 90.0 and -180.0 <= lng <= 180.0


def _find_pickup(pickup_name: str, explicit_lat: Optional[float] = None, explicit_lng: Optional[float] = None) -> Dict[str, Any]:
    clean = pickup_name.strip()
    if explicit_lat is not None and explicit_lng is not None:
        if not _valid_coord(explicit_lat, explicit_lng):
            raise ValueError("Invalid pickup coordinates.")
        return {"name": clean, "lat": round(float(explicit_lat), 6), "lng": round(float(explicit_lng), 6)}
    for st in PICKUP_STORES:
        if st["name"].lower() == clean.lower() or st["id"] == clean.lower():
            return dict(st)
    raise ValueError(f"Unknown pickup location '{clean}'. Please select a valid pickup store.")


def _find_area(area_name: str, explicit_lat: Optional[float] = None, explicit_lng: Optional[float] = None) -> Dict[str, Any]:
    clean = area_name.strip()
    if explicit_lat is not None and explicit_lng is not None:
        if not _valid_coord(explicit_lat, explicit_lng):
            raise ValueError("Invalid delivery destination coordinates.")
        return {"name": clean, "lat": round(float(explicit_lat), 6), "lng": round(float(explicit_lng), 6)}
    for a in DELIVERY_AREAS:
        if a["name"].lower() == clean.lower():
            return dict(a)
    raise ValueError(f"Unknown delivery destination '{clean}'. Please select a valid delivery area.")


def _validate_distinct_locations(pickup_lat: float, pickup_lng: float, delivery_lat: float, delivery_lng: float) -> None:
    if not (_valid_coord(pickup_lat, pickup_lng) and _valid_coord(delivery_lat, delivery_lng)):
        raise ValueError("Invalid pickup or delivery coordinates.")
    if haversine_km(pickup_lat, pickup_lng, delivery_lat, delivery_lng) < MIN_PICKUP_DEST_SEPARATION_KM:
        raise ValueError("Pickup and delivery locations cannot be the same. Please select two different locations.")


def _order_box_count(order: CustomerOrder) -> int:
    return max(1, sum(max(1, it.quantity) for it in order.items)) if order.items else 1


def _rider_stats_from_db(db: Session, rider_user_id: int, exclude_order_id: Optional[int] = None) -> Dict[str, int]:
    """Compute real active workload & completed deliveries directly from SQLite records."""
    q_active = db.query(CustomerOrder).filter(
        CustomerOrder.assigned_rider_id == rider_user_id,
        CustomerOrder.status.in_(list(ACTIVE_RIDER_ORDER_STATUSES)),
    )
    if exclude_order_id is not None:
        q_active = q_active.filter(CustomerOrder.id != exclude_order_id)
    active_orders = q_active.all()
    active_boxes = sum(_order_box_count(o) for o in active_orders)
    completed_count = (
        db.query(CustomerOrder)
        .filter(CustomerOrder.assigned_rider_id == rider_user_id, CustomerOrder.status == "DELIVERED")
        .count()
    )
    return {
        "active_orders_count": len(active_orders),
        "active_boxes_count": active_boxes,
        "completed_orders_count": completed_count,
    }


def _build_route_waypoints(
    rider_lat: float,
    rider_lng: float,
    pickup_name: str,
    pickup_lat: float,
    pickup_lng: float,
    delivery_area: str,
    delivery_lat: float,
    delivery_lng: float,
) -> List[Dict[str, Any]]:
    return [
        {"lat": round(rider_lat, 6), "lng": round(rider_lng, 6), "label": "Rider Start", "role": "start"},
        {"lat": round(pickup_lat, 6), "lng": round(pickup_lng, 6), "label": f"Pickup: {pickup_name}", "role": "pickup"},
        {"lat": round(delivery_lat, 6), "lng": round(delivery_lng, 6), "label": f"Drop: {delivery_area}", "role": "destination"},
    ]


def _eta_minutes(dist_km: float) -> int:
    return max(3, int(round((max(0.2, dist_km) / max(8.0, AVG_URBAN_SPEED_KMPH)) * 60.0 + 4)))


def serialize_order(db: Session, order: CustomerOrder) -> Dict[str, Any]:
    items = [
        {
            "id": it.id,
            "item_name": it.item_name,
            "quantity": it.quantity,
            "unit_price": round(it.unit_price, 2),
            "line_total": round(it.line_total, 2),
        }
        for it in order.items
    ]
    rider_info = None
    if order.assigned_rider_id:
        rider = db.query(User).filter(User.user_id == order.assigned_rider_id).first()
        vehicle = db.query(Vehicle).filter(Vehicle.vehicle_id == order.assigned_vehicle_id).first() if order.assigned_vehicle_id else None
        rloc = db.query(RiderLocation).filter(RiderLocation.rider_user_id == order.assigned_rider_id).first()
        if rider:
            rstats = _rider_stats_from_db(db, rider.user_id)
            rider_info = {
                "user_id": rider.user_id,
                "name": rider.name,
                "phone": rider.phone or "+91 98000 00000",
                "vehicle_code": vehicle_code(vehicle.vehicle_id) if vehicle else None,
                "model_name": vehicle.model_name if vehicle else "EV Scooter",
                "battery_percent": round(vehicle.current_soc_percent, 1) if vehicle else 0.0,
                "lat": rloc.lat if rloc else order.pickup_lat,
                "lng": rloc.lng if rloc else order.pickup_lng,
                "availability": rloc.availability if rloc else "AVAILABLE",
                "is_online": rloc.is_online if rloc else True,
                "session_active": bool(getattr(rloc, "session_active", False)) if rloc else False,
                "active_orders_count": rstats["active_orders_count"],
                "completed_orders_count": rstats["completed_orders_count"],
            }

    try:
        route = json.loads(order.route_json or "[]")
    except Exception:
        route = []

    assignments = sorted(order.assignments, key=lambda a: a.id, reverse=True)
    assignment_summary = [
        {
            "id": a.id,
            "rider_user_id": a.rider_user_id,
            "rider_name": a.rider.name if a.rider else "Rider",
            "vehicle_code": vehicle_code(a.vehicle_id) if a.vehicle_id else None,
            "distance_to_pickup_km": round(a.distance_to_pickup_km, 2),
            "battery_at_assignment": round(a.battery_at_assignment, 1),
            "required_battery_pct": round(a.required_battery_pct, 1),
            "status": a.status,
            "reason": a.reason,
            "created_at": _iso(a.created_at),
        }
        for a in assignments[:8]
    ]

    return {
        "id": order.id,
        "order_code": order.order_code,
        "customer_id": order.customer_id,
        "customer_name": order.customer_name,
        "customer_mobile": order.customer_mobile,
        "pickup_name": order.pickup_name,
        "pickup_lat": order.pickup_lat,
        "pickup_lng": order.pickup_lng,
        "delivery_address": order.delivery_address,
        "delivery_area": order.delivery_area,
        "delivery_lat": order.delivery_lat,
        "delivery_lng": order.delivery_lng,
        "instructions": order.instructions,
        "total_amount": round(order.total_amount, 2),
        "status": order.status,
        "status_note": order.status_note,
        "assigned_rider_id": order.assigned_rider_id,
        "assigned_vehicle_code": vehicle_code(order.assigned_vehicle_id) if order.assigned_vehicle_id else None,
        "rider": rider_info,
        "distance_km": round(order.distance_km, 2),
        "remaining_distance_km": round(order.remaining_distance_km, 2),
        "eta_minutes": order.eta_minutes,
        "progress_percent": round(order.progress_percent, 1),
        "sim_running": order.sim_running,
        "sim_paused": order.sim_paused,
        "group_code": getattr(order, "group_code", None),
        "stop_sequence": getattr(order, "stop_sequence", None),
        "route": route,
        "items": items,
        "assignments": assignment_summary,
        "created_at": _iso(order.created_at),
        "updated_at": _iso(order.updated_at),
    }


def _rider_has_active_conflict(db: Session, rider_user_id: int, exclude_order_id: Optional[int] = None) -> bool:
    """Strict conflict guard: one rider cannot hold two active customer orders simultaneously."""
    q_assign = db.query(RiderAssignment).filter(
        RiderAssignment.rider_user_id == rider_user_id,
        RiderAssignment.status.in_(["PENDING", "ACCEPTED"]),
    )
    if exclude_order_id is not None:
        q_assign = q_assign.filter(RiderAssignment.order_id != exclude_order_id)
    if q_assign.first():
        return True

    q_ord = db.query(CustomerOrder).filter(
        CustomerOrder.assigned_rider_id == rider_user_id,
        CustomerOrder.status.in_(list(ACTIVE_RIDER_ORDER_STATUSES)),
    )
    if exclude_order_id is not None:
        q_ord = q_ord.filter(CustomerOrder.id != exclude_order_id)
    return q_ord.first() is not None


def _evaluate_rider_candidates(
    db: Session,
    order: CustomerOrder,
    rejected_rider_ids: Set[int],
    preferred_ev_code: Optional[str] = None,
    allow_multi_load: bool = False,
    extra_boxes: int = 0,
    extra_trip_km: float = 0.0,
) -> Tuple[List[Dict[str, Any]], List[Tuple[float, float, User, Vehicle, RiderLocation, float, float]]]:
    """Evaluate all real riders in SQLite with workload-balanced multi-rider scoring."""
    riders = db.query(User).filter(User.role == "rider").order_by(User.user_id).all()
    pickup_to_drop_km = road_distance_km(order.pickup_lat, order.pickup_lng, order.delivery_lat, order.delivery_lng)
    drop_to_hub_km = road_distance_km(order.delivery_lat, order.delivery_lng, DEPOT["lat"], DEPOT["lng"])
    code_filter = preferred_ev_code.strip().upper() if preferred_ev_code else None
    req_boxes = max(_order_box_count(order), extra_boxes)

    report: List[Dict[str, Any]] = []
    eligible: List[Tuple[float, float, User, Vehicle, RiderLocation, float, float]] = []

    for rider in riders:
        vehicle = db.query(Vehicle).filter(Vehicle.vehicle_id == rider.assigned_vehicle_id).first() if rider.assigned_vehicle_id else None
        rloc = db.query(RiderLocation).filter(RiderLocation.rider_user_id == rider.user_id).first()
        if not vehicle or not rloc:
            continue
        vcode = vehicle_code(vehicle.vehicle_id)
        if code_filter and vcode != code_filter:
            continue

        stats = _rider_stats_from_db(db, rider.user_id, exclude_order_id=order.id)
        active_cnt = stats["active_orders_count"]
        active_boxes = stats["active_boxes_count"]

        dist_to_pickup = road_distance_km(rloc.lat, rloc.lng, order.pickup_lat, order.pickup_lng)
        trip_body_km = extra_trip_km if extra_trip_km > 0 else pickup_to_drop_km
        total_trip_km = round(dist_to_pickup + trip_body_km + drop_to_hub_km, 2)
        _, trip_drop_pct = battery_drop_for_distance(total_trip_km, vehicle.battery_capacity_kwh, vehicle.efficiency_kwh_per_km)
        required_pct = round(trip_drop_pct + BATTERY_SAFETY_RESERVE_PCT, 1)

        # EV is busy with a NON-customer fleet delivery (e.g. E1/E2 On Delivery or E3 Assigned in Delivery table)
        engine_store.ensure_ready(db)
        ev_gid = engine_store.ev_meta.get(vcode, {}).get("group_id")
        busy_with_legacy_fleet = bool(
            vehicle.status != "Available"
            and (not ev_gid or not str(ev_gid).startswith(("EV-", "CGRP-")))
        )
        max_orders_allowed = MAX_ACTIVE_ORDERS_PER_RIDER if allow_multi_load else 1

        reasons: List[str] = []
        if rider.user_id in rejected_rider_ids:
            reasons.append("Already rejected this order")
        if vehicle.status in ("Charging", "Maintenance") or busy_with_legacy_fleet:
            reasons.append(f"EV {vcode} is {vehicle.status}")
        if not rloc.is_online:
            reasons.append("Rider offline")
        if rloc.availability == "OFFLINE":
            reasons.append("Rider is OFFLINE")
        if not allow_multi_load and _rider_has_active_conflict(db, rider.user_id, exclude_order_id=order.id):
            reasons.append("Already assigned to another active order")
        if allow_multi_load and active_cnt >= max_orders_allowed:
            reasons.append(f"Workload limit reached ({active_cnt}/{max_orders_allowed} active orders)")
        if (active_boxes + req_boxes) > vehicle.max_payload_boxes:
            reasons.append(f"Payload exceeded ({active_boxes + req_boxes} > {vehicle.max_payload_boxes} boxes)")
        if vehicle.current_soc_percent < required_pct:
            reasons.append(f"Low battery ({vehicle.current_soc_percent:.1f}% < {required_pct:.1f}% required incl. {BATTERY_SAFETY_RESERVE_PCT:.0f}% reserve)")

        passed = len(reasons) == 0
        row = {
            "rider_user_id": rider.user_id,
            "rider_name": rider.name,
            "vehicle_code": vcode,
            "active_orders_count": active_cnt,
            "distance_to_pickup_km": dist_to_pickup,
            "battery_percent": round(vehicle.current_soc_percent, 1),
            "required_battery_pct": required_pct,
            "online": rloc.is_online,
            "session_active": bool(getattr(rloc, "session_active", False)),
            "availability": rloc.availability,
            "passed": passed,
            "reasons": reasons,
        }
        report.append(row)

        if passed:
            reserve_margin = vehicle.current_soc_percent - required_pct
            # Workload-balanced score: strongly prefers least-loaded rider first, then proximity, then battery margin!
            balanced_score = (active_cnt * 10.0) + (dist_to_pickup * 1.5) - (reserve_margin * 0.05)
            eligible.append((round(balanced_score, 3), -reserve_margin, rider, vehicle, rloc, dist_to_pickup, required_pct))

    eligible.sort(key=lambda t: (t[0], t[1]))
    return report, eligible


def assign_best_rider(
    db: Session,
    order: CustomerOrder,
    preferred_ev_code: Optional[str] = None,
) -> Tuple[bool, str]:
    """Thread-safe smart assignment using real SQLite rider & EV records."""
    with _assign_lock:
        ensure_rider_locations(db)

        rejected_ids = {
            a.rider_user_id
            for a in db.query(RiderAssignment).filter(
                RiderAssignment.order_id == order.id,
                RiderAssignment.status == "REJECTED",
            ).all()
        }

        report, eligible = _evaluate_rider_candidates(db, order, rejected_ids, preferred_ev_code=preferred_ev_code)
        notifications_to_emit: List[Notification] = []

        if not eligible:
            summary = "; ".join(f"{r['vehicle_code']}: {', '.join(r['reasons'])}" for r in report if r["reasons"])[:260]
            detail_msg = (
                f"No suitable EV rider currently available — {summary}"
                if summary
                else "No suitable EV rider currently available. Searching for an available rider."
            )
            order.status = "FINDING_RIDER"
            order.assigned_rider_id = None
            order.assigned_vehicle_id = None
            order.status_note = detail_msg
            db.commit()
            notifications_to_emit.append(
                _create_notification(
                    db,
                    role="customer",
                    user_id=order.customer_id,
                    order_code=order.order_code,
                    title="Searching for EV Rider",
                    message="No suitable EV rider currently available. Searching for an available rider.",
                    level="warning",
                )
            )
            notifications_to_emit.append(
                _create_notification(
                    db,
                    role="manager",
                    order_code=order.order_code,
                    title="Unassigned Customer Order",
                    message=f"{order.order_code} ({order.delivery_area}) awaiting rider. {summary}",
                    level="warning",
                )
            )
            db.commit()
            for n in notifications_to_emit:
                _emit_notification(n)
            engine_store.log_event(
                f"Customer order {order.order_code} awaiting eligible EV rider ({summary}).",
                level="warning",
                category="customer_order",
            )
            _emit_ecosystem_sync(order_code=order.order_code, customer_id=order.customer_id)
            return False, order.status_note

        _, _, chosen_rider, chosen_vehicle, chosen_loc, dist_to_pickup, req_pct = eligible[0]
        vcode = vehicle_code(chosen_vehicle.vehicle_id)
        pickup_to_drop_km = road_distance_km(order.pickup_lat, order.pickup_lng, order.delivery_lat, order.delivery_lng)
        total_dist_km = round(dist_to_pickup + pickup_to_drop_km, 2)

        # Double-check concurrency safety right before writing
        if _rider_has_active_conflict(db, chosen_rider.user_id, exclude_order_id=order.id):
            stats_now = _rider_stats_from_db(db, chosen_rider.user_id, exclude_order_id=order.id)
            if stats_now["active_orders_count"] >= MAX_ACTIVE_ORDERS_PER_RIDER:
                return False, "Selected rider reached active workload limit; retrying."

        waypoints = _build_route_waypoints(
            chosen_loc.lat,
            chosen_loc.lng,
            order.pickup_name,
            order.pickup_lat,
            order.pickup_lng,
            order.delivery_area,
            order.delivery_lat,
            order.delivery_lng,
        )

        # Detect any closer EV(s) rejected specifically for insufficient battery!
        closer_low_battery = sorted(
            [
                r for r in report
                if (not r["passed"])
                and r["distance_to_pickup_km"] < dist_to_pickup + 0.05
                and any("low battery" in reason.lower() for reason in r["reasons"])
            ],
            key=lambda r: r["distance_to_pickup_km"],
        )
        replacement_note = ""
        if closer_low_battery:
            skipped = closer_low_battery[0]
            replacement_note = (
                f" | Replaced {skipped['vehicle_code']} (closest at {skipped['distance_to_pickup_km']:.2f} km, "
                f"insufficient battery {skipped['battery_percent']:.1f}% < {skipped['required_battery_pct']:.1f}% required)"
            )
            notifications_to_emit.append(
                _create_notification(
                    db,
                    role="manager",
                    order_code=order.order_code,
                    title=f"{skipped['vehicle_code']} — Insufficient Battery",
                    message=(
                        f"{skipped['vehicle_code']} is closest to {order.pickup_name} ({skipped['distance_to_pickup_km']:.2f} km), "
                        f"but its battery ({skipped['battery_percent']:.1f}%) is below required {skipped['required_battery_pct']:.1f}% "
                        f"(incl. {BATTERY_SAFETY_RESERVE_PCT:.0f}% reserve). Replacement selected: {vcode} ({chosen_rider.name}, {chosen_vehicle.current_soc_percent:.1f}% SOC)."
                    ),
                    level="warning",
                )
            )
            engine_store.log_event(
                f"{skipped['vehicle_code']} rejected due to insufficient battery ({skipped['battery_percent']:.1f}% < {skipped['required_battery_pct']:.1f}%) for {order.order_code} → replacement selected: {vcode}.",
                level="warning",
                category="battery",
                ev_code=skipped["vehicle_code"],
            )

        # Cancel any stale PENDING assignment rows for this order before offering to the newly selected rider
        db.query(RiderAssignment).filter(
            RiderAssignment.order_id == order.id,
            RiderAssignment.status == "PENDING",
            RiderAssignment.rider_user_id != chosen_rider.user_id,
        ).update({"status": "CANCELLED", "reason": f"Superseded by assignment to {vcode}"}, synchronize_session=False)

        assignment = RiderAssignment(
            order_id=order.id,
            rider_user_id=chosen_rider.user_id,
            vehicle_id=chosen_vehicle.vehicle_id,
            distance_to_pickup_km=dist_to_pickup,
            battery_at_assignment=round(chosen_vehicle.current_soc_percent, 1),
            required_battery_pct=req_pct,
            status="PENDING",
            reason=(
                f"Nearest eligible EV ({dist_to_pickup:.2f} km to pickup, {chosen_vehicle.current_soc_percent:.1f}% SOC ≥ {req_pct:.1f}% required)"
                + replacement_note
            ),
        )
        db.add(assignment)

        order.assigned_rider_id = chosen_rider.user_id
        order.assigned_vehicle_id = chosen_vehicle.vehicle_id
        order.distance_km = total_dist_km
        order.remaining_distance_km = total_dist_km
        order.eta_minutes = _eta_minutes(total_dist_km)
        order.progress_percent = 0.0
        order.route_json = json.dumps(waypoints)
        order.status = "RIDER_ASSIGNED"
        order.status_note = (
            f"Offered to {chosen_rider.name} ({vcode}, {dist_to_pickup:.2f} km away, {chosen_vehicle.current_soc_percent:.0f}% battery)."
            + replacement_note
        )
        chosen_loc.active_order_code = order.order_code

        _sync_ev_route_state(
            db, order, chosen_rider, chosen_vehicle, waypoints,
            chosen_loc.lat, chosen_loc.lng, ev_status="Assigned", reason=assignment.reason,
        )

        notifications_to_emit.append(
            _create_notification(
                db,
                role="rider",
                user_id=chosen_rider.user_id,
                order_code=order.order_code,
                title=f"New Order Request · {order.order_code}",
                message=f"Pickup: {order.pickup_name} → Drop: {order.delivery_area} ({total_dist_km} km, ₹{order.total_amount:.0f}).",
                level="info",
            )
        )
        notifications_to_emit.append(
            _create_notification(
                db,
                role="customer",
                user_id=order.customer_id,
                order_code=order.order_code,
                title="EV Rider Assigned",
                message=f"An EV rider ({chosen_rider.name} · {vcode}) has been assigned to your order.",
                level="success",
            )
        )
        notifications_to_emit.append(
            _create_notification(
                db,
                role="manager",
                order_code=order.order_code,
                title=f"Order Assigned · {vcode}",
                message=f"{order.order_code} assigned to {chosen_rider.name} ({vcode}, {dist_to_pickup:.2f} km to pickup, {chosen_vehicle.current_soc_percent:.0f}% SOC).",
                level="info",
            )
        )
        db.commit()

        for n in notifications_to_emit:
            _emit_notification(n)
        engine_store.log_event(
            f"Customer order {order.order_code} assigned to {chosen_rider.name} ({vcode}, {dist_to_pickup:.2f} km, {chosen_vehicle.current_soc_percent:.0f}% SOC).",
            level="success",
            category="customer_order",
            ev_code=vcode,
            rider_id=chosen_rider.user_id,
        )
        _emit_ecosystem_sync(order_code=order.order_code, rider_id=chosen_rider.user_id, customer_id=order.customer_id)
        return True, order.status_note


def retry_pending_orders(db: Session) -> int:
    """Automatically retry assignment for orders waiting in FINDING_RIDER."""
    with _assign_lock:
        pending = (
            db.query(CustomerOrder)
            .filter(CustomerOrder.status.in_(["FINDING_RIDER", "ORDER_PLACED", "ASSIGNMENT_FAILED"]))
            .order_by(CustomerOrder.created_at)
            .all()
        )
        assigned_count = 0
        for ord_row in pending:
            ok, _ = assign_best_rider(db, ord_row)
            if ok:
                assigned_count += 1
        return assigned_count


def place_customer_order(
    db: Session,
    customer: User,
    customer_name: str,
    customer_mobile: str,
    pickup_name: str,
    delivery_address: str,
    delivery_area: str,
    instructions: str,
    items: List[Dict[str, Any]],
    pickup_lat: Optional[float] = None,
    pickup_lng: Optional[float] = None,
    delivery_lat: Optional[float] = None,
    delivery_lng: Optional[float] = None,
    auto_assign: bool = True,
) -> Dict[str, Any]:
    if not items:
        raise ValueError("Please add at least one item to your cart.")

    pickup = _find_pickup(pickup_name, pickup_lat, pickup_lng)
    area = _find_area(delivery_area, delivery_lat, delivery_lng)
    _validate_distinct_locations(pickup["lat"], pickup["lng"], area["lat"], area["lng"])

    total = 0.0
    normalized_items = []
    for raw in items:
        name = str(raw.get("item_name", "")).strip()
        qty = int(raw.get("quantity", 1))
        price = float(raw.get("unit_price", 0.0))
        if not name or qty <= 0 or price < 0:
            raise ValueError("Invalid item in cart.")
        line_total = round(qty * price, 2)
        total += line_total
        normalized_items.append((name, qty, round(price, 2), line_total))

    # Generate unique sequential order code (EV-2001, EV-2002, ...)
    last = db.query(CustomerOrder).order_by(CustomerOrder.id.desc()).first()
    next_num = 2001 + (last.id if last else 0)
    order_code = f"EV-{next_num}"
    while db.query(CustomerOrder).filter(CustomerOrder.order_code == order_code).first():
        next_num += 1
        order_code = f"EV-{next_num}"

    dist_km = road_distance_km(pickup["lat"], pickup["lng"], area["lat"], area["lng"])
    order = CustomerOrder(
        order_code=order_code,
        customer_id=customer.user_id,
        customer_name=customer_name.strip() or customer.name,
        customer_mobile=customer_mobile.strip() or (customer.phone or ""),
        pickup_name=pickup["name"],
        pickup_lat=pickup["lat"],
        pickup_lng=pickup["lng"],
        delivery_address=delivery_address.strip(),
        delivery_area=area["name"],
        delivery_lat=area["lat"],
        delivery_lng=area["lng"],
        instructions=instructions.strip(),
        total_amount=round(total, 2),
        status="ORDER_PLACED",
        distance_km=dist_km,
        remaining_distance_km=dist_km,
        eta_minutes=_eta_minutes(dist_km),
        route_json=json.dumps([
            {"lat": pickup["lat"], "lng": pickup["lng"], "label": pickup["name"]},
            {"lat": area["lat"], "lng": area["lng"], "label": area["name"]},
        ]),
        status_note="Order saved — finding the nearest eligible EV rider.",
    )
    db.add(order)
    db.flush()

    for name, qty, price, line_total in normalized_items:
        db.add(
            CustomerOrderItem(
                order_id=order.id,
                item_name=name,
                quantity=qty,
                unit_price=price,
                line_total=line_total,
            )
        )

    n_placed = _create_notification(
        db,
        role="customer",
        user_id=customer.user_id,
        order_code=order_code,
        title="Order Placed!",
        message="Your order has been successfully placed! Finding the nearest available EV rider...",
        level="success",
    )
    n_mgr = _create_notification(
        db,
        role="manager",
        order_code=order_code,
        title=f"New Customer Order · {order_code}",
        message=f"{order.customer_name} ordered {len(normalized_items)} item(s) (₹{order.total_amount:.0f}) → {order.delivery_area}.",
        level="info",
    )
    db.commit()
    _emit_notification(n_placed)
    _emit_notification(n_mgr)

    engine_store.log_event(
        f"New customer order {order_code} placed by {order.customer_name} (₹{order.total_amount:.0f}) → {order.delivery_area}.",
        level="info",
        category="customer_order",
    )

    # Immediately run smart EV rider assignment engine (or leave pending for batch grouping)
    if auto_assign:
        assigned, assign_msg = assign_best_rider(db, order)
    else:
        assigned, assign_msg = False, "Order saved as pending — ready for grouping & workload-balanced allocation."
    db.refresh(order)
    return {
        "order": serialize_order(db, order),
        "assigned": assigned,
        "assignment_message": assign_msg,
    }


def rider_accept_assignment(db: Session, rider: User, assignment_id: int) -> Dict[str, Any]:
    with _assign_lock:
        assignment = db.query(RiderAssignment).filter(RiderAssignment.id == assignment_id).first()
        if not assignment:
            raise ValueError("Order already assigned to another rider")
        if assignment.rider_user_id != rider.user_id:
            raise ValueError("Order already assigned to another rider")

        order = db.query(CustomerOrder).filter(CustomerOrder.id == assignment.order_id).first()
        if not order:
            raise ValueError("Order not found.")
        if order.assigned_rider_id is not None and order.assigned_rider_id != rider.user_id:
            raise ValueError("Order already assigned to another rider")
        if order.status in ("ORDER_ACCEPTED", "PICKUP_COMPLETED", "OUT_FOR_DELIVERY", "DELIVERED"):
            raise ValueError(
                "Order already assigned to another rider"
                if order.assigned_rider_id != rider.user_id
                else "You have already accepted this order."
            )
        if assignment.status != "PENDING":
            raise ValueError("Order already assigned to another rider" if assignment.status == "CANCELLED" else f"This request is already {assignment.status}.")
        if order.status != "RIDER_ASSIGNED":
            raise ValueError("Order already assigned to another rider")

        # Prevent accepting if rider somehow already has another accepted active order
        other_active = db.query(CustomerOrder).filter(
            CustomerOrder.assigned_rider_id == rider.user_id,
            CustomerOrder.id != order.id,
            CustomerOrder.status.in_(["ORDER_ACCEPTED", "PICKUP_COMPLETED", "OUT_FOR_DELIVERY"]),
        ).first()
        if other_active:
            raise ValueError(f"Finish active order {other_active.order_code} before accepting another.")

        # Atomic conditional DB update — guarantees ONLY ONE rider can ever win a simultaneous race!
        rows = (
            db.query(CustomerOrder)
            .filter(
                CustomerOrder.id == order.id,
                CustomerOrder.status == "RIDER_ASSIGNED",
                CustomerOrder.assigned_rider_id == rider.user_id,
            )
            .update(
                {"status": "ORDER_ACCEPTED", "status_note": f"{rider.name} accepted your delivery."},
                synchronize_session=False,
            )
        )
        if rows != 1:
            db.rollback()
            raise ValueError("Order already assigned to another rider")

        assignment.status = "ACCEPTED"
        # Immediately cancel ALL other PENDING offers for this order so E2/E3/E4 can never accept it!
        db.query(RiderAssignment).filter(
            RiderAssignment.order_id == order.id,
            RiderAssignment.id != assignment.id,
            RiderAssignment.status == "PENDING",
        ).update(
            {"status": "CANCELLED", "reason": "Order already assigned to another rider"},
            synchronize_session=False,
        )
        db.refresh(order)

        rloc = db.query(RiderLocation).filter(RiderLocation.rider_user_id == rider.user_id).first()
        if rloc:
            rloc.availability = "BUSY"
            rloc.active_order_code = order.order_code

        vcode = vehicle_code(assignment.vehicle_id) if assignment.vehicle_id else "EV"
        vehicle = db.query(Vehicle).filter(Vehicle.vehicle_id == assignment.vehicle_id).first() if assignment.vehicle_id else None
        if vehicle and rloc:
            try:
                wps = json.loads(order.route_json or "[]")
            except Exception:
                wps = []
            _sync_ev_route_state(
                db, order, rider, vehicle, wps, rloc.lat, rloc.lng,
                ev_status="Assigned", reason=f"Accepted by {rider.name} ({vcode})",
            )
        n_cust = _create_notification(
            db,
            role="customer",
            user_id=order.customer_id,
            order_code=order.order_code,
            title="Rider Accepted!",
            message=f"Your rider ({rider.name} · {vcode}) has accepted the delivery.",
            level="success",
        )
        n_mgr = _create_notification(
            db,
            role="manager",
            order_code=order.order_code,
            title=f"Order Accepted · {order.order_code}",
            message=f"{rider.name} ({vcode}) accepted {order.order_code} and is now BUSY.",
            level="success",
        )
        db.commit()
        _emit_notification(n_cust)
        _emit_notification(n_mgr)

        engine_store.log_event(
            f"{rider.name} ({vcode}) accepted customer order {order.order_code}.",
            level="success",
            category="customer_order",
            ev_code=vcode,
            rider_id=rider.user_id,
        )
        # Broadcast to ALL riders + manager + customer so E2/E3/E4 immediately remove any stale card!
        ws_hub.broadcast(
            "ecosystem_update",
            {"order_code": order.order_code, "rider_id": rider.user_id, "customer_id": order.customer_id, "ts": _iso(_now_utc())},
            user_ids={order.customer_id},
            roles={"manager", "rider"},
        )
        db.refresh(order)
        return serialize_order(db, order)


def rider_reject_assignment(db: Session, rider: User, assignment_id: int, reason: str = "Unavailable") -> Dict[str, Any]:
    with _assign_lock:
        assignment = db.query(RiderAssignment).filter(RiderAssignment.id == assignment_id).first()
        if not assignment or assignment.rider_user_id != rider.user_id:
            raise ValueError("Order request not found for your account.")
        if assignment.status != "PENDING":
            raise ValueError(f"This request is already {assignment.status}.")

        order = db.query(CustomerOrder).filter(CustomerOrder.id == assignment.order_id).first()
        if not order:
            raise ValueError("Order not found.")

        assignment.status = "REJECTED"
        assignment.reason = reason.strip() or "Rider rejected"

        vcode = vehicle_code(assignment.vehicle_id) if assignment.vehicle_id else "EV"
        old_vid = assignment.vehicle_id
        order.status = "RIDER_REJECTED"
        order.assigned_rider_id = None
        order.assigned_vehicle_id = None
        order.sim_running = False
        order.sim_paused = False
        order.status_note = f"{rider.name} ({vcode}) declined ({assignment.reason}). Searching for next eligible EV rider."

        rloc = db.query(RiderLocation).filter(RiderLocation.rider_user_id == rider.user_id).first()
        if rloc and rloc.active_order_code == order.order_code:
            rloc.active_order_code = None
            rloc.availability = "AVAILABLE" if rloc.is_online else "OFFLINE"
        _clear_ev_route_state(
            db, old_vid, rider.user_id,
            final_lat=rloc.lat if rloc else None,
            final_lng=rloc.lng if rloc else None,
            final_label=f"{vcode} · Released after decline",
            rider_avail="Available" if (rloc and rloc.is_online) else "Temporarily Unavailable",
            rider_reason=f"Declined {order.order_code}: {assignment.reason}",
            expected_order_code=order.order_code,
        )

        n_mgr = _create_notification(
            db,
            role="manager",
            order_code=order.order_code,
            title=f"Rider Rejected · {order.order_code}",
            message=f"{rider.name} ({vcode}) rejected {order.order_code} ({assignment.reason}). Reassigning automatically.",
            level="warning",
        )
        db.commit()
        _emit_notification(n_mgr)

        engine_store.log_event(
            f"{rider.name} ({vcode}) rejected {order.order_code} ({assignment.reason}) — searching for next eligible rider.",
            level="warning",
            category="customer_order",
            ev_code=vcode,
            rider_id=rider.user_id,
        )

        # Immediately search for the next eligible rider
        reassigned, msg = assign_best_rider(db, order)
        db.refresh(order)
        return {"order": serialize_order(db, order), "reassigned": reassigned, "message": msg}


def update_order_status_by_rider(db: Session, rider: User, order_code: str, new_status: str) -> Dict[str, Any]:
    with _assign_lock:
        order = db.query(CustomerOrder).filter(CustomerOrder.order_code == order_code).first()
        if not order or order.assigned_rider_id != rider.user_id:
            raise ValueError("Assigned order not found for your account.")

        allowed = {"PICKUP_COMPLETED", "OUT_FOR_DELIVERY", "DELIVERED"}
        if new_status not in allowed:
            raise ValueError(f"Unsupported status transition: {new_status}")

        vcode = vehicle_code(order.assigned_vehicle_id) if order.assigned_vehicle_id else "EV"
        order.status = new_status
        notifs: List[Notification] = []

        if new_status == "PICKUP_COMPLETED":
            order.status_note = f"Order picked up from {order.pickup_name}."
            order.progress_percent = max(order.progress_percent, 15.0)
            vehicle = db.query(Vehicle).filter(Vehicle.vehicle_id == order.assigned_vehicle_id).first() if order.assigned_vehicle_id else None
            rloc = db.query(RiderLocation).filter(RiderLocation.rider_user_id == rider.user_id).first()
            if vehicle:
                try:
                    wps = json.loads(order.route_json or "[]")
                except Exception:
                    wps = []
                pt = interpolate_polyline(wps, order.progress_percent) if len(wps) >= 2 else {"lat": order.pickup_lat, "lng": order.pickup_lng}
                if rloc:
                    rloc.lat, rloc.lng = pt["lat"], pt["lng"]
                _sync_ev_route_state(db, order, rider, vehicle, wps, pt["lat"], pt["lng"], ev_status="On Delivery", reason=order.status_note)
            notifs.append(_create_notification(db, "customer", "Order Picked Up", "Your order has been picked up.", order.customer_id, order.order_code, "info"))
            notifs.append(_create_notification(db, "manager", f"Picked Up · {order.order_code}", f"{rider.name} ({vcode}) picked up {order.order_code}.", None, order.order_code, "info"))
        elif new_status == "OUT_FOR_DELIVERY":
            order.status_note = "Your order is on the way!"
            order.sim_running = True
            order.sim_paused = False
            # Keep progress at 0% on fresh start so the full >=12s road journey is visible!
            order.progress_percent = max(order.progress_percent, 0.0)
            vehicle = db.query(Vehicle).filter(Vehicle.vehicle_id == order.assigned_vehicle_id).first() if order.assigned_vehicle_id else None
            rloc = db.query(RiderLocation).filter(RiderLocation.rider_user_id == rider.user_id).first()
            if vehicle:
                try:
                    wps = json.loads(order.route_json or "[]")
                except Exception:
                    wps = []
                pt = interpolate_polyline(wps, order.progress_percent) if len(wps) >= 2 else {"lat": order.pickup_lat, "lng": order.pickup_lng}
                if rloc:
                    rloc.lat, rloc.lng = pt["lat"], pt["lng"]
                _sync_ev_route_state(db, order, rider, vehicle, wps, pt["lat"], pt["lng"], ev_status="On Delivery", reason=order.status_note)
            notifs.append(_create_notification(db, "customer", "Out for Delivery", "Your order is on the way!", order.customer_id, order.order_code, "success"))
            notifs.append(_create_notification(db, "manager", f"Out for Delivery · {order.order_code}", f"{rider.name} ({vcode}) started delivery for {order.order_code}.", None, order.order_code, "info"))
        elif new_status == "DELIVERED":
            _finalize_order_delivery(db, order, rider, notifs)

        db.commit()
        for n in notifs:
            _emit_notification(n)
        engine_store.log_event(
            f"{order.order_code} → {new_status} ({rider.name} · {vcode}).",
            level="success" if new_status == "DELIVERED" else "info",
            category="customer_order",
            ev_code=vcode,
            rider_id=rider.user_id,
        )
        if new_status == "DELIVERED":
            retry_pending_orders(db)
        _emit_ecosystem_sync(order_code=order.order_code, rider_id=rider.user_id, customer_id=order.customer_id)
        db.refresh(order)
        return serialize_order(db, order)


def _finalize_order_delivery(db: Session, order: CustomerOrder, rider: User, notifs: List[Notification]) -> None:
    vcode = vehicle_code(order.assigned_vehicle_id) if order.assigned_vehicle_id else "EV"
    order.status = "DELIVERED"
    order.progress_percent = 100.0
    order.remaining_distance_km = 0.0
    order.eta_minutes = 0
    order.sim_running = False
    order.sim_paused = False
    order.status_note = "Your order has been delivered successfully."

    rloc = db.query(RiderLocation).filter(RiderLocation.rider_user_id == rider.user_id).first()
    if rloc:
        rloc.lat = order.delivery_lat
        rloc.lng = order.delivery_lng
        rloc.availability = "AVAILABLE" if rloc.is_online else "OFFLINE"
        rloc.active_order_code = None

    _clear_ev_route_state(
        db, order.assigned_vehicle_id, rider.user_id,
        final_lat=order.delivery_lat, final_lng=order.delivery_lng,
        final_label=f"Delivered {order.order_code} · {order.delivery_area}",
        rider_avail="Available" if (rloc and rloc.is_online) else "Temporarily Unavailable",
        rider_reason=None,
        expected_order_code=order.order_code,
    )

    active_assign = (
        db.query(RiderAssignment)
        .filter(RiderAssignment.order_id == order.id, RiderAssignment.rider_user_id == rider.user_id, RiderAssignment.status == "ACCEPTED")
        .first()
    )
    if active_assign:
        active_assign.status = "COMPLETED"

    notifs.append(
        _create_notification(
            db,
            "customer",
            "Order Delivered!",
            "Your order has been delivered successfully.",
            order.customer_id,
            order.order_code,
            "success",
        )
    )
    notifs.append(
        _create_notification(
            db,
            "manager",
            f"Delivered · {order.order_code}",
            f"{rider.name} ({vcode}) completed {order.order_code} (₹{order.total_amount:.0f}) and is now AVAILABLE.",
            None,
            order.order_code,
            "success",
        )
    )


def control_delivery_simulation(db: Session, rider: User, order_code: str, action: str) -> Dict[str, Any]:
    with _assign_lock:
        order = db.query(CustomerOrder).filter(CustomerOrder.order_code == order_code).first()
        if not order or order.assigned_rider_id != rider.user_id:
            raise ValueError("Assigned order not found for your account.")
        if order.status in ("DELIVERED", "ORDER_CANCELLED"):
            raise ValueError("Simulation cannot run on a closed order.")

        if action == "start":
            if order.status in ("ORDER_ACCEPTED", "PICKUP_COMPLETED"):
                order.status = "OUT_FOR_DELIVERY"
                order.status_note = "Your order is on the way!"
                n = _create_notification(db, "customer", "Out for Delivery", "Your order is on the way!", order.customer_id, order.order_code, "success")
                db.flush()
                _emit_notification(n)
            order.sim_running = True
            order.sim_paused = False
            db.commit()
            _emit_ecosystem_sync(order_code=order.order_code, rider_id=rider.user_id, customer_id=order.customer_id)
        elif action == "pause":
            order.sim_running = False
            order.sim_paused = True
            db.commit()
            _emit_ecosystem_sync(order_code=order.order_code, rider_id=rider.user_id, customer_id=order.customer_id)
        elif action == "resume":
            order.sim_running = True
            order.sim_paused = False
            db.commit()
            _emit_ecosystem_sync(order_code=order.order_code, rider_id=rider.user_id, customer_id=order.customer_id)
        elif action == "step":
            advance_order_simulation(db, order)
        else:
            raise ValueError("Invalid simulation action (use start, pause, resume, or step).")

        db.refresh(order)
        return serialize_order(db, order)


def advance_order_simulation(db: Session, order: CustomerOrder) -> bool:
    """Move a single active order forward along its route, draining EV battery & updating SQLite."""
    if order.status not in ("ORDER_ACCEPTED", "PICKUP_COMPLETED", "OUT_FOR_DELIVERY"):
        order.sim_running = False
        db.commit()
        return False

    try:
        wps = json.loads(order.route_json or "[]")
    except Exception:
        wps = []
    if len(wps) < 2:
        return False

    old_pct = order.progress_percent
    # Proportional duration: >= 12s even for short routes, ~3.5s/km for longer routes (capped at 36s)
    duration_sec = max(
        CUST_SIM_MIN_DURATION_SEC,
        min(CUST_SIM_MAX_DURATION_SEC, round(max(1.0, float(order.distance_km or 1.0)) * CUST_SIM_SEC_PER_KM, 1)),
    )
    dynamic_step_pct = round(100.0 * (CUST_SIM_INTERVAL_SEC / duration_sec), 2) if order.distance_km > 0 else CUST_SIM_STEP_PCT
    new_pct = min(100.0, round(old_pct + dynamic_step_pct, 1))
    delta_km = max(0.0, ((new_pct - old_pct) / 100.0) * order.distance_km)

    pt = interpolate_polyline(wps, new_pct)
    order.progress_percent = new_pct
    order.remaining_distance_km = round(max(0.0, order.distance_km * (1.0 - new_pct / 100.0)), 2)
    order.eta_minutes = 0 if new_pct >= 100.0 else _eta_minutes(order.remaining_distance_km)

    if order.status != "OUT_FOR_DELIVERY" and new_pct > 25.0:
        order.status = "OUT_FOR_DELIVERY"
        order.status_note = "Your order is on the way!"

    rloc = db.query(RiderLocation).filter(RiderLocation.rider_user_id == order.assigned_rider_id).first()
    if rloc:
        rloc.lat = pt["lat"]
        rloc.lng = pt["lng"]

    # Drain assigned EV battery consistently & sync platform_engine ev_meta
    vcode = vehicle_code(order.assigned_vehicle_id) if order.assigned_vehicle_id else None
    new_battery = None
    if order.assigned_vehicle_id:
        v = db.query(Vehicle).filter(Vehicle.vehicle_id == order.assigned_vehicle_id).first()
        if not v or v.status in ("Charging", "Maintenance"):
            # Do not move unavailable/charging vehicle!
            order.sim_running = False
            order.sim_paused = True
            db.commit()
            return False
        if delta_km > 0:
            _, drop_pct = battery_drop_for_distance(delta_km, v.battery_capacity_kwh, v.efficiency_kwh_per_km)
            v.current_soc_percent = round(max(0.0, v.current_soc_percent - drop_pct), 1)
        new_battery = round(v.current_soc_percent, 1)
        rider_obj = db.query(User).filter(User.user_id == order.assigned_rider_id).first() if order.assigned_rider_id else None
        if rider_obj and new_pct < 100.0:
            _sync_ev_route_state(
                db, order, rider_obj, v, wps, pt["lat"], pt["lng"],
                ev_status="On Delivery" if order.status == "OUT_FOR_DELIVERY" else v.status,
                reason=order.status_note,
            )

    notifs: List[Notification] = []
    if new_pct >= 75.0 and new_pct < 100.0 and not order.approaching_notified:
        order.approaching_notified = True
        notifs.append(
            _create_notification(
                db,
                "customer",
                "Rider Approaching",
                "Your rider is approaching your location.",
                order.customer_id,
                order.order_code,
                "info",
            )
        )

    rider = db.query(User).filter(User.user_id == order.assigned_rider_id).first() if order.assigned_rider_id else None
    completed = False
    if new_pct >= 100.0 and rider:
        _finalize_order_delivery(db, order, rider, notifs)
        completed = True

    db.commit()
    for n in notifs:
        _emit_notification(n)

    # Broadcast fast lightweight tracking coordinate update over WebSocket (single authoritative tick!)
    ws_hub.broadcast(
        "rider_location",
        {
            "order_code": order.order_code,
            "rider_id": order.assigned_rider_id,
            "vehicle_code": vcode,
            "battery_percent": new_battery,
            "lat": pt["lat"],
            "lng": pt["lng"],
            "progress_percent": order.progress_percent,
            "remaining_distance_km": order.remaining_distance_km,
            "eta_minutes": order.eta_minutes,
            "status": order.status,
        },
        user_ids={order.customer_id, order.assigned_rider_id} if order.assigned_rider_id else {order.customer_id},
        roles={"manager"},
    )

    if completed:
        engine_store.log_event(
            f"Customer order {order.order_code} delivered successfully!",
            level="success",
            category="customer_order",
            rider_id=order.assigned_rider_id,
        )
        retry_pending_orders(db)
        _emit_ecosystem_sync(order_code=order.order_code, rider_id=order.assigned_rider_id, customer_id=order.customer_id)
    return True


def tick_all_running_simulations(db: Session) -> int:
    with _assign_lock:
        running = (
            db.query(CustomerOrder)
            .filter(CustomerOrder.sim_running.is_(True), CustomerOrder.sim_paused.is_(False))
            .all()
        )
        moved = 0
        for order in running:
            if advance_order_simulation(db, order):
                moved += 1
        return moved


def cancel_customer_order(db: Session, customer: User, order_code: str) -> Dict[str, Any]:
    with _assign_lock:
        order = db.query(CustomerOrder).filter(CustomerOrder.order_code == order_code, CustomerOrder.customer_id == customer.user_id).first()
        if not order:
            raise ValueError("Order not found.")
        if order.status in ("DELIVERED", "ORDER_CANCELLED"):
            raise ValueError(f"Order is already {order.status}.")

        old_rider_id = order.assigned_rider_id
        order.status = "ORDER_CANCELLED"
        order.sim_running = False
        order.sim_paused = False
        order.status_note = "Cancelled by customer."

        # Cancel open assignments & free rider
        for a in db.query(RiderAssignment).filter(RiderAssignment.order_id == order.id, RiderAssignment.status.in_(["PENDING", "ACCEPTED"])).all():
            a.status = "CANCELLED"
            a.reason = "Customer cancelled order"

        if old_rider_id:
            rloc = db.query(RiderLocation).filter(RiderLocation.rider_user_id == old_rider_id).first()
            if rloc and rloc.active_order_code == order.order_code:
                rloc.active_order_code = None
                rloc.availability = "AVAILABLE" if rloc.is_online else "OFFLINE"
            _clear_ev_route_state(
                db, order.assigned_vehicle_id, old_rider_id,
                final_lat=rloc.lat if rloc else None,
                final_lng=rloc.lng if rloc else None,
                final_label=f"Cancelled {order.order_code}",
                rider_avail="Available" if (rloc and rloc.is_online) else "Temporarily Unavailable",
                rider_reason=None,
                expected_order_code=order.order_code,
            )

        n_mgr = _create_notification(db, "manager", f"Order Cancelled · {order.order_code}", f"{customer.name} cancelled {order.order_code}.", None, order.order_code, "warning")
        notifs = [n_mgr]
        if old_rider_id:
            notifs.append(_create_notification(db, "rider", f"Order Cancelled · {order.order_code}", f"{customer.name} cancelled {order.order_code}.", old_rider_id, order.order_code, "warning"))
        db.commit()
        for n in notifs:
            _emit_notification(n)
        if old_rider_id:
            retry_pending_orders(db)
        _emit_ecosystem_sync(order_code=order.order_code, rider_id=old_rider_id, customer_id=customer.user_id)
        db.refresh(order)
        return serialize_order(db, order)


def set_rider_online(db: Session, rider: User, is_online: bool) -> Dict[str, Any]:
    with _assign_lock:
        ensure_rider_locations(db)
        rloc = db.query(RiderLocation).filter(RiderLocation.rider_user_id == rider.user_id).first()
        if not rloc:
            raise ValueError("Rider location record not found.")
        rloc.is_online = is_online
        if not is_online:
            if not rloc.active_order_code:
                rloc.availability = "OFFLINE"
        else:
            rloc.availability = "BUSY" if rloc.active_order_code else "AVAILABLE"
        engine_store.ensure_ready(db)
        if str(rider.user_id) in engine_store.rider_meta:
            engine_store.rider_meta[str(rider.user_id)]["availability"] = (
                "Busy" if rloc.availability == "BUSY" else ("Available" if rloc.is_online else "Temporarily Unavailable")
            )
            engine_store.rider_meta[str(rider.user_id)]["availability_reason"] = None if rloc.is_online else "Rider toggled Offline"
            engine_store.save()
        db.commit()
        if is_online:
            retry_pending_orders(db)
        _emit_ecosystem_sync(rider_id=rider.user_id)
        return {"rider_user_id": rider.user_id, "is_online": rloc.is_online, "availability": rloc.availability}


def get_customer_dashboard(db: Session, customer: User) -> Dict[str, Any]:
    orders = (
        db.query(CustomerOrder)
        .filter(CustomerOrder.customer_id == customer.user_id)
        .order_by(CustomerOrder.created_at.desc())
        .all()
    )
    serialized = [serialize_order(db, o) for o in orders]
    active_order = next((o for o in serialized if o["status"] in ACTIVE_ORDER_STATUSES), None)
    completed_count = sum(1 for o in serialized if o["status"] == "DELIVERED")
    notifs = (
        db.query(Notification)
        .filter(Notification.role == "customer", Notification.user_id == customer.user_id)
        .order_by(Notification.created_at.desc())
        .limit(40)
        .all()
    )
    return {
        "user": {
            "user_id": customer.user_id,
            "name": customer.name,
            "email": customer.email,
            "phone": customer.phone,
            "role": customer.role,
        },
        "active_order": active_order,
        "recent_orders": serialized[:6],
        "all_orders": serialized,
        "completed_orders_count": completed_count,
        "total_orders_count": len(serialized),
        "notifications": [serialize_notification(n) for n in notifs],
        "unread_count": sum(1 for n in notifs if not n.is_read),
    }


def get_rider_customer_requests(db: Session, rider: User) -> Dict[str, Any]:
    ensure_rider_locations(db)
    rloc = db.query(RiderLocation).filter(RiderLocation.rider_user_id == rider.user_id).first()
    pending_assigns = (
        db.query(RiderAssignment)
        .filter(RiderAssignment.rider_user_id == rider.user_id, RiderAssignment.status == "PENDING")
        .order_by(RiderAssignment.created_at.desc())
        .all()
    )
    requests_out = []
    for a in pending_assigns:
        # Strictly exclude any order already accepted or assigned to another rider!
        if a.order and a.order.status == "RIDER_ASSIGNED" and a.order.assigned_rider_id == rider.user_id:
            requests_out.append({
                "assignment_id": a.id,
                "distance_to_pickup_km": round(a.distance_to_pickup_km, 2),
                "battery_at_assignment": round(a.battery_at_assignment, 1),
                "required_battery_pct": round(a.required_battery_pct, 1),
                "reason": a.reason,
                "order": serialize_order(db, a.order),
            })

    active_order_row = (
        db.query(CustomerOrder)
        .filter(
            CustomerOrder.assigned_rider_id == rider.user_id,
            CustomerOrder.status.in_(["ORDER_ACCEPTED", "PICKUP_COMPLETED", "OUT_FOR_DELIVERY"]),
        )
        .order_by(CustomerOrder.updated_at.desc())
        .first()
    )
    notifs = (
        db.query(Notification)
        .filter(Notification.role == "rider", Notification.user_id == rider.user_id)
        .order_by(Notification.created_at.desc())
        .limit(25)
        .all()
    )
    rstats = _rider_stats_from_db(db, rider.user_id)
    return {
        "is_online": rloc.is_online if rloc else True,
        "availability": rloc.availability if rloc else "AVAILABLE",
        "active_orders_count": rstats["active_orders_count"],
        "completed_orders_count": rstats["completed_orders_count"],
        "pending_requests": requests_out,
        "active_order": serialize_order(db, active_order_row) if active_order_row else None,
        "notifications": [serialize_notification(n) for n in notifs],
        "unread_count": sum(1 for n in notifs if not n.is_read),
    }


def get_manager_customer_overview(db: Session) -> Dict[str, Any]:
    ensure_rider_locations(db)
    orders = db.query(CustomerOrder).order_by(CustomerOrder.created_at.desc()).limit(50).all()
    serialized = [serialize_order(db, o) for o in orders]

    riders = db.query(User).filter(User.role == "rider").order_by(User.user_id).all()
    rider_status = []
    for r in riders:
        v = db.query(Vehicle).filter(Vehicle.vehicle_id == r.assigned_vehicle_id).first() if r.assigned_vehicle_id else None
        rloc = db.query(RiderLocation).filter(RiderLocation.rider_user_id == r.user_id).first()
        rstats = _rider_stats_from_db(db, r.user_id)
        rider_status.append({
            "user_id": r.user_id,
            "name": r.name,
            "vehicle_code": vehicle_code(v.vehicle_id) if v else None,
            "battery_percent": round(v.current_soc_percent, 1) if v else 0.0,
            "is_online": rloc.is_online if rloc else True,
            "session_active": bool(getattr(rloc, "session_active", False)) if rloc else False,
            "availability": rloc.availability if rloc else "AVAILABLE",
            "active_order_code": rloc.active_order_code if rloc else None,
            "active_orders_count": rstats["active_orders_count"],
            "completed_orders_count": rstats["completed_orders_count"],
            "lat": rloc.lat if rloc else DEPOT["lat"],
            "lng": rloc.lng if rloc else DEPOT["lng"],
        })

    notifs = (
        db.query(Notification)
        .filter(Notification.role == "manager")
        .order_by(Notification.created_at.desc())
        .limit(30)
        .all()
    )

    return {
        "stats": {
            "total": len(serialized),
            "pending_assignment": sum(1 for o in serialized if o["status"] in ("ORDER_PLACED", "FINDING_RIDER", "RIDER_REJECTED", "ASSIGNMENT_FAILED")),
            "assigned": sum(1 for o in serialized if o["status"] == "RIDER_ASSIGNED"),
            "active": sum(1 for o in serialized if o["status"] in ("ORDER_ACCEPTED", "PICKUP_COMPLETED", "OUT_FOR_DELIVERY")),
            "delivered": sum(1 for o in serialized if o["status"] == "DELIVERED"),
            "cancelled": sum(1 for o in serialized if o["status"] == "ORDER_CANCELLED"),
            "riders_available": sum(1 for r in rider_status if r["is_online"] and r["availability"] == "AVAILABLE"),
            "riders_busy": sum(1 for r in rider_status if r["availability"] == "BUSY"),
        },
        "orders": serialized,
        "riders": rider_status,
        "notifications": [serialize_notification(n) for n in notifs],
        "unread_count": sum(1 for n in notifs if not n.is_read),
        "battery_reserve_pct": BATTERY_SAFETY_RESERVE_PCT,
    }


def manager_assign_customer_order(db: Session, order_code: str, preferred_ev_code: Optional[str] = None) -> Dict[str, Any]:
    """Manager manually triggers smart auto-assign or selects a specific eligible EV/Rider."""
    order = db.query(CustomerOrder).filter(CustomerOrder.order_code == order_code).first()
    if not order:
        raise ValueError(f"Order {order_code} not found.")
    if order.status in ("DELIVERED", "ORDER_CANCELLED"):
        raise ValueError(f"Cannot assign closed order {order_code} ({order.status}).")
    if order.assigned_rider_id and order.status in ("RIDER_ASSIGNED", "ORDER_ACCEPTED", "PICKUP_COMPLETED", "OUT_FOR_DELIVERY"):
        raise ValueError(f"{order_code} is already assigned. Use Reassign to change EV/Rider safely.")
    ok, msg = assign_best_rider(db, order, preferred_ev_code=preferred_ev_code)
    db.refresh(order)
    if not ok:
        raise ValueError(msg)
    return {"order": serialize_order(db, order), "message": msg}


def manager_generate_route_for_order(db: Session, order_code: str) -> Dict[str, Any]:
    """Generate/refresh the single authoritative EV-specific route (ORDER -> RIDER -> EV -> ROUTE -> STOPS)."""
    with _assign_lock:
        order = db.query(CustomerOrder).filter(CustomerOrder.order_code == order_code).first()
        if not order:
            raise ValueError(f"Order {order_code} not found.")
        if not order.assigned_rider_id or not order.assigned_vehicle_id:
            raise ValueError(f"Assign an EV and rider to {order_code} before generating its route.")
        rider = db.query(User).filter(User.user_id == order.assigned_rider_id).first()
        vehicle = db.query(Vehicle).filter(Vehicle.vehicle_id == order.assigned_vehicle_id).first()
        rloc = db.query(RiderLocation).filter(RiderLocation.rider_user_id == order.assigned_rider_id).first()
        if not rider or not vehicle or not rloc:
            raise ValueError("Assigned rider or EV record is missing.")
        _validate_distinct_locations(order.pickup_lat, order.pickup_lng, order.delivery_lat, order.delivery_lng)

        start_lat, start_lng = rloc.lat, rloc.lng
        waypoints = _build_route_waypoints(
            start_lat, start_lng,
            order.pickup_name, order.pickup_lat, order.pickup_lng,
            order.delivery_area, order.delivery_lat, order.delivery_lng,
        )
        dist_to_pickup = road_distance_km(start_lat, start_lng, order.pickup_lat, order.pickup_lng)
        pickup_to_drop = road_distance_km(order.pickup_lat, order.pickup_lng, order.delivery_lat, order.delivery_lng)
        total_km = round(dist_to_pickup + pickup_to_drop, 2)
        order.distance_km = total_km
        order.remaining_distance_km = round(max(0.0, total_km * (1.0 - order.progress_percent / 100.0)), 2)
        order.eta_minutes = 0 if order.progress_percent >= 100.0 else _eta_minutes(order.remaining_distance_km)
        order.route_json = json.dumps(waypoints)

        ev_status = "On Delivery" if order.status in ("PICKUP_COMPLETED", "OUT_FOR_DELIVERY") else "Assigned"
        vcode = vehicle_code(vehicle.vehicle_id)
        _sync_ev_route_state(db, order, rider, vehicle, waypoints, rloc.lat, rloc.lng, ev_status=ev_status, reason=f"Route refreshed for {vcode} → {order.delivery_area}")

        n_rider = _create_notification(
            db, "rider", f"Route Updated · {order.order_code}",
            f"Manager generated your route ({vcode}): {order.pickup_name} → {order.delivery_area} ({total_km} km).",
            rider.user_id, order.order_code, "info",
        )
        db.commit()
        _emit_notification(n_rider)
        _emit_ecosystem_sync(order_code=order.order_code, rider_id=rider.user_id, customer_id=order.customer_id)
        db.refresh(order)
        return {"order": serialize_order(db, order), "message": f"Route generated for {vcode} ({total_km} km, {len(waypoints)} stops) and synced to Manager, Rider & Customer."}


def manager_reassign_customer_order(
    db: Session,
    order_code: str,
    preferred_ev_code: Optional[str] = None,
    reason: str = "Manager reassignment",
) -> Dict[str, Any]:
    """Safely release previous rider/EV/route and reassign order to a new eligible EV & rider."""
    with _assign_lock:
        order = db.query(CustomerOrder).filter(CustomerOrder.order_code == order_code).first()
        if not order:
            raise ValueError(f"Order {order_code} not found.")
        if order.status in ("DELIVERED", "ORDER_CANCELLED"):
            raise ValueError(f"Cannot reassign closed order {order_code}.")

        old_rider_id = order.assigned_rider_id
        old_vid = order.assigned_vehicle_id
        old_vcode = vehicle_code(old_vid) if old_vid else None

        # Validate preferred EV BEFORE dropping existing assignment if specified
        # (Use actual rejected_ids so we never drop E5 only to fail on a prior rejection!)
        rejected_ids = {
            a.rider_user_id
            for a in db.query(RiderAssignment).filter(
                RiderAssignment.order_id == order.id,
                RiderAssignment.status == "REJECTED",
            ).all()
        }
        if preferred_ev_code:
            ev_check = preferred_ev_code.strip().upper()
            cand_report, cand_eligible = _evaluate_rider_candidates(db, order, rejected_rider_ids=rejected_ids, preferred_ev_code=ev_check)
            if not cand_eligible:
                detail = "; ".join(f"{r['vehicle_code']}: {', '.join(r['reasons'])}" for r in cand_report) or f"EV {ev_check} not eligible."
                raise ValueError(f"Cannot reassign to {ev_check} — {detail}")

        # Cancel open assignments for old rider
        for a in db.query(RiderAssignment).filter(RiderAssignment.order_id == order.id, RiderAssignment.status.in_(["PENDING", "ACCEPTED"])).all():
            a.status = "CANCELLED"
            a.reason = reason

        if old_rider_id:
            old_rloc = db.query(RiderLocation).filter(RiderLocation.rider_user_id == old_rider_id).first()
            if old_rloc and old_rloc.active_order_code == order.order_code:
                old_rloc.active_order_code = None
                old_rloc.availability = "AVAILABLE" if old_rloc.is_online else "OFFLINE"
            _clear_ev_route_state(
                db, old_vid, old_rider_id,
                final_lat=old_rloc.lat if old_rloc else None,
                final_lng=old_rloc.lng if old_rloc else None,
                final_label=f"{old_vcode or 'EV'} · Reassigned off {order.order_code}",
                rider_avail="Available" if (old_rloc and old_rloc.is_online) else "Temporarily Unavailable",
                rider_reason=None,
                expected_order_code=order.order_code,
            )

        order.assigned_rider_id = None
        order.assigned_vehicle_id = None
        order.sim_running = False
        order.sim_paused = False
        order.progress_percent = 0.0
        order.status = "FINDING_RIDER"
        order.status_note = f"Reassigning ({reason})…"
        db.commit()

        # Assign new rider (excluding old rider unless manager explicitly picked it)
        old_excl_note = None
        if old_rider_id and not preferred_ev_code:
            # Temporarily mark old rider skipped via preferred search fallback
            ok, msg = assign_best_rider(db, order)
        else:
            ok, msg = assign_best_rider(db, order, preferred_ev_code=preferred_ev_code)
        if old_rider_id and old_rider_id != order.assigned_rider_id:
            n_old = _create_notification(
                db, "rider", f"Order Reassigned · {order.order_code}",
                f"{order.order_code} was reassigned to another rider ({reason}).",
                old_rider_id, order.order_code, "warning",
            )
            db.commit()
            _emit_notification(n_old)
            _emit_ecosystem_sync(order_code=order.order_code, rider_id=old_rider_id, customer_id=order.customer_id)

        db.refresh(order)
        return {"order": serialize_order(db, order), "reassigned": ok, "message": msg or old_excl_note}


def group_and_allocate_customer_orders(db: Session) -> Dict[str, Any]:
    """Cluster genuinely compatible nearby pending CustomerOrders and balance across eligible riders/EVs.

    Grouping rules:
    - Pickup proximity <= 1.5 km
    - Destination proximity <= 2.2 km
    - Max 3 orders per cluster & within vehicle payload capacity
    - Full round-trip battery reserve (+20%) verified BEFORE assigning
    - Distant or incompatible orders remain UNGROUPED and are allocated separately
      using workload-balanced multi-rider scoring (never overloading one rider).
    """
    with _assign_lock:
        ensure_rider_locations(db)
        pending = (
            db.query(CustomerOrder)
            .filter(CustomerOrder.status.in_(["ORDER_PLACED", "FINDING_RIDER", "RIDER_REJECTED", "ASSIGNMENT_FAILED"]))
            .order_by(CustomerOrder.created_at.asc())
            .all()
        )
        if not pending:
            return {"groups": [], "assigned_orders": [], "unassigned_orders": [], "message": "No pending customer orders to group or allocate."}

        max_payload = max((v.max_payload_boxes for v in db.query(Vehicle).all()), default=8)
        remaining = list(pending)
        clusters: List[List[CustomerOrder]] = []

        while remaining:
            seed = remaining.pop(0)
            cluster = [seed]
            boxes = _order_box_count(seed)
            still_left: List[CustomerOrder] = []
            for cand in remaining:
                p_dist = haversine_km(seed.pickup_lat, seed.pickup_lng, cand.pickup_lat, cand.pickup_lng)
                d_dist = haversine_km(seed.delivery_lat, seed.delivery_lng, cand.delivery_lat, cand.delivery_lng)
                c_boxes = _order_box_count(cand)
                if (
                    len(cluster) < MAX_GROUP_ORDERS
                    and p_dist <= CUSTOMER_GROUP_PICKUP_RADIUS_KM
                    and d_dist <= CUSTOMER_GROUP_DEST_RADIUS_KM
                    and (boxes + c_boxes) <= max_payload
                ):
                    cluster.append(cand)
                    boxes += c_boxes
                else:
                    still_left.append(cand)
            remaining = still_left
            clusters.append(cluster)

        existing_group_nums = [
            int(str(o.group_code).split("-")[1])
            for o in db.query(CustomerOrder).filter(CustomerOrder.group_code.isnot(None)).all()
            if str(o.group_code).startswith("CGRP-") and str(o.group_code).split("-")[1].isdigit()
        ]
        next_num = (max(existing_group_nums) if existing_group_nums else 0) + 1

        groups_out: List[Dict[str, Any]] = []
        assigned_codes: List[str] = []
        unassigned_codes: List[str] = []

        for cluster in clusters:
            total_boxes = sum(_order_box_count(o) for o in cluster)
            if len(cluster) == 1:
                o = cluster[0]
                ok, msg = assign_best_rider(db, o)
                if not ok:
                    # Workload-balanced multi-load fallback if all free riders already carry 1 order
                    rejected_ids = {
                        a.rider_user_id
                        for a in db.query(RiderAssignment).filter(
                            RiderAssignment.order_id == o.id, RiderAssignment.status == "REJECTED"
                        ).all()
                    }
                    _, elig = _evaluate_rider_candidates(db, o, rejected_ids, allow_multi_load=True, extra_boxes=_order_box_count(o))
                    if elig:
                        _, _, rider, vehicle, rloc, d_pick, req_pct = elig[0]
                        wps = _build_route_waypoints(rloc.lat, rloc.lng, o.pickup_name, o.pickup_lat, o.pickup_lng, o.delivery_area, o.delivery_lat, o.delivery_lng)
                        p2d = road_distance_km(o.pickup_lat, o.pickup_lng, o.delivery_lat, o.delivery_lng)
                        o.assigned_rider_id = rider.user_id
                        o.assigned_vehicle_id = vehicle.vehicle_id
                        o.distance_km = round(d_pick + p2d, 2)
                        o.remaining_distance_km = o.distance_km
                        o.eta_minutes = _eta_minutes(o.distance_km)
                        o.route_json = json.dumps(wps)
                        o.status = "RIDER_ASSIGNED"
                        o.status_note = f"Workload-balanced assignment to {rider.name} ({vehicle_code(vehicle.vehicle_id)})."
                        db.add(RiderAssignment(
                            order_id=o.id, rider_user_id=rider.user_id, vehicle_id=vehicle.vehicle_id,
                            distance_to_pickup_km=d_pick, battery_at_assignment=round(vehicle.current_soc_percent, 1),
                            required_battery_pct=req_pct, status="PENDING",
                            reason=f"Balanced multi-order load on {vehicle_code(vehicle.vehicle_id)}",
                        ))
                        db.commit()
                        ok = True
                        msg = o.status_note
                (assigned_codes.append(o.order_code) if ok else unassigned_codes.append(o.order_code))
                groups_out.append({
                    "group_code": None, "order_ids": [o.order_code], "total_boxes": total_boxes,
                    "vehicle_code": vehicle_code(o.assigned_vehicle_id) if o.assigned_vehicle_id else None,
                    "assigned": ok, "reason": msg,
                })
                continue

            # Multi-order compatible nearby group! Sequence stops nearest-neighbor from first pickup
            lead = cluster[0]
            unvisited = list(cluster)
            ordered: List[CustomerOrder] = []
            cur_lat, cur_lng = lead.pickup_lat, lead.pickup_lng
            body_km = 0.0
            while unvisited:
                nxt = min(unvisited, key=lambda c: road_distance_km(cur_lat, cur_lng, c.delivery_lat, c.delivery_lng))
                body_km += road_distance_km(cur_lat, cur_lng, nxt.delivery_lat, nxt.delivery_lng)
                ordered.append(nxt)
                unvisited.remove(nxt)
                cur_lat, cur_lng = nxt.delivery_lat, nxt.delivery_lng
            body_km = round(body_km, 2)

            rejected_ids: Set[int] = set()
            for o in ordered:
                for a in db.query(RiderAssignment).filter(RiderAssignment.order_id == o.id, RiderAssignment.status == "REJECTED").all():
                    rejected_ids.add(a.rider_user_id)

            report, elig = _evaluate_rider_candidates(
                db, lead, rejected_ids, allow_multi_load=True, extra_boxes=total_boxes, extra_trip_km=body_km
            )
            if not elig:
                # Combined group infeasible (battery/payload/riders) -> allocate individually!
                for o in ordered:
                    ok, _ = assign_best_rider(db, o)
                    (assigned_codes.append(o.order_code) if ok else unassigned_codes.append(o.order_code))
                groups_out.append({
                    "group_code": None, "order_ids": [o.order_code for o in ordered], "total_boxes": total_boxes,
                    "vehicle_code": None, "assigned": False,
                    "reason": "Combined route infeasible — evaluated orders individually.",
                })
                continue

            _, _, rider, vehicle, rloc, d_pick, req_pct = elig[0]
            vcode = vehicle_code(vehicle.vehicle_id)
            gcode = f"CGRP-{next_num}"
            next_num += 1
            waypoints = [
                {"lat": round(rloc.lat, 6), "lng": round(rloc.lng, 6), "label": "Rider Start"},
                {"lat": round(lead.pickup_lat, 6), "lng": round(lead.pickup_lng, 6), "label": lead.pickup_name},
            ] + [
                {"lat": round(o.delivery_lat, 6), "lng": round(o.delivery_lng, 6), "label": f"Stop {idx}: {o.delivery_area}", "order_code": o.order_code}
                for idx, o in enumerate(ordered, start=1)
            ]
            total_km = round(d_pick + body_km, 2)
            for idx, o in enumerate(ordered, start=1):
                o.group_code = gcode
                o.stop_sequence = idx
                o.assigned_rider_id = rider.user_id
                o.assigned_vehicle_id = vehicle.vehicle_id
                o.distance_km = total_km
                o.remaining_distance_km = total_km
                o.eta_minutes = _eta_minutes(total_km)
                o.progress_percent = 0.0
                o.route_json = json.dumps(waypoints)
                o.status = "RIDER_ASSIGNED"
                o.status_note = f"Grouped ({gcode}, Stop {idx}/{len(ordered)}) → {rider.name} ({vcode})."
                db.add(RiderAssignment(
                    order_id=o.id, rider_user_id=rider.user_id, vehicle_id=vehicle.vehicle_id,
                    distance_to_pickup_km=d_pick, battery_at_assignment=round(vehicle.current_soc_percent, 1),
                    required_battery_pct=req_pct, status="PENDING",
                    reason=f"Nearby group {gcode} ({len(ordered)} orders, {total_km} km, {total_boxes}/{vehicle.max_payload_boxes} boxes)",
                ))
                assigned_codes.append(o.order_code)

            rloc.active_order_code = ordered[0].order_code
            _sync_ev_route_state(
                db, ordered[0], rider, vehicle, waypoints, rloc.lat, rloc.lng,
                ev_status="Assigned", reason=f"Grouped {gcode} ({len(ordered)} nearby orders, {total_km} km)",
            )
            n_r = _create_notification(
                db, "rider", f"Grouped Orders · {gcode}",
                f"{len(ordered)} nearby orders ({', '.join(o.order_code for o in ordered)}) assigned to {vcode} ({total_km} km).",
                rider.user_id, ordered[0].order_code, "info",
            )
            db.commit()
            _emit_notification(n_r)
            _emit_ecosystem_sync(order_code=ordered[0].order_code, rider_id=rider.user_id)
            groups_out.append({
                "group_code": gcode, "order_ids": [o.order_code for o in ordered], "total_boxes": total_boxes,
                "vehicle_code": vcode, "total_distance_km": total_km, "assigned": True,
                "reason": f"Grouped {len(ordered)} compatible nearby orders (pickup ≤ {CUSTOMER_GROUP_PICKUP_RADIUS_KM} km, dest ≤ {CUSTOMER_GROUP_DEST_RADIUS_KM} km) onto {vcode}.",
            })

        return {
            "groups": groups_out,
            "assigned_orders": assigned_codes,
            "unassigned_orders": unassigned_codes,
            "message": f"Processed {len(pending)} pending order(s): {len(assigned_codes)} assigned, {sum(1 for g in groups_out if g['group_code'])} nearby group(s) created.",
        }


def reset_customer_demo_data(db: Session) -> Dict[str, Any]:
    with _assign_lock:
        db.query(Notification).delete()
        db.query(RiderAssignment).delete()
        db.query(CustomerOrderItem).delete()
        db.query(CustomerOrder).delete()
        db.query(RiderLocation).delete()
        db.commit()
        ensure_demo_customers(db)
        ensure_rider_locations(db)
        engine_store.log_event("Customer delivery demo data reset (ready for 3-window presentation).", level="info", category="customer_order")
        _emit_ecosystem_sync()
        return get_manager_customer_overview(db)
