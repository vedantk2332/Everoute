"""SQLAlchemy ORM models — shared persistent database for Manager, Rider & Customer dashboards."""

from datetime import datetime, timezone
from sqlalchemy import (
    Boolean,
    Column,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
)
from sqlalchemy.orm import relationship

from .database import Base


class Vehicle(Base):
    __tablename__ = "vehicles"

    vehicle_id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    model_name = Column(String(120), nullable=False)
    max_payload_boxes = Column(Integer, nullable=False)
    battery_capacity_kwh = Column(Float, nullable=False)
    current_soc_percent = Column(Float, nullable=False)
    efficiency_kwh_per_km = Column(Float, nullable=False)
    health_status = Column(String(32), nullable=False, default="Optimal")  # Optimal | Good | Degraded
    status = Column(String(32), nullable=False, default="Available")  # Available | Out for Delivery | Charging | Low Battery Hold

    riders = relationship("User", back_populates="assigned_vehicle")
    deliveries = relationship("Delivery", back_populates="assigned_vehicle")
    routes = relationship("Route", back_populates="vehicle", cascade="all, delete-orphan")
    charging_schedules = relationship("ChargingSchedule", back_populates="vehicle", cascade="all, delete-orphan")


class User(Base):
    __tablename__ = "users"

    user_id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    name = Column(String(100), nullable=False)
    email = Column(String(160), unique=True, index=True, nullable=False)
    phone = Column(String(32), nullable=True)
    password_hash = Column(String(256), nullable=False)
    role = Column(String(20), nullable=False)  # manager | rider | customer
    assigned_vehicle_id = Column(Integer, ForeignKey("vehicles.vehicle_id", ondelete="SET NULL"), nullable=True)

    assigned_vehicle = relationship("Vehicle", back_populates="riders")
    customer_orders = relationship("CustomerOrder", back_populates="customer", foreign_keys="CustomerOrder.customer_id")


class Delivery(Base):
    __tablename__ = "deliveries"

    delivery_id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    customer_zone = Column(String(64), nullable=False)
    distance_from_shop_km = Column(Float, nullable=False)
    box_count = Column(Integer, nullable=False)
    deadline_time = Column(String(16), nullable=False)  # HH:MM (24h local shift clock)
    status = Column(String(32), nullable=False, default="Pending")  # Pending | Assigned | Out for Delivery | Delivered
    assigned_vehicle_id = Column(Integer, ForeignKey("vehicles.vehicle_id", ondelete="SET NULL"), nullable=True)
    route_sequence_order = Column(Integer, nullable=True)

    assigned_vehicle = relationship("Vehicle", back_populates="deliveries")


class Route(Base):
    __tablename__ = "routes"

    route_id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    vehicle_id = Column(Integer, ForeignKey("vehicles.vehicle_id", ondelete="CASCADE"), nullable=False)
    total_distance_km = Column(Float, nullable=False)
    estimated_energy_kwh = Column(Float, nullable=False)
    estimated_battery_drop_percent = Column(Float, nullable=False)
    is_optimized = Column(Boolean, nullable=False, default=True)
    created_at = Column(DateTime, nullable=False, default=lambda: datetime.now(timezone.utc))

    vehicle = relationship("Vehicle", back_populates="routes")


class ChargingStation(Base):
    __tablename__ = "charging_stations"

    station_id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    station_name = Column(String(120), nullable=False)
    location = Column(String(160), nullable=False)
    total_ports = Column(Integer, nullable=False)
    charger_type = Column(String(32), nullable=False)  # AC_Standard | DC_Fast
    power_kw = Column(Float, nullable=False)

    schedules = relationship("ChargingSchedule", back_populates="station", cascade="all, delete-orphan")


class ChargingSchedule(Base):
    __tablename__ = "charging_schedules"

    schedule_id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    vehicle_id = Column(Integer, ForeignKey("vehicles.vehicle_id", ondelete="CASCADE"), nullable=False)
    station_id = Column(Integer, ForeignKey("charging_stations.station_id", ondelete="CASCADE"), nullable=False)
    port_number = Column(Integer, nullable=False)
    start_time = Column(String(16), nullable=False)  # HH:MM
    end_time = Column(String(16), nullable=False)  # HH:MM
    start_soc_percent = Column(Float, nullable=False)
    target_soc_percent = Column(Float, nullable=False)
    status = Column(String(32), nullable=False, default="Scheduled")  # Scheduled | Charging | Completed | Cancelled

    vehicle = relationship("Vehicle", back_populates="charging_schedules")
    station = relationship("ChargingStation", back_populates="schedules")


