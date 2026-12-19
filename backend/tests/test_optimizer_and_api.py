"""Everoute comprehensive verification suite covering all 16 core workflows."""

import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import inspect

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from app.database import Base, SessionLocal, engine
from app.main import app
from app.platform_engine import engine_store
from app.seed import seed_database


@pytest.fixture()
def client():
    Base.metadata.create_all(bind=engine)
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


def test_01_auth_schema_roles_and_removed_tabs(client: TestClient):
    # All 6 core SQLite tables plus connected customer/rider/reliability tables exist
    tables = set(inspect(engine).get_table_names())
    assert {
        "users", "vehicles", "deliveries", "routes", "charging_stations", "charging_schedules",
        "customer_orders", "customer_order_items", "rider_assignments", "rider_locations", "notifications",
    }.issubset(tables)
    # Bad password rejected
    assert client.post("/api/auth/login", json={"email": "manager@everoute.io", "password": "wrong"}).status_code == 401
    # Manager & Rider logins work
    mgr = _login(client, "manager@everoute.io")
    r3 = _login(client, "rider3@everoute.io")

    # Vehicle listing via dashboard
    dash = client.get("/api/dashboard", headers=_h(mgr)).json()
    assert [v["code"] for v in dash["vehicles"]] == ["E1", "E2", "E3", "E4", "E5"]
    assert len(dash["riders"]) == 5

    # Role separation: rider cannot access manager-only dashboard / optimize / assumptions
    assert client.get("/api/dashboard", headers=_h(r3)).status_code == 403
    assert client.post("/api/optimize", headers=_h(r3)).status_code == 403
    assert client.patch("/api/business/assumptions", json={"petrol_price_inr_per_liter": 110}, headers=_h(r3)).status_code == 403
    assert client.post("/api/vehicles/E4/charge", headers=_h(r3)).status_code == 403

    # Manager blocked from rider-only Start Delivery
    assert client.post("/api/rider/start-delivery", headers=_h(mgr)).status_code == 403

    # Judge Demo & What-If endpoints remain strictly removed (404)
    assert client.post("/api/judge/scenario/A", headers=_h(mgr)).status_code == 404
    assert client.post("/api/what-if", json={}, headers=_h(mgr)).status_code == 404


def test_02_intake_grouping_two_opt_and_decision_matrix(client: TestClient):
    mgr = _login(client, "manager@everoute.io")

    # Invalid negative / impossible values rejected
    assert client.post("/api/orders/intake", json={"count": 99}, headers=_h(mgr)).status_code == 422
    assert client.post("/api/orders/intake", json={"count": 1, "customer_zone": "Sadar", "box_count": -2}, headers=_h(mgr)).status_code == 422
    assert client.post("/api/orders/intake", json={"count": 1, "customer_zone": "Sadar", "distance_from_shop_km": -5}, headers=_h(mgr)).status_code == 422

    # Valid intake + grouping
    assert len(client.post("/api/orders/intake", json={"count": 2}, headers=_h(mgr)).json()["orders"]) == 2
    grp_res = client.post("/api/orders/group", headers=_h(mgr)).json()
    multi = [g for g in grp_res["groups"] if len(g["order_ids"]) >= 2]
    assert len(multi) >= 1
    g = multi[0]
    assert g["optimization_method"] == "Nearest-Neighbor + 2-opt heuristic"
    assert g["round_trip_distance_km"] < g["separate_round_trip_km"]
    assert g["distance_saved_km"] > 0
    assert g["reduction_pct"] > 0

    # Auto-dispatch populates transparent per-EV decision matrix
    disp = client.post("/api/optimize", headers=_h(mgr)).json()
    assert len(disp["assigned"]) >= 1
    assigned_gid = disp["assigned"][0]
    assigned_group = next(gr for gr in disp["dashboard"]["groups"] if gr["group_id"] == assigned_gid)
    assert len(assigned_group["decision_matrix"]) == 5
    selected_rows = [row for row in assigned_group["decision_matrix"] if row["selected"]]
    assert len(selected_rows) == 1
    # E5 (18%) must be rejected for low battery
    e5_row = next(row for row in assigned_group["decision_matrix"] if row["vehicle_code"] == "E5")
    assert e5_row["passed"] is False
    assert any("Low battery" in r for r in e5_row["rejection_reasons"])


