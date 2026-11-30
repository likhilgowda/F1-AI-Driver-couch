import asyncio
import logging
import struct
import time
from typing import Any, Dict, Optional

logger = logging.getLogger(__name__)

HEADER_STRUCT = struct.Struct("<HBBBBBQfIIBB")  # 29 bytes
CAR_MOTION_STRUCT = struct.Struct("<ffffffhhhhhhffffff")  # 60 bytes
CAR_LAP_2023_STRUCT = struct.Struct("<IIHBHBHHfffBBBBBBBBBBBBBBBHHB")  # 50 bytes
CAR_LAP_2024_STRUCT = struct.Struct("<IIHBHBHBHBfffBBBBBBBBBBBBBBBHHBfB")  # 57 bytes
CAR_TELEMETRY_STRUCT = struct.Struct("<HfffBbHBBH4H4B4BH4f4B")  # 60 bytes

TRACK_NAMES: Dict[int, str] = {
    0: "Melbourne",
    1: "Paul Ricard",
    2: "Shanghai",
    3: "Sakhir (Bahrain)",
    4: "Catalunya",
    5: "Monaco",
    6: "Montreal",
    7: "Silverstone",
    8: "Hockenheim",
    9: "Hungaroring",
    10: "Spa",
    11: "Monza",
    12: "Singapore",
    13: "Suzuka",
    14: "Abu Dhabi",
    15: "Texas",
    16: "Brazil",
    17: "Austria (Red Bull Ring)",
    18: "Sochi",
    19: "Mexico",
    20: "Baku",
    21: "Sakhir Short",
    22: "Silverstone Short",
    23: "Texas Short",
    24: "Suzuka Short",
    25: "Hanoi",
    26: "Zandvoort",
    27: "Imola",
    28: "Portimao",
    29: "Jeddah",
    30: "Miami",
    31: "Las Vegas",
    32: "Losail",
}


class F1UDPParser:
    """Stateful parser for F1 23 / F1 24 UDP telemetry packets."""

    def __init__(self) -> None:
        self.state: Dict[str, Any] = {
            "speed": 0.0,
            "throttle": 0.0,
            "brake": 0.0,
            "steering": 0.0,
            "gear": 0,
            "rpm": 0,
            "drs": 0,
            "lap_number": 1,
            "lap_time": 0.0,
            "last_lap_time": 0.0,
            "sector": 1,
            "sector_times": [0.0, 0.0, 0.0],
            "x": 0.0,
            "y": 0.0,
            "track_id": 17,
            "track_name": TRACK_NAMES[17],
            "lap_distance": 0.0,
            "track_length": 4318.0,
            "timestamp": time.time(),
            "source": "udp",
        }
        self._has_telemetry = False

    def parse_packet(self, data: bytes) -> Optional[Dict[str, Any]]:
        if len(data) < HEADER_STRUCT.size:
            return None

        (
            packet_format,
            _game_year,
            _game_major,
            _game_minor,
            _packet_version,
            packet_id,
            _session_uid,
            _session_time,
            _frame_id,
            _overall_frame_id,
            player_idx,
            _secondary_idx,
        ) = HEADER_STRUCT.unpack_from(data, 0)

        if packet_format not in (2023, 2024, 2025) or player_idx >= 22:
            return None

        offset_base = HEADER_STRUCT.size

        if packet_id == 0:  # Motion
            pos = offset_base + player_idx * CAR_MOTION_STRUCT.size
            if len(data) >= pos + CAR_MOTION_STRUCT.size:
                motion = CAR_MOTION_STRUCT.unpack_from(data, pos)
                self.state["x"] = round(float(motion[0]), 2)
                self.state["y"] = round(float(motion[2]), 2)  # worldPositionZ is 2D map Y

        elif packet_id == 1:  # Session
            if len(data) >= offset_base + 7:
                _weather, _t_temp, _a_temp, _total_laps, track_len, _sess_type, track_id = (
                    struct.unpack_from("<BbbBHBb", data, offset_base)
                )
                if track_len > 0:
                    self.state["track_length"] = float(track_len)
                if track_id >= 0:
                    self.state["track_id"] = int(track_id)
                    self.state["track_name"] = TRACK_NAMES.get(int(track_id), f"Track {track_id}")

        elif packet_id == 2:  # Lap Data
            lap_struct = CAR_LAP_2024_STRUCT if packet_format >= 2024 else CAR_LAP_2023_STRUCT
            pos = offset_base + player_idx * lap_struct.size
            if len(data) >= pos + lap_struct.size:
                vals = lap_struct.unpack_from(data, pos)
                last_lap_ms = vals[0]
                curr_lap_ms = vals[1]
                s1_ms = vals[2] + vals[3] * 60000
                s2_ms = vals[4] + vals[5] * 60000
                if packet_format >= 2024:
                    lap_distance = vals[10]
                    current_lap_num = vals[14]
                    sector_idx = vals[17]
                else:
                    lap_distance = vals[8]
                    current_lap_num = vals[12]
                    sector_idx = vals[15]

                self.state["last_lap_time"] = round(last_lap_ms / 1000.0, 3)
                self.state["lap_time"] = round(curr_lap_ms / 1000.0, 3)
                self.state["lap_distance"] = max(0.0, round(float(lap_distance), 2))
                self.state["lap_number"] = max(1, int(current_lap_num))
                self.state["sector"] = min(3, max(1, int(sector_idx) + 1))

                s1 = round(s1_ms / 1000.0, 3)
                s2 = round(s2_ms / 1000.0, 3)
                s3 = 0.0
                if self.state["lap_time"] > (s1 + s2) and self.state["sector"] == 3 and s1 > 0 and s2 > 0:
                    s3 = round(self.state["lap_time"] - s1 - s2, 3)
                self.state["sector_times"] = [s1, s2, s3]

        elif packet_id == 6:  # Car Telemetry
            pos = offset_base + player_idx * CAR_TELEMETRY_STRUCT.size
            if len(data) >= pos + CAR_TELEMETRY_STRUCT.size:
                tel = CAR_TELEMETRY_STRUCT.unpack_from(data, pos)
                self.state["speed"] = round(float(tel[0]), 1)
                self.state["throttle"] = round(max(0.0, min(100.0, float(tel[1]) * 100.0)), 1)
                self.state["steering"] = round(max(-1.0, min(1.0, float(tel[2]))), 3)
                self.state["brake"] = round(max(0.0, min(100.0, float(tel[3]) * 100.0)), 1)
                self.state["gear"] = int(tel[5])
                self.state["rpm"] = int(tel[6])
                self.state["drs"] = int(tel[7])
                self._has_telemetry = True

        self.state["timestamp"] = time.time()
        return dict(self.state)


