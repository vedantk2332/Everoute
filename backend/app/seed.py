"""Idempotent seed for Everoute — Nagpur EV Fleet (5 EVs, 5 Riders, 1 Manager, 2 Demo Customers, 2 Chargers, 6 Orders)."""

from sqlalchemy.orm import Session

from .domain import DEPOT, NAGPUR_AREAS
from .models import (
    ChargingSchedule,
    ChargingStation,
    CustomerOrder,
    Delivery,
    Notification,
    RiderAssignment,
    RiderLocation,
    Route,
    User,
    Vehicle,
)
from .security import hash_password

DEMO_PASSWORD = "demo123"


def ensure_demo_customers(db: Session) -> None:
    """Idempotently ensure demo customer accounts exist (safe on existing DBs)."""
    pw = hash_password(DEMO_PASSWORD)
    demo_customers = [
        {"name": "Riya Patel", "email": "riya.customer@everoute.io", "phone": "+91 98230 11223"},
        {"name": "Arav Deshpande", "email": "arav.customer@everoute.io", "phone": "+91 98230 44556"},
    ]
    changed = False
    for c in demo_customers:
        existing = db.query(User).filter(User.email == c["email"]).first()
        if not existing:
            db.add(
                User(
                    name=c["name"],
                    email=c["email"],
                    phone=c["phone"],
                    password_hash=pw,
                    role="customer",
                    assigned_vehicle_id=None,
                )
            )
            changed = True
    if changed:
        db.commit()


def ensure_rider_locations(db: Session) -> None:
    """Seed realistic Nagpur starting positions for riders (safe on existing DBs)."""
    # Slight realistic Nagpur spread around Sitabuldi so distance-to-pickup differs genuinely per rider
    rider_start_positions = {
        1: (NAGPUR_AREAS["Dharampeth"]["lat"], NAGPUR_AREAS["Dharampeth"]["lng"]),
        2: (NAGPUR_AREAS["Sadar"]["lat"], NAGPUR_AREAS["Sadar"]["lng"]),
        3: (NAGPUR_AREAS["Gokulpeth"]["lat"], NAGPUR_AREAS["Gokulpeth"]["lng"]),
        4: (DEPOT["lat"] + 0.0025, DEPOT["lng"] + 0.0022),  # Near Sitabuldi Hub (~0.35 km)
        5: (DEPOT["lat"] - 0.0012, DEPOT["lng"] - 0.0010),  # Very close to hub (~0.17 km), but 18% SOC!
    }
    riders = db.query(User).filter(User.role == "rider").all()
    changed = False
    for r in riders:
        loc = db.query(RiderLocation).filter(RiderLocation.rider_user_id == r.user_id).first()
        if not loc:
            lat, lng = rider_start_positions.get(r.assigned_vehicle_id or 0, (DEPOT["lat"], DEPOT["lng"]))
            db.add(
                RiderLocation(
                    rider_user_id=r.user_id,
                    vehicle_id=r.assigned_vehicle_id,
                    lat=lat,
                    lng=lng,
                    is_online=True,
                    availability="AVAILABLE",
                    active_order_code=None,
                )
            )
            changed = True
    if changed:
        db.commit()