def test_03_constraints_payload_battery_reserve_and_deadline(client: TestClient):
    mgr = _login(client, "manager@everoute.io")

    # Payload exceeded (20 boxes exceeds every EV's max payload of 16)
    client.post("/api/orders/intake", json={"count": 1, "customer_zone": "Trimurti Nagar", "box_count": 20, "deadline_time": "19:30"}, headers=_h(mgr))
    grps = client.post("/api/orders/group", headers=_h(mgr)).json()["groups"]
    heavy = next(g for g in grps if g["total_boxes"] == 20)
    r = client.post(f"/api/groups/{heavy['group_id']}/allocate", headers=_h(mgr))
    assert r.status_code == 400
    assert "Payload exceeded" in r.json()["detail"]

    # Deadline infeasible (already past 18:00 shift clock)
    client.post("/api/orders/intake", json={"count": 1, "customer_zone": "Pratap Nagar", "box_count": 1, "deadline_time": "18:01"}, headers=_h(mgr))
    grps2 = client.post("/api/orders/group", headers=_h(mgr)).json()["groups"]
    late = next(g for g in grps2 if g["earliest_deadline"] == "18:01")
    r_late = client.post(f"/api/groups/{late['group_id']}/allocate", headers=_h(mgr))
    assert r_late.status_code == 400
    assert "deadline infeasible" in r_late.json()["detail"].lower()

    # Round-trip battery reserve violation: drain E4 to 27% and attempt long round-trip
    client.post("/api/vehicles/E4/drain-battery", json={"target_percent": 27.0}, headers=_h(mgr))
    client.post("/api/orders/intake", json={"count": 1, "customer_zone": "Trimurti Nagar", "box_count": 2, "distance_from_shop_km": 12.0, "deadline_time": "19:50"}, headers=_h(mgr))
    grps3 = client.post("/api/orders/group", headers=_h(mgr)).json()["groups"]
    far = next(g for g in grps3 if g["total_distance_km"] == 12.0)
    r_bat = client.post(f"/api/groups/{far['group_id']}/allocate", json={"vehicle_code": "E4"}, headers=_h(mgr))
    assert r_bat.status_code == 400
    assert "reserve" in r_bat.json()["detail"].lower()

    # Low-battery idle EV (E5) charges safely & caps at 80%
    chg = client.post("/api/vehicles/E5/charge", headers=_h(mgr))
    assert chg.status_code == 200
    e5 = next(v for v in chg.json()["dashboard"]["vehicles"] if v["code"] == "E5")
    assert e5["current_battery_percent"] == 80.0

    # Charging while actively On Delivery rejected (use whichever EV was actually assigned!)
    cust = _login(client, "riya.customer@everoute.io")
    p = client.post(
        "/api/customer/orders",
        json={"customer_name": "Riya", "customer_mobile": "9823011223", "pickup_name": "Everoute Sitabuldi Hub", "delivery_address": "Sadar Rd", "delivery_area": "Sadar", "items": [{"item_name": "Pizza", "quantity": 1, "unit_price": 299}]},
        headers=_h(cust),
    ).json()
    ev_code = p["order"]["assigned_vehicle_code"]
    assert ev_code != "E4"  # E4 drained to 27% -> replaced automatically!
    r_tok = _login(client, f"rider{ev_code[1:]}@everoute.io")
    aid = client.get("/api/customer/rider-requests", headers=_h(r_tok)).json()["pending_requests"][0]["assignment_id"]
    client.post(f"/api/customer/rider-requests/{aid}/accept", headers=_h(r_tok))
    client.post(f"/api/customer/rider-orders/{p['order']['order_code']}/status", json={"status": "OUT_FOR_DELIVERY"}, headers=_h(r_tok))
    assert client.post(f"/api/vehicles/{ev_code}/charge", headers=_h(mgr)).status_code == 400


