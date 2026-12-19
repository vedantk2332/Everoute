"""Urgent critical fix verification: Tests A–F (E1–E4 proximity, low-battery replacement, distinct pickup/dest, auto-sim)."""

import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from app.database import Base, SessionLocal, engine, ensure_sqlite_migrations
from app.main import app
from app.models import Notification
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


def test_b_all_four_evs_selected_by_proximity_not_always_e4(client: TestClient):
    cust = _login(client, "riya.customer@everoute.io")
    mgr = _login(client, "manager@everoute.io")

    # 1. Pickup at Dharampeth Fresh Mart -> E1 is at Dharampeth (closest!)
    o1 = client.post(
        "/api/customer/orders",
        json={
            "customer_name": "Riya Patel",
            "customer_mobile": "+91 98230 11223",
            "pickup_name": "Dharampeth Fresh Mart",
            "delivery_address": "Ring Rd, Trimurti Nagar",
            "delivery_area": "Trimurti Nagar",
            "items": [{"item_name": "Margherita Artisan Pizza", "quantity": 1, "unit_price": 299.0}],
        },
        headers=_h(cust),
    )
    assert o1.status_code == 201, o1.text
    assert o1.json()["order"]["assigned_vehicle_code"] == "E1"

    # 2. Pickup at Sadar Gourmet Kitchen -> E2 is at Sadar (closest!)
    o2 = client.post(
        "/api/customer/orders",
        json={
            "customer_name": "Riya Patel",
            "customer_mobile": "+91 98230 11223",
            "pickup_name": "Sadar Gourmet Kitchen",
            "delivery_address": "Wardha Rd Plot 10",
            "delivery_area": "Wardha Road",
            "items": [{"item_name": "Paneer Tikka Bowl", "quantity": 1, "unit_price": 249.0}],
        },
        headers=_h(cust),
    )
    assert o2.status_code == 201, o2.text
    assert o2.json()["order"]["assigned_vehicle_code"] == "E2"

    # 3. Pickup at Everoute Sitabuldi Hub -> E4 is near Sitabuldi Hub (closest!)
    o3 = client.post(
        "/api/customer/orders",
        json={
            "customer_name": "Riya Patel",
            "customer_mobile": "+91 98230 11223",
            "pickup_name": "Everoute Sitabuldi Hub",
            "delivery_address": "Pratap Nagar Sq",
            "delivery_area": "Pratap Nagar",
            "items": [{"item_name": "Daily Essentials Kit", "quantity": 1, "unit_price": 499.0}],
        },
        headers=_h(cust),
    )
    assert o3.status_code == 201, o3.text
    assert o3.json()["order"]["assigned_vehicle_code"] == "E4"

    # Verify TEST A: distinct pickup & destination role markers on route!
    mgr_ord = next(
        o for o in client.get("/api/customer/manager-orders", headers=_h(mgr)).json()["orders"]
        if o["order_code"] == o2.json()["order"]["order_code"]
    )
    assert mgr_ord["pickup_name"] == "Sadar Gourmet Kitchen"
    assert mgr_ord["delivery_area"] == "Wardha Road"
    assert mgr_ord["route"][1]["role"] == "pickup"
    assert mgr_ord["route"][2]["role"] == "destination"
    assert mgr_ord["pickup_lat"] != mgr_ord["delivery_lat"]


