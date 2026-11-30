import math
from dataclasses import asdict, dataclass, field
from typing import Any, Dict, List, Optional, Set, Tuple

import numpy as np

from backend.telemetry.fastf1_replay import RED_BULL_RING_CORNERS, RED_BULL_RING_TRACK_ID


@dataclass
class CornerMetrics:
    corner_number: int
    corner_name: str
    braking_point_distance: Optional[float] = None
    entry_speed: Optional[float] = None
    minimum_corner_speed: Optional[float] = None
    throttle_application_point: Optional[float] = None
    exit_speed: Optional[float] = None
    _min_speed_dist: Optional[float] = field(default=None, repr=False)

    def to_dict(self) -> Dict[str, Any]:
        return {
            "corner_number": self.corner_number,
            "corner_name": self.corner_name,
            "braking_point_distance": self.braking_point_distance,
            "entry_speed": self.entry_speed,
            "minimum_corner_speed": self.minimum_corner_speed,
            "throttle_application_point": self.throttle_application_point,
            "exit_speed": self.exit_speed,
        }


@dataclass
class StoredLap:
    lap_number: int
    lap_time: float
    sector_times: List[float]
    distances: np.ndarray
    times: np.ndarray
    speeds: np.ndarray
    throttles: np.ndarray
    brakes: np.ndarray
    steerings: np.ndarray
    xs: np.ndarray
    ys: np.ndarray
    corners_def: List[Dict[str, Any]]
    corner_metrics: Dict[int, CornerMetrics]

    def sample_at_distance(self, dist: float) -> Dict[str, float]:
        if len(self.distances) == 0:
            return {"time": 0.0, "speed": 0.0, "throttle": 0.0, "brake": 0.0, "x": 0.0, "y": 0.0}
        d = float(np.clip(dist, self.distances[0], self.distances[-1]))
        return {
            "time": float(np.interp(d, self.distances, self.times)),
            "speed": float(np.interp(d, self.distances, self.speeds)),
            "throttle": float(np.interp(d, self.distances, self.throttles)),
            "brake": float(np.interp(d, self.distances, self.brakes)),
            "x": float(np.interp(d, self.distances, self.xs)),
            "y": float(np.interp(d, self.distances, self.ys)),
        }

    def to_chart_series(self, step_m: float = 25.0) -> List[Dict[str, float]]:
        if len(self.distances) == 0:
            return []
        max_d = float(self.distances[-1])
        grid = np.arange(0.0, max_d + 1.0, step_m)
        spds = np.interp(grid, self.distances, self.speeds)
        thrs = np.interp(grid, self.distances, self.throttles)
        brks = np.interp(grid, self.distances, self.brakes)
        return [
            {
                "distance": round(float(d), 1),
                "speed": round(float(s), 1),
                "throttle": round(float(t), 1),
                "brake": round(float(b), 1),
            }
            for d, s, t, b in zip(grid, spds, thrs, brks)
        ]

    def to_track_points(self) -> List[Dict[str, float]]:
        if len(self.xs) == 0:
            return []
        step = max(1, len(self.xs) // 350)
        return [
            {
                "x": round(float(x), 2),
                "y": round(float(y), 2),
                "lap_distance": round(float(d), 1),
            }
            for x, y, d in zip(self.xs[::step], self.ys[::step], self.distances[::step])
        ]


def _detect_corners_from_lap(
    distances: np.ndarray,
    brakes: np.ndarray,
    steerings: np.ndarray,
    speeds: np.ndarray,
    track_id: int,
) -> List[Dict[str, Any]]:
    if track_id == RED_BULL_RING_TRACK_ID:
        return RED_BULL_RING_CORNERS

    # Generic corner detector for any F1 23/24 track
    corners: List[Dict[str, Any]] = []
    in_zone = False
    zone_start = 0.0
    min_spd = 999.0
    apex_d = 0.0
    num = 1

    for d, b, st, s in zip(distances, brakes, steerings, speeds):
        active = (b > 25.0) or (abs(st) > 0.35)
        if active and not in_zone:
            in_zone = True
            zone_start = max(0.0, float(d) - 40.0)
            min_spd = float(s)
            apex_d = float(d)
        elif active and in_zone:
            if s < min_spd:
                min_spd = float(s)
                apex_d = float(d)
        elif not active and in_zone:
            zone_end = float(d) + 30.0
            if zone_end - zone_start >= 60.0:
                corners.append(
                    {
                        "number": num,
                        "name": f"Turn {num}",
                        "start_m": round(zone_start, 1),
                        "apex_m": round(apex_d, 1),
                        "end_m": round(zone_end, 1),
                    }
                )
                num += 1
            in_zone = False

    return corners


def _compute_corner_metrics(
    frames: List[Dict[str, Any]],
    corners_def: List[Dict[str, Any]],
) -> Dict[int, CornerMetrics]:
    metrics: Dict[int, CornerMetrics] = {}
    for c in corners_def:
        num = c["number"]
        start_m = float(c["start_m"])
        apex_m = float(c["apex_m"])
        end_m = float(c["end_m"])
        cm = CornerMetrics(corner_number=num, corner_name=c["name"])

        zone_frames = [
            f for f in frames if (start_m - 70.0) <= float(f["lap_distance"]) <= (end_m + 30.0)
        ]
        if not zone_frames:
            metrics[num] = cm
            continue

        # Entry speed near corner start
        entry_candidates = [f for f in zone_frames if float(f["lap_distance"]) >= start_m - 20.0]
        if entry_candidates:
            cm.entry_speed = round(float(entry_candidates[0]["speed"]), 1)

        # Braking point distance (first point where brake > 20%)
        for f in zone_frames:
            if float(f["brake"]) > 20.0:
                cm.braking_point_distance = round(float(f["lap_distance"]), 1)
                break

        # Minimum corner speed
        min_frame = min(zone_frames, key=lambda f: float(f["speed"]))
        cm.minimum_corner_speed = round(float(min_frame["speed"]), 1)
        cm._min_speed_dist = float(min_frame["lap_distance"])

        # Throttle application point (first point after apex/min speed where throttle > 50%)
        pivot = cm._min_speed_dist if cm._min_speed_dist is not None else apex_m
        for f in zone_frames:
            if float(f["lap_distance"]) >= pivot and float(f["throttle"]) > 50.0:
                cm.throttle_application_point = round(float(f["lap_distance"]), 1)
                break

        # Exit speed near corner end
        exit_candidates = [f for f in zone_frames if float(f["lap_distance"]) >= end_m - 15.0]
        if exit_candidates:
            cm.exit_speed = round(float(exit_candidates[0]["speed"]), 1)

        metrics[num] = cm
    return metrics


class TelemetryAnalyzer:
    """
    Maintains reference lap, best lap, live delta, corner metrics,
    and deterministic coaching rule evaluation.
    """

    def __init__(self) -> None:
        self.reference_lap: Optional[StoredLap] = None
        self.best_lap: Optional[StoredLap] = None
        self.last_lap_time: Optional[float] = None
        self.current_lap_number: int = 1
        self.current_frames: List[Dict[str, Any]] = []
        self.current_corners_def: List[Dict[str, Any]] = RED_BULL_RING_CORNERS
        self.current_corner_metrics: Dict[int, CornerMetrics] = {}
        self.current_lap_mistakes: List[Dict[str, Any]] = []
        self.current_lap_good_points: List[str] = []

        self._fired_keys: Set[Tuple[int, int, str]] = set()
        self._coast_seconds: float = 0.0
        self._last_frame_ts: Optional[float] = None
        self._active_corner_braking_dist: Dict[int, float] = {}
        self._completed_corners_this_lap: Set[int] = set()

    def reset_reference(self) -> None:
        self.reference_lap = None
        self.best_lap = None
        self.last_lap_time = None
        self.reset_current_lap_state(1)

    def reset_current_lap_state(self, lap_number: int) -> None:
        self.current_lap_number = lap_number
        self.current_frames = []
        self.current_corner_metrics = {}
        self.current_lap_mistakes = []
        self.current_lap_good_points = []
        self._fired_keys.clear()
        self._coast_seconds = 0.0
        self._last_frame_ts = None
        self._active_corner_braking_dist.clear()
        self._completed_corners_this_lap.clear()

    def _get_corner_for_distance(self, dist: float, track_id: int) -> Optional[Dict[str, Any]]:
        corners = (
            self.reference_lap.corners_def
            if self.reference_lap is not None
            else (RED_BULL_RING_CORNERS if track_id == RED_BULL_RING_TRACK_ID else self.current_corners_def)
        )
        for c in corners:
            if (float(c["start_m"]) - 75.0) <= dist <= (float(c["end_m"]) + 35.0):
                return c
        return None

    def process_frame(self, frame: Dict[str, Any]) -> Dict[str, Any]:
        """
        Ingest a 20Hz telemetry frame, detect lap completion, compute live delta,
        update corner metrics, and return any newly triggered coaching rule events.
        """
        lap_num = int(frame.get("lap_number", 1))
        track_id = int(frame.get("track_id", RED_BULL_RING_TRACK_ID))
        if track_id == RED_BULL_RING_TRACK_ID:
            self.current_corners_def = RED_BULL_RING_CORNERS

        completed_lap_report: Optional[Dict[str, Any]] = None

        # Detect lap transition (either lap_number increments OR lap_distance wraps sharply from end to start)
        prev_dist = float(self.current_frames[-1]["lap_distance"]) if self.current_frames else 0.0
        curr_dist = float(frame.get("lap_distance", 0.0))
        wrapped = len(self.current_frames) > 40 and (prev_dist - curr_dist) > 1000.0

        if lap_num != self.current_lap_number or wrapped:
            completed_lap_report = self._finalize_current_lap(frame, track_id)
            self.reset_current_lap_state(lap_num)

        # Compute dt for coasting timer
        now_ts = float(frame.get("timestamp", 0.0))
        dt = 0.05 if self._last_frame_ts is None else max(0.01, min(0.25, now_ts - self._last_frame_ts))
        self._last_frame_ts = now_ts

        self.current_frames.append(frame)

        # Live delta vs best lap (or reference lap)
        comp_lap = self.best_lap or self.reference_lap
        live_delta: Optional[float] = None
        if comp_lap is not None:
            ref_sample = comp_lap.sample_at_distance(curr_dist)
            live_delta = round(float(frame["lap_time"]) - ref_sample["time"], 3)

        # Evaluate deterministic rules
        events = self._evaluate_rules(frame, dt, live_delta, track_id)

        return {
            "live_delta": live_delta,
            "events": events,
            "completed_lap": completed_lap_report,
        }

    def _finalize_current_lap(self, next_frame: Dict[str, Any], track_id: int) -> Optional[Dict[str, Any]]:
        if len(self.current_frames) < 20:
            return None

        last_f = self.current_frames[-1]
        # Prefer explicit last_lap_time if provided by UDP/replayer and > 5s
        lap_time = float(next_frame.get("last_lap_time") or 0.0)
        if lap_time <= 5.0:
            lap_time = float(last_f.get("lap_time", 0.0))
        if lap_time <= 5.0:
            return None

        sector_times = last_f.get("final_sector_times") or last_f.get("sector_times") or [0.0, 0.0, 0.0]

        # Build monotonic distance array for interpolation
        df_frames = sorted(self.current_frames, key=lambda f: float(f["lap_distance"]))
        distances = np.array([float(f["lap_distance"]) for f in df_frames], dtype=float)
        times = np.array([float(f["lap_time"]) for f in df_frames], dtype=float)
        speeds = np.array([float(f["speed"]) for f in df_frames], dtype=float)
        throttles = np.array([float(f["throttle"]) for f in df_frames], dtype=float)
        brakes = np.array([float(f["brake"]) for f in df_frames], dtype=float)
        steerings = np.array([float(f["steering"]) for f in df_frames], dtype=float)
        xs = np.array([float(f["x"]) for f in df_frames], dtype=float)
        ys = np.array([float(f["y"]) for f in df_frames], dtype=float)

        corners_def = _detect_corners_from_lap(distances, brakes, steerings, speeds, track_id)
        corner_metrics = _compute_corner_metrics(self.current_frames, corners_def)

        stored = StoredLap(
            lap_number=self.current_lap_number,
            lap_time=round(lap_time, 3),
            sector_times=[round(float(s), 3) for s in sector_times],
            distances=distances,
            times=times,
            speeds=speeds,
            throttles=throttles,
            brakes=brakes,
            steerings=steerings,
            xs=xs,
            ys=ys,
            corners_def=corners_def,
            corner_metrics=corner_metrics,
        )

        prev_best_time = self.best_lap.lap_time if self.best_lap is not None else None
        is_reference = False
        is_best = False

        if self.reference_lap is None:
            self.reference_lap = stored
            self.best_lap = stored
            is_reference = True
            is_best = True
        elif self.best_lap is None or stored.lap_time < self.best_lap.lap_time:
            self.best_lap = stored
            is_best = True

        self.last_lap_time = stored.lap_time
        delta_vs_best = round(stored.lap_time - prev_best_time, 3) if prev_best_time is not None else 0.0

        # Rank Top 3 mistakes (Critical first, then Warning)
        severity_rank = {"Critical": 0, "Warning": 1, "Good": 2}
        sorted_mistakes = sorted(
            self.current_lap_mistakes,
            key=lambda m: severity_rank.get(m.get("severity", "Warning"), 1),
        )
        top_mistakes = sorted_mistakes[:3]

        if self.current_lap_good_points:
            good_highlight = self.current_lap_good_points[0]
        elif is_reference:
            good_highlight = "Clean baseline reference lap recorded across all sectors."
        elif delta_vs_best <= 0:
            good_highlight = f"Strong pace! Improved personal best by {abs(delta_vs_best):.3f}s."
        else:
            good_highlight = "Consistent throttle application on main straight."

        return {
            "lap_number": stored.lap_number,
            "lap_time": stored.lap_time,
            "sector_times": stored.sector_times,
            "delta_vs_best": delta_vs_best,
            "is_reference": is_reference,
            "is_best": is_best,
            "top_mistakes": top_mistakes,
            "all_mistakes": self.current_lap_mistakes,
            "good_highlight": good_highlight,
            "good_points": self.current_lap_good_points,
            "corner_metrics": {str(k): v.to_dict() for k, v in corner_metrics.items()},
        }

    def _emit_event(
        self,
        corner_num: int,
        corner_name: str,
        rule_id: str,
        severity: str,
        frame: Dict[str, Any],
        delta: Optional[float],
        ref_values: Dict[str, Any],
        detail: str,
    ) -> Optional[Dict[str, Any]]:
        key = (self.current_lap_number, corner_num, rule_id)
        if key in self._fired_keys:
            return None
        self._fired_keys.add(key)

        evt = {
            "corner": corner_num,
            "corner_name": corner_name,
            "rule": rule_id,
            "severity": severity,
            "speed": float(frame["speed"]),
            "brake": float(frame["brake"]),
            "throttle": float(frame["throttle"]),
            "steering": float(frame["steering"]),
            "lap_distance": float(frame["lap_distance"]),
            "delta": delta if delta is not None else 0.0,
            "reference": ref_values,
            "detail": detail,
        }
        if severity in ("Warning", "Critical"):
            self.current_lap_mistakes.append(
                {
                    "corner": corner_num,
                    "corner_name": corner_name,
                    "rule": rule_id,
                    "severity": severity,
                    "detail": detail,
                }
            )
        return evt

    def _evaluate_rules(
        self,
        frame: Dict[str, Any],
        dt: float,
        live_delta: Optional[float],
        track_id: int,
    ) -> List[Dict[str, Any]]:
        events: List[Dict[str, Any]] = []
        dist = float(frame["lap_distance"])
        speed = float(frame["speed"])
        throttle = float(frame["throttle"])
        brake = float(frame["brake"])
        steering = float(frame["steering"])
        x = float(frame["x"])
        y = float(frame["y"])

        corner = self._get_corner_for_distance(dist, track_id)
        corner_num = int(corner["number"]) if corner else 0
        corner_name = corner["name"] if corner else "Straight"

        # Standalone Rule d): Throttle too early / wheelspin: throttle > 80% while |steering| > 0.6
        if throttle > 80.0 and abs(steering) > 0.6:
            evt = self._emit_event(
                corner_num=corner_num or 1,
                corner_name=corner_name,
                rule_id="throttle_too_early",
                severity="Critical",
                frame=frame,
                delta=live_delta,
                ref_values={"max_safe_throttle": 65.0, "steering": round(steering, 2)},
                detail=f"T{corner_num or 1}: {throttle:.0f}% throttle at {abs(steering):.2f} steering angle",
            )
            if evt:
                events.append(evt)

        # Standalone Rule c): Coasting: throttle 0% and brake 0% for > 0.8s in a corner zone
        if corner is not None and throttle <= 2.0 and brake <= 2.0:
            self._coast_seconds += dt
            if self._coast_seconds > 0.8:
                evt = self._emit_event(
                    corner_num=corner_num,
                    corner_name=corner_name,
                    rule_id="coasting",
                    severity="Warning",
                    frame=frame,
                    delta=live_delta,
                    ref_values={"coast_seconds": round(self._coast_seconds, 2)},
                    detail=f"T{corner_num}: Coasted {self._coast_seconds:.1f}s with zero throttle and brake",
                )
                if evt:
                    events.append(evt)
        else:
            self._coast_seconds = 0.0

        # Rules requiring Reference Lap comparison
        if self.reference_lap is None:
            return events

        ref_sample = self.reference_lap.sample_at_distance(dist)

        # Track live braking point inside corner entry
        if corner is not None:
            c_start = float(corner["start_m"])
            c_apex = float(corner["apex_m"])
            c_end = float(corner["end_m"])
            ref_cm = self.reference_lap.corner_metrics.get(corner_num)

            if corner_num not in self._active_corner_braking_dist and brake > 20.0:
                self._active_corner_braking_dist[corner_num] = dist

                # Rule b): Braking too early (> 30m earlier than reference)
                if ref_cm and ref_cm.braking_point_distance is not None:
                    diff_m = ref_cm.braking_point_distance - dist
                    if diff_m > 30.0:
                        evt = self._emit_event(
                            corner_num=corner_num,
                            corner_name=corner_name,
                            rule_id="braking_too_early",
                            severity="Warning",
                            frame=frame,
                            delta=live_delta,
                            ref_values={
                                "ref_brake_dist": ref_cm.braking_point_distance,
                                "actual_brake_dist": round(dist, 1),
                                "early_by_m": round(diff_m, 1),
                            },
                            detail=f"T{corner_num}: Braked {diff_m:.0f}m earlier than reference ({dist:.0f}m vs {ref_cm.braking_point_distance:.0f}m)",
                        )
                        if evt:
                            events.append(evt)

            # Rule a): Braking too late: brake > 90% and speed still high ~50m before corner vs reference
            if brake > 90.0 and (c_start - 5.0) <= dist <= (c_apex - 15.0):
                speed_excess = speed - ref_sample["speed"]
                if speed_excess > 12.0:
                    evt = self._emit_event(
                        corner_num=corner_num,
                        corner_name=corner_name,
                        rule_id="braking_too_late",
                        severity="Critical",
                        frame=frame,
                        delta=live_delta,
                        ref_values={
                            "ref_speed": round(ref_sample["speed"], 1),
                            "speed_excess": round(speed_excess, 1),
                        },
                        detail=f"T{corner_num}: {brake:.0f}% brake, +{speed_excess:.0f} km/h over reference",
                    )
                    if evt:
                        events.append(evt)

            # Rule e): Bad exit (checked as car exits corner zone): exit speed 5+ km/h slower than reference
            if dist >= (c_end - 12.0) and corner_num not in self._completed_corners_this_lap:
                self._completed_corners_this_lap.add(corner_num)
                if ref_cm and ref_cm.exit_speed is not None:
                    exit_loss = ref_cm.exit_speed - speed
                    if exit_loss >= 5.0:
                        evt = self._emit_event(
                            corner_num=corner_num,
                            corner_name=corner_name,
                            rule_id="bad_exit",
                            severity="Warning",
                            frame=frame,
                            delta=live_delta,
                            ref_values={
                                "ref_exit_speed": ref_cm.exit_speed,
                                "actual_exit_speed": round(speed, 1),
                                "speed_loss": round(exit_loss, 1),
                            },
                            detail=f"T{corner_num}: Exit speed {exit_loss:.1f} km/h slower ({speed:.0f} vs {ref_cm.exit_speed:.0f} km/h)",
                        )
                        if evt:
                            events.append(evt)
                    elif exit_loss <= -2.0:
                        # Positive highlight!
                        good_msg = f"Turn {corner_num} exit speed +{abs(exit_loss):.1f} km/h faster than reference."
                        self.current_lap_good_points.append(good_msg)
                        evt = self._emit_event(
                            corner_num=corner_num,
                            corner_name=corner_name,
                            rule_id="good_exit",
                            severity="Good",
                            frame=frame,
                            delta=live_delta,
                            ref_values={
                                "ref_exit_speed": ref_cm.exit_speed,
                                "actual_exit_speed": round(speed, 1),
                            },
                            detail=good_msg,
                        )
                        if evt:
                            events.append(evt)

        # Rule f): Inconsistent line: X/Y position deviates > 8m from reference at same distance
        line_dev = math.hypot(x - ref_sample["x"], y - ref_sample["y"])
        if line_dev > 8.0:
            evt = self._emit_event(
                corner_num=corner_num or 1,
                corner_name=corner_name,
                rule_id="inconsistent_line",
                severity="Warning",
                frame=frame,
                delta=live_delta,
                ref_values={"line_deviation_m": round(line_dev, 1)},
                detail=f"T{corner_num or 1}: Racing line {line_dev:.1f}m off reference",
            )
            if evt:
                events.append(evt)

        return events
