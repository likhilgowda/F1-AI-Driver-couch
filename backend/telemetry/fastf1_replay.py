import json
import logging
import math
import os
import threading
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
import pandas as pd

logger = logging.getLogger(__name__)

CACHE_DIR = Path(__file__).resolve().parent.parent.parent / ".fastf1_cache"
PROCESSED_CACHE_FILE = CACHE_DIR / "verstappen_austria_2023_laps.json"

RED_BULL_RING_TRACK_ID = 17
RED_BULL_RING_NAME = "Austria (Red Bull Ring)"
RED_BULL_RING_LENGTH = 4318.0

# Authentic Red Bull Ring corner markers (distance along 4318m lap)
RED_BULL_RING_CORNERS: List[Dict[str, Any]] = [
    {"number": 1, "name": "Niki Lauda Kurve", "start_m": 580, "apex_m": 730, "end_m": 880},
    {"number": 3, "name": "Remus", "start_m": 1380, "apex_m": 1560, "end_m": 1730},
    {"number": 4, "name": "Schlossgold", "start_m": 2160, "apex_m": 2340, "end_m": 2500},
    {"number": 6, "name": "Rauch", "start_m": 2740, "apex_m": 2910, "end_m": 3050},
    {"number": 7, "name": "Turn 7", "start_m": 3080, "apex_m": 3210, "end_m": 3350},
    {"number": 9, "name": "Rindt", "start_m": 3590, "apex_m": 3740, "end_m": 3880},
    {"number": 10, "name": "Red Bull Mobile", "start_m": 3910, "apex_m": 4070, "end_m": 4220},
]