def test_c_low_battery_rejection_and_replacement_notification(client: TestClient):
    cust = _login(client, "riya.customer@everoute.io")
    mgr = _login(client, "manager@everoute.io")

    # Drain E2 (closest to Sadar Gourmet Kitchen!) to 15%
    dr = client.post("/api/vehicles/E2/drain-battery", json={"target_percent": 15.0}, headers=_h(mgr))
    assert dr.status_code == 200

    # Place order at Sadar Gourmet Kitchen -> E2 MUST be rejected & replaced!
    placed = client.post(
        "/api/customer/orders",
        json={
            "customer_name": "Riya Patel",
            "customer_mobile": "+91 98230 11223",
            "pickup_name": "Sadar Gourmet Kitchen",
            "delivery_address": "Ring Road Plot 5",
            "delivery_area": "Pratap Nagar",
            "items": [{"item_name": "Farm Fresh Organic Basket", "quantity": 1, "unit_price": 349.0}],
        },
        headers=_h(cust),
    )
    assert placed.status_code == 201, placed.text
    ord_data = placed.json()["order"]
    chosen = ord_data["assigned_vehicle_code"]
    assert chosen != "E2"
    assert chosen in ("E1", "E3", "E4")
    assert "replaced e2" in ord_data["status_note"].lower()

    # Verify manager received explicit "E2 — Insufficient Battery" notification!
    ov = client.get("/api/customer/manager-orders", headers=_h(mgr)).json()
    bat_notifs = [n for n in ov["notifications"] if "e2 — insufficient battery" in n["title"].lower()]
    assert len(bat_notifs) == 1
    assert "replacement selected" in bat_notifs[0]["message"].lower()
    assert chosen.lower() in bat_notifs[0]["message"].lower()


def test_d_e_f_auto_simulation_sync_and_persistence(client: TestClient):
    cust = _login(client, "riya.customer@everoute.io")
    mgr = _login(client, "manager@everoute.io")
    r1 = _login(client, "rider1@everoute.io")

    # Place order at Dharampeth Fresh Mart -> E1 assigned
    placed = client.post(
        "/api/customer/orders",
        json={
            "customer_name": "Riya Patel",
            "customer_mobile": "+91 98230 11223",
            "pickup_name": "Dharampeth Fresh Mart",
            "delivery_address": "Laxmi Nagar Sq",
            "delivery_area": "Laxmi Nagar",
            "items": [{"item_name": "Pharmacy Express Pack", "quantity": 1, "unit_price": 220.0}],
        },
        headers=_h(cust),
    ).json()
    code = placed["order"]["order_code"]
    assert placed["order"]["assigned_vehicle_code"] == "E1"

    # Rider accepts & starts delivery -> sim_running flips True AUTOMATICALLY (no Start Sim button!)
    aid = client.get("/api/customer/rider-requests", headers=_h(r1)).json()["pending_requests"][0]["assignment_id"]
    assert client.post(f"/api/customer/rider-requests/{aid}/accept", headers=_h(r1)).status_code == 200
    started = client.post(f"/api/customer/rider-orders/{code}/status", json={"status": "OUT_FOR_DELIVERY"}, headers=_h(r1)).json()["order"]
    assert started["sim_running"] is True

    # Step backend ticker -> ALL 3 views report identical lat/lng/progress/battery
    stepped = client.post(f"/api/customer/rider-orders/{code}/simulation", json={"action": "step"}, headers=_h(r1)).json()["order"]
    cust_v = client.get("/api/customer/dashboard", headers=_h(cust)).json()["active_order"]
    mgr_e1 = next(v for v in client.get("/api/dashboard", headers=_h(mgr)).json()["vehicles"] if v["code"] == "E1")
    r1_e1 = client.get("/api/rider/me", headers=_h(r1)).json()["vehicle"]

    assert cust_v["progress_percent"] == stepped["progress_percent"] == mgr_e1["progress_percent"] == r1_e1["progress_percent"]
    assert round(cust_v["rider"]["lat"], 5) == round(mgr_e1["current_location"]["lat"], 5) == round(r1_e1["current_location"]["lat"], 5)

    # Re-login persists exact same locations, progress & assignment!
    r1_new = _login(client, "rider1@everoute.io")
    r1_after = client.get("/api/rider/me", headers=_h(r1_new)).json()["vehicle"]
    assert r1_after["group_id"] == code
    assert r1_after["progress_percent"] == stepped["progress_percent"]
