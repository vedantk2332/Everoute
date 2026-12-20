import type {
  BackupPlanRecord,
  BusinessAssumptions,
  CommandAnalyticsResponse,
  CustomerCatalog,
  CustomerDashboardData,
  CustomerOrder,
  CustomerOrderItem,
  DashboardData,
  DisruptionResult,
  ManagerCustomerOverview,
  RiderCustomerRequestsData,
  RiderViewData,
  SmartDispatchResponse,
  StationReliabilityItem,
  StationReliabilityOverview,
  StationStatus,
  User,
} from './types';

const TOKEN_KEY = 'everoute_token';

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}
const API_BASE_URL = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

 const res = await fetch(`${API_BASE_URL}${path}`, { ...options, headers });
  if (res.status === 401) {
    setStoredToken(null);
    window.dispatchEvent(new CustomEvent('everoute:unauthorized'));
    const body = await res.json().catch(() => ({}));
    throw new Error(body.detail || 'Session expired — please sign in again.');
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.detail || `Request failed (${res.status})`);
  }
  return res.json() as Promise<T>;
}

export const api = {
  login: (email: string, password: string) =>
    request<{ access_token: string; user: User }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  register: (payload: { name: string; phone: string; email: string; password: string }) =>
    request<{ access_token: string; user: User }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  me: () => request<User>('/api/auth/me'),
  logout: () => request<{ ok: boolean; role: string }>('/api/auth/logout', { method: 'POST' }),
  dashboard: () => request<DashboardData>('/api/dashboard'),
  riderMe: (vehicleCode?: string) =>
    request<RiderViewData>(
      vehicleCode ? `/api/rider/me?vehicle_code=${encodeURIComponent(vehicleCode)}` : '/api/rider/me'
    ),

  // Manager Operational Supervision (Sim POS Orders completely removed; real customer orders connect via Customer Portal)
  groupOrders: () =>
    request<{ message: string; dashboard: DashboardData }>('/api/orders/group', { method: 'POST' }),
  allocateGroup: (groupId: string, vehicleCode?: string) =>
    request<{ message: string; dashboard: DashboardData }>(`/api/groups/${groupId}/allocate`, {
      method: 'POST',
      body: JSON.stringify(vehicleCode ? { vehicle_code: vehicleCode } : {}),
    }),
  autoDispatch: () =>
    request<{ message: string; dashboard: DashboardData }>('/api/optimize', { method: 'POST' }),
  updateBusinessAssumptions: (updates: Partial<BusinessAssumptions>) =>
    request<{ message: string; dashboard: DashboardData }>('/api/business/assumptions', {
      method: 'PATCH',
      body: JSON.stringify(updates),
    }),
  resetBusinessAssumptions: () =>
    request<{ message: string; dashboard: DashboardData }>('/api/business/assumptions/reset', {
      method: 'POST',
    }),
  chargeEv: (code: string) =>
    request<{ message: string; dashboard: DashboardData | null }>(`/api/vehicles/${code}/charge`, {
      method: 'POST',
    }),
  drainEv: (code: string, targetPercent = 18) =>
    request<{ message: string; dashboard: DashboardData }>(`/api/vehicles/${code}/drain-battery`, {
      method: 'POST',
      body: JSON.stringify({ target_percent: targetPercent }),
    }),

  // Rider-ONLY Execution Controls
  setAvailability: (availability: string, reason?: string) =>
    request<{ message: string; rider: RiderViewData }>('/api/rider/availability', {
      method: 'POST',
      body: JSON.stringify({ availability, reason }),
    }),
  riderAccept: (groupId: string) =>
    request<{ message: string; rider: RiderViewData }>('/api/rider/accept', {
      method: 'POST',
      body: JSON.stringify({ group_id: groupId }),
    }),
  riderDecline: (groupId: string, reason: string) =>
    request<{ message: string; rider: RiderViewData }>('/api/rider/decline', {
      method: 'POST',
      body: JSON.stringify({ group_id: groupId, reason }),
    }),
  riderStartDelivery: () =>
    request<{ message: string; rider: RiderViewData }>('/api/rider/start-delivery', { method: 'POST' }),
  riderConfirmArrival: () =>
    request<{ message: string; rider: RiderViewData }>('/api/rider/confirm-arrival', { method: 'POST' }),
  riderCompleteDelivery: () =>
    request<{ message: string; rider: RiderViewData }>('/api/rider/complete-delivery', { method: 'POST' }),
  riderReportIssue: (issueType: string, note: string) =>
    request<{ message: string; rider: RiderViewData }>('/api/rider/report-issue', {
      method: 'POST',
      body: JSON.stringify({ issue_type: issueType, note }),
    }),

  // Simulation Mode Controls
  simStart: () => request<{ message: string; dashboard: DashboardData }>('/api/simulation/start', { method: 'POST' }),
  simPause: () => request<{ message: string; dashboard: DashboardData }>('/api/simulation/pause', { method: 'POST' }),
  simResume: () => request<{ message: string; dashboard: DashboardData }>('/api/simulation/resume', { method: 'POST' }),
  simStep: (auto = false) =>
    request<{ message: string; dashboard: DashboardData }>(
      auto ? '/api/simulation/step?auto=true' : '/api/simulation/step',
      { method: 'POST' }
    ),
  simExit: () => request<{ message: string; dashboard: DashboardData }>('/api/simulation/exit', { method: 'POST' }),
  simReset: () => request<{ message: string; dashboard: DashboardData }>('/api/simulation/reset', { method: 'POST' }),

  // Connected Customer / Rider / Manager EV Delivery Ecosystem
  customerCatalog: () => request<CustomerCatalog>('/api/customer/catalog'),
  customerDashboard: () => request<CustomerDashboardData>('/api/customer/dashboard'),
  placeCustomerOrder: (payload: {
    customer_name: string;
    customer_mobile: string;
    pickup_name: string;
    pickup_lat?: number;
    pickup_lng?: number;
    delivery_address: string;
    delivery_area: string;
    delivery_lat?: number;
    delivery_lng?: number;
    instructions: string;
    items: Pick<CustomerOrderItem, 'item_name' | 'quantity' | 'unit_price'>[];
    auto_assign?: boolean;
  }) =>
    request<{ order: CustomerOrder; assigned: boolean; assignment_message: string }>('/api/customer/orders', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  cancelCustomerOrder: (orderCode: string) =>
    request<{ order: CustomerOrder }>(`/api/customer/orders/${encodeURIComponent(orderCode)}/cancel`, {
      method: 'POST',
    }),
  markNotificationsRead: () => request<{ ok: boolean }>('/api/notifications/read-all', { method: 'POST' }),

  riderCustomerRequests: () => request<RiderCustomerRequestsData>('/api/customer/rider-requests'),
  riderSetOnline: (is_online: boolean) =>
    request<{ rider_user_id: number; is_online: boolean; availability: string }>('/api/customer/rider/online', {
      method: 'POST',
      body: JSON.stringify({ is_online }),
    }),
  riderAcceptCustomerOrder: (assignmentId: number) =>
    request<{ order: CustomerOrder; message: string }>(`/api/customer/rider-requests/${assignmentId}/accept`, {
      method: 'POST',
    }),
  riderRejectCustomerOrder: (assignmentId: number, reason: string) =>
    request<{ order: CustomerOrder; reassigned: boolean; message: string }>(
      `/api/customer/rider-requests/${assignmentId}/reject`,
      { method: 'POST', body: JSON.stringify({ reason }) }
    ),
  riderUpdateCustomerOrderStatus: (orderCode: string, status: 'PICKUP_COMPLETED' | 'OUT_FOR_DELIVERY' | 'DELIVERED') =>
    request<{ order: CustomerOrder }>(`/api/customer/rider-orders/${encodeURIComponent(orderCode)}/status`, {
      method: 'POST',
      body: JSON.stringify({ status }),
    }),
  riderCustomerOrderSim: (orderCode: string, action: 'start' | 'pause' | 'resume' | 'step') =>
    request<{ order: CustomerOrder }>(`/api/customer/rider-orders/${encodeURIComponent(orderCode)}/simulation`, {
      method: 'POST',
      body: JSON.stringify({ action }),
    }),

  managerCustomerOrders: () => request<ManagerCustomerOverview>('/api/customer/manager-orders'),
  managerRetryPendingOrders: () =>
    request<{ assigned_count: number; overview: ManagerCustomerOverview }>('/api/customer/manager-orders/retry-pending', {
      method: 'POST',
    }),
  managerGroupAllocateCustomerOrders: () =>
    request<{ message: string; overview: ManagerCustomerOverview }>('/api/customer/manager-orders/group-and-allocate', {
      method: 'POST',
    }),
  managerAssignCustomerOrder: (orderCode: string, vehicleCode?: string) =>
    request<{ order: CustomerOrder; message: string; overview: ManagerCustomerOverview }>(
      `/api/customer/manager-orders/${encodeURIComponent(orderCode)}/assign`,
      { method: 'POST', body: JSON.stringify(vehicleCode ? { vehicle_code: vehicleCode } : {}) }
    ),
  managerGenerateCustomerRoute: (orderCode: string) =>
    request<{ order: CustomerOrder; message: string; overview: ManagerCustomerOverview }>(
      `/api/customer/manager-orders/${encodeURIComponent(orderCode)}/generate-route`,
      { method: 'POST' }
    ),
  managerReassignCustomerOrder: (orderCode: string, vehicleCode?: string, reason = 'Manager reassignment') =>
    request<{ order: CustomerOrder; reassigned: boolean; message: string; overview: ManagerCustomerOverview }>(
      `/api/customer/manager-orders/${encodeURIComponent(orderCode)}/reassign`,
      { method: 'POST', body: JSON.stringify({ vehicle_code: vehicleCode || undefined, reason }) }
    ),
  managerResetCustomerDemo: () =>
    request<{ message: string; overview: ManagerCustomerOverview }>('/api/customer/demo/reset', {
      method: 'POST',
    }),

  // Command Centre Intelligence Endpoints
  commandStations: () => request<StationReliabilityOverview>('/api/command/stations'),
  updateStationStatus: (
    stationCode: string,
    payload: { reliability_status: StationStatus; note: string; source?: string; estimated_wait_min?: number }
  ) =>
    request<{ station: StationReliabilityItem; backup_plans_generated: BackupPlanRecord[] }>(
      `/api/command/stations/${encodeURIComponent(stationCode)}/status`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  commandDispatch: () => request<SmartDispatchResponse>('/api/command/dispatch'),
  commandBackupPlans: () => request<{ plans: BackupPlanRecord[] }>('/api/command/backup-plans'),
  generateBackupPlans: (stationCode?: string) =>
    request<{ generated: BackupPlanRecord[]; plans: BackupPlanRecord[] }>(
      stationCode
        ? `/api/command/backup-plans/generate?station_code=${encodeURIComponent(stationCode)}`
        : '/api/command/backup-plans/generate',
      { method: 'POST' }
    ),
  decideBackupPlan: (planId: number, decision: 'approve' | 'dismiss' = 'approve') =>
    request<{ plan: BackupPlanRecord; plans: BackupPlanRecord[] }>(
      `/api/command/backup-plans/${planId}/decision`,
      { method: 'POST', body: JSON.stringify({ decision }) }
    ),
  runDisruption: (scenario: string) =>
    request<DisruptionResult>('/api/command/disruption/run', {
      method: 'POST',
      body: JSON.stringify({ scenario }),
    }),
  commandAnalytics: () => request<CommandAnalyticsResponse>('/api/command/analytics'),
};
