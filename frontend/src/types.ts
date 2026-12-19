export type UserRole = 'manager' | 'rider' | 'customer';

export interface User {
  user_id: number;
  name: string;
  email: string;
  phone?: string | null;
  role: UserRole;
  assigned_vehicle_id: number | null;
  assigned_vehicle_code: string | null;
}

export interface GeoPoint {
  lat: number;
  lng: number;
  label?: string;
  name?: string;
  address?: string;
  order_id?: number;
  order_code?: string;
  role?: 'start' | 'pickup' | 'destination' | string;
}

export interface SimVehicle {
  vehicle_id: number;
  code: string;
  model_name: string;
  max_payload_boxes: number;
  battery_capacity_kwh: number;
  initial_battery_percent: number;
  current_battery_percent: number;
  efficiency_kwh_per_km: number;
  consumption_pct_per_km: number;
  estimated_consumed_kwh: number;
  estimated_consumed_pct: number;
  status: string;
  rider_name: string;
  rider_availability: string;
  rider_availability_reason: string | null;
  route_color: string;
  group_id: string | null;
  assigned_order_ids?: number[];
  eta_minutes?: number;
  eta_time?: string | null;
  progress_percent: number;
  total_distance_km: number;
  distance_travelled_km: number;
  remaining_distance_km: number;
  previous_location: GeoPoint;
  current_location: GeoPoint;
  destination: GeoPoint | null;
  route_waypoints: GeoPoint[];
  assignment_reason: string | null;
  low_battery_warning: boolean;
  low_battery_reason: string | null;
}

export interface RiderRecord {
  user_id: number;
  name: string;
  assigned_vehicle_id: number | null;
  assigned_vehicle_code: string | null;
  availability: string;
  availability_reason: string | null;
  completed_count: number;
  accepted_count: number;
  declined_count: number;
  distance_km: number;
}

export interface OrderRecord {
  delivery_id: number;
  customer_zone: string;
  address: string;
  lat: number;
  lng: number;
  distance_from_shop_km: number;
  box_count: number;
  deadline_time: string;
  status: string;
  lifecycle: string;
  source: string;
  instructions: string;
  group_id: string | null;
  sequence_index: number | null;
  assigned_vehicle_code: string | null;
  assignment_reason: string | null;
}

export interface DecisionCandidateRow {
  vehicle_code: string;
  model_name: string;
  rider_name: string;
  rider_availability: string;
  current_soc_percent: number;
  distance_to_hub_km: number;
  est_outbound_kwh: number;
  est_outbound_drop_pct: number;
  est_round_trip_kwh: number;
  est_round_trip_drop_pct: number;
  est_remaining_soc_pct: number;
  min_required_soc_pct: number;
  max_payload_boxes: number;
  required_boxes: number;
  checks: {
    vehicle_available: boolean;
    rider_available: boolean;
    battery_above_threshold: boolean;
    payload_ok: boolean;
    round_trip_reserve_ok: boolean;
    deadline_feasible: boolean;
  };
  passed: boolean;
  selected: boolean;
  rejection_reasons: string[];
}

export interface OrderGroup {
  group_id: string;
  order_ids: number[];
  original_order_ids?: number[];
  zones: string[];
  total_boxes: number;
  total_distance_km: number;
  return_to_hub_km?: number;
  round_trip_distance_km?: number;
  naive_distance_km: number;
  separate_round_trip_km?: number;
  original_sequence_round_trip_km?: number;
  distance_saved_km?: number;
  reduction_pct?: number;
  estimated_duration_minutes?: number;
  earliest_deadline?: string;
  eta_time?: string;
  deadline_feasible?: boolean;
  optimization_method?: string;
  waypoints: GeoPoint[];
  vehicle_code: string | null;
  rider_name: string | null;
  explanation: string;
  decision_summary?: string | null;
  decision_matrix?: DecisionCandidateRow[];
}

export interface ChargingStation {
  station_id: number;
  station_name: string;
  location: string;
  total_ports: number;
  charger_type: string;
  power_kw: number;
  lat: number;
  lng: number;
}

export interface ChargingSlot {
  schedule_id: number;
  vehicle_code: string;
  station_name: string;
  port_number: number;
  start_time: string;
  end_time: string;
  start_soc_percent: number;
  target_soc_percent: number;
  status: string;
}

export interface SystemEvent {
  id: number;
  timestamp: string;
  level: 'info' | 'success' | 'warning' | 'error';
  category: string;
  vehicle_code: string | null;
  order_id: number | null;
  group_id: string | null;
  rider_id: number | null;
  message: string;
}

