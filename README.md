# Everoute — Intelligent EV Fleet Scheduling & Delivery Management (Nagpur)

Operational EV fleet management platform combining **Working Mode** and **Interactive Simulation Mode** on one shared deterministic engine (**React 18 + TypeScript + Vite 6 + Tailwind + Leaflet/OpenStreetMap + FastAPI + SQLAlchemy + 6-table SQLite**).

> **Honest Disclosure:** Order intake (`POS_Sim`/`Online_Sim`/`API_Sim`), GPS movement, battery SOC, charging status, and annual projections are simulated/calculated deterministically — no live GPS, BMS hardware, OCPP chargers, or live traffic APIs are connected. CO₂ estimates use the India CEA grid emission factor (`0.716 kg/kWh`) rather than claiming zero-emission EVs.

---

## Launch
```bash
npm run dev
```
- **Web App:** `http://localhost:5173`
- **API Docs:** `http://127.0.0.1:8000/docs`

### Demo Accounts (password: `demo123`)
- **Manager:** `manager@everoute.io` (Priya Nair — supervision only; cannot execute rider-only `Start Delivery`)
- **Riders (`E1`–`E5`):**
  - `rider1@everoute.io` (`E1` — On Delivery)
  - `rider2@everoute.io` (`E2` — On Delivery)
  - `rider3@everoute.io` (`E3` — open order invitation `GRP-3`)
  - `rider4@everoute.io` (`E4` — 91% Available)
  - `rider5@everoute.io` (`E5` — 18% Low Battery)

## Environment & Security Setup
Copy `.env.example` to `.env` for production deployments and set a strong secret (`≥24` chars):
```bash
EVEROUTE_JWT_SECRET=<your-random-secret>
```
Local zero-config development automatically generates `backend/.jwt_secret`, which is ignored by `.gitignore` along with `backend/*.db`, `backend/app/platform_state.json`, `node_modules/`, and `backend/.venv/`.

## Core Capabilities
- **Connected Fleet Pipeline:** `Incoming Orders → Geographical Grouping → Fleet Decision Engine → EV/Rider Allocation → Route Execution → Live Map Tracking → Business Intelligence`.
- **Route Optimization (`Nearest-Neighbor + 2-opt heuristic`):** Clusters nearby pending orders (`≤ 2.6 km`, max 3 orders/group), sequences stops, computes **full round-trip distance** (`Hub → Stops → Hub`), and displays exact separate vs optimized km saved and `%` reduction.
- **Explainable Fleet Decision Engine:** Evaluates every EV (`E1`–`E5`) against 6 hard constraints (vehicle availability, rider availability & prior declines, `>20%` threshold, payload capacity, **full round-trip `≥25%` battery reserve**, and delivery deadline feasibility) and exposes an expandable **Decision Matrix** with exact rejection reasons.
- **Operational Control Centre Map (`FleetMap.tsx`):** Nagpur Leaflet map with numbered stops, pending & completed delivery pins, charging stations, low-battery indicators, and clickable **Vehicle Inspector** overlay (battery, status, assigned orders, remaining km, progress, ETA, decision reason).
- **Strict Role Separation:** `Return to Hub` removed completely; `Start Delivery` is Rider-only (`403` for Manager). Riders can accept/decline (6 reasons, history preserved, auto-reassignment), confirm arrival, complete delivery, manage 4 availability states, and report issues.
- **Configurable Business Intelligence (`BusinessImpactPanel.tsx`):** Editable financial assumptions (tariff, petrol price, efficiency, maintenance, daily deliveries, km/shift override, shifts/day, days/year) that recalculate daily/monthly/annual petrol-vs-EV OpEx, cost per delivery, cost per km, and CO₂ avoided live, with clear `Recorded` / `Calculated` / `Simulated` / `Projected` labels.
- **State Reliability:** `threading.RLock()`, atomic temp-file writes (`os.replace`), simulation tick cooldown (`auto=true`), and client-side in-flight polling guard.

## Verification
```bash
npm test      # 5/5 backend workflow & constraint tests
npm run build # TypeScript check + Vite production build
```
