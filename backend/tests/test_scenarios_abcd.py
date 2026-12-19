"""Mandatory Test Scenarios A–D: Location Accuracy, Workload Balancing, Nearby Grouping & Connected Stats."""

import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from app.customer_service import _create_notification
from app.database import Base, SessionLocal, engine, ensure_sqlite_migrations
from app.main import app
from app.models import CustomerOrder, Notification, RiderLocation, Vehicle
from app.platform_engine import engine_store
from app.seed import seed_database


@pytest.fixture()
def client():
    Base.metadata.create_all(bind=engine)
    ensure_sqlite_migrations()
    db = SessionLocal()
    seed_database(db, force_reset=True)
    engine_store.init_state(db, is_demo_reset=True)
    db.close()
    with TestClient(app) as c:
        yield c


def _login(client: TestClient, email: str, password: str = "demo123") -> str:
    r = client.post("/api/auth/login", json={"email": email, "password": password})
    assert r.status_code == 200, r.text
    return r.json()["access_token"]


def _h(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def test_scenario_a_location_accuracy_and_validation(client: TestClient):
    cust = _login(client, "riya.customer@everoute.io")
    mgr = _login(client, "manager@everoute.io")
    r4 = _login(client, "rider4@everoute.io")

    # Reject identical pickup and destination (Dharampeth Fresh Mart == Dharampeth coords)
    same = client.post(
        "/api/customer/orders",
        json={
            "customer_name": "Riya Patel",
            "customer_mobile": "+91 98230 11223",
            "pickup_name": "Dharampeth Fresh Mart",
            "delivery_address": "West High Court Rd",
            "delivery_area": "Dharampeth",
            "items": [{"item_name": "Margherita Artisan Pizza", "quantity": 1, "unit_price": 299.0}],
        },
        headers=_h(cust),
    )
    assert same.status_code == 400
    assert "cannot be the same" in same.json()["detail"].lower()

    # Reject unknown pickup or destination (never silent fallback!)
    bad_pick = client.post(
        "/api/customer/orders",
        json={
            "customer_name": "Riya Patel",
            "customer_mobile": "+91 98230 11223",
            "pickup_name": "Nonexistent Hub",
            "delivery_address": "Some Rd",
            "delivery_area": "Sadar",
            "items": [{"item_name": "Margherita Artisan Pizza", "quantity": 1, "unit_price": 299.0}],
        },
        headers=_h(cust),
    )
    assert bad_pick.status_code == 400

    # Valid distinct locations: Sadar Gourmet Kitchen -> Pratap Nagar
    ok = client.post(
        "/api/customer/orders",
        json={
            "customer_name": "Riya Patel",
            "customer_mobile": "+91 98230 11223",
            "pickup_name": "Sadar Gourmet Kitchen",
            "pickup_lat": 21.1662,
            "pickup_lng": 79.0792,
            "delivery_address": "Ring Road Plot 14",
            "delivery_area": "Pratap Nagar",
            "delivery_lat": 21.1165,
            "delivery_lng": 79.0585,
            "items": [{"item_name": "Margherita Artisan Pizza", "quantity": 1, "unit_price": 299.0}],
        },
        headers=_h(cust),
    )
    assert ok.status_code == 201, ok.text
    ord_data = ok.json()["order"]
    assert ord_data["pickup_name"] == "Sadar Gourmet Kitchen"
    assert ord_data["delivery_area"] == "Pratap Nagar"
    assert abs(ord_data["pickup_lat"] - 21.1662) < 1e-4
    assert abs(ord_data["delivery_lat"] - 21.1165) < 1e-4
    assert ord_data["route"][1]["lat"] == pytest.approx(21.1662, abs=1e-4)
    assert ord_data["route"][-1]["lat"] == pytest.approx(21.1165, abs=1e-4)

    # DB, Manager & Rider (E2 — closest to Sadar Gourmet Kitchen!) all store/display exact distinct pickup & destination
    r2 = _login(client, "rider2@everoute.io")
    assert ord_data["assigned_vehicle_code"] == "E2"
    mgr_ord = next(o for o in client.get("/api/customer/manager-orders", headers=_h(mgr)).json()["orders"] if o["order_code"] == ord_data["order_code"])
    r_req = client.get("/api/customer/rider-requests", headers=_h(r2)).json()["pending_requests"][0]["order"]
    assert mgr_ord["pickup_name"] == "Sadar Gourmet Kitchen"
    assert mgr_ord["delivery_area"] == "Pratap Nagar"
    assert r_req["pickup_lat"] == pytest.approx(21.1662, abs=1e-4)
    assert r_req["delivery_lat"] == pytest.approx(21.1165, abs=1e-4)


def test_scenario_b_workload_balanced_multi_rider_allocation(client: TestClient):
    cust = _login(client, "riya.customer@everoute.io")
    mgr = _login(client, "manager@everoute.io")

    # Make 3 healthy riders/EVs available (E1, E2, E4); E3 stays Assigned, E5 stays 18% low battery
    db = SessionLocal()
    try:
        for vid in (1, 2, 4):
            v = db.query(Vehicle).filter(Vehicle.vehicle_id == vid).first()
            v.status = "Available"
            rl = db.query(RiderLocation).filter(RiderLocation.vehicle_id == vid).first()
            rl.is_online = True
            rl.availability = "AVAILABLE"
            rl.active_order_code = None
            engine_store.ev_meta[f"E{vid}"]["group_id"] = None
        engine_store.save()
        db.commit()
    finally:
        db.close()

    # Create 5 distinct distant orders (so they don't collapse into 1 group)
    spots = [
        ("Everoute Sitabuldi Hub", "Sadar"),
        ("Dharampeth Fresh Mart", "Wardha Road"),
        ("Sadar Gourmet Kitchen", "Pratap Nagar"),
        ("Everoute Sitabuldi Hub", "Trimurti Nagar"),
        ("Dharampeth Fresh Mart", "Dhantoli"),
    ]
    for p_name, d_area in spots:
        r = client.post(
            "/api/customer/orders",
            json={
                "customer_name": "Riya Patel",
                "customer_mobile": "+91 98230 11223",
                "pickup_name": p_name,
                "delivery_address": f"Plot near {d_area}",
                "delivery_area": d_area,
                "items": [{"item_name": "Daily Essentials Kit", "quantity": 1, "unit_price": 499.0}],
                "auto_assign": False,
            },
            headers=_h(cust),
        )
        assert r.status_code == 201, r.text

    res = client.post("/api/customer/manager-orders/group-and-allocate", headers=_h(mgr)).json()
    assert len(res["assigned_orders"]) == 5

    # Count orders per EV — MUST distribute across ALL 4 available healthy EVs (never all on 1 rider, never on E5!)
    counts = {}
    for o in res["overview"]["orders"]:
        ev = o["assigned_vehicle_code"]
        counts[ev] = counts.get(ev, 0) + 1
    assert "E5" not in counts
    assert len(counts) == 4
    assert max(counts.values()) <= 2


def test_scenario_c_nearby_grouping_and_d_stats_dedup(client: TestClient):
    cust = _login(client, "riya.customer@everoute.io")
    mgr = _login(client, "manager@everoute.io")
    r4 = _login(client, "rider4@everoute.io")

    # 2 genuinely nearby orders (same pickup, Gokulpeth + Shankar Nagar < 1 km apart) + 1 distant (Trimurti Nagar)
    for area in ("Gokulpeth", "Shankar Nagar", "Trimurti Nagar"):
        r = client.post(
            "/api/customer/orders",
            json={
                "customer_name": "Riya Patel",
                "customer_mobile": "+91 98230 11223",
                "pickup_name": "Everoute Sitabuldi Hub",
                "delivery_address": f"House 9, {area}",
                "delivery_area": area,
                "items": [{"item_name": "Farm Fresh Organic Basket", "quantity": 1, "unit_price": 349.0}],
                "auto_assign": False,
            },
            headers=_h(cust),
        )
        assert r.status_code == 201, r.text

    res = client.post("/api/customer/manager-orders/group-and-allocate", headers=_h(mgr)).json()
    orders = res["overview"]["orders"]
    by_area = {o["delivery_area"]: o for o in orders}

    # Gokulpeth & Shankar Nagar grouped together!
    assert by_area["Gokulpeth"]["group_code"] is not None
    assert by_area["Gokulpeth"]["group_code"] == by_area["Shankar Nagar"]["group_code"]
    assert {by_area["Gokulpeth"]["stop_sequence"], by_area["Shankar Nagar"]["stop_sequence"]} == {1, 2}
    # Distant Trimurti Nagar NOT forced into that group!
    assert by_area["Trimurti Nagar"]["group_code"] is None

    # Complete one order on E4 and verify completed_orders_count is computed live from SQLite!
    first_code = by_area["Gokulpeth"]["order_code"]
    db = SessionLocal()
    try:
        o_row = db.query(CustomerOrder).filter(CustomerOrder.order_code == first_code).first()
        o_row.status = "DELIVERED"
        # Notification dedup check: calling twice with identical payload inserts only 1 row!
        before_n = db.query(Notification).count()
        _create_notification(db, "manager", "Dedup Test", "Same message", order_code=first_code)
        _create_notification(db, "manager", "Dedup Test", "Same message", order_code=first_code)
        after_n = db.query(Notification).count()
        assert after_n == before_n + 1
        db.commit()
    finally:
        db.close()

    r4_req = client.get("/api/customer/rider-requests", headers=_h(r4)).json()
    assert r4_req["completed_orders_count"] == 1
