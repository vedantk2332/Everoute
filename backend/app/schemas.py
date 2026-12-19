"""Pydantic v2 request/response schemas for Everoute Fleet API."""

from datetime import datetime
from typing import Any, List, Optional
from pydantic import BaseModel, ConfigDict, Field


class LoginRequest(BaseModel):
    email: str
    password: str


class RegisterRequest(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    phone: str = Field(min_length=7, max_length=32)
    email: str = Field(min_length=5, max_length=160)
    password: str = Field(min_length=6, max_length=128)


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    user_id: int
    name: str
    email: str
    phone: Optional[str] = None
    role: str
    assigned_vehicle_id: Optional[int] = None
    assigned_vehicle_code: Optional[str] = None


class LoginResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserOut


class VehicleOut(BaseModel):
    vehicle_id: int
    code: str
    model_name: str
    max_payload_boxes: int
    battery_capacity_kwh: float
    current_soc_percent: float
    efficiency_kwh_per_km: float
    health_status: str
    status: str
    safe_range_km: float
    total_range_km: float
    assigned_rider_name: Optional[str] = None
    in_healthy_zone: bool
    needs_charging: bool


class VehiclePatch(BaseModel):
    status: Optional[str] = None
    current_soc_percent: Optional[float] = Field(default=None, ge=0, le=100)


class DeliveryCreate(BaseModel):
    customer_zone: str
    distance_from_shop_km: float = Field(gt=0.2, le=20.0)
    box_count: int = Field(ge=1, le=16)
    deadline_time: str


class DeliveryOut(BaseModel):
    delivery_id: int
    customer_zone: str
    distance_from_shop_km: float
    box_count: int
    deadline_time: str
    status: str
    assigned_vehicle_id: Optional[int] = None
    assigned_vehicle_code: Optional[str] = None
    route_sequence_order: Optional[int] = None
    lat: float
    lng: float


class RouteOut(BaseModel):
    route_id: int
    vehicle_id: int
    vehicle_code: str
    model_name: str
    total_distance_km: float
    estimated_energy_kwh: float
    estimated_battery_drop_percent: float
    is_optimized: bool
    created_at: datetime
    stops: List[int] = []
    zone: Optional[str] = None
    legs: List[dict[str, Any]] = []


class ChargingStationOut(BaseModel):
    station_id: int
    station_name: str
    location: str
    total_ports: int
    charger_type: str
    power_kw: float
    lat: float
    lng: float
    active_ports: int
    offline_ports: List[int] = []


class ChargingScheduleOut(BaseModel):
    schedule_id: int
    vehicle_id: int
    vehicle_code: str
    model_name: str
    station_id: int
    station_name: str
    charger_type: str
    power_kw: float
    port_number: int
    start_time: str
    end_time: str
    start_soc_percent: float
    target_soc_percent: float
    duration_minutes: int
    energy_to_add_kwh: float
    status: str
    reason: Optional[str] = None


class AssignmentReasoning(BaseModel):
    batch_id: str
    zone: str
    delivery_ids: List[int]
    total_boxes: int
    deadline_time: str
    vehicle_id: int
    vehicle_code: str
    model_name: str
    route_distance_km: float
    estimated_energy_kwh: float
    estimated_battery_drop_percent: float
    start_soc_percent: float
    projected_end_soc_percent: float
    trip_number: int
    depart_time: str
    eta_return_time: str
    reasoning: str
    rejected_candidates: List[dict[str, str]] = []
    stop_sequence: List[dict[str, Any]] = []


class MetricsSnapshot(BaseModel):
    total_energy_kwh: float
    total_distance_km: float
    avg_dod_percent: float
    charger_wait_minutes: int
    port_conflicts: int
    estimated_cost_inr: float
    battery_health_score: float


class ComparisonOut(BaseModel):
    is_optimized: bool
    before: MetricsSnapshot
    after: MetricsSnapshot
    energy_saved_kwh: float
    energy_saved_percent: float
    distance_saved_km: float
    dod_improvement_percent: float
    cost_saved_inr: float
    conflicts_eliminated: int


class SustainabilityOut(BaseModel):
    co2_avoided_vs_petrol_kg: float
    co2_grid_emitted_kg: float
    net_co2_saved_kg: float
    petrol_liters_saved: float
    fuel_cost_saved_inr: float
    optimization_energy_saved_kwh: float
    trees_equivalent_monthly: float


class OptimizeResponse(BaseModel):
    status: str
    timestamp: str
    scenario_flags: dict[str, Any]
    comparison: ComparisonOut
    sustainability: SustainabilityOut
    assignments: List[AssignmentReasoning]
    charging_schedules: List[ChargingScheduleOut]
    routes: List[RouteOut]
    unassigned_deliveries: List[int]
    charging_queue_notes: List[str]
    conflicts_detected: int