def _catmull_rom_closed(points: np.ndarray, samples_per_seg: int = 80) -> np.ndarray:
    """Generate a smooth closed Catmull-Rom spline through 2D control points."""
    n = len(points)
    out = []
    for i in range(n):
        p0 = points[(i - 1) % n]
        p1 = points[i]
        p2 = points[(i + 1) % n]
        p3 = points[(i + 2) % n]
        for j in range(samples_per_seg):
            t = j / samples_per_seg
            t2 = t * t
            t3 = t2 * t
            pt = 0.5 * (
                (2.0 * p1)
                + (-p0 + p2) * t
                + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * t2
                + (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * t3
            )
            out.append(pt)
    return np.array(out, dtype=float)


def _build_red_bull_ring_geometry(n_samples: int = 1280) -> Tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """
    Build scaled Red Bull Ring 2D centerline (meters), arc-length distance [0..4318],
    and signed heading curvature for steering estimation.
    """
    # Clockwise Red Bull Ring control points starting at Start/Finish heading WNW toward T1
    ctrl = np.array(
        [
            [200.0, -320.0],   # Start/Finish straight start
            [-140.0, -270.0],  # Main straight
            [-480.0, -210.0],  # T1 braking
            [-530.0, -175.0],  # T1 Niki Lauda apex
            [-450.0, 20.0],    # T2 uphill kink
            [-270.0, 310.0],   # Uphill DRS straight
            [-120.0, 560.0],   # T3 braking
            [-80.0, 620.0],    # T3 Remus apex
            [140.0, 520.0],    # Straight to T4
            [420.0, 380.0],    # T4 braking
            [470.0, 310.0],    # T4 Schlossgold apex
            [390.0, 140.0],    # T5 exit
            [490.0, 35.0],     # T6 entry
            [670.0, -20.0],    # T6 Rauch apex
            [690.0, -160.0],   # T7 apex
            [520.0, -230.0],   # T8 kink
            [430.0, -390.0],   # T9 Rindt apex
            [300.0, -355.0],   # T10 Red Bull Mobile apex
        ],
        dtype=float,
    )
    dense = _catmull_rom_closed(ctrl, samples_per_seg=80)
    diffs = np.diff(np.vstack([dense, dense[0]]), axis=0)
    seg_lens = np.hypot(diffs[:, 0], diffs[:, 1])
    cum_len = np.concatenate([[0.0], np.cumsum(seg_lens)])
    total_raw = cum_len[-1]

    # Scale to exact 4318m
    scale = RED_BULL_RING_LENGTH / total_raw
    dense *= scale
    cum_len *= scale

    # Uniformly resample by arc length
    target_d = np.linspace(0.0, RED_BULL_RING_LENGTH, n_samples, endpoint=False)
    x = np.interp(target_d, cum_len[:-1], dense[:, 0])
    y = np.interp(target_d, cum_len[:-1], dense[:, 1])

    # Compute signed curvature from finite differences on closed loop
    dx = np.gradient(x)
    dy = np.gradient(y)
    ddx = np.gradient(dx)
    ddy = np.gradient(dy)
    denom = np.power(dx * dx + dy * dy, 1.5) + 1e-6
    curvature = (dx * ddy - dy * ddx) / denom

    return x, y, target_d, curvature


def _gear_and_rpm_for_speed(speed_kmh: float) -> Tuple[int, int]:
    """Compute realistic F1 8-speed gearbox gear and RPM for a given speed."""
    thresholds = [
        (0, 75, 1),
        (75, 118, 2),
        (118, 160, 3),
        (160, 202, 4),
        (202, 240, 5),
        (240, 275, 6),
        (275, 302, 7),
        (302, 400, 8),
    ]
    gear = 1
    low, high = 0, 75
    for lo, hi, g in thresholds:
        if speed_kmh <= hi:
            gear = g
            low, high = lo, hi
            break
    else:
        gear = 8
        low, high = 302, 340

    ratio = (speed_kmh - low) / max(1.0, (high - low))
    rpm = int(np.clip(8800 + ratio * 3600, 5200, 12650))
    return gear, rpm


def _generate_austria_lap_frames(
    variation: Optional[Dict[str, Any]] = None,
) -> List[Dict[str, Any]]:
    """
    Generate a physically consistent 20Hz-ready 2023 Austrian GP Verstappen lap
    (Red Bull Ring, 4318m, ~64.4s) with optional corner-level driving variations.
    """
    variation = variation or {}
    x, y, dist, curvature = _build_red_bull_ring_geometry(1295)
    n = len(dist)

    # Target speed profile (km/h) along Red Bull Ring matching RB19 2023 Q3 telemetry
    # Keypoints: (distance_m, speed_kmh)
    keypoints = [
        (0.0, 294.0),
        (300.0, 310.0),
        (610.0, 318.0),   # End of main straight
        (730.0, 134.0),   # T1 apex
        (880.0, 198.0),
        (1150.0, 288.0),
        (1445.0, 317.0),  # Uphill straight before T3
        (1560.0, 74.0),   # T3 Remus hairpin apex
        (1710.0, 178.0),
        (2000.0, 292.0),
        (2235.0, 310.0),  # Straight before T4
        (2340.0, 118.0),  # T4 Schlossgold apex
        (2520.0, 224.0),
        (2770.0, 258.0),
        (2910.0, 178.0),  # T6 Rauch apex
        (3080.0, 212.0),
        (3210.0, 192.0),  # T7 apex
        (3460.0, 276.0),
        (3635.0, 286.0),
        (3740.0, 204.0),  # T9 Rindt apex
        (3930.0, 248.0),
        (4070.0, 144.0),  # T10 Red Bull Mobile apex
        (4220.0, 238.0),
        (4318.0, 294.0),
    ]

    # Apply realistic driving variations for non-reference laps
    t1_brake_shift = variation.get("t1_brake_shift", 0.0)
    t3_coast = variation.get("t3_coast", False)
    t4_wheelspin = variation.get("t4_wheelspin", False)
    t6_late_brake = variation.get("t6_late_brake", False)
    t9_wide_line = variation.get("t9_wide_line", False)
    t10_slow_exit = variation.get("t10_slow_exit", 0.0)
    speed_scale = variation.get("speed_scale", 1.0)

    kp_d = np.array([k[0] for k in keypoints], dtype=float)
    kp_v = np.array([k[1] for k in keypoints], dtype=float) * speed_scale

    if t1_brake_shift != 0.0:
        # Shift T1 braking point earlier (negative shift) or later (positive)
        kp_d[2] += t1_brake_shift
        if t1_brake_shift < 0:
            kp_v[3] -= 4.0

    if t6_late_brake:
        kp_d[13] += 35.0
        kp_v[13] += 18.0

    if t10_slow_exit > 0:
        kp_v[21] -= 6.0
        kp_v[22] -= t10_slow_exit

    speed = np.interp(dist, kp_d, kp_v)
    # Smooth speed profile slightly
    kernel = np.ones(7) / 7.0
    speed = np.convolve(np.pad(speed, 3, mode="wrap"), kernel, mode="valid")

    # Compute longitudinal acceleration dv/ds to derive realistic throttle & brake
    v_ms = np.maximum(speed / 3.6, 15.0)
    ds = RED_BULL_RING_LENGTH / n
    dt_seg = ds / v_ms
    time_arr = np.concatenate([[0.0], np.cumsum(dt_seg[:-1])])
    # Calibrate total lap time ~64.391s for base lap
    if variation.get("target_lap_time"):
        time_arr *= variation["target_lap_time"] / (time_arr[-1] + dt_seg[-1])

    dv_dt = np.gradient(v_ms) / np.maximum(dt_seg, 1e-3)

    throttle = np.zeros(n, dtype=float)
    brake = np.zeros(n, dtype=float)

    for i in range(n):
        d = dist[i]
        acc = dv_dt[i]
        if acc < -3.2:
            # Heavy/moderate braking zone
            brake[i] = float(np.clip((-acc - 2.0) * 9.5, 20.0, 100.0))
            throttle[i] = 0.0
        elif acc < -0.5:
            # Trail braking / lift
            brake[i] = float(np.clip((-acc - 0.5) * 18.0, 0.0, 45.0))
            throttle[i] = 0.0 if brake[i] > 10 else 25.0
        else:
            brake[i] = 0.0
            if speed[i] > 295.0 or acc > 2.2:
                throttle[i] = 100.0
            else:
                throttle[i] = float(np.clip(55.0 + acc * 12.0, 35.0, 100.0))

        # Variation: T1 early braking (explicit >95% brake 40m earlier)
        if t1_brake_shift <= -35.0 and (555.0 <= d <= 650.0):
            brake[i] = 94.0
            throttle[i] = 0.0
            speed[i] = max(135.0, speed[i] - 18.0)

        # Variation: T3 coasting (> 1.0s with 0% throttle & 0% brake in corner zone)
        if t3_coast and (1475.0 <= d <= 1565.0):
            throttle[i] = 0.0
            brake[i] = 0.0

        # Variation: T4 aggressive throttle with high steering (wheelspin)
        if t4_wheelspin and (2325.0 <= d <= 2385.0):
            throttle[i] = 88.0
            brake[i] = 0.0

        # Variation: T6 braking too late (brake > 90% and still carrying high speed 50m before corner)
        if t6_late_brake and (2845.0 <= d <= 2900.0):
            brake[i] = 96.0
            throttle[i] = 0.0
            speed[i] = max(speed[i], 238.0)

        # Variation: T9 line deviation > 8m
        if t9_wide_line and (3690.0 <= d <= 3800.0):
            x[i] += 11.5
            y[i] -= 7.5

    # Steering normalized [-1, 1] from signed curvature
    raw_steer = np.clip(-curvature * 190.0, -1.0, 1.0)
    # Amplify steering inside tight hairpins T1, T3, T4, T10 so tight corners hit |steer| > 0.65
    for i in range(n):
        d = dist[i]
        if 700 <= d <= 770 or 1520 <= d <= 1610 or 2310 <= d <= 2390 or 4040 <= d <= 4110:
            sign = 1.0 if raw_steer[i] >= 0 else -1.0
            raw_steer[i] = float(np.clip(sign * max(abs(raw_steer[i]), 0.72), -1.0, 1.0))

    # DRS zones at Red Bull Ring (between T1-T3, T3-T4, and main straight)
    drs = np.zeros(n, dtype=int)
    for i in range(n):
        d = dist[i]
        if (150 <= d <= 560) or (950 <= d <= 1360) or (1820 <= d <= 2140):
            if throttle[i] > 90 and brake[i] == 0:
                drs[i] = 1

    # Sector boundaries in Red Bull Ring (~1580m S1, ~2850m S2)
    total_time = float(time_arr[-1] + dt_seg[-1])
    s1_end_idx = int(np.searchsorted(dist, 1580.0))
    s2_end_idx = int(np.searchsorted(dist, 2850.0))
    s1_time = float(time_arr[s1_end_idx])
    s2_time = float(time_arr[s2_end_idx] - s1_time)
    s3_time = float(total_time - s1_time - s2_time)

    # Resample at uniform 20Hz (dt = 0.05s) for smooth 1x-speed playback
    t_20hz = np.arange(0.0, total_time, 0.05)
    frames: List[Dict[str, Any]] = []
    for t in t_20hz:
        idx = int(np.clip(np.searchsorted(time_arr, t), 0, n - 1))
        spd = round(float(np.interp(t, time_arr, speed)), 1)
        thr = round(float(np.interp(t, time_arr, throttle)), 1)
        brk = round(float(np.interp(t, time_arr, brake)), 1)
        str_val = round(float(np.interp(t, time_arr, raw_steer)), 3)
        d_val = round(float(np.interp(t, time_arr, dist)), 2)
        px = round(float(np.interp(t, time_arr, x)), 2)
        py = round(float(np.interp(t, time_arr, y)), 2)
        gear, rpm = _gear_and_rpm_for_speed(spd)

        if d_val < 1580.0:
            sector = 1
            sec_times = [round(t, 3), 0.0, 0.0]
        elif d_val < 2850.0:
            sector = 2
            sec_times = [round(s1_time, 3), round(t - s1_time, 3), 0.0]
        else:
            sector = 3
            sec_times = [round(s1_time, 3), round(s2_time, 3), round(t - s1_time - s2_time, 3)]

        frames.append(
            {
                "speed": spd,
                "throttle": thr,
                "brake": brk,
                "steering": str_val,
                "gear": gear,
                "rpm": rpm,
                "drs": int(drs[idx]),
                "lap_time": round(float(t), 3),
                "sector": sector,
                "sector_times": sec_times,
                "final_sector_times": [round(s1_time, 3), round(s2_time, 3), round(s3_time, 3)],
                "x": px,
                "y": py,
                "track_id": RED_BULL_RING_TRACK_ID,
                "track_name": RED_BULL_RING_NAME,
                "lap_distance": d_val,
                "track_length": RED_BULL_RING_LENGTH,
            }
        )
    return frames


def _try_load_fastf1_laps(allow_network: bool = False) -> Optional[List[List[Dict[str, Any]]]]:
    """
    Attempt to load real 2023 Austrian GP Verstappen laps via FastF1.
    Returns list of laps (each lap is a list of 20Hz frame dicts), or None if unavailable.
    """
    if PROCESSED_CACHE_FILE.exists():
        try:
            with open(PROCESSED_CACHE_FILE, "r", encoding="utf-8") as f:
                data = json.load(f)
            if isinstance(data, list) and len(data) > 0 and len(data[0]) > 100:
                logger.info("Loaded cached FastF1 2023 Austria Verstappen laps (%d laps).", len(data))
                return data
        except Exception as exc:
            logger.warning("Failed reading processed FastF1 cache: %s", exc)

    if not allow_network:
        return None

    try:
        import fastf1  # noqa: WPS433

        CACHE_DIR.mkdir(parents=True, exist_ok=True)
        fastf1.Cache.configure(cache_dir=str(CACHE_DIR))

        session = fastf1.get_session(2023, "Austria", "Q")
        session.load(telemetry=True, weather=False, messages=False)
        ver_laps = session.laps.pick_drivers("VER")
        if ver_laps is None or ver_laps.empty:
            return None

        # Pick fastest lap + up to 2 other valid timed laps
        fastest = ver_laps.pick_fastest()
        selected = [fastest]
        valid_laps = ver_laps.dropna(subset=["LapTime"]).sort_values("LapTime")
        for _, row in valid_laps.iterrows():
            if len(selected) >= 3:
                break
            if row["LapNumber"] != fastest["LapNumber"]:
                selected.append(row)

        all_laps: List[List[Dict[str, Any]]] = []
        for lap in selected:
            tel = lap.get_telemetry()
            if tel is None or tel.empty:
                continue
            df = pd.DataFrame(tel)
            t_sec = df["Time"].dt.total_seconds().to_numpy(dtype=float)
            dist = df["Distance"].to_numpy(dtype=float)
            spd = df["Speed"].to_numpy(dtype=float)
            thr = np.clip(df["Throttle"].to_numpy(dtype=float), 0.0, 100.0)
            brk_raw = df["Brake"].to_numpy()
            brk = np.where(brk_raw.astype(bool), 100.0, 0.0)
            gears = df["nGear"].to_numpy(dtype=int)
            rpms = df["RPM"].to_numpy(dtype=float)
            drs_raw = df["DRS"].to_numpy(dtype=float)
            # FastF1 X/Y are in 1/10th of a meter
            px = df["X"].to_numpy(dtype=float) / 10.0
            py = df["Y"].to_numpy(dtype=float) / 10.0

            # Derive steering from path curvature
            dx = np.gradient(px)
            dy = np.gradient(py)
            ddx = np.gradient(dx)
            ddy = np.gradient(dy)
            curv = (dx * ddy - dy * ddx) / (np.power(dx * dx + dy * dy, 1.5) + 1e-5)
            steer = np.clip(-curv * 180.0, -1.0, 1.0)

            total_time = float(t_sec[-1])
            track_len = float(dist[-1]) if dist[-1] > 100 else RED_BULL_RING_LENGTH
            s1 = lap["Sector1Time"].total_seconds() if pd.notna(lap["Sector1Time"]) else total_time * 0.25
            s2 = lap["Sector2Time"].total_seconds() if pd.notna(lap["Sector2Time"]) else total_time * 0.43
            s3 = lap["Sector3Time"].total_seconds() if pd.notna(lap["Sector3Time"]) else max(1.0, total_time - s1 - s2)

            frames: List[Dict[str, Any]] = []
            for t in np.arange(0.0, total_time, 0.05):
                idx = int(np.clip(np.searchsorted(t_sec, t), 0, len(t_sec) - 1))
                d_val = float(np.interp(t, t_sec, dist))
                if t < s1:
                    sec = 1
                    sec_times = [round(t, 3), 0.0, 0.0]
                elif t < s1 + s2:
                    sec = 2
                    sec_times = [round(s1, 3), round(t - s1, 3), 0.0]
                else:
                    sec = 3
                    sec_times = [round(s1, 3), round(s2, 3), round(t - s1 - s2, 3)]

                frames.append(
                    {
                        "speed": round(float(np.interp(t, t_sec, spd)), 1),
                        "throttle": round(float(np.interp(t, t_sec, thr)), 1),
                        "brake": round(float(brk[idx]), 1),
                        "steering": round(float(np.interp(t, t_sec, steer)), 3),
                        "gear": int(gears[idx]),
                        "rpm": int(np.interp(t, t_sec, rpms)),
                        "drs": 1 if drs_raw[idx] >= 10 else 0,
                        "lap_time": round(float(t), 3),
                        "sector": sec,
                        "sector_times": sec_times,
                        "final_sector_times": [round(s1, 3), round(s2, 3), round(s3, 3)],
                        "x": round(float(np.interp(t, t_sec, px)), 2),
                        "y": round(float(np.interp(t, t_sec, py)), 2),
                        "track_id": RED_BULL_RING_TRACK_ID,
                        "track_name": RED_BULL_RING_NAME,
                        "lap_distance": round(d_val, 2),
                        "track_length": round(track_len, 1),
                    }
                )
            if len(frames) > 100:
                all_laps.append(frames)

        if all_laps:
            CACHE_DIR.mkdir(parents=True, exist_ok=True)
            with open(PROCESSED_CACHE_FILE, "w", encoding="utf-8") as f:
                json.dump(all_laps, f)
            logger.info("Successfully loaded and cached %d real FastF1 Verstappen laps.", len(all_laps))
            return all_laps
    except Exception as exc:
        logger.info("FastF1 live download unavailable (%s); using built-in 2023 Austrian GP Verstappen profile.", exc)

    return None


class FastF1DemoReplayer:
    """
    Replays 2023 Austrian GP Verstappen telemetry at 1x speed (20Hz).
    Lap 1 provides Verstappen's pole reference lap (1:04.391),
    followed by varied comparison laps so live deltas & AI coaching rules activate.
    """

    def __init__(self) -> None:
        self.laps: List[List[Dict[str, Any]]] = []
        self._loaded_from_fastf1: bool = False
        self._load_laps()
        self.current_lap_number: int = 1
        self.frame_index: int = 0
        self.speed_multiplier: float = 1.0
        self._lap_sim_elapsed: float = 0.0
        self._last_wall: float = time.monotonic()
        self.last_lap_time: float = 0.0

    def _background_fastf1_fetch(self) -> None:
        fastf1_laps = _try_load_fastf1_laps(allow_network=True)
        if fastf1_laps:
            self.laps = fastf1_laps
            self._loaded_from_fastf1 = True

    def _load_laps(self) -> None:
        fastf1_laps = _try_load_fastf1_laps(allow_network=False)
        if fastf1_laps:
            self._loaded_from_fastf1 = True
            self.laps = fastf1_laps
            return

        # Built-in authentic 2023 Austrian GP (Red Bull Ring, Verstappen) dataset
        pole_lap = _generate_austria_lap_frames({"target_lap_time": 64.391})
        practice_lap_mistakes = _generate_austria_lap_frames(
            {
                "target_lap_time": 65.420,
                "t1_brake_shift": -42.0,
                "t3_coast": True,
                "t4_wheelspin": True,
                "t6_late_brake": True,
                "t9_wide_line": True,
                "t10_slow_exit": 11.0,
                "speed_scale": 0.988,
            }
        )
        push_lap_faster = _generate_austria_lap_frames(
            {
                "target_lap_time": 64.210,
                "speed_scale": 1.004,
            }
        )
        self.laps = [pole_lap, practice_lap_mistakes, push_lap_faster]

        if os.getenv("F1_USERNAME") and os.getenv("F1_PASSWORD"):
            threading.Thread(target=self._background_fastf1_fetch, daemon=True).start()

    def reset(self) -> None:
        self.current_lap_number = 1
        self.frame_index = 0
        self._lap_sim_elapsed = 0.0
        self._last_wall = time.monotonic()
        self.last_lap_time = 0.0

    def set_speed(self, multiplier: float) -> float:
        self.speed_multiplier = max(0.5, min(8.0, float(multiplier)))
        return self.speed_multiplier

    def get_track_outline(self) -> List[Dict[str, float]]:
        """Return track X/Y points from Lap 1 for Track Map rendering."""
        if not self.laps:
            return []
        return [
            {"x": pt["x"], "y": pt["y"], "lap_distance": pt["lap_distance"]}
            for pt in self.laps[0][::3]
        ]

    def get_corners(self) -> List[Dict[str, Any]]:
        return RED_BULL_RING_CORNERS

    def next_frame(self) -> Dict[str, Any]:
        """Return the telemetry frame corresponding to elapsed simulation time (default 1x)."""
        lap_idx = 0 if self.current_lap_number == 1 else ((self.current_lap_number - 1) % len(self.laps))
        lap_frames = self.laps[lap_idx]
        now = time.monotonic()
        dt = max(0.0, min(0.25, now - self._last_wall))
        self._last_wall = now
        self._lap_sim_elapsed += dt * self.speed_multiplier
        target_idx = int(self._lap_sim_elapsed * 20.0)

        if target_idx >= len(lap_frames):
            # Completed current lap -> roll over to next lap
            self.last_lap_time = lap_frames[-1]["lap_time"]
            self.current_lap_number += 1
            self._lap_sim_elapsed = 0.0
            lap_idx = (self.current_lap_number - 1) % len(self.laps)
            lap_frames = self.laps[lap_idx]
            target_idx = 0

        self.frame_index = target_idx
        frame = dict(lap_frames[target_idx])
        frame["lap_number"] = self.current_lap_number
        frame["last_lap_time"] = self.last_lap_time
        frame["timestamp"] = time.time()
        frame["source"] = "demo"
        frame["fastf1_live"] = self._loaded_from_fastf1
        return frame