def test_04_rider_accept_decline_reassignment_and_lifecycle(client: TestClient):
    mgr = _login(client, "manager@everoute.io")
    # Dispatch pending fleet orders first so a group is offered to an eligible EV
    disp = client.post("/api/optimize", headers=_h(mgr)).json()
    assert len(disp["assigned"]) >= 1
    gid = disp["assigned"][0]
    grp = next(g for g in disp["dashboard"]["groups"] if g["group_id"] == gid)
    first_ev = grp["vehicle_code"]
    r_first = _login(client, f"rider{first_ev[1:]}@everoute.io")

    # Cannot start delivery before accepting
    assert client.post("/api/rider/start-delivery", headers=_h(r_first)).status_code == 400
    # Invalid decline reason rejected
    assert client.post("/api/rider/decline", json={"group_id": gid, "reason": "NotAReason"}, headers=_h(r_first)).status_code == 400

    # Valid decline triggers auto-reassignment to another eligible EV
    dec = client.post("/api/rider/decline", json={"group_id": gid, "reason": "Emergency"}, headers=_h(r_first))
    assert dec.status_code == 200
    assert "Automatically reassigned" in dec.json()["message"]

    dash_mid = client.get("/api/dashboard", headers=_h(mgr)).json()
    grp_new = next(g for g in dash_mid["groups"] if g["group_id"] == gid)
    new_ev = grp_new["vehicle_code"]
    assert new_ev and new_ev != first_ev
    r_new = _login(client, f"rider{new_ev[1:]}@everoute.io")

    assert client.post("/api/rider/accept", json={"group_id": gid}, headers=_h(r_new)).status_code == 200
    assert client.post("/api/rider/start-delivery", headers=_h(r_new)).status_code == 200
    assert client.post("/api/rider/decline", json={"group_id": gid, "reason": "Emergency"}, headers=_h(r_new)).status_code == 400
    assert client.post("/api/rider/confirm-arrival", headers=_h(r_new)).status_code == 200
    assert client.post("/api/rider/complete-delivery", headers=_h(r_new)).status_code == 200
    assert client.post("/api/rider/complete-delivery", headers=_h(r_new)).status_code == 400


def test_05_business_assumptions_and_simulation_reliability(client: TestClient):
    mgr = _login(client, "manager@everoute.io")
    dash1 = client.get("/api/dashboard", headers=_h(mgr)).json()
    base_ann_save = dash1["business_impact"]["annual_estimated_savings_inr"]
    assert dash1["sustainability"]["grid_factor_kg_per_kwh"] == 0.716
    assert base_ann_save > 0

    # Update configurable assumptions -> savings recalculate upward when petrol rises
    upd = client.patch(
        "/api/business/assumptions",
        json={"petrol_price_inr_per_liter": 130.0, "operating_km_per_shift": 60.0},
        headers=_h(mgr),
    )
    assert upd.status_code == 200
    new_ann_save = upd.json()["dashboard"]["business_impact"]["annual_estimated_savings_inr"]
    assert new_ann_save > base_ann_save

    # Negative assumption rejected
    assert client.patch("/api/business/assumptions", json={"petrol_price_inr_per_liter": -10}, headers=_h(mgr)).status_code == 422

    # Reset assumptions restores baseline
    rst = client.post("/api/business/assumptions/reset", headers=_h(mgr))
    assert rst.status_code == 200
    assert rst.json()["dashboard"]["business_impact"]["annual_estimated_savings_inr"] == base_ann_save

    # Ensure one fleet group is actively On Delivery so sim ticks move it
    disp = client.post("/api/optimize", headers=_h(mgr)).json()
    gid = disp["assigned"][0]
    ev_c = next(g for g in disp["dashboard"]["groups"] if g["group_id"] == gid)["vehicle_code"]
    r_tok = _login(client, f"rider{ev_c[1:]}@everoute.io")
    assert client.post("/api/rider/accept", json={"group_id": gid}, headers=_h(r_tok)).status_code == 200
    assert client.post("/api/rider/start-delivery", headers=_h(r_tok)).status_code == 200

    # Simulation start + overlapping auto-tick throttle prevents double advance
    client.post("/api/simulation/start", headers=_h(mgr))
    s1 = client.post("/api/simulation/step?auto=true", headers=_h(mgr)).json()["step"]
    s2 = client.post("/api/simulation/step?auto=true", headers=_h(mgr)).json()["step"]
    assert s1["throttled"] is False
    assert s2["throttled"] is True
    assert s2["tick"] == s1["tick"]

    # Manual force step always advances
    s3 = client.post("/api/simulation/step", headers=_h(mgr)).json()["step"]
    assert s3["throttled"] is False
    assert s3["tick"] == s1["tick"] + 1
