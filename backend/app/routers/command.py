"""API Router for Everoute Command Centre Intelligence features."""

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import User
from ..reliability_service import (
    approve_backup_plan,
    build_smart_dispatch_recommendations,
    compute_reliability_analytics,
    generate_backup_plans_for_station,
    list_backup_plans,
    list_station_reliability,
    run_disruption_scenario,
    update_station_status,
)
from ..security import get_current_user, require_manager

router = APIRouter(prefix="/api/command", tags=["command-centre"])


class StationStatusUpdateRequest(BaseModel):
    reliability_status: str  # VERIFIED_USABLE | REPORTED_FAULTY | UNKNOWN_STATUS
    note: str = Field(default="", max_length=300)
    source: str = Field(default="Manager Verification", max_length=80)
    estimated_wait_min: Optional[int] = Field(default=None, ge=0, le=120)


class BackupDecisionRequest(BaseModel):
    decision: str = "approve"  # approve | dismiss


class DisruptionRequest(BaseModel):
    scenario: str  # station_failure | low_battery | charging_queue | urgent_delivery | rider_unavailable


@router.get("/stations")
def get_stations(db: Session = Depends(get_db), _user: User = Depends(get_current_user)):
    return list_station_reliability(db)


@router.post("/stations/{station_code}/status")
def set_station_status(
    station_code: str,
    payload: StationStatusUpdateRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    if user.role not in ("manager", "rider"):
        raise HTTPException(status_code=403, detail="Only managers or riders can update charging station status.")
    try:
        return update_station_status(
            db,
            station_code=station_code,
            new_status=payload.reliability_status,
            reporter_name=user.name,
            source=payload.source or f"{user.role.title()} Report ({user.name})",
            note=payload.note,
            estimated_wait_min=payload.estimated_wait_min,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.get("/dispatch")
def get_smart_dispatch(db: Session = Depends(get_db), _user: User = Depends(require_manager)):
    return build_smart_dispatch_recommendations(db)


@router.get("/backup-plans")
def get_backup_plans(db: Session = Depends(get_db), _user: User = Depends(require_manager)):
    return {"plans": list_backup_plans(db)}


@router.post("/backup-plans/generate")
def trigger_backup_plans(station_code: Optional[str] = None, db: Session = Depends(get_db), _user: User = Depends(require_manager)):
    generated = generate_backup_plans_for_station(db, station_code)
    return {"generated": generated, "plans": list_backup_plans(db)}


@router.post("/backup-plans/{plan_id}/decision")
def decide_backup_plan(
    plan_id: int,
    payload: BackupDecisionRequest,
    db: Session = Depends(get_db),
    _user: User = Depends(require_manager),
):
    try:
        plan = approve_backup_plan(db, plan_id, decision=payload.decision)
        return {"plan": plan, "plans": list_backup_plans(db)}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/disruption/run")
def run_disruption(payload: DisruptionRequest, db: Session = Depends(get_db), _user: User = Depends(require_manager)):
    try:
        return run_disruption_scenario(db, payload.scenario)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.get("/analytics")
def get_command_analytics(db: Session = Depends(get_db), _user: User = Depends(require_manager)):
    return compute_reliability_analytics(db)
