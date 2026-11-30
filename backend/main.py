import asyncio
import logging
import os
import time
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Set

from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from pydantic import BaseModel

from backend.coach.llm_coach import LLMCoach
from backend.coach.rules import TelemetryAnalyzer
from backend.db import create_session, get_history, init_db, save_lap, update_session_track
from backend.telemetry.fastf1_replay import FastF1DemoReplayer, RED_BULL_RING_NAME, RED_BULL_RING_TRACK_ID
from backend.telemetry.udp_listener import UDPTelemetryListener

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("f1_coach")


class DemoToggleRequest(BaseModel):
    enabled: Optional[bool] = None


class SpeedRequest(BaseModel):
    multiplier: float = 1.0


class TTSRequest(BaseModel):
    text: str


class CoachEngine:
    """Central runtime coordinating UDP/Demo telemetry, rule analysis, LLM coaching, and WS broadcast."""

    def __init__(self) -> None:
        self.udp = UDPTelemetryListener(host="0.0.0.0", port=20777, timeout_s=3.0)
        self.demo = FastF1DemoReplayer()
        self.analyzer = TelemetryAnalyzer()
        self.coach = LLMCoach(voice_cooldown_seconds=8.0)

        self.clients: Set[WebSocket] = set()
        self.session_active: bool = True
        self.demo_forced: bool = False  # False = auto-switch (UDP if connected, else Demo)
        self.session_id: str = self._new_session_id()
        self.current_mode: str = "demo"
        self.current_track_id: int = RED_BULL_RING_TRACK_ID
        self.current_track_name: str = RED_BULL_RING_NAME

        self.latest_frame: Optional[Dict[str, Any]] = None
        self.latest_delta: Optional[float] = None
        self.latest_lap_report: Optional[Dict[str, Any]] = None
        self.pending_coach_messages: List[Dict[str, Any]] = []
        self.pending_lap_reports: List[Dict[str, Any]] = []
        self.track_version: int = 1
        self._bg_tasks: Set[asyncio.Task] = set()
        self._loop_task: Optional[asyncio.Task] = None

    @staticmethod
    def _new_session_id() -> str:
        return f"session_{datetime.now(timezone.utc).strftime('%Y%m%d_%H%M%S_%f')[:19]}"

    async def start(self) -> None:
        init_db()
        create_session(self.session_id, self.current_mode, self.current_track_id, self.current_track_name)
        await self.udp.start()
        self._loop_task = asyncio.create_task(self._telemetry_loop())
        logger.info("AI Driver Coach engine started (session=%s)", self.session_id)

    async def stop(self) -> None:
        if self._loop_task is not None:
            self._loop_task.cancel()
            try:
                await self._loop_task
            except asyncio.CancelledError:
                pass
        for t in list(self._bg_tasks):
            t.cancel()
        self.udp.stop()

    def start_new_session(self, demo_mode: Optional[bool] = None) -> Dict[str, Any]:
        if demo_mode is not None:
            self.demo_forced = demo_mode
        self.session_active = True
        self.session_id = self._new_session_id()
        self.demo.reset()
        self.analyzer.reset_reference()
        self.coach.clear_feed()
        self.latest_lap_report = None
        self.pending_coach_messages.clear()
        self.pending_lap_reports.clear()
        self.track_version += 1
        create_session(self.session_id, self.current_mode, self.current_track_id, self.current_track_name)
        return self.get_status_payload()

    def set_demo_mode(self, enabled: Optional[bool]) -> Dict[str, Any]:
        if enabled is None:
            self.demo_forced = not self.demo_forced
        else:
            self.demo_forced = enabled
        if self.demo_forced:
            self.demo.reset()
            self.analyzer.reset_current_lap_state(1)
            self.track_version += 1
        return self.get_status_payload()

    def reset_reference(self) -> Dict[str, Any]:
        self.analyzer.reset_reference()
        self.latest_lap_report = None
        self.track_version += 1
        return self.get_status_payload()

    def get_status_payload(self) -> Dict[str, Any]:
        ref_time = self.analyzer.reference_lap.lap_time if self.analyzer.reference_lap else None
        best_time = self.analyzer.best_lap.lap_time if self.analyzer.best_lap else None
        return {
            "session_id": self.session_id,
            "active": self.session_active,
            "mode": self.current_mode,
            "game_connected": self.udp.is_game_connected(),
            "demo_forced": self.demo_forced,
            "has_reference": self.analyzer.reference_lap is not None,
            "reference_lap_time": ref_time,
            "best_lap_time": best_time,
            "last_lap_time": self.analyzer.last_lap_time,
            "live_delta": self.latest_delta,
            "llm_provider": self.coach.llm_provider,
            "elevenlabs_enabled": self.coach.elevenlabs_enabled,
            "demo_speed": self.demo.speed_multiplier,
            "track_version": self.track_version,
        }

    def get_init_payload(self) -> Dict[str, Any]:
        ref_points = (
            self.analyzer.reference_lap.to_track_points()
            if self.analyzer.reference_lap is not None
            else []
        )
        track_outline = (
            ref_points
            if ref_points
            else (self.demo.get_track_outline() if self.current_mode == "demo" else [])
        )
        best_series = (
            self.analyzer.best_lap.to_chart_series()
            if self.analyzer.best_lap is not None
            else []
        )
        # Current lap sampled points so reconnecting mid-lap fills the chart
        curr_series = []
        if self.analyzer.current_frames:
            step = max(1, len(self.analyzer.current_frames) // 180)
            curr_series = [
                {
                    "distance": round(float(f["lap_distance"]), 1),
                    "speed": round(float(f["speed"]), 1),
                    "throttle": round(float(f["throttle"]), 1),
                    "brake": round(float(f["brake"]), 1),
                }
                for f in self.analyzer.current_frames[::step]
            ]

        return {
            "type": "init",
            "session": self.get_status_payload(),
            "track_outline": track_outline,
            "reference_points": ref_points,
            "corners": self.analyzer.current_corners_def,
            "best_lap_series": best_series,
            "current_lap_series": curr_series,
            "coach_feed": self.coach.get_recent_feed(6),
            "latest_lap_report": self.latest_lap_report,
        }

    async def _handle_rule_event(self, event: Dict[str, Any]) -> None:
        try:
            msg = await self.coach.generate_coaching_message(event)
            self.pending_coach_messages.append(msg)
        except Exception as exc:
            logger.warning("Error generating coaching message: %s", exc)

    async def _broadcast(self, payload: Dict[str, Any]) -> None:
        if not self.clients:
            return
        dead: List[WebSocket] = []
        for ws in list(self.clients):
            try:
                await ws.send_json(payload)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.clients.discard(ws)

    async def _telemetry_loop(self) -> None:
        interval = 0.05  # 20Hz
        next_tick = time.monotonic()

        while True:
            next_tick += interval
            if self.session_active:
                udp_frame = None if self.demo_forced else self.udp.get_latest_frame()
                if udp_frame is not None:
                    frame = udp_frame
                    new_mode = "live"
                else:
                    frame = self.demo.next_frame()
                    new_mode = "demo"

                if new_mode != self.current_mode or int(frame["track_id"]) != self.current_track_id:
                    self.current_mode = new_mode
                    self.current_track_id = int(frame["track_id"])
                    self.current_track_name = str(frame["track_name"])
                    update_session_track(self.session_id, self.current_mode, self.current_track_id, self.current_track_name)
                    self.track_version += 1

                analysis = self.analyzer.process_frame(frame)
                self.latest_frame = frame
                self.latest_delta = analysis["live_delta"]

                for evt in analysis["events"]:
                    task = asyncio.create_task(self._handle_rule_event(evt))
                    self._bg_tasks.add(task)
                    task.add_done_callback(self._bg_tasks.discard)

                completed = analysis["completed_lap"]
                if completed is not None:
                    save_lap(
                        session_id=self.session_id,
                        lap_number=completed["lap_number"],
                        lap_time=completed["lap_time"],
                        sector_times=completed["sector_times"],
                        mistakes=completed["all_mistakes"],
                        good_points=completed["good_points"],
                        is_best=completed["is_best"],
                    )
                    self.latest_lap_report = completed
                    self.track_version += 1
                    self.pending_lap_reports.append(completed)

                # Emit any freshly completed coaching messages or lap reports
                new_msgs = []
                if self.pending_coach_messages:
                    new_msgs = list(self.pending_coach_messages)
                    self.pending_coach_messages.clear()

                lap_reports = []
                if self.pending_lap_reports:
                    lap_reports = list(self.pending_lap_reports)
                    self.pending_lap_reports.clear()

                payload: Dict[str, Any] = {
                    "type": "telemetry",
                    "telemetry": frame,
                    "session": self.get_status_payload(),
                    "coach_feed": self.coach.get_recent_feed(6),
                    "new_coach_messages": new_msgs,
                    "lap_reports": lap_reports,
                }
                if lap_reports:
                    payload["reference_points"] = (
                        self.analyzer.reference_lap.to_track_points()
                        if self.analyzer.reference_lap
                        else []
                    )
                    payload["best_lap_series"] = (
                        self.analyzer.best_lap.to_chart_series()
                        if self.analyzer.best_lap
                        else []
                    )
                    payload["corners"] = self.analyzer.current_corners_def

                await self._broadcast(payload)

            sleep_for = next_tick - time.monotonic()
            if sleep_for > 0:
                await asyncio.sleep(sleep_for)
            else:
                next_tick = time.monotonic()


engine = CoachEngine()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    await engine.start()
    try:
        yield
    finally:
        await engine.stop()


app = FastAPI(title="F1 AI Driver Coach", version="1.0.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health")
def health() -> Dict[str, Any]:
    return {"status": "ok", "session": engine.get_status_payload()}


@app.get("/api/config")
def get_config() -> Dict[str, Any]:
    return {
        "llm_provider": engine.coach.llm_provider,
        "elevenlabs_enabled": engine.coach.elevenlabs_enabled,
        "udp_port": 20777,
    }


@app.post("/api/session/start")
def start_session(body: Optional[DemoToggleRequest] = None) -> Dict[str, Any]:
    demo_mode = body.enabled if body is not None else None
    status = engine.start_new_session(demo_mode=demo_mode)
    return {"status": "started", "session": status, "init": engine.get_init_payload()}


@app.post("/api/session/demo")
def toggle_demo(body: Optional[DemoToggleRequest] = None) -> Dict[str, Any]:
    enabled = body.enabled if body is not None else None
    status = engine.set_demo_mode(enabled)
    return {"status": "ok", "session": status, "init": engine.get_init_payload()}


@app.post("/api/session/speed")
def set_demo_speed(body: SpeedRequest) -> Dict[str, Any]:
    spd = engine.demo.set_speed(body.multiplier)
    return {"status": "ok", "demo_speed": spd, "session": engine.get_status_payload()}


@app.post("/api/session/reset-reference")
def reset_reference() -> Dict[str, Any]:
    status = engine.reset_reference()
    return {"status": "reset", "session": status, "init": engine.get_init_payload()}


@app.get("/api/history")
def history() -> Dict[str, Any]:
    return get_history()


@app.post("/api/tts")
def tts(req: TTSRequest) -> Response:
    if not engine.coach.elevenlabs_enabled:
        raise HTTPException(status_code=404, detail="ElevenLabs API key not configured")
    audio = engine.coach.synthesize_elevenlabs_tts(req.text)
    if audio is None:
        raise HTTPException(status_code=502, detail="ElevenLabs TTS generation failed")
    return Response(content=audio, media_type="audio/mpeg")


@app.websocket("/ws/telemetry")
async def websocket_telemetry(ws: WebSocket) -> None:
    await ws.accept()
    engine.clients.add(ws)
    try:
        await ws.send_json(engine.get_init_payload())
        while True:
            # Keep connection alive and handle optional client commands
            msg = await ws.receive_text()
            if msg == "sync":
                await ws.send_json(engine.get_init_payload())
    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        engine.clients.discard(ws)


if __name__ == "__main__":
    import uvicorn

    port = int(os.getenv("PORT", "8000"))
    uvicorn.run("backend.main:app", host="0.0.0.0", port=port, reload=False)