export interface IssueRecord {
  id: number;
  timestamp: string;
  rider_id: number;
  rider_name: string;
  vehicle_code: string | null;
  group_id: string | null;
  issue_type: string;
  note: string;
  status: string;
}

export interface AssignmentHistoryItem {
  timestamp: string;
  order_id: number;
  group_id: string;
  vehicle_code: string;
  rider_name: string;
  action: string;
  reason: string;
}

export interface BatteryModelMeta {
  formula: string;
  low_battery_threshold_pct: number;
  routine_charge_cap_pct: number;
  safety_buffer_pct?: number;
}

export interface BusinessAssumptions {
  fleet_size: number;
  avg_daily_deliveries: number;
  operating_km_per_shift: number | null;
  electricity_rate_inr_per_kwh: number;
  petrol_price_inr_per_liter: number;
  ev_efficiency_kwh_per_km: number;
  petrol_liters_per_km: number;
  ev_maintenance_inr_per_km: number;
  petrol_maintenance_inr_per_km: number;
  shifts_per_day: number;
  operating_days_per_month: number;
  operating_days_per_year: number;
  effective_shift_ev_km?: number;
  effective_shift_baseline_km?: number;
  measured_shift_ev_km?: number;
}

export interface BusinessImpact {
  label: string;
  shift_baseline_cost_inr: number;
  shift_ev_cost_inr: number;
  shift_energy_cost_inr: number;
  shift_ev_maintenance_cost_inr?: number;
  shift_petrol_fuel_cost_inr?: number;
  shift_petrol_maintenance_cost_inr?: number;
  daily_ev_cost_inr?: number;
  daily_baseline_cost_inr?: number;
  monthly_ev_cost_inr?: number;
  monthly_baseline_cost_inr?: number;
  monthly_savings_inr: number;
  annual_baseline_cost_inr: number;
  annual_projected_cost_inr: number;
  annual_estimated_savings_inr: number;
  savings_percent: number;
  cost_per_delivery_inr: number;
  petrol_cost_per_delivery_inr?: number;
  cost_per_km_inr: number;
  petrol_cost_per_km_inr?: number;
  distance_avoided_shift_km: number;
  grouping_distance_saving_pct?: number;
  formula: string;
  assumptions: string;
}

export interface SustainabilityImpact {
  label: string;
  shift_baseline_co2_kg: number;
  shift_ev_co2_kg: number;
  shift_co2_avoided_kg: number;
  shift_ev_kwh: number;
  shift_km: number;
  monthly_co2_avoided_kg: number;
  annual_co2_avoided_kg: number;
  formula: string;
  baseline_factor_kg_per_km: number;
  grid_factor_kg_per_kwh: number;
}

export interface IntegrationItem {
  name: string;
  status: string;
  detail: string;
}

export interface SimulationMeta {
  mode_active: boolean;
  running: boolean;
  tick_count: number;
  story_index: number;
  story_step: string;
  story_steps: string[];
  step_percent: number;
  tick_interval_seconds: number;
  notice: string;
}

export interface DashboardData {
  simulation: SimulationMeta;
  battery_model: BatteryModelMeta;
  depot: GeoPoint;
  vehicles: SimVehicle[];
  riders: RiderRecord[];
  orders: OrderRecord[];
  groups: OrderGroup[];
  charging_stations: ChargingStation[];
  charging_schedules: ChargingSlot[];
  assignment_history: AssignmentHistoryItem[];
  issues: IssueRecord[];
  events: SystemEvent[];
  analytics: {
    total_orders: number;
    delivered_orders: number;
    pending_orders: number;
    grouped_orders: number;
    total_distance_saved_km?: number;
    route_reduction_pct?: number;
    avg_delivery_distance_km: number;
    avg_duration_minutes: number;
    fleet_utilisation_pct: number;
    ev_availability_pct: number;
    rider_availability_pct: number;
    charging_utilisation_pct: number;
    rider_acceptance_rate_pct: number;
    reassignment_frequency: number;
    open_issues: number;
    low_battery_count: number;
  };
  business_assumptions?: BusinessAssumptions;
  business_impact: BusinessImpact;
  sustainability: SustainabilityImpact;
  integrations: IntegrationItem[];
  enums: {
    rider_availability: string[];
    decline_reasons: string[];
    issue_types: string[];
  };
}

