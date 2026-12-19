"""Everoute API routers — strict role separation & input validation (NO Judge Demo or What-If routes)."""

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..customer_service import retry_pending_orders
from ..database import get_db
from ..models import User
from ..platform_engine import engine_store
from ..security import get_current_user, require_manager

router = APIRouter(prefix="/api", tags=["platform"])


class IntakeRequest(BaseModel):
    count: int = Field(default=2, ge=1, le=4)
    customer_zone: Optional[str] = None
    box_count: Optional[int] = Field(default=None, ge=1, le=20)
    distance_from_shop_km: Optional[float] = Field(default=None, gt=0.0, le=50.0)
    deadline_time: Optional[str] = None
    source: Optional[str] = "POS_Sim"
    instructions: Optional[str] = None


class AssignGroupRequest(BaseModel):
    vehicle_code: Optional[str] = None


class BusinessAssumptionsUpdate(BaseModel):
    fleet_size: Optional[int] = Field(default=None, ge=1, le=500)
    avg_daily_deliveries: Optional[int] = Field(default=None, ge=1, le=5000)
    operating_km_per_shift: Optional[float] = Field(default=None, ge=0.0, le=5000.0)
    electricity_rate_inr_per_kwh: Optional[float] = Field(default=None, gt=0.0, le=100.0)
    petrol_price_inr_per_liter: Optional[float] = Field(default=None, gt=0.0, le=500.0)
    ev_efficiency_kwh_per_km: Optional[float] = Field(default=None, gt=0.005, le=1.0)
    petrol_liters_per_km: Optional[float] = Field(default=None, gt=0.005, le=0.5)
    ev_maintenance_inr_per_km: Optional[float] = Field(default=None, ge=0.0, le=50.0)
    petrol_maintenance_inr_per_km: Optional[float] = Field(default=None, ge=0.0, le=50.0)
    shifts_per_day: Optional[int] = Field(default=None, ge=1, le=6)
    operating_days_per_month: Optional[int] = Field(default=None, ge=1, le=31)
    operating_days_per_year: Optional[int] = Field(default=None, ge=1, le=366)


class AvailabilityRequest(BaseModel):
    availability: str
    reason: Optional[str] = None


class DeclineRequest(BaseModel):
    group_id: str
    reason: str


class AcceptRequest(BaseModel):
    group_id: str


class IssueRequest(BaseModel):
    issue_type: str
    note: str = ""


class DrainRequest(BaseModel):
    target_percent: float = Field(default=18.0, ge=5.0, le=100.0)


def _require_rider(user: User) -> User:
    if user.role != "rider":
        raise HTTPException(status_code=403, detail="Rider-only action. Managers supervise deliveries and cannot execute rider actions.")
    return user


@router.get("/dashboard")
def get_dashboard(db: Session = Depends(get_db), _user: User = Depends(require_manager)):
    return engine_store.build_dashboard(db)


@router.post("/orders/intake")
def intake_orders(payload: IntakeRequest = IntakeRequest(), db: Session = Depends(get_db), _user: User = Depends(require_manager)):
    custom = None
    if payload.customer_zone:
        custom = {
            "customer_zone": payload.customer_zone,
            "box_count": payload.box_count or 2,
            "source": payload.source or "API_Webhook",
            "instructions": payload.instructions or "Standard drop",
        }
        if payload.distance_from_shop_km is not None:
            custom["distance_from_shop_km"] = payload.distance_from_shop_km
        if payload.deadline_time:
            custom["deadline_time"] = payload.deadline_time
    try:
        created = engine_store.intake_orders(db, count=payload.count, custom_order=custom)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    return {"message": f"Received {len(created)} incoming order(s) via automated intake (simulated).", "orders": created, "dashboard": engine_store.build_dashboard(db)}


@router.post("/orders/group")
def group_orders(db: Session = Depends(get_db), _user: User = Depends(require_manager)):
    groups = engine_store.group_pending_orders(db)
    msg = f"Grouped waiting orders into {len(groups)} delivery cluster(s) using Nearest-Neighbor + 2-opt heuristic." if groups else "No ungrouped pending orders available to cluster right now."
    return {"message": msg, "groups": groups, "dashboard": engine_store.build_dashboard(db)}


@router.post("/groups/{group_id}/allocate")
def allocate_group(group_id: str, payload: AssignGroupRequest = AssignGroupRequest(), db: Session = Depends(get_db), _user: User = Depends(require_manager)):
    ok, msg = engine_store.allocate_group(db, group_id, payload.vehicle_code)
    if not ok:
        raise HTTPException(status_code=400, detail=msg)
    return {"message": msg, "dashboard": engine_store.build_dashboard(db)}


