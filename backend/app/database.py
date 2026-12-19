"""SQLAlchemy database configuration for Everoute Fleet (SQLite, zero-config)."""

from pathlib import Path
from sqlalchemy import create_engine, event
from sqlalchemy.orm import declarative_base, sessionmaker

BASE_DIR = Path(__file__).resolve().parent.parent
DB_PATH = BASE_DIR / "everoute.db"
DATABASE_URL = f"sqlite:///{DB_PATH.as_posix()}"

engine = create_engine(
    DATABASE_URL,
    connect_args={"check_same_thread": False},
    future=True,
)


@event.listens_for(engine, "connect")
def _enable_sqlite_foreign_keys(dbapi_connection, _connection_record):
    """Ensure SQLite enforces foreign key constraints across our 6 tables."""
    cursor = dbapi_connection.cursor()
    cursor.execute("PRAGMA foreign_keys=ON")
    cursor.close()


SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine, future=True)
Base = declarative_base()


def ensure_sqlite_migrations():
    """Idempotent schema migration for existing SQLite databases."""
    with engine.begin() as conn:
        cols = [row[1] for row in conn.exec_driver_sql("PRAGMA table_info(users)").fetchall()]
        if cols and "phone" not in cols:
            conn.exec_driver_sql("ALTER TABLE users ADD COLUMN phone VARCHAR(32)")
        rl_cols = [row[1] for row in conn.exec_driver_sql("PRAGMA table_info(rider_locations)").fetchall()]
        if rl_cols and "session_active" not in rl_cols:
            conn.exec_driver_sql("ALTER TABLE rider_locations ADD COLUMN session_active BOOLEAN DEFAULT 0")
        co_cols = [row[1] for row in conn.exec_driver_sql("PRAGMA table_info(customer_orders)").fetchall()]
        if co_cols and "group_code" not in co_cols:
            conn.exec_driver_sql("ALTER TABLE customer_orders ADD COLUMN group_code VARCHAR(32)")
        if co_cols and "stop_sequence" not in co_cols:
            conn.exec_driver_sql("ALTER TABLE customer_orders ADD COLUMN stop_sequence INTEGER")


def get_db():
    """FastAPI dependency yielding a scoped SQLAlchemy session."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
