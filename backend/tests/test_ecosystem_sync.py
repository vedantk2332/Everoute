"""End-to-end tests for the synchronized User, Manager & Rider EV delivery ecosystem."""

import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from app.database import Base, SessionLocal, engine, ensure_sqlite_migrations
from app.main import app
from app.models import CustomerOrder, RiderLocation, Route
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


def test_full_three_role_order_route_sim_logout_and_completion(client: TestClient):
    cust1 = _login(client, "riya.customer@everoute.io")
    cust2 = _login(client, "arav.customer@everoute.io")
    mgr = _login(client, "manager@everoute.io")
    r4 = _login(client, "rider4@everoute.io")

    # STEP 1: Customer places order at Sitabuldi Hub -> auto-assigned to E4 (nearest EV to Sitabuldi Hub!)
    placed = client.post(
        "/api/customer/orders",
        json={
            "customer_name": "Riya Patel",
            "customer_mobile": "+91 98230 11223",
            "pickup_name": "Everoute Sitabuldi Hub",
            "delivery_address": "West High Court Rd, Flat 12",
            "delivery_area": "Dharampeth",
            "instructions": "Ring once",
            "items": [{"item_name": "Margherita Artisan Pizza", "quantity": 2, "unit_price": 299.0}],
        },
        headers=_h(cust1),
    )
    assert placed.status_code == 201, placed.text
    body = placed.json()
    order_code = body["order"]["order_code"]
    assert body["assigned"] is True
    assert body["order"]["assigned_vehicle_code"] == "E4"

    # Privacy: another customer cannot view Riya's order
    assert client.get(f"/api/customer/orders/{order_code}", headers=_h(cust2)).status_code == 403

    # STEP 2 & 3: Manager sees order & generates authoritative EV-specific route
    mgr_ov = client.get("/api/customer/manager-orders", headers=_h(mgr)).json()
    assert any(o["order_code"] == order_code for o in mgr_ov["orders"])

    gen = client.post(f"/api/customer/manager-orders/{order_code}/generate-route", headers=_h(mgr))
    assert gen.status_code == 200, gen.text
    expected_route = gen.json()["order"]["route"]
    assert len(expected_route) == 3

    # Verify DB persistence (Route ORM row created for E4)
    db = SessionLocal()
    try:
        db_ord = db.query(CustomerOrder).filter(CustomerOrder.order_code == order_code).first()
        assert db_ord is not None and db_ord.assigned_vehicle_id == 4
        db_route = db.query(Route).filter(Route.vehicle_id == 4).first()
        assert db_route is not None and db_route.total_distance_km > 0
    finally:
        db.close()

    # Rider receives exact same route & assignment
    req_data = client.get("/api/customer/rider-requests", headers=_h(r4)).json()
    assert len(req_data["pending_requests"]) == 1
    assignment_id = req_data["pending_requests"][0]["assignment_id"]
    assert req_data["pending_requests"][0]["order"]["route"] == expected_route

    # Manager fleet dashboard & rider /api/rider/me also reflect identical E4 route!
    mgr_e4 = next(v for v in client.get("/api/dashboard", headers=_h(mgr)).json()["vehicles"] if v["code"] == "E4")
    r4_me = client.get("/api/rider/me", headers=_h(r4)).json()["vehicle"]
    assert mgr_e4["group_id"] == order_code
    assert mgr_e4["route_waypoints"] == expected_route
    assert r4_me["route_waypoints"] == expected_route

    # STEP 4: Rider accepts
    acc = client.post(f"/api/customer/rider-requests/{assignment_id}/accept", headers=_h(r4))
    assert acc.status_code == 200, acc.text
    assert acc.json()["order"]["status"] == "ORDER_ACCEPTED"

    # STEP 5: Rider starts delivery (OUT_FOR_DELIVERY)
    started = client.post(
        f"/api/customer/rider-orders/{order_code}/status",
        json={"status": "OUT_FOR_DELIVERY"},
        headers=_h(r4),
    )
    assert started.status_code == 200, started.text
    assert started.json()["order"]["sim_running"] is True

    # STEP 6 & 7: Single backend simulation step updates ALL 3 APIs identically!
    stepped = client.post(
        f"/api/customer/rider-orders/{order_code}/simulation",
        json={"action": "step"},
        headers=_h(r4),
    )
    assert stepped.status_code == 200, stepped.text
    step_ord = stepped.json()["order"]

    cust_active = client.get("/api/customer/dashboard", headers=_h(cust1)).json()["active_order"]
    mgr_e4_live = next(v for v in client.get("/api/dashboard", headers=_h(mgr)).json()["vehicles"] if v["code"] == "E4")
    rider_e4_live = client.get("/api/rider/me", headers=_h(r4)).json()["vehicle"]

    assert cust_active["progress_percent"] == step_ord["progress_percent"]
    assert mgr_e4_live["progress_percent"] == step_ord["progress_percent"]
    assert rider_e4_live["progress_percent"] == step_ord["progress_percent"]
    assert round(cust_active["rider"]["lat"], 5) == round(mgr_e4_live["current_location"]["lat"], 5)
    assert round(mgr_e4_live["current_location"]["lat"], 5) == round(rider_e4_live["current_location"]["lat"], 5)
    assert mgr_e4_live["current_battery_percent"] == cust_active["rider"]["battery_percent"]

    # STEP 8 (Logout distinction): Rider signs out mid-delivery -> session_active=False, assignment INTACT!
    lo = client.post("/api/auth/logout", headers=_h(r4))
    assert lo.status_code == 200
    mgr_after_logout = client.get("/api/customer/manager-orders", headers=_h(mgr)).json()
    e4_rider = next(r for r in mgr_after_logout["riders"] if r["vehicle_code"] == "E4")
    assert e4_rider["session_active"] is False
    assert e4_rider["active_order_code"] == order_code
    assert e4_rider["availability"] == "BUSY"

    # Re-login preserves assignment and completes delivery cleanly
    r4_again = _login(client, "rider4@everoute.io")
    done = client.post(
        f"/api/customer/rider-orders/{order_code}/status",
        json={"status": "DELIVERED"},
        headers=_h(r4_again),
    )
    assert done.status_code == 200
    assert done.json()["order"]["status"] == "DELIVERED"

    # All 3 views see completed status, EV back to Available, sim stopped
    cust_done = client.get("/api/customer/dashboard", headers=_h(cust1)).json()
    assert cust_done["active_order"] is None
    assert cust_done["completed_orders_count"] == 1
    mgr_e4_done = next(v for v in client.get("/api/dashboard", headers=_h(mgr)).json()["vehicles"] if v["code"] == "E4")
    assert mgr_e4_done["status"] == "Available"
    assert mgr_e4_done["group_id"] is None