@router.post("/optimize")
def auto_dispatch(db: Session = Depends(get_db), _user: User = Depends(require_manager)):
    assigned, pending_notes = engine_store.auto_dispatch_all(db)
    msg = f"Smart dispatch offered {', '.join(assigned)} to eligible EVs & available riders." + (f" Held pending: {pending_notes[0]}" if pending_notes else "") if assigned else (pending_notes[0] if pending_notes else "No pending orders ready for dispatch right now.")
    return {"message": msg, "assigned": assigned, "pending_notes": pending_notes, "dashboard": engine_store.build_dashboard(db)}


@router.patch("/business/assumptions")
def update_business_assumptions(
    payload: BusinessAssumptionsUpdate,
    db: Session = Depends(get_db),
    _user: User = Depends(require_manager),
):
    updates = payload.model_dump(exclude_unset=True)
    # Treat operating_km_per_shift=0 as auto-derive (None)
    if "operating_km_per_shift" in updates and updates["operating_km_per_shift"] == 0:
        updates["operating_km_per_shift"] = None
    engine_store.update_business_assumptions(db, updates)
    return {"message": "Business assumptions updated and financial KPIs recalculated.", "dashboard": engine_store.build_dashboard(db)}


@router.post("/business/assumptions/reset")
def reset_business_assumptions(db: Session = Depends(get_db), _user: User = Depends(require_manager)):
    engine_store.update_business_assumptions(db, {}, reset=True)
    return {"message": "Business assumptions reset to Nagpur benchmark defaults.", "dashboard": engine_store.build_dashboard(db)}


@router.post("/vehicles/{code}/charge")
def charge_ev(code: str, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    if current_user.role == "rider" and f"E{current_user.assigned_vehicle_id}" != code.strip().upper():
        raise HTTPException(status_code=403, detail="You can only charge your assigned EV.")
    ok, msg = engine_store.charge_ev(db, code)
    if not ok:
        raise HTTPException(status_code=400, detail=msg)
    retry_pending_orders(db)
    return {"message": msg, "dashboard": engine_store.build_dashboard(db) if current_user.role == "manager" else None}


@router.post("/vehicles/{code}/drain-battery")
def drain_ev(code: str, payload: DrainRequest = DrainRequest(), db: Session = Depends(get_db), _user: User = Depends(require_manager)):
    ok, msg = engine_store.drain_ev(db, code, payload.target_percent)
    if not ok:
        raise HTTPException(status_code=400, detail=msg)
    return {"message": msg, "dashboard": engine_store.build_dashboard(db)}


@router.post("/rider/availability")
def update_availability(payload: AvailabilityRequest, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    _require_rider(current_user)
    ok, msg = engine_store.set_rider_availability(db, current_user, payload.availability, payload.reason)
    if not ok:
        raise HTTPException(status_code=400, detail=msg)
    return {"message": msg, "rider": engine_store.build_rider_view(db, current_user)}


@router.post("/rider/accept")
def accept_order(payload: AcceptRequest, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    _require_rider(current_user)
    ok, msg = engine_store.rider_accept(db, current_user, payload.group_id)
    if not ok:
        raise HTTPException(status_code=400, detail=msg)
    return {"message": msg, "rider": engine_store.build_rider_view(db, current_user)}


@router.post("/rider/decline")
def decline_order(payload: DeclineRequest, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    _require_rider(current_user)
    ok, msg = engine_store.rider_decline(db, current_user, payload.group_id, payload.reason)
    if not ok:
        raise HTTPException(status_code=400, detail=msg)
    return {"message": msg, "rider": engine_store.build_rider_view(db, current_user)}


@router.post("/rider/start-delivery")
def rider_start(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    _require_rider(current_user)
    ok, msg = engine_store.rider_start_delivery(db, current_user)
    if not ok:
        raise HTTPException(status_code=400, detail=msg)
    return {"message": msg, "rider": engine_store.build_rider_view(db, current_user)}


@router.post("/rider/confirm-arrival")
def rider_arrive(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    _require_rider(current_user)
    ok, msg = engine_store.rider_confirm_arrival(db, current_user)
    if not ok:
        raise HTTPException(status_code=400, detail=msg)
    return {"message": msg, "rider": engine_store.build_rider_view(db, current_user)}


@router.post("/rider/complete-delivery")
def rider_complete(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    _require_rider(current_user)
    ok, msg = engine_store.rider_complete_delivery(db, current_user)
    if not ok:
        raise HTTPException(status_code=400, detail=msg)
    return {"message": msg, "rider": engine_store.build_rider_view(db, current_user)}


@router.post("/rider/report-issue")
def rider_issue(payload: IssueRequest, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    _require_rider(current_user)
    ok, msg = engine_store.report_issue(db, current_user, payload.issue_type, payload.note)
    if not ok:
        raise HTTPException(status_code=400, detail=msg)
    return {"message": msg, "rider": engine_store.build_rider_view(db, current_user)}
