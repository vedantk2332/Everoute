"""Targeted regression tests for BUG 1 (Pickup vs Destination sync) and BUG 2 (Atomic single-rider accept)."""

import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from app.customer_service import rider_accept_assignment
from app.database import Base, SessionLocal, engine, ensure_sqlite_migrations
from app.main import app
from app.models import CustomerOrder, RiderAssignment, User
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


def test_bug1_pickup_and_destination_identical_across_all_3_dashboards(client: TestClient):
    cust = _login(client, "riya.customer@everoute.io")
    mgr = _login(client, "manager@everoute.io")
    r1 = _login(client, "rider1@everoute.io")

    # User places order: Location A (Dharampeth Fresh Mart) -> Location B (Trimurti Nagar)
    placed = client.post(
        "/api/customer/orders",
        json={
            "customer_name": "Riya Patel",
            "customer_mobile": "+91 98230 11223",
            "pickup_name": "Dharampeth Fresh Mart",
            "delivery_address": "Ring Road Plot 21",
            "delivery_area": "Trimurti Nagar",
            "items": [{"item_name": "Margherita Artisan Pizza", "quantity": 1, "unit_price": 299.0}],
        },
        headers=_h(cust),
    ).json()
    code = placed["order"]["order_code"]
    assert placed["order"]["assigned_vehicle_code"] == "E1"

    # E1 accepts
    aid = client.get("/api/customer/rider-requests", headers=_h(r1)).json()["pending_requests"][0]["assignment_id"]
    assert client.post(f"/api/customer/rider-requests/{aid}/accept", headers=_h(r1)).status_code == 200

    # Check ALL THREE views
    u_ord = client.get("/api/customer/dashboard", headers=_h(cust)).json()["active_order"]
    m_ord = next(o for o in client.get("/api/customer/manager-orders", headers=_h(mgr)).json()["orders"] if o["order_code"] == code)
    m_ev1 = next(v for v in client.get("/api/dashboard", headers=_h(mgr)).json()["vehicles"] if v["code"] == "E1")
    r_ev1 = client.get("/api/rider/me", headers=_h(r1)).json()["vehicle"]

    assert u_ord["pickup_name"] == m_ord["pickup_name"] == "Dharampeth Fresh Mart"
    assert u_ord["delivery_area"] == m_ord["delivery_area"] == "Trimurti Nagar"
    assert u_ord["pickup_lat"] == m_ord["pickup_lat"] != u_ord["delivery_lat"] == m_ord["delivery_lat"]

    # Manager FleetMap & RiderMap waypoints both have DISTINCT pickup & destination!
    for wps in (m_ev1["route_waypoints"], r_ev1["route_waypoints"]):
        pickup_wp = next(w for w in wps if w.get("role") == "pickup")
        dest_wp = next(w for w in wps if w.get("role") == "destination")
        assert "Dharampeth Fresh Mart" in pickup_wp["label"]
        assert "Trimurti Nagar" in dest_wp["label"]
        assert pickup_wp["lat"] != dest_wp["lat"]

    # Manager Selected-EV card's current_location.label must NOT be overwritten with destination!
    assert "Trimurti Nagar" not in m_ev1["current_location"]["label"]
    assert "Dharampeth Fresh Mart" in m_ev1["current_location"]["label"]
    assert "Trimurti Nagar" in m_ev1["destination"]["label"]


def test_bug2_only_one_rider_can_accept_even_concurrently(client: TestClient):
    cust = _login(client, "riya.customer@everoute.io")
    mgr = _login(client, "manager@everoute.io")
    r1 = _login(client, "rider1@everoute.io")
    r2 = _login(client, "rider2@everoute.io")
    r3 = _login(client, "rider3@everoute.io")
    r4 = _login(client, "rider4@everoute.io")

    # Place order at Dharampeth Fresh Mart -> assigned to E1
    placed = client.post(
        "/api/customer/orders",
        json={
            "customer_name": "Riya Patel",
            "customer_mobile": "+91 98230 11223",
            "pickup_name": "Dharampeth Fresh Mart",
            "delivery_address": "Pratap Nagar Sq",
            "delivery_area": "Pratap Nagar",
            "items": [{"item_name": "Paneer Tikka Bowl", "quantity": 1, "unit_price": 249.0}],
        },
        headers=_h(cust),
    ).json()
    code = placed["order"]["order_code"]
    assert placed["order"]["assigned_vehicle_code"] == "E1"

    # Inject stale PENDING offers for E2, E3, E4 to simulate worst-case race / stale UI tabs
    db = SessionLocal()
    try:
        ord_row = db.query(CustomerOrder).filter(CustomerOrder.order_code == code).first()
        ord_id = ord_row.id
        a1 = db.query(RiderAssignment).filter(RiderAssignment.order_id == ord_id).first()
        rider_users = {u.assigned_vehicle_id: u.user_id for u in db.query(User).filter(User.role == "rider").all()}
        extra_aids = {1: a1.id}
        for vid in (2, 3, 4):
            a = RiderAssignment(
                order_id=ord_row.id,
                rider_user_id=rider_users[vid],
                vehicle_id=vid,
                status="PENDING",
                reason="Simulated stale offer",
            )
            db.add(a)
            db.flush()
            extra_aids[vid] = a.id
        db.commit()
    finally:
        db.close()

    # Even with stale PENDING rows in DB, E2/E3/E4 MUST NOT see the order as available!
    for tok in (r2, r3, r4):
        assert client.get("/api/customer/rider-requests", headers=_h(tok)).json()["pending_requests"] == []

    # Simulate simultaneous clicks from E1, E2, E3, and E4 at the exact same moment!
    def attempt_accept(vid: int):
        s = SessionLocal()
        try:
            u = s.query(User).filter(User.user_id == rider_users[vid]).first()
            res = rider_accept_assignment(s, u, extra_aids[vid])
            return (vid, True, res["status"])
        except ValueError as exc:
            return (vid, False, str(exc))
        finally:
            s.close()

    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(attempt_accept, [1, 2, 3, 4]))

    winners = [r for r in results if r[1]]
    losers = [r for r in results if not r[1]]
    assert len(winners) == 1 and winners[0][0] == 1
    assert len(losers) == 3
    for _, _, msg in losers:
        assert "Order already assigned to another rider" in msg

    # Verify DB cancelled all stale offers for E2, E3, E4
    db = SessionLocal()
    try:
        pending_left = db.query(RiderAssignment).filter(
            RiderAssignment.order_id == ord_id,
            RiderAssignment.status == "PENDING",
        ).count()
        accepted_rows = db.query(RiderAssignment).filter(
            RiderAssignment.order_id == ord_id,
            RiderAssignment.status == "ACCEPTED",
        ).count()
        assert pending_left == 0
        assert accepted_rows == 1
    finally:
        db.close()

    # Manager sees E1 as sole assigned rider
    mgr_ord = next(o for o in client.get("/api/customer/manager-orders", headers=_h(mgr)).json()["orders"] if o["order_code"] == code)
    assert mgr_ord["assigned_vehicle_code"] == "E1"
    assert mgr_ord["status"] == "ORDER_ACCEPTED"

    # E1 accepts check again via API returns error (no duplicate accept)
    assert client.post(f"/api/customer/rider-requests/{extra_aids[2]}/accept", headers=_h(r2)).status_code == 400
    assert "already assigned to another rider" in client.post(
        f"/api/customer/rider-requests/{extra_aids[2]}/accept", headers=_h(r2)
    ).json()["detail"].lower()
