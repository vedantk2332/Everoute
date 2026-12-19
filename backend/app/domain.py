"""Domain constants, Nagpur geography & transparent business/emission assumptions.

All coordinates, POS intake orders, routes, and live positions are SIMULATED
for prototype demonstration — no live GPS, BMS sensors, or paid APIs are used.
"""

from math import atan2, cos, radians, sin, sqrt
from typing import Dict, List, Tuple

# ── Honest Disclosure ────────────────────────────────────────────────────────
SIMULATION_NOTICE = (
    "Simulated tracking & POS intake — positions, incoming orders, and battery readings "
    "are calculated deterministically by software (no live GPS or vehicle sensors)."
)

# ── Shift Clock & Delivery Promise Assumptions ───────────────────────────────
SIMULATION_CLOCK_START = "18:00"
SIMULATION_CLOCK_START_MIN = 18 * 60
AVG_URBAN_SPEED_KMPH = 21.0   # Nagpur urban evening assumption (no live traffic API)
STOP_HANDOFF_MINUTES = 4      # Per-stop drop-off time assumption
PREP_MINUTES = 3              # Kitchen pickup handoff buffer

# ── Battery & Safety Thresholds ──────────────────────────────────────────────
LOW_BATTERY_THRESHOLD_PCT = 20.0
BATTERY_ROUTINE_CAP_PCT = 80.0
SAFETY_BUFFER_PCT = 5.0
SIM_STEP_PROGRESS_PCT = 8.0   # 12.5 s minimum smooth route traversal (>= 10 s rule)
SIM_TICK_INTERVAL_SECONDS = 1.0

# ── Order Grouping Rules ─────────────────────────────────────────────────────
GROUP_MAX_RADIUS_KM = 2.6     # Nearby orders within 2.6 km can share a trip
GROUP_MAX_ORDERS = 3          # Cap per delivery group for food freshness

# ── Transparent Business & CO2 Assumptions (Nagpur / India benchmarks) ───────
ELECTRICITY_RATE_INR_PER_KWH = 8.50       # Commercial Nagpur EV tariff (₹/kWh)
PETROL_SCOOTER_LITERS_PER_KM = 0.032      # ~31 km/L urban 125cc petrol scooter
PETROL_PRICE_INR_PER_LITER = 102.0        # Reference petrol price (₹/L)
PETROL_MAINTENANCE_INR_PER_KM = 1.35      # Oil, clutch, wear (₹/km)
EV_MAINTENANCE_INR_PER_KM = 0.45          # Brake pads, tyres (₹/km)
BASELINE_CO2_KG_PER_KM = 0.074            # 125cc petrol scooter tailpipe factor
INDIA_GRID_CO2_KG_PER_KWH = 0.716         # India CEA grid emission factor (kg CO2/kWh)
SHIFTS_PER_DAY = 2                        # Lunch + dinner peak shifts
DAYS_PER_MONTH = 30
DAYS_PER_YEAR = 365

# ── Rider & Order Enumerations ───────────────────────────────────────────────
RIDER_AVAILABILITY_STATES = (
    "Available",
    "Busy",
    "Temporarily Unavailable",
    "Emergency Unavailable",
)

DECLINE_REASONS = (
    "Emergency",
    "Personal unavailability",
    "Vehicle issue",
    "Health or safety concern",
    "Already occupied",
    "Other",
)

ISSUE_TYPES = (
    "Vehicle breakdown",
    "Battery concern",
    "Traffic delay",
    "Route problem",
    "Customer unavailable",
    "Delivery issue",
    "Emergency",
    "Other operational issue",
)

# ── Nagpur, Maharashtra Geography ────────────────────────────────────────────
DEPOT = {
    "name": "Everoute Sitabuldi Hub",
    "address": "Sitabuldi Main Road, Nagpur, Maharashtra",
    "lat": 21.1458,
    "lng": 79.0882,
}

STATION_COORDS = {
    "Sitabuldi": {"lat": 21.1434, "lng": 79.0852},
    "Dharampeth": {"lat": 21.1401, "lng": 79.0652},
}

