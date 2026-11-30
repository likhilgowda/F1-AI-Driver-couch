import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

DB_PATH = Path(__file__).resolve().parent.parent / "laps.db"


def _get_conn() -> sqlite3.Connection:
    conn = sqlite3.connect(str(DB_PATH), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    return conn


def init_db() -> None:
    """Create sessions and laps tables if they do not exist."""
    conn = _get_conn()
    try:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS sessions (
                id TEXT PRIMARY KEY,
                mode TEXT NOT NULL,
                track_id INTEGER NOT NULL,
                track_name TEXT NOT NULL,
                started_at TEXT NOT NULL,
                best_lap_time REAL
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS laps (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                session_id TEXT NOT NULL,
                lap_number INTEGER NOT NULL,
                lap_time REAL NOT NULL,
                sector_times TEXT NOT NULL,
                mistakes_json TEXT NOT NULL,
                good_points_json TEXT NOT NULL DEFAULT '[]',
                is_best INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                FOREIGN KEY (session_id) REFERENCES sessions(id)
            )
            """
        )
        conn.commit()
    finally:
        conn.close()


def create_session(session_id: str, mode: str, track_id: int, track_name: str) -> None:
    """Insert or ignore a new driving session."""
    conn = _get_conn()
    try:
        conn.execute(
            """
            INSERT OR IGNORE INTO sessions (id, mode, track_id, track_name, started_at, best_lap_time)
            VALUES (?, ?, ?, ?, ?, NULL)
            """,
            (session_id, mode, track_id, track_name, datetime.now(timezone.utc).isoformat()),
        )
        conn.commit()
    finally:
        conn.close()


def update_session_track(session_id: str, mode: str, track_id: int, track_name: str) -> None:
    conn = _get_conn()
    try:
        conn.execute(
            """
            UPDATE sessions
            SET mode = ?, track_id = ?, track_name = ?
            WHERE id = ?
            """,
            (mode, track_id, track_name, session_id),
        )
        conn.commit()
    finally:
        conn.close()


def save_lap(
    session_id: str,
    lap_number: int,
    lap_time: float,
    sector_times: List[float],
    mistakes: List[Dict[str, Any]],
    good_points: Optional[List[str]] = None,
    is_best: bool = False,
) -> int:
    """Persist a completed lap to SQLite and update session best lap time."""
    conn = _get_conn()
    try:
        if is_best:
            conn.execute(
                "UPDATE laps SET is_best = 0 WHERE session_id = ?",
                (session_id,),
            )
        cur = conn.execute(
            """
            INSERT INTO laps (
                session_id, lap_number, lap_time, sector_times,
                mistakes_json, good_points_json, is_best, created_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                session_id,
                lap_number,
                round(float(lap_time), 3),
                json.dumps([round(float(s), 3) for s in sector_times]),
                json.dumps(mistakes),
                json.dumps(good_points or []),
                1 if is_best else 0,
                datetime.now(timezone.utc).isoformat(),
            ),
        )
        conn.execute(
            """
            UPDATE sessions
            SET best_lap_time = CASE
                WHEN best_lap_time IS NULL OR ? < best_lap_time THEN ?
                ELSE best_lap_time
            END
            WHERE id = ?
            """,
            (round(float(lap_time), 3), round(float(lap_time), 3), session_id),
        )
        conn.commit()
        return int(cur.lastrowid)
    finally:
        conn.close()


def get_history() -> Dict[str, Any]:
    """Return all past sessions with their laps and overall best laps per track."""
    conn = _get_conn()
    try:
        session_rows = conn.execute(
            """
            SELECT id, mode, track_id, track_name, started_at, best_lap_time
            FROM sessions
            ORDER BY started_at DESC
            """
        ).fetchall()

        sessions: List[Dict[str, Any]] = []
        for s in session_rows:
            lap_rows = conn.execute(
                """
                SELECT id, lap_number, lap_time, sector_times, mistakes_json,
                       good_points_json, is_best, created_at
                FROM laps
                WHERE session_id = ?
                ORDER BY lap_number ASC, id ASC
                """,
                (s["id"],),
            ).fetchall()

            laps = []
            for lr in lap_rows:
                laps.append(
                    {
                        "id": lr["id"],
                        "lap_number": lr["lap_number"],
                        "lap_time": lr["lap_time"],
                        "sector_times": json.loads(lr["sector_times"]),
                        "mistakes": json.loads(lr["mistakes_json"]),
                        "good_points": json.loads(lr["good_points_json"]),
                        "is_best": bool(lr["is_best"]),
                        "created_at": lr["created_at"],
                    }
                )

            sessions.append(
                {
                    "id": s["id"],
                    "mode": s["mode"],
                    "track_id": s["track_id"],
                    "track_name": s["track_name"],
                    "started_at": s["started_at"],
                    "best_lap_time": s["best_lap_time"],
                    "lap_count": len(laps),
                    "laps": laps,
                }
            )

        best_rows = conn.execute(
            """
            SELECT l.id, l.session_id, l.lap_number, l.lap_time, l.sector_times,
                   l.created_at, s.track_id, s.track_name, s.mode
            FROM laps l
            JOIN sessions s ON s.id = l.session_id
            ORDER BY l.lap_time ASC
            LIMIT 10
            """
        ).fetchall()

        best_laps = [
            {
                "id": br["id"],
                "session_id": br["session_id"],
                "lap_number": br["lap_number"],
                "lap_time": br["lap_time"],
                "sector_times": json.loads(br["sector_times"]),
                "created_at": br["created_at"],
                "track_id": br["track_id"],
                "track_name": br["track_name"],
                "mode": br["mode"],
            }
            for br in best_rows
        ]

        return {"sessions": sessions, "best_laps": best_laps}
    finally:
        conn.close()