export interface RiderViewData {
  simulation: SimulationMeta;
  depot: GeoPoint;
  rider: RiderRecord;
  vehicle: SimVehicle;
  active_group: OrderGroup | null;
  group_orders: OrderRecord[];
  invitation_pending: boolean;
  accepted: boolean;
  arrived: boolean;
  completed_orders: OrderRecord[];
  charging_slot: ChargingSlot | null;
  charging_stations: ChargingStation[];
  delivery_updates: SystemEvent[];
  issues: IssueRecord[];
  assignment_history: AssignmentHistoryItem[];
  battery_model: BatteryModelMeta;
  enums: DashboardData['enums'];
  is_preview: boolean;
}

// ── Connected Customer / Rider / Manager Delivery Ecosystem ──────────────────

export interface PickupStore {
  id: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
}

export interface DeliveryAreaOption {
  name: string;
  address: string;
  lat: number;
  lng: number;
}

export interface CatalogItem {
  sku: string;
  name: string;
  price: number;
  category: string;
}

export interface CustomerCatalog {
  pickup_stores: PickupStore[];
  delivery_areas: DeliveryAreaOption[];
  items: CatalogItem[];
  battery_reserve_pct: number;
}

export interface CustomerOrderItem {
  id?: number;
  item_name: string;
  quantity: number;
  unit_price: number;
  line_total?: number;
}

export interface CustomerOrderRider {
  user_id: number;
  name: string;
  phone: string;
  vehicle_code: string | null;
  model_name: string;
  battery_percent: number;
  lat: number;
  lng: number;
  availability: string;
  is_online: boolean;
  session_active?: boolean;
  active_orders_count?: number;
  completed_orders_count?: number;
}

export interface CustomerAssignmentRecord {
  id: number;
  rider_user_id: number;
  rider_name: string;
  vehicle_code: string | null;
  distance_to_pickup_km: number;
  battery_at_assignment: number;
  required_battery_pct: number;
  status: string;
  reason: string;
  created_at: string | null;
}

export interface CustomerOrder {
  id: number;
  order_code: string;
  customer_id: number;
  customer_name: string;
  customer_mobile: string;
  pickup_name: string;
  pickup_lat: number;
  pickup_lng: number;
  delivery_address: string;
  delivery_area: string;
  delivery_lat: number;
  delivery_lng: number;
  instructions: string;
  total_amount: number;
  status: string;
  status_note: string;
  assigned_rider_id: number | null;
  assigned_vehicle_code: string | null;
  rider: CustomerOrderRider | null;
  distance_km: number;
  remaining_distance_km: number;
  eta_minutes: number;
  progress_percent: number;
  sim_running: boolean;
  sim_paused: boolean;
  group_code?: string | null;
  stop_sequence?: number | null;
  route: GeoPoint[];
  items: CustomerOrderItem[];
  assignments: CustomerAssignmentRecord[];
  created_at: string | null;
  updated_at: string | null;
}

export interface AppNotification {
  id: number;
  user_id: number | null;
  role: string;
  order_code: string | null;
  title: string;
  message: string;
  level: 'info' | 'success' | 'warning' | 'error';
  is_read: boolean;
  created_at: string | null;
}

export interface CustomerDashboardData {
  user: User;
  active_order: CustomerOrder | null;
  recent_orders: CustomerOrder[];
  all_orders: CustomerOrder[];
  completed_orders_count: number;
  total_orders_count: number;
  notifications: AppNotification[];
  unread_count: number;
}

export interface RiderCustomerRequest {
  assignment_id: number;
  distance_to_pickup_km: number;
  battery_at_assignment: number;
  required_battery_pct: number;
  reason: string;
  order: CustomerOrder;
}

export interface RiderCustomerRequestsData {
  is_online: boolean;
  session_active?: boolean;
  availability: string;
  pending_requests: RiderCustomerRequest[];
  active_order: CustomerOrder | null;
  notifications: AppNotification[];
  unread_count: number;
}

export interface ManagerCustomerRiderStatus {
  user_id: number;
  name: string;
  vehicle_code: string | null;
  battery_percent: number;
  is_online: boolean;
  session_active?: boolean;
  availability: string;
  active_order_code: string | null;
  active_orders_count?: number;
  completed_orders_count?: number;
  lat: number;
  lng: number;
}

