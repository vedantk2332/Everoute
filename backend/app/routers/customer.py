"""REST + WebSocket API router for the connected Customer / Rider / Manager EV delivery ecosystem."""

from typing import List, Optional

import jwt
from fastapi import APIRouter, Depends, HTTPException, Query, WebSocket, WebSocketDisconnect, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..customer_service import (
    BATTERY_SAFETY_RESERVE_PCT,
    CATALOG_ITEMS,
    DELIVERY_AREAS,
    PICKUP_STORES,
    cancel_customer_order,
    control_delivery_simulation,
    get_customer_dashboard,
    get_manager_customer_overview,
    get_rider_customer_requests,
    group_and_allocate_customer_orders,
    manager_assign_customer_order,
    manager_generate_route_for_order,
    manager_reassign_customer_order,
    place_customer_order,
    reset_customer_demo_data,
    retry_pending_orders,
    rider_accept_assignment,
    rider_reject_assignment,
    serialize_order,
    set_rider_online,
    update_order_status_by_rider,
)
from ..database import SessionLocal, get_db
from ..models import CustomerOrder, Notification, User
from ..security import ALGORITHM, SECRET_KEY, get_current_user, require_manager
from ..ws_hub import ws_hub

router = APIRouter(tags=["customer-ecosystem"])


class CartItemIn(BaseModel):
    item_name: str = Field(min_length=1, max_length=160)
    quantity: int = Field(ge=1, le=50)
    unit_price: float = Field(ge=0.0, le=100000.0)


class PlaceOrderRequest(BaseModel):
    customer_name: str = Field(min_length=1, max_length=120)
    customer_mobile: str = Field(min_length=5, max_length=32)
    pickup_name: str = Field(min_length=1, max_length=160)
    pickup_lat: Optional[float] = Field(default=None, ge=-90.0, le=90.0)
    pickup_lng: Optional[float] = Field(default=None, ge=-180.0, le=180.0)
    delivery_address: str = Field(min_length=3, max_length=240)
    delivery_area: str = Field(min_length=1, max_length=80)
    delivery_lat: Optional[float] = Field(default=None, ge=-90.0, le=90.0)
    delivery_lng: Optional[float] = Field(default=None, ge=-180.0, le=180.0)
    instructions: str = Field(default="", max_length=400)
    items: List[CartItemIn] = Field(min_length=1, max_length=25)
    auto_assign: bool = True


class RejectAssignmentRequest(BaseModel):
    reason: str = Field(default="Unavailable right now", max_length=200)


class OrderStatusRequest(BaseModel):
    status: str  # PICKUP_COMPLETED | OUT_FOR_DELIVERY | DELIVERED


class SimControlRequest(BaseModel):
    action: str  # start | pause | resume | step


class RiderOnlineRequest(BaseModel):
    is_online: bool


class ManagerAssignRequest(BaseModel):
    vehicle_code: Optional[str] = None


class ManagerReassignRequest(BaseModel):
    vehicle_code: Optional[str] = None
    reason: str = Field(default="Manager reassignment", max_length=200)


def _require_customer(user: User) -> User:
    if user.role != "customer":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Customer role required.")
    return user


def _require_rider_role(user: User) -> User:
    if user.role != "rider":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Rider role required.")
    return user


# ── Public Catalog (pickups, areas, sample menu) ─────────────────────────────
@router.get("/api/customer/catalog")
def get_catalog():
    return {
        "pickup_stores": PICKUP_STORES,
        "delivery_areas": DELIVERY_AREAS,
        "items": CATALOG_ITEMS,
        "battery_reserve_pct": BATTERY_SAFETY_RESERVE_PCT,
    }