EV_ROUTE_COLORS: Dict[str, str] = {
    "E1": "#2563eb",  # Blue route
    "E2": "#7c3aed",  # Purple route
    "E3": "#f97316",  # Orange route
    "E4": "#16a34a",  # Green vehicle/status indicator
    "E5": "#dc2626",  # Red route/status indicator
}

# Realistic Nagpur neighbourhood drop locations (clustered naturally for grouping!)
NAGPUR_AREAS: Dict[str, Dict] = {
    "Dharampeth": {
        "area": "Dharampeth",
        "address": "West High Court Rd, Dharampeth",
        "lat": 21.1394,
        "lng": 79.0618,
        "distance_km": 4.2,
    },
    "Shankar Nagar": {
        "area": "Shankar Nagar",
        "address": "Shankar Nagar Square, Nagpur",
        "lat": 21.1358,
        "lng": 79.0668,
        "distance_km": 3.5,
    },
    "Gokulpeth": {
        "area": "Gokulpeth",
        "address": "Gokulpeth Market Rd, Nagpur",
        "lat": 21.1422,
        "lng": 79.0672,
        "distance_km": 3.1,
    },
    "Sadar": {
        "area": "Sadar",
        "address": "Mount Road, Sadar Bazar",
        "lat": 21.1662,
        "lng": 79.0792,
        "distance_km": 4.8,
    },
    "Civil Lines": {
        "area": "Civil Lines",
        "address": "Temple Road, Civil Lines",
        "lat": 21.1562,
        "lng": 79.0695,
        "distance_km": 3.7,
    },
    "Pratap Nagar": {
        "area": "Pratap Nagar",
        "address": "Ring Road, Pratap Nagar",
        "lat": 21.1165,
        "lng": 79.0585,
        "distance_km": 5.9,
    },
    "Laxmi Nagar": {
        "area": "Laxmi Nagar",
        "address": "Laxmi Nagar Square, Nagpur",
        "lat": 21.1242,
        "lng": 79.0662,
        "distance_km": 4.6,
    },
    "Wardha Road": {
        "area": "Wardha Road",
        "address": "Ajni / Wardha Road, Nagpur",
        "lat": 21.1128,
        "lng": 79.0738,
        "distance_km": 5.1,
    },
    "Trimurti Nagar": {
        "area": "Trimurti Nagar",
        "address": "Trimurti Nagar Square, Nagpur",
        "lat": 21.1172,
        "lng": 79.0446,
        "distance_km": 5.8,
    },
}

# Simulated POS / Online order intake pool (never hardcoded group — grouped dynamically!)
INCOMING_ORDER_POOL: List[Dict] = [
    {"customer_zone": "Shankar Nagar", "box_count": 2, "deadline_time": "18:45", "source": "POS_Sim", "instructions": "Call on arrival; ring flat 204"},
    {"customer_zone": "Gokulpeth", "box_count": 2, "deadline_time": "18:48", "source": "Online_Sim", "instructions": "Leave at security gate if busy"},
    {"customer_zone": "Laxmi Nagar", "box_count": 3, "deadline_time": "18:52", "source": "Online_Sim", "instructions": "Extra chilli flakes & oregano"},
    {"customer_zone": "Civil Lines", "box_count": 2, "deadline_time": "18:40", "source": "POS_Sim", "instructions": "Reception desk drop"},
    {"customer_zone": "Wardha Road", "box_count": 3, "deadline_time": "18:55", "source": "API_Sim", "instructions": "Contactless drop at lobby"},
    {"customer_zone": "Dharampeth", "box_count": 2, "deadline_time": "18:42", "source": "POS_Sim", "instructions": "Gate 2 near pharmacy"},
    {"customer_zone": "Sadar", "box_count": 3, "deadline_time": "18:50", "source": "Online_Sim", "instructions": "Ground floor shop entrance"},
    {"customer_zone": "Pratap Nagar", "box_count": 2, "deadline_time": "19:00", "source": "Online_Sim", "instructions": "Knock softly — sleeping baby"},
    {"customer_zone": "Trimurti Nagar", "box_count": 3, "deadline_time": "19:05", "source": "API_Sim", "instructions": "Hand directly to customer"},
]