export interface ManagerCustomerOverview {
  stats: {
    total: number;
    pending_assignment: number;
    assigned: number;
    active: number;
    delivered: number;
    cancelled: number;
    riders_available: number;
    riders_busy: number;
  };
  orders: CustomerOrder[];
  riders: ManagerCustomerRiderStatus[];
  notifications: AppNotification[];
  unread_count: number;
  battery_reserve_pct: number;
}

// ── Command Centre Intelligence Types ────────────────────────────────────────

export type StationStatus = 'VERIFIED_USABLE' | 'REPORTED_FAULTY' | 'UNKNOWN_STATUS';

export interface StationReportEntry {
  id: number;
  new_status: StationStatus;
  source: string;
  reporter_name: string;
  note: string;
  created_at: string | null;
}

export interface StationReliabilityItem {
  station_code: string;
  station_name: string;
  location: string;
  lat: number;
  lng: number;
  total_ports: number;
  charger_type: string;
  power_kw: number;
  connectors: string;
  reliability_status: StationStatus;
  estimated_wait_min: number;
  confidence_pct: number;
  last_verified_at: string | null;
  last_verified_ago: string;
  report_source: string;
  status_reason: string;
  affected_vehicles: string[];
  history: StationReportEntry[];
}

export interface StationReliabilityOverview {
  disclosure: string;
  summary: {
    total: number;
    verified_usable: number;
    reported_faulty: number;
    unknown_status: number;
    requiring_verification: number;
    affected_vehicles: string[];
  };
  stations: StationReliabilityItem[];
}

export interface BackupPlanRecord {
  id: number;
  vehicle_code: string;
  rider_name: string;
  order_code: string | null;
  original_station_code: string;
  original_station_name: string;
  alternative_station_code: string | null;
  alternative_station_name: string | null;
  original_distance_km: number;
  revised_distance_km: number;
  extra_distance_km: number;
  estimated_delay_min: number;
  vehicle_battery_pct: number;
  battery_feasible: boolean;
  status: 'PENDING_APPROVAL' | 'APPROVED' | 'DISMISSED' | 'NO_ALTERNATIVE';
  explanation: string;
  created_at: string | null;
  approved_at: string | null;
}

export interface SmartDispatchCandidate {
  vehicle_code: string;
  model_name: string;
  rider_name: string;
  battery_percent: number;
  estimated_range_km: number;
  est_after_trip_pct: number;
  rider_available: boolean;
  vehicle_available: boolean;
  battery_feasible: boolean;
  payload_ok: boolean;
  needs_charging: boolean;
  charging_risk: 'Low' | 'Moderate' | 'High';
  charging_wait_min: number;
  estimated_delivery_min: number;
  connectors: string;
  suitability_score: number;
  eligible: boolean;
  blockers: string[];
  selected: boolean;
}

export interface SmartDispatchResponse {
  method: string;
  target_label: string;
  target_kind: 'customer_order' | 'group' | 'benchmark';
  target_id: string | null;
  target_distance_km: number;
  required_boxes: number;
  recommended: SmartDispatchCandidate | null;
  why_selected: string;
  candidates: SmartDispatchCandidate[];
}

export interface DisruptionPlanSnapshot {
  label: string;
  feasibility: string;
  estimated_delay_min: number;
  extra_km: number;
  charging_downtime_min: number;
  failed_charging_visits: number;
  estimated_energy_cost_inr: number;
}

export interface DisruptionResult {
  scenario: string;
  isolated_notice: string;
  title: string;
  description: string;
  affected_vehicles: string[];
  affected_orders: string[];
  station_count_snapshot: number;
  orders_evaluated: number;
  original_plan: DisruptionPlanSnapshot;
  optimised_plan: DisruptionPlanSnapshot;
  savings: {
    delay_saved_min: number;
    km_saved: number;
    downtime_saved_min: number;
    failures_avoided: number;
    cost_saved_inr: number;
  };
  explanation: string;
  base_energy_cost_inr: number;
  ran_at: string | null;
}

export interface CommandAnalyticsResponse {
  disclosure: string;
  inputs: {
    fleet_size: number;
    total_orders: number;
    verified_stations: number;
    faulty_stations: number;
    unknown_stations: number;
    low_battery_evs: number;
  };
  kpis: {
    successful_charging_visits: number;
    charging_downtime_min: number;
    delivery_completion_rate_pct: number;
    charging_failures_avoided: number;
    additional_km: number;
    estimated_energy_cost_inr: number;
  };
  comparison: {
    metric: string;
    standard: number;
    reliability_aware: number;
    unit: string;
  }[];
}