# ── Customer Endpoints ───────────────────────────────────────────────────────
@router.get("/api/customer/dashboard")
def customer_dashboard(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    _require_customer(user)
    return get_customer_dashboard(db, user)


@router.get("/api/customer/orders")
def customer_orders(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    _require_customer(user)
    rows = (
        db.query(CustomerOrder)
        .filter(CustomerOrder.customer_id == user.user_id)
        .order_by(CustomerOrder.created_at.desc())
        .all()
    )
    return {"orders": [serialize_order(db, o) for o in rows]}


@router.get("/api/customer/orders/{order_code}")
def customer_order_detail(order_code: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    order = db.query(CustomerOrder).filter(CustomerOrder.order_code == order_code).first()
    if not order:
        raise HTTPException(status_code=404, detail="Order not found.")
    if user.role == "customer" and order.customer_id != user.user_id:
        raise HTTPException(status_code=403, detail="Not authorized to view this order.")
    if user.role == "rider" and order.assigned_rider_id != user.user_id:
        raise HTTPException(status_code=403, detail="Not authorized to view this order.")
    return serialize_order(db, order)


@router.post("/api/customer/orders", status_code=status.HTTP_201_CREATED)
def create_order(payload: PlaceOrderRequest, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    _require_customer(user)
    try:
        res = place_customer_order(
            db,
            customer=user,
            customer_name=payload.customer_name,
            customer_mobile=payload.customer_mobile,
            pickup_name=payload.pickup_name,
            delivery_address=payload.delivery_address,
            delivery_area=payload.delivery_area,
            instructions=payload.instructions,
            items=[it.model_dump() for it in payload.items],
            pickup_lat=payload.pickup_lat,
            pickup_lng=payload.pickup_lng,
            delivery_lat=payload.delivery_lat,
            delivery_lng=payload.delivery_lng,
            auto_assign=payload.auto_assign,
        )
        return res
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/api/customer/orders/{order_code}/cancel")
def cancel_order(order_code: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    _require_customer(user)
    try:
        return {"order": cancel_customer_order(db, user, order_code)}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/api/notifications/read-all")
def mark_notifications_read(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    q = db.query(Notification).filter(Notification.is_read.is_(False))
    if user.role == "manager":
        q = q.filter(Notification.role == "manager")
    else:
        q = q.filter(Notification.user_id == user.user_id)
    q.update({"is_read": True}, synchronize_session=False)
    db.commit()
    return {"ok": True}


# ── Rider Integration Endpoints ──────────────────────────────────────────────
@router.get("/api/customer/rider-requests")
def rider_requests(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    _require_rider_role(user)
    return get_rider_customer_requests(db, user)


@router.post("/api/customer/rider/online")
def rider_toggle_online(payload: RiderOnlineRequest, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    _require_rider_role(user)
    try:
        return set_rider_online(db, user, payload.is_online)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/api/customer/rider-requests/{assignment_id}/accept")
def accept_customer_order(assignment_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    _require_rider_role(user)
    try:
        return {"order": rider_accept_assignment(db, user, assignment_id), "message": "Order accepted! Ready to pick up and start delivery."}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/api/customer/rider-requests/{assignment_id}/reject")
def reject_customer_order(
    assignment_id: int,
    payload: RejectAssignmentRequest = RejectAssignmentRequest(),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    _require_rider_role(user)
    try:
        return rider_reject_assignment(db, user, assignment_id, payload.reason)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/api/customer/rider-orders/{order_code}/status")
def set_customer_order_status(
    order_code: str,
    payload: OrderStatusRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    _require_rider_role(user)
    try:
        return {"order": update_order_status_by_rider(db, user, order_code, payload.status)}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/api/customer/rider-orders/{order_code}/simulation")
def sim_customer_order(
    order_code: str,
    payload: SimControlRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    _require_rider_role(user)
    try:
        return {"order": control_delivery_simulation(db, user, order_code, payload.action)}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


# ── Manager Ecosystem Integration Endpoints ──────────────────────────────────
@router.get("/api/customer/manager-orders")
def manager_customer_orders(db: Session = Depends(get_db), _user: User = Depends(require_manager)):
    return get_manager_customer_overview(db)


@router.post("/api/customer/manager-orders/retry-pending")
def manager_retry_pending(db: Session = Depends(get_db), _user: User = Depends(require_manager)):
    count = retry_pending_orders(db)
    return {"assigned_count": count, "overview": get_manager_customer_overview(db)}


@router.post("/api/customer/manager-orders/group-and-allocate")
def manager_group_allocate(db: Session = Depends(get_db), _user: User = Depends(require_manager)):
    res = group_and_allocate_customer_orders(db)
    res["overview"] = get_manager_customer_overview(db)
    return res


@router.post("/api/customer/manager-orders/{order_code}/assign")
def manager_assign_order(
    order_code: str,
    payload: ManagerAssignRequest = ManagerAssignRequest(),
    db: Session = Depends(get_db),
    _user: User = Depends(require_manager),
):
    try:
        res = manager_assign_customer_order(db, order_code, preferred_ev_code=payload.vehicle_code)
        res["overview"] = get_manager_customer_overview(db)
        return res
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/api/customer/manager-orders/{order_code}/generate-route")
def manager_generate_route(
    order_code: str,
    db: Session = Depends(get_db),
    _user: User = Depends(require_manager),
):
    try:
        res = manager_generate_route_for_order(db, order_code)
        res["overview"] = get_manager_customer_overview(db)
        return res
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/api/customer/manager-orders/{order_code}/reassign")
def manager_reassign_order(
    order_code: str,
    payload: ManagerReassignRequest = ManagerReassignRequest(),
    db: Session = Depends(get_db),
    _user: User = Depends(require_manager),
):
    try:
        res = manager_reassign_customer_order(
            db, order_code, preferred_ev_code=payload.vehicle_code, reason=payload.reason
        )
        res["overview"] = get_manager_customer_overview(db)
        return res
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/api/customer/demo/reset")
def manager_reset_customer_demo(db: Session = Depends(get_db), _user: User = Depends(require_manager)):
    return {"message": "Customer delivery demo data reset.", "overview": reset_customer_demo_data(db)}


# ── Authenticated Real-Time WebSocket ────────────────────────────────────────
@router.websocket("/ws")
async def websocket_endpoint(ws: WebSocket, token: Optional[str] = Query(default=None)):
    if not token:
        await ws.close(code=4401)
        return
    try:
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
        user_id = int(payload.get("sub", ""))
    except (jwt.PyJWTError, ValueError):
        await ws.close(code=4401)
        return

    db = SessionLocal()
    try:
        user = db.query(User).filter(User.user_id == user_id).first()
        if not user:
            await ws.close(code=4401)
            return
        uid, role = user.user_id, user.role
    finally:
        db.close()

    await ws_hub.connect(ws, uid, role)
    try:
        while True:
            # Keep connection alive; ignore client pings gracefully
            await ws.receive_text()
    except WebSocketDisconnect:
        ws_hub.disconnect(ws)
    except Exception:
        ws_hub.disconnect(ws)