def seed_database(db: Session, force_reset: bool = False) -> None:
    if force_reset:
        db.query(Notification).delete()
        db.query(RiderAssignment).delete()
        db.query(CustomerOrder).delete()
        db.query(RiderLocation).delete()
        db.query(ChargingSchedule).delete()
        db.query(Route).delete()
        db.query(Delivery).delete()
        db.query(User).delete()
        db.query(ChargingStation).delete()
        db.query(Vehicle).delete()
        db.commit()

    if db.query(Vehicle).count() > 0:
        ensure_demo_customers(db)
        ensure_rider_locations(db)
        return

    # Exactly 5 EVs: E1–E4 ALL start Available across Nagpur so proximity selects the nearest eligible EV!
    # E5 starts at 18% SOC for low-battery hold & charging safety demonstrations.
    evs = [
        Vehicle(vehicle_id=1, model_name="Ather 450X", max_payload_boxes=10, battery_capacity_kwh=3.7, current_soc_percent=84.0, efficiency_kwh_per_km=0.048, health_status="Optimal", status="Available"),
        Vehicle(vehicle_id=2, model_name="Ola S1 Pro", max_payload_boxes=12, battery_capacity_kwh=4.0, current_soc_percent=72.0, efficiency_kwh_per_km=0.052, health_status="Optimal", status="Available"),
        Vehicle(vehicle_id=3, model_name="River Indie", max_payload_boxes=16, battery_capacity_kwh=4.0, current_soc_percent=80.0, efficiency_kwh_per_km=0.058, health_status="Good", status="Available"),
        Vehicle(vehicle_id=4, model_name="TVS iQube ST", max_payload_boxes=8, battery_capacity_kwh=3.4, current_soc_percent=91.0, efficiency_kwh_per_km=0.046, health_status="Optimal", status="Available"),
        Vehicle(vehicle_id=5, model_name="Bounce Infinity", max_payload_boxes=6, battery_capacity_kwh=2.9, current_soc_percent=18.0, efficiency_kwh_per_km=0.050, health_status="Degraded", status="Available"),
    ]
    db.add_all(evs)
    db.flush()

    # 2 Nagpur Charging Stations (2 ports each = 4 ports)
    db.add_all([
        ChargingStation(station_id=1, station_name="Sitabuldi Fast Bay", location="Sitabuldi Main Rd, Nagpur", total_ports=2, charger_type="DC_Fast", power_kw=7.4),
        ChargingStation(station_id=2, station_name="Dharampeth AC Point", location="West High Court Rd, Nagpur", total_ports=2, charger_type="AC_Standard", power_kw=3.3),
    ])
    db.flush()

    # 1 Manager + 5 Riders (one for every EV so accept/decline/reassignment works across entire fleet!)
    pw = hash_password(DEMO_PASSWORD)
    db.add_all([
        User(name="Priya Nair", email="manager@everoute.io", password_hash=pw, role="manager", assigned_vehicle_id=None),
        User(name="Arjun Deshmukh", email="rider1@everoute.io", password_hash=pw, role="rider", assigned_vehicle_id=1),
        User(name="Meera Joshi", email="rider2@everoute.io", password_hash=pw, role="rider", assigned_vehicle_id=2),
        User(name="Kabir Kulkarni", email="rider3@everoute.io", password_hash=pw, role="rider", assigned_vehicle_id=3),
        User(name="Ananya Sharma", email="rider4@everoute.io", password_hash=pw, role="rider", assigned_vehicle_id=4),
        User(name="Rohan Verma", email="rider5@everoute.io", password_hash=pw, role="rider", assigned_vehicle_id=5),
    ])

    # Initial legacy fleet orders left Pending (none pre-lock E1–E4 so proximity-based assignment evaluates ALL 4 EVs fairly!)
    db.add_all([
        Delivery(delivery_id=1044, customer_zone="Gokulpeth", distance_from_shop_km=3.1, box_count=2, deadline_time="18:40", status="Pending", assigned_vehicle_id=None, route_sequence_order=None),
        Delivery(delivery_id=1045, customer_zone="Shankar Nagar", distance_from_shop_km=3.5, box_count=2, deadline_time="18:42", status="Pending", assigned_vehicle_id=None, route_sequence_order=None),
        Delivery(delivery_id=1046, customer_zone="Wardha Road", distance_from_shop_km=5.1, box_count=3, deadline_time="18:55", status="Pending", assigned_vehicle_id=None, route_sequence_order=None),
    ])

    # Pre-book E5 (18%) on Sitabuldi Fast Bay Port 1 capped at 80%
    db.add(ChargingSchedule(
        vehicle_id=5, station_id=1, port_number=1,
        start_time="18:00", end_time="18:20",
        start_soc_percent=18.0, target_soc_percent=80.0,
        status="Scheduled",
    ))
    db.commit()

    ensure_demo_customers(db)
    ensure_rider_locations(db)