def test_constraints_rejection_availability_sync_and_reassignment(client: TestClient):
    cust = _login(client, "riya.customer@everoute.io")
    mgr = _login(client, "manager@everoute.io")
    r4 = _login(client, "rider4@everoute.io")

    # Place order at Sitabuldi Hub (assigned to E4)
    placed = client.post(
        "/api/customer/orders",
        json={
            "customer_name": "Riya Patel",
            "customer_mobile": "+91 98230 11223",
            "pickup_name": "Everoute Sitabuldi Hub",
            "delivery_address": "Sadar Main Rd",
            "delivery_area": "Sadar",
            "items": [{"item_name": "Paneer Tikka Bowl", "quantity": 1, "unit_price": 249.0}],
        },
        headers=_h(cust),
    ).json()
    order_code = placed["order"]["order_code"]
    assert placed["order"]["assigned_vehicle_code"] == "E4"

    # E4 rejects -> order automatically reassigned to next closest eligible EV (E1/E2/E3) & E4 freed!
    reqs = client.get("/api/customer/rider-requests", headers=_h(r4)).json()
    aid = reqs["pending_requests"][0]["assignment_id"]
    rej = client.post(f"/api/customer/rider-requests/{aid}/reject", json={"reason": "Vehicle issue"}, headers=_h(r4))
    assert rej.status_code == 200
    assert rej.json()["reassigned"] is True
    new_ev = rej.json()["order"]["assigned_vehicle_code"]
    assert new_ev in ("E1", "E2", "E3")

    mgr_e4 = next(v for v in client.get("/api/dashboard", headers=_h(mgr)).json()["vehicles"] if v["code"] == "E4")
    assert mgr_e4["status"] == "Available"

    # Duplicate manual assign on active order is blocked cleanly (400)
    dup = client.post(f"/api/customer/manager-orders/{order_code}/assign", json={"vehicle_code": "E4"}, headers=_h(mgr))
    assert dup.status_code == 400
    assert "already assigned" in dup.json()["detail"].lower()

    # Availability change in /api/rider/availability syncs straight into RiderLocation!
    av = client.post("/api/rider/availability", json={"availability": "Temporarily Unavailable", "reason": "Break"}, headers=_h(r4))
    assert av.status_code == 200
    db = SessionLocal()
    try:
        rloc = db.query(RiderLocation).filter(RiderLocation.vehicle_id == 4).first()
        assert rloc is not None and rloc.is_online is False
    finally:
        db.close()

    # Reassigning back to low-battery E5 (18%) rejected cleanly WITHOUT dropping current EV!
    bad_e5 = client.post(
        f"/api/customer/manager-orders/{order_code}/reassign",
        json={"vehicle_code": "E5", "reason": "Test low battery block"},
        headers=_h(mgr),
    )
    assert bad_e5.status_code == 400
    assert "battery" in bad_e5.json()["detail"].lower()

    # Reassigning back to E4 (who rejected this order!) rejected safely WITHOUT dropping current EV!
    assert client.post("/api/rider/availability", json={"availability": "Available"}, headers=_h(r4)).status_code == 200
    blocked_reas = client.post(
        f"/api/customer/manager-orders/{order_code}/reassign",
        json={"vehicle_code": "E4", "reason": "Try previously rejected rider"},
        headers=_h(mgr),
    )
    assert blocked_reas.status_code == 400
    assert "already rejected" in blocked_reas.json()["detail"].lower()
    dash_still = client.get("/api/dashboard", headers=_h(mgr)).json()["vehicles"]
    assert next(v for v in dash_still if v["code"] == new_ev)["group_id"] == order_code
