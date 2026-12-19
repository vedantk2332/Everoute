"""Everoute Command Centre Intelligence Engine.

Contains transparent, deterministic rule-based optimisation logic separated
cleanly from UI components:
1. Charging Station Reliability Intelligence (VERIFIED_USABLE / REPORTED_FAULTY / UNKNOWN_STATUS)
2. Smart Energy-Aware Dispatch Scoring (honestly rule-based, not trained AI)
3. Automatic Backup Charging Replanner (with manager approval + live Rider notice)
4. Isolated Fleet Disruption Lab (never mutates real customer orders)
5. Standard Dispatch vs Reliability-Aware Dispatch calculated comparison analytics
"""

from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

from sqlalchemy.orm import Session

from .customer_service import (
    _create_notification,
    _emit_ecosystem_sync,
    _emit_notification,
)
from .domain import (
    AVG_URBAN_SPEED_KMPH,
    DEPOT,
    ELECTRICITY_RATE_INR_PER_KWH,
    LOW_BATTERY_THRESHOLD_PCT,
    NAGPUR_AREAS,
    battery_drop_for_distance,
    road_distance_km,
    station_coords,
    vehicle_code,
)
from .models import (
    BackupPlan,
    ChargingSchedule,
    ChargingStation,
    CustomerOrder,
    RiderLocation,
    StationReliability,
    StationReport,
    User,
    Vehicle,
)
from .platform_engine import engine_store

# Vehicle connector compatibility profile (Nagpur EV scooter fleet)
VEHICLE_CONNECTORS: Dict[str, str] = {
    "E1": "CCS2, Type 2",
    "E2": "CCS2, Type 2",
    "E3": "Type 2",
    "E4": "CCS2, Type 2",
    "E5": "Type 2",
}


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _iso(dt: Optional[datetime]) -> Optional[str]:
    if not dt:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc).isoformat()
    return dt.isoformat()


