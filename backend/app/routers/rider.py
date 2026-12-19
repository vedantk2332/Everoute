"""Rider Dashboard read endpoint (strictly synchronized with single source of truth)."""

from typing import Optional

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import User
from ..platform_engine import engine_store
from ..security import get_current_user

router = APIRouter(prefix="/api/rider", tags=["rider"])


@router.get("/me")
def get_rider_view(
    vehicle_code: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return engine_store.build_rider_view(db, current_user, preview_ev_code=vehicle_code)
