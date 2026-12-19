"""Guided Interactive Simulation Mode endpoints (separate from Working Mode)."""

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import User
from ..platform_engine import engine_store
from ..security import require_manager
from ..seed import seed_database

router = APIRouter(prefix="/api", tags=["simulation"])


@router.post("/simulation/start")
def sim_start(db: Session = Depends(get_db), _user: User = Depends(require_manager)):
    engine_store.ensure_ready(db)
    engine_store.sim_mode_active = True
    engine_store.sim_running = True
    engine_store.log_event(
        "Guided Simulation started — active deliveries (On Delivery) are advancing along Nagpur routes.",
        level="info", category="simulation",
    )
    engine_store.save()
    return {"message": "Guided Simulation started.", "dashboard": engine_store.build_dashboard(db)}


@router.post("/simulation/pause")
def sim_pause(db: Session = Depends(get_db), _user: User = Depends(require_manager)):
    engine_store.ensure_ready(db)
    engine_store.sim_running = False
    engine_store.log_event("Simulation paused.", level="info", category="simulation")
    engine_store.save()
    return {"message": "Simulation paused.", "dashboard": engine_store.build_dashboard(db)}


@router.post("/simulation/resume")
def sim_resume(db: Session = Depends(get_db), _user: User = Depends(require_manager)):
    engine_store.ensure_ready(db)
    engine_store.sim_mode_active = True
    engine_store.sim_running = True
    engine_store.log_event("Simulation resumed.", level="info", category="simulation")
    engine_store.save()
    return {"message": "Simulation resumed.", "dashboard": engine_store.build_dashboard(db)}


@router.post("/simulation/step")
def sim_step(
    auto: bool = Query(default=False),
    db: Session = Depends(get_db),
    _user: User = Depends(require_manager),
):
    res = engine_store.step_simulation(db, force=not auto)
    msg = (
        f"Step #{res['tick']}: moved {', '.join(res['moved'])}"
        + (f" · Arrived: {', '.join(res['arrived'])}" if res["arrived"] else "")
        if res["moved"]
        else (
            "Skipped duplicate tick (cooldown active)."
            if res.get("throttled")
            else "No EVs are currently On Delivery. Riders must accept and start deliveries first."
        )
    )
    return {"message": msg, "step": res, "dashboard": engine_store.build_dashboard(db)}


@router.post("/simulation/exit")
def sim_exit(db: Session = Depends(get_db), _user: User = Depends(require_manager)):
    engine_store.ensure_ready(db)
    engine_store.sim_mode_active = False
    engine_store.sim_running = False
    engine_store.log_event("Exited Guided Simulation Mode — returned to normal Operational Working Mode.", level="info", category="simulation")
    engine_store.save()
    return {"message": "Returned to normal Working Mode.", "dashboard": engine_store.build_dashboard(db)}


@router.post("/simulation/restart")
@router.post("/simulation/reset")
@router.post("/demo/reset")
def sim_reset(db: Session = Depends(get_db), _user: User = Depends(require_manager)):
    seed_database(db, force_reset=True)
    engine_store.init_state(db, is_demo_reset=True)
    return {
        "message": "Demo data reset cleanly: E1 & E2 On Delivery, E3 awaiting rider acceptance, E4 Available, E5 Low Battery (18%).",
        "dashboard": engine_store.build_dashboard(db),
    }