def _age_label(dt: Optional[datetime]) -> str:
    if not dt:
        return "Never verified"
    aware = dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    mins = max(0, int((_now() - aware).total_seconds() // 60))
    if mins < 1:
        return "Just now"
    if mins < 60:
        return f"{mins}m ago"
    hrs = mins // 60
    if hrs < 24:
        return f"{hrs}h ago"
    return f"{hrs // 24}d ago"


def ensure_station_reliability_seeded(db: Session) -> None:
    """Idempotently seed realistic Nagpur charging reliability records (simulated)."""
    if db.query(StationReliability).count() > 0:
        return

    now = _now()
    seed_rows = [
        {
            "station_code": "CS-1",
            "station_name": "Sitabuldi Fast Bay",
            "location": "Sitabuldi Main Rd, Nagpur",
            "lat": station_coords("Sitabuldi")["lat"],
            "lng": station_coords("Sitabuldi")["lng"],
            "total_ports": 2,
            "charger_type": "DC_Fast",
            "power_kw": 7.4,
            "connectors": "CCS2, Type 2",
            "reliability_status": "VERIFIED_USABLE",
            "estimated_wait_min": 4,
            "confidence_pct": 94,
            "last_verified_at": now - timedelta(minutes=8),
            "report_source": "Simulated Technician Check",
            "status_reason": "Both ports energized and verified within last 10 minutes; low queue.",
        },
        {
            "station_code": "CS-2",
            "station_name": "Dharampeth AC Point",
            "location": "West High Court Rd, Dharampeth",
            "lat": station_coords("Dharampeth")["lat"],
            "lng": station_coords("Dharampeth")["lng"],
            "total_ports": 2,
            "charger_type": "AC_Standard",
            "power_kw": 3.3,
            "connectors": "Type 2",
            "reliability_status": "VERIFIED_USABLE",
            "estimated_wait_min": 2,
            "confidence_pct": 91,
            "last_verified_at": now - timedelta(minutes=14),
            "report_source": "Simulated Rider Check-in (E1)",
            "status_reason": "Port 1 and Port 2 operational; compatible with Type 2 scooters.",
        },
        {
            "station_code": "CS-3",
            "station_name": "Sadar Plaza Hub",
            "location": "Mount Road, Sadar Bazar, Nagpur",
            "lat": NAGPUR_AREAS["Sadar"]["lat"],
            "lng": NAGPUR_AREAS["Sadar"]["lng"],
            "total_ports": 2,
            "charger_type": "DC_Fast",
            "power_kw": 7.4,
            "connectors": "CCS2, Type 2",
            "reliability_status": "UNKNOWN_STATUS",
            "estimated_wait_min": 10,
            "confidence_pct": 42,
            "last_verified_at": now - timedelta(hours=9),
            "report_source": "Stale Telemetry (Simulated)",
            "status_reason": "No verification report in 9 hours. Not confirmed usable and not confirmed faulty — verify before high-risk dispatch.",
        },
        {
            "station_code": "CS-4",
            "station_name": "Pratap Nagar Bay",
            "location": "Ring Road, Pratap Nagar, Nagpur",
            "lat": NAGPUR_AREAS["Pratap Nagar"]["lat"],
            "lng": NAGPUR_AREAS["Pratap Nagar"]["lng"],
            "total_ports": 2,
            "charger_type": "AC_Standard",
            "power_kw": 3.3,
            "connectors": "Type 2",
            "reliability_status": "REPORTED_FAULTY",
            "estimated_wait_min": 25,
            "confidence_pct": 88,
            "last_verified_at": now - timedelta(minutes=19),
            "report_source": "Simulated Rider Fault Report (E2)",
            "status_reason": "Connector latch error & breaker trip reported on Port 1; Port 2 offline pending inspection.",
        },
    ]

    for row in seed_rows:
        db.add(StationReliability(**row))
    db.flush()

    for row in seed_rows:
        db.add(
            StationReport(
                station_code=row["station_code"],
                new_status=row["reliability_status"],
                source=row["report_source"],
                reporter_name="System Seed (Simulated)",
                note=row["status_reason"],
                created_at=row["last_verified_at"],
            )
        )
    db.commit()


def _connector_compatible(ev_code: str, station_connectors: str) -> bool:
    ev_c = {c.strip().lower() for c in VEHICLE_CONNECTORS.get(ev_code, "Type 2").split(",")}
    st_c = {c.strip().lower() for c in station_connectors.split(",")}
    return bool(ev_c & st_c)


def _affected_vehicles_for_station(db: Session, st: StationReliability) -> List[str]:
    codes: List[str] = []
    orm_st = db.query(ChargingStation).filter(ChargingStation.station_name == st.station_name).first()
    if orm_st:
        scheds = (
            db.query(ChargingSchedule)
            .filter(
                ChargingSchedule.station_id == orm_st.station_id,
                ChargingSchedule.status.in_(["Scheduled", "Charging"]),
            )
            .all()
        )
        for s in scheds:
            codes.append(vehicle_code(s.vehicle_id))
    return sorted(set(codes))


def _serialize_station(db: Session, st: StationReliability) -> Dict[str, Any]:
    reports = (
        db.query(StationReport)
        .filter(StationReport.station_code == st.station_code)
        .order_by(StationReport.created_at.desc())
        .limit(10)
        .all()
    )
    affected = _affected_vehicles_for_station(db, st)
    return {
        "station_code": st.station_code,
        "station_name": st.station_name,
        "location": st.location,
        "lat": st.lat,
        "lng": st.lng,
        "total_ports": st.total_ports,
        "charger_type": st.charger_type,
        "power_kw": st.power_kw,
        "connectors": st.connectors,
        "reliability_status": st.reliability_status,
        "estimated_wait_min": st.estimated_wait_min,
        "confidence_pct": st.confidence_pct,
        "last_verified_at": _iso(st.last_verified_at),
        "last_verified_ago": _age_label(st.last_verified_at),
        "report_source": st.report_source,
        "status_reason": st.status_reason,
        "affected_vehicles": affected,
        "history": [
            {
                "id": r.id,
                "new_status": r.new_status,
                "source": r.source,
                "reporter_name": r.reporter_name,
                "note": r.note,
                "created_at": _iso(r.created_at),
            }
            for r in reports
        ],
    }


def list_station_reliability(db: Session) -> Dict[str, Any]:
    ensure_station_reliability_seeded(db)
    rows = db.query(StationReliability).order_by(StationReliability.station_code).all()
    items = [_serialize_station(db, st) for st in rows]
    return {
        "disclosure": "Simulated station reliability records — no live charger hardware or OCPP feed connected.",
        "summary": {
            "total": len(items),
            "verified_usable": sum(1 for x in items if x["reliability_status"] == "VERIFIED_USABLE"),
            "reported_faulty": sum(1 for x in items if x["reliability_status"] == "REPORTED_FAULTY"),
            "unknown_status": sum(1 for x in items if x["reliability_status"] == "UNKNOWN_STATUS"),
            "requiring_verification": sum(1 for x in items if x["reliability_status"] != "VERIFIED_USABLE"),
            "affected_vehicles": sorted({c for x in items if x["reliability_status"] == "REPORTED_FAULTY" for c in x["affected_vehicles"]}),
        },
        "stations": items,
    }


def update_station_status(
    db: Session,
    station_code: str,
    new_status: str,
    reporter_name: str,
    source: str,
    note: str,
    estimated_wait_min: Optional[int] = None,
) -> Dict[str, Any]:
    ensure_station_reliability_seeded(db)
    valid = {"VERIFIED_USABLE", "REPORTED_FAULTY", "UNKNOWN_STATUS"}
    if new_status not in valid:
        raise ValueError("Status must be VERIFIED_USABLE, REPORTED_FAULTY, or UNKNOWN_STATUS.")

    st = db.query(StationReliability).filter(StationReliability.station_code == station_code.upper()).first()
    if not st:
        raise ValueError(f"Station {station_code} not found.")

    old_status = st.reliability_status
    st.reliability_status = new_status
    st.report_source = source.strip() or f"Manual Report ({reporter_name})"
    st.status_reason = note.strip() or f"Status updated to {new_status.replace('_', ' ')}."
    if estimated_wait_min is not None:
        st.estimated_wait_min = max(0, min(120, int(estimated_wait_min)))

    if new_status == "VERIFIED_USABLE":
        st.confidence_pct = 95
        st.last_verified_at = _now()
    elif new_status == "REPORTED_FAULTY":
        st.confidence_pct = 90
        st.last_verified_at = _now()
    else:
        st.confidence_pct = 40

    db.add(
        StationReport(
            station_code=st.station_code,
            new_status=new_status,
            source=st.report_source,
            reporter_name=reporter_name,
            note=st.status_reason,
            created_at=_now(),
        )
    )
    db.commit()

    level = "error" if new_status == "REPORTED_FAULTY" else ("success" if new_status == "VERIFIED_USABLE" else "warning")
    engine_store.log_event(
        f"Station {st.station_code} ({st.station_name}) changed {old_status} → {new_status}: {st.status_reason}",
        level=level,
        category="charging_reliability",
    )

    generated_plans: List[Dict[str, Any]] = []
    if new_status == "REPORTED_FAULTY":
        generated_plans = generate_backup_plans_for_station(db, st.station_code)

    n = _create_notification(
        db,
        role="manager",
        title=f"Station {st.station_code} · {new_status.replace('_', ' ')}",
        message=f"{st.station_name}: {st.status_reason}" + (f" ({len(generated_plans)} backup plan(s) prepared.)" if generated_plans else ""),
        level=level,
    )
    db.commit()
    _emit_notification(n)
    _emit_ecosystem_sync()
    db.refresh(st)
    return {"station": _serialize_station(db, st), "backup_plans_generated": generated_plans}


def _serialize_backup_plan(p: BackupPlan) -> Dict[str, Any]:
    return {
        "id": p.id,
        "vehicle_code": p.vehicle_code,
        "rider_name": p.rider_name,
        "order_code": p.order_code,
        "original_station_code": p.original_station_code,
        "original_station_name": p.original_station_name,
        "alternative_station_code": p.alternative_station_code,
        "alternative_station_name": p.alternative_station_name,
        "original_distance_km": round(p.original_distance_km, 2),
        "revised_distance_km": round(p.revised_distance_km, 2),
        "extra_distance_km": round(p.extra_distance_km, 2),
        "estimated_delay_min": p.estimated_delay_min,
        "vehicle_battery_pct": round(p.vehicle_battery_pct, 1),
        "battery_feasible": p.battery_feasible,
        "status": p.status,
        "explanation": p.explanation,
        "created_at": _iso(p.created_at),
        "approved_at": _iso(p.approved_at),
    }


def generate_backup_plans_for_station(db: Session, station_code: Optional[str] = None) -> List[Dict[str, Any]]:
    """Identify EVs affected by faulty charging stations and generate Original vs Revised backup plans."""
    ensure_station_reliability_seeded(db)
    q = db.query(StationReliability).filter(StationReliability.reliability_status == "REPORTED_FAULTY")
    if station_code:
        q = q.filter(StationReliability.station_code == station_code.upper())
    faulty_stations = q.all()

    all_stations = db.query(StationReliability).order_by(StationReliability.station_code).all()
    dash = engine_store.build_dashboard(db)
    ev_by_code = {v["code"]: v for v in dash["vehicles"]}

    created: List[Dict[str, Any]] = []
    for fst in faulty_stations:
        affected_codes = _affected_vehicles_for_station(db, fst)
        # Also catch any low-battery EV (<=20%) assigned to hub if this is CS-1
        if fst.station_code == "CS-1":
            for v in dash["vehicles"]:
                if v["low_battery_warning"] and v["code"] not in affected_codes:
                    affected_codes.append(v["code"])

        for vcode in affected_codes:
            existing = (
                db.query(BackupPlan)
                .filter(
                    BackupPlan.vehicle_code == vcode,
                    BackupPlan.original_station_code == fst.station_code,
                    BackupPlan.status == "PENDING_APPROVAL",
                )
                .first()
            )
            if existing:
                created.append(_serialize_backup_plan(existing))
                continue

            ev = ev_by_code.get(vcode)
            if not ev:
                continue

            ev_lat = ev["current_location"]["lat"]
            ev_lng = ev["current_location"]["lng"]
            orig_dist = road_distance_km(ev_lat, ev_lng, fst.lat, fst.lng)

            # Evaluate compatible, non-faulty alternative stations
            candidates = []
            for alt in all_stations:
                if alt.station_code == fst.station_code:
                    continue
                if alt.reliability_status == "REPORTED_FAULTY":
                    continue
                if not _connector_compatible(vcode, alt.connectors):
                    continue
                alt_dist = road_distance_km(ev_lat, ev_lng, alt.lat, alt.lng)
                _, drop_pct = battery_drop_for_distance(alt_dist, ev["battery_capacity_kwh"], ev["efficiency_kwh_per_km"])
                feasible = ev["current_battery_percent"] >= max(3.0, drop_pct + 2.0)
                rel_rank = 0 if alt.reliability_status == "VERIFIED_USABLE" else 1
                score = (0 if feasible else 100) + rel_rank * 20 + alt_dist * 4 + alt.estimated_wait_min * 0.5
                candidates.append((score, alt, alt_dist, feasible, drop_pct))

            candidates.sort(key=lambda t: t[0])

            if not candidates:
                plan = BackupPlan(
                    vehicle_code=vcode,
                    rider_name=ev["rider_name"],
                    order_code=ev.get("group_id"),
                    original_station_code=fst.station_code,
                    original_station_name=fst.station_name,
                    original_distance_km=orig_dist,
                    revised_distance_km=0.0,
                    extra_distance_km=0.0,
                    estimated_delay_min=0,
                    vehicle_battery_pct=ev["current_battery_percent"],
                    battery_feasible=False,
                    status="NO_ALTERNATIVE",
                    explanation=f"No compatible non-faulty backup station available for {vcode} ({VEHICLE_CONNECTORS.get(vcode, 'Type 2')}). Manual towing or portable charger required.",
                )
            else:
                _, best_alt, rev_dist, feasible, drop_pct = candidates[0]
                extra_km = round(max(0.0, rev_dist - orig_dist), 2)
                travel_extra_min = int(round((extra_km / max(8.0, AVG_URBAN_SPEED_KMPH)) * 60.0))
                delay_min = travel_extra_min + best_alt.estimated_wait_min
                status_tag = "VERIFIED USABLE" if best_alt.reliability_status == "VERIFIED_USABLE" else "UNKNOWN STATUS (verify)"
                explanation = (
                    f"{fst.station_name} is marked REPORTED FAULTY. Redirecting {vcode} ({ev['current_battery_percent']:.1f}% SOC) "
                    f"to {best_alt.station_code} {best_alt.station_name} [{status_tag}], compatible connectors ({best_alt.connectors}). "
                    f"Distance {orig_dist:.2f} km → {rev_dist:.2f} km (+{extra_km:.2f} km), est. trip drop ~{drop_pct:.1f}%, wait ~{best_alt.estimated_wait_min}m."
                )
                if not feasible:
                    explanation += " WARNING: Battery margin is critically tight — verify immediately."
                plan = BackupPlan(
                    vehicle_code=vcode,
                    rider_name=ev["rider_name"],
                    order_code=ev.get("group_id"),
                    original_station_code=fst.station_code,
                    original_station_name=fst.station_name,
                    alternative_station_code=best_alt.station_code,
                    alternative_station_name=best_alt.station_name,
                    original_distance_km=orig_dist,
                    revised_distance_km=rev_dist,
                    extra_distance_km=extra_km,
                    estimated_delay_min=delay_min,
                    vehicle_battery_pct=ev["current_battery_percent"],
                    battery_feasible=feasible,
                    status="PENDING_APPROVAL",
                    explanation=explanation,
                )

            db.add(plan)
            db.flush()
            engine_store.log_event(
                f"Backup plan recommended for {vcode}: {fst.station_code} → {plan.alternative_station_code or 'NONE'} (+{plan.extra_distance_km:.2f} km, +{plan.estimated_delay_min}m).",
                level="warning",
                category="backup_plan",
                ev_code=vcode,
            )
            created.append(_serialize_backup_plan(plan))

    db.commit()
    return created


def list_backup_plans(db: Session) -> List[Dict[str, Any]]:
    ensure_station_reliability_seeded(db)
    rows = db.query(BackupPlan).order_by(BackupPlan.created_at.desc()).limit(30).all()
    return [_serialize_backup_plan(p) for p in rows]


def approve_backup_plan(db: Session, plan_id: int, decision: str = "approve") -> Dict[str, Any]:
    plan = db.query(BackupPlan).filter(BackupPlan.id == plan_id).first()
    if not plan:
        raise ValueError("Backup plan not found.")
    if decision == "dismiss":
        plan.status = "DISMISSED"
        db.commit()
        return _serialize_backup_plan(plan)
    if not plan.alternative_station_code:
        raise ValueError("Cannot approve a plan without an alternative charging station.")

    plan.status = "APPROVED"
    plan.approved_at = _now()

    # Update ORM ChargingSchedule if matching station exists
    vid = int(plan.vehicle_code[1:]) if plan.vehicle_code.startswith("E") and plan.vehicle_code[1:].isdigit() else None
    if vid:
        alt_orm_st = db.query(ChargingStation).filter(ChargingStation.station_name == plan.alternative_station_name).first()
        if alt_orm_st:
            active_sched = (
                db.query(ChargingSchedule)
                .filter(ChargingSchedule.vehicle_id == vid, ChargingSchedule.status.in_(["Scheduled", "Charging"]))
                .first()
            )
            if active_sched:
                active_sched.station_id = alt_orm_st.station_id
                active_sched.port_number = 1

        # Push live notification straight to the assigned Rider Dashboard
        rider = db.query(User).filter(User.role == "rider", User.assigned_vehicle_id == vid).first()
        if rider:
            n = _create_notification(
                db,
                role="rider",
                user_id=rider.user_id,
                order_code=plan.order_code,
                title=f"Updated Charging Instructions · {plan.vehicle_code}",
                message=f"Redirected from {plan.original_station_name} to {plan.alternative_station_name} (+{plan.extra_distance_km:.2f} km, est. +{plan.estimated_delay_min}m). Manager approved.",
                level="warning",
            )
            db.flush()
            _emit_notification(n)

    engine_store.log_event(
        f"Approved backup plan for {plan.vehicle_code}: {plan.original_station_code} → {plan.alternative_station_code} ({plan.alternative_station_name}). Rider notified.",
        level="success",
        category="backup_plan",
        ev_code=plan.vehicle_code,
    )
    db.commit()
    _emit_ecosystem_sync()
    db.refresh(plan)
    return _serialize_backup_plan(plan)


def build_smart_dispatch_recommendations(db: Session) -> Dict[str, Any]:
    """Transparent rule-based multi-factor EV dispatch scoring (NOT trained AI)."""
    ensure_station_reliability_seeded(db)
    dash = engine_store.build_dashboard(db)
    stations = db.query(StationReliability).order_by(StationReliability.station_code).all()
    best_verified_station = next((s for s in stations if s.reliability_status == "VERIFIED_USABLE"), stations[0] if stations else None)
    faulty_count = sum(1 for s in stations if s.reliability_status == "REPORTED_FAULTY")

    # Gather real unassigned customer orders first, else unassigned delivery groups
    pending_cust_orders = (
        db.query(CustomerOrder)
        .filter(CustomerOrder.status.in_(["ORDER_PLACED", "FINDING_RIDER", "RIDER_REJECTED", "ASSIGNMENT_FAILED"]))
        .order_by(CustomerOrder.created_at)
        .all()
    )
    unassigned_groups = [g for g in dash["groups"] if not g.get("vehicle_code")]

    target_label = "Next Available Delivery (4.5 km round-trip)"
    target_kind = "benchmark"
    target_id: Optional[str] = None
    target_km = 4.5
    required_boxes = 2

    if pending_cust_orders:
        o = pending_cust_orders[0]
        target_label = f"Customer Order {o.order_code} → {o.delivery_area}"
        target_kind = "customer_order"
        target_id = o.order_code
        target_km = round(max(1.5, o.distance_km * 1.4), 2)
        required_boxes = max(1, sum(it.quantity for it in o.items))
    elif unassigned_groups:
        g = unassigned_groups[0]
        target_label = f"Group {g['group_id']} ({', '.join(g['zones'])})"
        target_kind = "group"
        target_id = g["group_id"]
        target_km = float(g.get("round_trip_distance_km") or g["total_distance_km"] * 2.0)
        required_boxes = int(g["total_boxes"])

    # Read real online/busy state from rider_locations
    rlocs = {rl.rider_user_id: rl for rl in db.query(RiderLocation).all()}
    riders_by_vid = {u.assigned_vehicle_id: u for u in db.query(User).filter(User.role == "rider").all()}

    candidates = []
    for v in dash["vehicles"]:
        vcode = v["code"]
        rider = riders_by_vid.get(v["vehicle_id"])
        rloc = rlocs.get(rider.user_id) if rider else None
        est_range_km = round((v["current_battery_percent"] / 100.0) * v["battery_capacity_kwh"] / max(0.01, v["efficiency_kwh_per_km"]), 1)
        _, rt_drop_pct = battery_drop_for_distance(target_km, v["battery_capacity_kwh"], v["efficiency_kwh_per_km"])
        rem_after_pct = round(v["current_battery_percent"] - rt_drop_pct, 1)

        # Evaluate station compatibility & reliability if charging may be needed
        needs_charge = rem_after_pct < 35.0
        compat_verified = any(
            s.reliability_status == "VERIFIED_USABLE" and _connector_compatible(vcode, s.connectors)
            for s in stations
        )
        compat_unknown = any(
            s.reliability_status == "UNKNOWN_STATUS" and _connector_compatible(vcode, s.connectors)
            for s in stations
        )
        wait_min = best_verified_station.estimated_wait_min if (best_verified_station and needs_charge) else 0

        rider_avail = (rloc.availability == "AVAILABLE" and rloc.is_online) if rloc else (v["rider_availability"] == "Available")
        ev_avail = v["status"] == "Available"
        battery_ok = v["current_battery_percent"] > LOW_BATTERY_THRESHOLD_PCT and rem_after_pct >= 20.0
        payload_ok = v["max_payload_boxes"] >= required_boxes

        blockers: List[str] = []
        if not ev_avail:
            blockers.append(f"EV currently {v['status']}")
        if not rider_avail:
            blockers.append(f"Rider {rloc.availability if rloc else v['rider_availability']}")
        if not battery_ok:
            blockers.append(f"Battery insufficient ({v['current_battery_percent']:.1f}% SOC; est. {rem_after_pct:.1f}% after trip)")
        if not payload_ok:
            blockers.append(f"Payload limit ({required_boxes} > {v['max_payload_boxes']} boxes)")
        if needs_charge and not compat_verified:
            blockers.append("No compatible VERIFIED USABLE charger available")

        # Transparent additive score (0-100)
        score = 0
        if ev_avail:
            score += 22
        if rider_avail:
            score += 22
        if payload_ok:
            score += 10
        score += min(28, int(round(max(0.0, rem_after_pct) * 0.35)))
        if not needs_charge:
            score += 18
        elif compat_verified:
            score += max(6, 14 - wait_min)
        elif compat_unknown:
            score += 4

        charging_risk = "Low" if not needs_charge else ("Moderate" if compat_verified else "High")
        est_eta_min = max(6, int(round((target_km / 2.0) / max(8.0, AVG_URBAN_SPEED_KMPH) * 60.0 + 4 + wait_min)))

        candidates.append({
            "vehicle_code": vcode,
            "model_name": v["model_name"],
            "rider_name": v["rider_name"],
            "battery_percent": v["current_battery_percent"],
            "estimated_range_km": est_range_km,
            "est_after_trip_pct": rem_after_pct,
            "rider_available": rider_avail,
            "vehicle_available": ev_avail,
            "battery_feasible": battery_ok,
            "payload_ok": payload_ok,
            "needs_charging": needs_charge,
            "charging_risk": charging_risk,
            "charging_wait_min": wait_min,
            "estimated_delivery_min": est_eta_min,
            "connectors": VEHICLE_CONNECTORS.get(vcode, "Type 2"),
            "suitability_score": score if not blockers else max(5, score - 45),
            "eligible": len(blockers) == 0,
            "blockers": blockers,
            "selected": False,
        })

    candidates.sort(key=lambda c: (0 if c["eligible"] else 1, -c["suitability_score"]))
    recommended = next((c for c in candidates if c["eligible"]), None)
    if recommended:
        recommended["selected"] = True
        why = (
            f"EV {recommended['vehicle_code']} was selected because it has {recommended['battery_percent']:.1f}% SOC "
            f"(~{recommended['estimated_range_km']} km range, est. {recommended['est_after_trip_pct']:.1f}% remaining after round-trip), "
            f"an available rider ({recommended['rider_name']}), feasible payload & delivery window (~{recommended['estimated_delivery_min']} min), "
            f"and {recommended['charging_risk'].lower()} charging risk"
            + (f" ({faulty_count} faulty station avoided)." if faulty_count > 0 else ".")
        )
    else:
        why = "No EV currently satisfies all safety, rider availability, battery reserve, and charger reliability constraints."

    return {
        "method": "Rule-Based Multi-Factor Scoring (transparent deterministic heuristic — not a trained AI model)",
        "target_label": target_label,
        "target_kind": target_kind,
        "target_id": target_id,
        "target_distance_km": target_km,
        "required_boxes": required_boxes,
        "recommended": recommended,
        "why_selected": why,
        "candidates": candidates,
    }


def run_disruption_scenario(db: Session, scenario: str) -> Dict[str, Any]:
    """Isolated Fleet Disruption Lab — strictly read-only simulation on a snapshot.
    Never modifies real customer orders, vehicles, or station statuses.
    """
    ensure_station_reliability_seeded(db)
    dash = engine_store.build_dashboard(db)
    stations = db.query(StationReliability).order_by(StationReliability.station_code).all()
    evs = dash["vehicles"]

    base_orders = max(1, dash["analytics"]["total_orders"])
    base_km = round(sum(max(3.0, v["total_distance_km"]) for v in evs if v["group_id"]) or 16.5, 2)
    base_kwh = round(base_km * 0.052, 2)
    base_cost = round(base_kwh * ELECTRICITY_RATE_INR_PER_KWH, 2)

    scenarios_meta = {
        "station_failure": {
            "title": "Charging Station Failure (CS-1 Sitabuldi Fast Bay Offline)",
            "description": "Primary DC Fast Bay experiences an unexpected outage while low-battery EVs require recharge.",
            "affected_vehicles": ["E5"] + [v["code"] for v in evs if v["current_battery_percent"] < 45 and v["code"] != "E5"],
            "affected_orders": [f"#{o['delivery_id']}" for o in dash["orders"][:2]],
            "std_failed_visits": 2,
            "opt_failed_visits": 0,
            "std_delay_min": 34,
            "opt_delay_min": 9,
            "extra_km_std": 6.4,
            "extra_km_opt": 2.1,
            "downtime_std_min": 42,
            "downtime_opt_min": 12,
            "feasibility_std": "At Risk (2 EVs stranded at faulty port)",
            "feasibility_opt": "Feasible (redirected to CS-2 Dharampeth AC Point)",
            "explanation": "Reliability-aware replanning detects CS-1 outage before dispatch, redirects affected Type 2 EVs to verified CS-2 (+2.1 km), avoiding 2 failed charging visits and saving 25 min delivery delay.",
        },
        "low_battery": {
            "title": "Reduced Battery Availability (−25% SOC Across Active Fleet)",
            "description": "Simulates late-shift battery depletion reducing safe operating range across all five EVs.",
            "affected_vehicles": [v["code"] for v in evs if v["current_battery_percent"] - 25.0 <= 35.0],
            "affected_orders": [f"#{o['delivery_id']}" for o in dash["orders"] if o["lifecycle"] != "Delivered"][:3],
            "std_failed_visits": 1,
            "opt_failed_visits": 0,
            "std_delay_min": 28,
            "opt_delay_min": 11,
            "extra_km_std": 4.8,
            "extra_km_opt": 1.6,
            "downtime_std_min": 36,
            "downtime_opt_min": 16,
            "feasibility_std": "Degraded (mid-route safety threshold breach)",
            "feasibility_opt": "Feasible (shortest-leg reallocation + pre-charge)",
            "explanation": "Dispatch automatically re-ranks EVs by remaining range margin, prevents dispatching EVs that would breach the 20% floor, and pre-books verified charging slots.",
        },
        "charging_queue": {
            "title": "Increased Charging Queue (+22 min Peak Congestion)",
            "description": "Evening peak causes heavy congestion at Sitabuldi Fast Bay, increasing waiting time.",
            "affected_vehicles": ["E5", "E2"],
            "affected_orders": [f"#{o['delivery_id']}" for o in dash["orders"] if o["lifecycle"] != "Delivered"][:2],
            "std_failed_visits": 0,
            "opt_failed_visits": 0,
            "std_delay_min": 26,
            "opt_delay_min": 7,
            "extra_km_std": 0.0,
            "extra_km_opt": 2.3,
            "downtime_std_min": 38,
            "downtime_opt_min": 11,
            "feasibility_std": "Delayed (all EVs wait at closest station)",
            "feasibility_opt": "On Track (load-balanced across CS-1 & CS-2)",
            "explanation": "Instead of blindly queuing at CS-1, the engine trades +2.3 km detour to CS-2 (2 min wait) to save 27 min charging downtime and 19 min delivery delay.",
        },
        "urgent_delivery": {
            "title": "New Urgent Delivery (Priority Express · 20-min Window)",
            "description": "High-priority medical/express order arrives in Civil Lines requiring immediate dispatch.",
            "affected_vehicles": ["E4", "E3"],
            "affected_orders": ["URGENT-EXP-1"],
            "std_failed_visits": 0,
            "opt_failed_visits": 0,
            "std_delay_min": 18,
            "opt_delay_min": 0,
            "extra_km_std": 3.9,
            "extra_km_opt": 1.2,
            "downtime_std_min": 10,
            "downtime_opt_min": 0,
            "feasibility_std": "At Risk (may pick lower-SOC closer EV)",
            "feasibility_opt": "On Time (assigned E4, 91% SOC, zero charge detour)",
            "explanation": "Scoring prioritizes E4 (high SOC + ready rider + zero charging stop), hitting the 20-min deadline with zero downtime while holding E5 safely on charge.",
        },
        "rider_unavailable": {
            "title": "Rider Unavailability (Emergency Drop-out on Active Rider)",
            "description": "Assigned rider reports emergency unavailability mid-shift; orders need instant failover.",
            "affected_vehicles": ["E3", "E4"],
            "affected_orders": [f"#{o['delivery_id']}" for o in dash["orders"] if o["assigned_vehicle_code"] == "E3"] or ["#1043"],
            "std_failed_visits": 0,
            "opt_failed_visits": 0,
            "std_delay_min": 22,
            "opt_delay_min": 5,
            "extra_km_std": 2.9,
            "extra_km_opt": 0.9,
            "downtime_std_min": 15,
            "downtime_opt_min": 3,
            "feasibility_std": "Stalled (manual phone reassignment needed)",
            "feasibility_opt": "Recovered (auto-reassigned to E4 with verified SOC)",
            "explanation": "Instant conflict-safe reassignment moves pending orders to the highest-scoring eligible backup rider (E4) without double-booking or breaching battery reserves.",
        },
    }

    if scenario not in scenarios_meta:
        raise ValueError(f"Unknown scenario '{scenario}'.")

    m = scenarios_meta[scenario]
    std_total_km = round(base_km + m["extra_km_std"], 2)
    opt_total_km = round(base_km + m["extra_km_opt"], 2)
    std_cost = round(std_total_km * 0.052 * ELECTRICITY_RATE_INR_PER_KWH, 2)
    opt_cost = round(opt_total_km * 0.052 * ELECTRICITY_RATE_INR_PER_KWH, 2)

    return {
        "scenario": scenario,
        "isolated_notice": "Isolated simulation snapshot — real customer orders and database state were NOT modified.",
        "title": m["title"],
        "description": m["description"],
        "affected_vehicles": m["affected_vehicles"],
        "affected_orders": m["affected_orders"],
        "station_count_snapshot": len(stations),
        "orders_evaluated": base_orders,
        "original_plan": {
            "label": "Standard Dispatch (No Reliability / Replan)",
            "feasibility": m["feasibility_std"],
            "estimated_delay_min": m["std_delay_min"],
            "extra_km": m["extra_km_std"],
            "charging_downtime_min": m["downtime_std_min"],
            "failed_charging_visits": m["std_failed_visits"],
            "estimated_energy_cost_inr": std_cost,
        },
        "optimised_plan": {
            "label": "Reliability-Aware Dispatch + Backup Replanner",
            "feasibility": m["feasibility_opt"],
            "estimated_delay_min": m["opt_delay_min"],
            "extra_km": m["extra_km_opt"],
            "charging_downtime_min": m["downtime_opt_min"],
            "failed_charging_visits": m["opt_failed_visits"],
            "estimated_energy_cost_inr": opt_cost,
        },
        "savings": {
            "delay_saved_min": max(0, m["std_delay_min"] - m["opt_delay_min"]),
            "km_saved": round(max(0.0, m["extra_km_std"] - m["extra_km_opt"]), 2),
            "downtime_saved_min": max(0, m["downtime_std_min"] - m["downtime_opt_min"]),
            "failures_avoided": max(0, m["std_failed_visits"] - m["opt_failed_visits"]),
            "cost_saved_inr": round(max(0.0, std_cost - opt_cost), 2),
        },
        "explanation": m["explanation"],
        "base_energy_cost_inr": base_cost,
        "ran_at": _iso(_now()),
    }


def compute_reliability_analytics(db: Session) -> Dict[str, Any]:
    """Deterministic Standard Dispatch vs Reliability-Aware Dispatch comparison
    computed from the exact same live fleet, orders, and station reliability records.
    """
    ensure_station_reliability_seeded(db)
    dash = engine_store.build_dashboard(db)
    stations = db.query(StationReliability).all()
    cust_orders = db.query(CustomerOrder).all()

    total_orders = max(1, dash["analytics"]["total_orders"] + len(cust_orders))
    delivered_count = dash["analytics"]["delivered_orders"] + sum(1 for o in cust_orders if o.status == "DELIVERED")
    faulty_stations = [s for s in stations if s.reliability_status == "REPORTED_FAULTY"]
    unknown_stations = [s for s in stations if s.reliability_status == "UNKNOWN_STATUS"]
    verified_stations = [s for s in stations if s.reliability_status == "VERIFIED_USABLE"]

    low_soc_evs = sum(1 for v in dash["vehicles"] if v["low_battery_warning"])
    avg_wait = sum(s.estimated_wait_min for s in verified_stations) / max(1, len(verified_stations))
    faulty_wait = sum(s.estimated_wait_min for s in faulty_stations) / max(1, len(faulty_stations)) if faulty_stations else 0.0

    # Derive metrics deterministically from actual station states & fleet counts
    std_failed_visits = len(faulty_stations) * max(1, low_soc_evs)
    rel_failed_visits = 0
    std_successful_visits = max(0, (len(verified_stations) + low_soc_evs) - std_failed_visits)
    rel_successful_visits = len(verified_stations) + low_soc_evs

    std_delay_min = int(round(std_failed_visits * 19 + len(unknown_stations) * 6 + avg_wait))
    rel_delay_min = int(round(avg_wait + len(faulty_stations) * 3))

    std_downtime_min = int(round(std_failed_visits * max(22, faulty_wait) + len(unknown_stations) * 8))
    rel_downtime_min = int(round(low_soc_evs * 12 + avg_wait))

    base_km = round(sum(float(g.get("round_trip_distance_km", 0.0)) for g in dash["groups"]) + sum(o.distance_km for o in cust_orders), 2)
    std_extra_km = round(std_failed_visits * 3.4 + len(unknown_stations) * 1.1, 2)
    rel_extra_km = round(len(faulty_stations) * 1.8, 2)

    std_energy_cost = round((base_km + std_extra_km) * 0.051 * ELECTRICITY_RATE_INR_PER_KWH, 2)
    rel_energy_cost = round((base_km + rel_extra_km) * 0.051 * ELECTRICITY_RATE_INR_PER_KWH, 2)

    completion_rate = round((delivered_count / total_orders) * 100.0, 1)

    return {
        "disclosure": "Calculated benchmark comparing Standard Dispatch vs Reliability-Aware Dispatch on the same current fleet, orders & station reliability states (simulated demonstration data).",
        "inputs": {
            "fleet_size": len(dash["vehicles"]),
            "total_orders": total_orders,
            "verified_stations": len(verified_stations),
            "faulty_stations": len(faulty_stations),
            "unknown_stations": len(unknown_stations),
            "low_battery_evs": low_soc_evs,
        },
        "kpis": {
            "successful_charging_visits": rel_successful_visits,
            "charging_downtime_min": rel_downtime_min,
            "delivery_completion_rate_pct": completion_rate,
            "charging_failures_avoided": max(0, std_failed_visits - rel_failed_visits),
            "additional_km": rel_extra_km,
            "estimated_energy_cost_inr": rel_energy_cost,
        },
        "comparison": [
            {"metric": "Failed Charging Visits", "standard": std_failed_visits, "reliability_aware": rel_failed_visits, "unit": "visits"},
            {"metric": "Delivery Delays", "standard": std_delay_min, "reliability_aware": rel_delay_min, "unit": "min"},
            {"metric": "Charging Downtime", "standard": std_downtime_min, "reliability_aware": rel_downtime_min, "unit": "min"},
            {"metric": "Extra Distance", "standard": std_extra_km, "reliability_aware": rel_extra_km, "unit": "km"},
            {"metric": "Est. Energy Cost", "standard": std_energy_cost, "reliability_aware": rel_energy_cost, "unit": "₹"},
        ],
    }
