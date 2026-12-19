"""Authentication endpoints: login, logout (session tracking), customer registration and current-user inspection."""

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from ..database import get_db
from ..domain import vehicle_code
from ..models import RiderLocation, User
from ..schemas import LoginRequest, LoginResponse, RegisterRequest, UserOut
from ..security import create_access_token, get_current_user, hash_password, verify_password
from ..ws_hub import ws_hub

router = APIRouter(prefix="/api/auth", tags=["auth"])


def serialize_user(user: User) -> UserOut:
    return UserOut(
        user_id=user.user_id,
        name=user.name,
        email=user.email,
        phone=getattr(user, "phone", None),
        role=user.role,
        assigned_vehicle_id=user.assigned_vehicle_id,
        assigned_vehicle_code=vehicle_code(user.assigned_vehicle_id) if user.assigned_vehicle_id else None,
    )


@router.post("/login", response_model=LoginResponse)
def login(payload: LoginRequest, db: Session = Depends(get_db)):
    email = payload.email.strip().lower()
    user = db.query(User).filter(User.email == email).first()
    if not user or not verify_password(payload.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password",
        )
    if user.role == "rider":
        rloc = db.query(RiderLocation).filter(RiderLocation.rider_user_id == user.user_id).first()
        if rloc:
            rloc.session_active = True
            db.commit()
        ws_hub.broadcast(
            "ecosystem_update",
            {"event": "rider_session", "rider_id": user.user_id, "session_active": True},
            roles={"manager"},
            user_ids={user.user_id},
        )
    token = create_access_token(user)
    return LoginResponse(access_token=token, user=serialize_user(user))


@router.post("/logout")
def logout(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    """Record auth session sign-out WITHOUT modifying availability, active assignment or delivery status."""
    if current_user.role == "rider":
        rloc = db.query(RiderLocation).filter(RiderLocation.rider_user_id == current_user.user_id).first()
        if rloc:
            rloc.session_active = False
            db.commit()
        ws_hub.broadcast(
            "ecosystem_update",
            {"event": "rider_session", "rider_id": current_user.user_id, "session_active": False},
            roles={"manager"},
        )
    return {"ok": True, "role": current_user.role}


@router.post("/register", response_model=LoginResponse, status_code=status.HTTP_201_CREATED)
def register(payload: RegisterRequest, db: Session = Depends(get_db)):
    email = payload.email.strip().lower()
    if "@" not in email or "." not in email.split("@")[-1]:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Please enter a valid email address.")
    existing = db.query(User).filter(User.email == email).first()
    if existing:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="An account with this email already exists.")
    user = User(
        name=payload.name.strip(),
        email=email,
        phone=payload.phone.strip(),
        password_hash=hash_password(payload.password),
        role="customer",
        assigned_vehicle_id=None,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    token = create_access_token(user)
    return LoginResponse(access_token=token, user=serialize_user(user))


@router.get("/me", response_model=UserOut)
def me(current_user: User = Depends(get_current_user)):
    return serialize_user(current_user)
