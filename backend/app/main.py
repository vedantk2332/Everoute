"""Everoute — FastAPI entry point (Operational Working Mode + Guided Simulation + Connected Customer Ecosystem)."""

import asyncio
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .customer_service import CUST_SIM_INTERVAL_SEC, tick_all_running_simulations
from .database import Base, SessionLocal, engine, ensure_sqlite_migrations
from .platform_engine import engine_store
from .reliability_service import ensure_station_reliability_seeded
from .routers import auth, command, customer, fleet, optimize, rider
from .seed import seed_database
from .ws_hub import ws_hub


async def _customer_sim_loop():
    """Smooth background location simulation ticker for active customer deliveries."""
    while True:
        await asyncio.sleep(max(1.0, CUST_SIM_INTERVAL_SEC))
        db = SessionLocal()
        try:
            tick_all_running_simulations(db)
        except Exception:
            pass
        finally:
            db.close()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    ws_hub.set_loop(asyncio.get_running_loop())
    Base.metadata.create_all(bind=engine)
    ensure_sqlite_migrations()
    db = SessionLocal()
    try:
        seed_database(db, force_reset=False)
        engine_store.ensure_ready(db)
        ensure_station_reliability_seeded(db)
    finally:
        db.close()
    sim_task = asyncio.create_task(_customer_sim_loop())
    try:
        yield
    finally:
        sim_task.cancel()
        try:
            await sim_task
        except asyncio.CancelledError:
            pass


app = FastAPI(
    title="Everoute Fleet Management API",
    description="Nagpur EV Fleet Operations, Connected Customer Delivery Ecosystem, Smart Rider Assignment & Real-Time Tracking",
    version="3.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
   allow_origins=[
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:4173",
    "https://everoute.vercel.app",
],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router)
app.include_router(fleet.router)
app.include_router(optimize.router)
app.include_router(rider.router)
app.include_router(customer.router)
app.include_router(command.router)


@app.get("/api/health")
def health_check():
    return {"status": "ok", "service": "Everoute Fleet API", "version": "3.1.0", "city": "Nagpur, Maharashtra"}