# Future integration architecture matrix (honest status disclosure)
INTEGRATION_STATUS = [
    {"name": "Simulated Order Intake", "status": "Implemented", "detail": "POS / Online / API-ready intake simulator inside Everoute"},
    {"name": "Restaurant POS Webhooks", "status": "Architecture Ready", "detail": "POST /api/orders/intake accepts external POS payloads"},
    {"name": "Online Ordering Platforms", "status": "Planned", "detail": "Swiggy / Zomato / direct web storefront adapter slot"},
    {"name": "Real Vehicle GPS", "status": "Planned", "detail": "Coordinates & movement are currently simulated"},
    {"name": "Vehicle BMS Telemetry", "status": "Planned", "detail": "Battery SOC is currently calculated via linear kWh/km model"},
    {"name": "Smart Charger OCPP", "status": "Planned", "detail": "Charging status is currently software-managed"},
    {"name": "Live Traffic & Routing API", "status": "Planned", "detail": "Distances use Haversine × 1.22 urban factor"},
    {"name": "Multi-Hub / Multi-Business", "status": "Planned", "detail": "Schema supports multiple hubs and fleets"},
]


def vehicle_code(vehicle_id: int) -> str:
    return f"E{vehicle_id}"


def area_info(zone: str) -> Dict:
    return NAGPUR_AREAS.get(zone, NAGPUR_AREAS["Dharampeth"])


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371.0
    dlat = radians(lat2 - lat1)
    dlng = radians(lng2 - lng1)
    a = sin(dlat / 2) ** 2 + cos(radians(lat1)) * cos(radians(lat2)) * sin(dlng / 2) ** 2
    return r * 2 * atan2(sqrt(a), sqrt(1 - a))


def road_distance_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    return round(haversine_km(lat1, lng1, lat2, lng2) * 1.22, 2)


def battery_pct_per_km(capacity_kwh: float, efficiency_kwh_per_km: float) -> float:
    return round((efficiency_kwh_per_km / max(capacity_kwh, 0.1)) * 100.0, 2)


def battery_drop_for_distance(distance_km: float, capacity_kwh: float, efficiency_kwh_per_km: float) -> Tuple[float, float]:
    kwh = round(max(0.0, distance_km) * efficiency_kwh_per_km, 3)
    pct = round((kwh / max(capacity_kwh, 0.1)) * 100.0, 1)
    return kwh, pct


def interpolate_polyline(waypoints: List[Dict], progress_pct: float) -> Dict:
    if not waypoints:
        return {"lat": DEPOT["lat"], "lng": DEPOT["lng"], "label": DEPOT["name"]}
    pct = max(0.0, min(100.0, progress_pct))
    if pct <= 0.0:
        return dict(waypoints[0])
    if pct >= 100.0:
        return dict(waypoints[-1])

    seg_lens = [
        haversine_km(waypoints[i]["lat"], waypoints[i]["lng"], waypoints[i + 1]["lat"], waypoints[i + 1]["lng"])
        for i in range(len(waypoints) - 1)
    ]
    total = sum(seg_lens) or 1.0
    target = (pct / 100.0) * total
    acc = 0.0
    for i, slen in enumerate(seg_lens):
        if acc + slen >= target or i == len(seg_lens) - 1:
            local = max(0.0, min(1.0, (target - acc) / max(slen, 1e-9)))
            p1, p2 = waypoints[i], waypoints[i + 1]
            return {
                "lat": round(p1["lat"] + (p2["lat"] - p1["lat"]) * local, 6),
                "lng": round(p1["lng"] + (p2["lng"] - p1["lng"]) * local, 6),
                "label": p2["label"] if local > 0.55 else f"En route to {p2['label']}",
            }
        acc += slen
    return dict(waypoints[-1])


def station_coords(station_name: str) -> Dict:
    for key, val in STATION_COORDS.items():
        if key in station_name:
            return val
    return {"lat": DEPOT["lat"] - 0.002, "lng": DEPOT["lng"] - 0.002}


def hhmm_to_minutes(hhmm: str) -> int:
    try:
        h, m = str(hhmm).strip().split(":")
        return int(h) * 60 + int(m)
    except Exception:
        return SIMULATION_CLOCK_START_MIN


def minutes_to_hhmm(mins: float) -> str:
    total = max(0, int(round(mins)))
    return f"{(total // 60) % 24:02d}:{total % 60:02d}"