class _UDPProtocol(asyncio.DatagramProtocol):
    def __init__(self, listener: "UDPTelemetryListener") -> None:
        self.listener = listener

    def datagram_received(self, data: bytes, addr: Any) -> None:
        parsed = self.listener.parser.parse_packet(data)
        if parsed is not None:
            self.listener.last_packet_time = time.time()
            self.listener.latest_frame = parsed


class UDPTelemetryListener:
    """Async UDP listener on port 20777 for F1 23 / F1 24 telemetry."""

    def __init__(self, host: str = "0.0.0.0", port: int = 20777, timeout_s: float = 3.0) -> None:
        self.host = host
        self.port = port
        self.timeout_s = timeout_s
        self.parser = F1UDPParser()
        self.last_packet_time: float = 0.0
        self.latest_frame: Optional[Dict[str, Any]] = None
        self._transport: Optional[asyncio.DatagramTransport] = None

    async def start(self) -> None:
        loop = asyncio.get_running_loop()
        try:
            self._transport, _ = await loop.create_datagram_endpoint(
                lambda: _UDPProtocol(self),
                local_addr=(self.host, self.port),
            )
            logger.info("UDP Telemetry listener bound to %s:%d", self.host, self.port)
        except OSError as exc:
            logger.warning("Could not bind UDP port %d (%s); running in Demo Mode.", self.port, exc)

    def stop(self) -> None:
        if self._transport is not None:
            self._transport.close()
            self._transport = None

    def is_game_connected(self) -> bool:
        if self.last_packet_time <= 0:
            return False
        return (time.time() - self.last_packet_time) <= self.timeout_s

    def get_latest_frame(self) -> Optional[Dict[str, Any]]:
        if not self.is_game_connected() or self.latest_frame is None:
            return None
        frame = dict(self.latest_frame)
        frame["timestamp"] = time.time()
        frame["source"] = "udp"
        return frame