# ── Connected Customer / Rider / Manager EV Delivery Ecosystem ───────────────

class CustomerOrder(Base):
    __tablename__ = "customer_orders"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    order_code = Column(String(32), unique=True, index=True, nullable=False)  # e.g., EV-2041
    customer_id = Column(Integer, ForeignKey("users.user_id", ondelete="CASCADE"), nullable=False)
    customer_name = Column(String(120), nullable=False)
    customer_mobile = Column(String(32), nullable=False)

    pickup_name = Column(String(160), nullable=False)
    pickup_lat = Column(Float, nullable=False)
    pickup_lng = Column(Float, nullable=False)

    delivery_address = Column(String(240), nullable=False)
    delivery_area = Column(String(80), nullable=False)
    delivery_lat = Column(Float, nullable=False)
    delivery_lng = Column(Float, nullable=False)
    instructions = Column(Text, nullable=False, default="")

    total_amount = Column(Float, nullable=False, default=0.0)
    status = Column(String(40), nullable=False, default="ORDER_PLACED")
    # ORDER_PLACED | FINDING_RIDER | RIDER_ASSIGNED | ORDER_ACCEPTED | PICKUP_COMPLETED | OUT_FOR_DELIVERY | DELIVERED | RIDER_REJECTED | ASSIGNMENT_FAILED | ORDER_CANCELLED

    assigned_rider_id = Column(Integer, ForeignKey("users.user_id", ondelete="SET NULL"), nullable=True)
    assigned_vehicle_id = Column(Integer, ForeignKey("vehicles.vehicle_id", ondelete="SET NULL"), nullable=True)

    distance_km = Column(Float, nullable=False, default=0.0)
    remaining_distance_km = Column(Float, nullable=False, default=0.0)
    eta_minutes = Column(Integer, nullable=False, default=15)
    progress_percent = Column(Float, nullable=False, default=0.0)

    sim_running = Column(Boolean, nullable=False, default=False)
    sim_paused = Column(Boolean, nullable=False, default=False)
    approaching_notified = Column(Boolean, nullable=False, default=False)

    route_json = Column(Text, nullable=False, default="[]")  # JSON list of {lat, lng, label}
    group_code = Column(String(32), nullable=True)  # e.g., CGRP-1 when grouped with nearby compatible orders
    stop_sequence = Column(Integer, nullable=True)  # 1, 2, 3 delivery sequence in group
    status_note = Column(String(240), nullable=False, default="")

    created_at = Column(DateTime, nullable=False, default=lambda: datetime.now(timezone.utc))
    updated_at = Column(DateTime, nullable=False, default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc))

    customer = relationship("User", back_populates="customer_orders", foreign_keys=[customer_id])
    rider = relationship("User", foreign_keys=[assigned_rider_id])
    vehicle = relationship("Vehicle", foreign_keys=[assigned_vehicle_id])
    items = relationship("CustomerOrderItem", back_populates="order", cascade="all, delete-orphan")
    assignments = relationship("RiderAssignment", back_populates="order", cascade="all, delete-orphan")


class CustomerOrderItem(Base):
    __tablename__ = "customer_order_items"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    order_id = Column(Integer, ForeignKey("customer_orders.id", ondelete="CASCADE"), nullable=False)
    item_name = Column(String(160), nullable=False)
    quantity = Column(Integer, nullable=False, default=1)
    unit_price = Column(Float, nullable=False, default=0.0)
    line_total = Column(Float, nullable=False, default=0.0)

    order = relationship("CustomerOrder", back_populates="items")


class RiderAssignment(Base):
    __tablename__ = "rider_assignments"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    order_id = Column(Integer, ForeignKey("customer_orders.id", ondelete="CASCADE"), nullable=False)
    rider_user_id = Column(Integer, ForeignKey("users.user_id", ondelete="CASCADE"), nullable=False)
    vehicle_id = Column(Integer, ForeignKey("vehicles.vehicle_id", ondelete="SET NULL"), nullable=True)

    distance_to_pickup_km = Column(Float, nullable=False, default=0.0)
    battery_at_assignment = Column(Float, nullable=False, default=0.0)
    required_battery_pct = Column(Float, nullable=False, default=0.0)

    status = Column(String(32), nullable=False, default="PENDING")  # PENDING | ACCEPTED | REJECTED | CANCELLED | COMPLETED
    reason = Column(String(240), nullable=False, default="")

    created_at = Column(DateTime, nullable=False, default=lambda: datetime.now(timezone.utc))
    updated_at = Column(DateTime, nullable=False, default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc))

    order = relationship("CustomerOrder", back_populates="assignments")
    rider = relationship("User", foreign_keys=[rider_user_id])
    vehicle = relationship("Vehicle", foreign_keys=[vehicle_id])


class RiderLocation(Base):
    __tablename__ = "rider_locations"

    rider_user_id = Column(Integer, ForeignKey("users.user_id", ondelete="CASCADE"), primary_key=True)
    vehicle_id = Column(Integer, ForeignKey("vehicles.vehicle_id", ondelete="SET NULL"), nullable=True)
    lat = Column(Float, nullable=False)
    lng = Column(Float, nullable=False)
    is_online = Column(Boolean, nullable=False, default=True)  # Duty availability toggle
    session_active = Column(Boolean, nullable=False, default=False)  # Auth login session (separate from availability/assignment!)
    availability = Column(String(32), nullable=False, default="AVAILABLE")  # AVAILABLE | BUSY | OFFLINE
    active_order_code = Column(String(32), nullable=True)
    updated_at = Column(DateTime, nullable=False, default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc))


class Notification(Base):
    __tablename__ = "notifications"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    user_id = Column(Integer, ForeignKey("users.user_id", ondelete="CASCADE"), nullable=True)
    role = Column(String(20), nullable=False)  # customer | rider | manager
    order_code = Column(String(32), nullable=True)
    title = Column(String(120), nullable=False)
    message = Column(Text, nullable=False)
    level = Column(String(20), nullable=False, default="info")  # info | success | warning | error
    is_read = Column(Boolean, nullable=False, default=False)
    created_at = Column(DateTime, nullable=False, default=lambda: datetime.now(timezone.utc))


# ── Charging Station Reliability Intelligence & Backup Replanning ────────────

class StationReliability(Base):
    __tablename__ = "station_reliability"

    station_code = Column(String(24), primary_key=True)  # CS-1, CS-2, CS-3, CS-4
    station_name = Column(String(140), nullable=False)
    location = Column(String(180), nullable=False)
    lat = Column(Float, nullable=False)
    lng = Column(Float, nullable=False)
    total_ports = Column(Integer, nullable=False, default=2)
    charger_type = Column(String(32), nullable=False, default="AC_Standard")
    power_kw = Column(Float, nullable=False, default=3.3)
    connectors = Column(String(120), nullable=False, default="Type 2")  # e.g., "CCS2, Type 2"
    reliability_status = Column(String(32), nullable=False, default="UNKNOWN_STATUS")
    # VERIFIED_USABLE | REPORTED_FAULTY | UNKNOWN_STATUS
    estimated_wait_min = Column(Integer, nullable=False, default=5)
    confidence_pct = Column(Integer, nullable=False, default=50)
    last_verified_at = Column(DateTime, nullable=True)
    report_source = Column(String(80), nullable=False, default="Simulated seed")
    status_reason = Column(String(260), nullable=False, default="")
    updated_at = Column(DateTime, nullable=False, default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc))


class StationReport(Base):
    __tablename__ = "station_reports"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    station_code = Column(String(24), ForeignKey("station_reliability.station_code", ondelete="CASCADE"), nullable=False)
    new_status = Column(String(32), nullable=False)
    source = Column(String(80), nullable=False)
    reporter_name = Column(String(100), nullable=False, default="System")
    note = Column(Text, nullable=False, default="")
    created_at = Column(DateTime, nullable=False, default=lambda: datetime.now(timezone.utc))


class BackupPlan(Base):
    __tablename__ = "backup_plans"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    vehicle_code = Column(String(16), nullable=False)
    rider_name = Column(String(100), nullable=False, default="")
    order_code = Column(String(32), nullable=True)
    original_station_code = Column(String(24), nullable=False)
    original_station_name = Column(String(140), nullable=False)
    alternative_station_code = Column(String(24), nullable=True)
    alternative_station_name = Column(String(140), nullable=True)
    original_distance_km = Column(Float, nullable=False, default=0.0)
    revised_distance_km = Column(Float, nullable=False, default=0.0)
    extra_distance_km = Column(Float, nullable=False, default=0.0)
    estimated_delay_min = Column(Integer, nullable=False, default=0)
    vehicle_battery_pct = Column(Float, nullable=False, default=0.0)
    battery_feasible = Column(Boolean, nullable=False, default=True)
    status = Column(String(24), nullable=False, default="PENDING_APPROVAL")  # PENDING_APPROVAL | APPROVED | DISMISSED | NO_ALTERNATIVE
    explanation = Column(Text, nullable=False, default="")
    created_at = Column(DateTime, nullable=False, default=lambda: datetime.now(timezone.utc))
    approved_at = Column(DateTime, nullable=True)
