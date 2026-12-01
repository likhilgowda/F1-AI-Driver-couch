<p align="center">
  <img src="assets/logo.png" alt="F1 AI Driver Coach Logo" width="520" />
</p>

<h1 align="center">F1 AI Driver Coach</h1>

<p align="center">
  <strong>Real-time F1 race engineer &amp; telemetry coaching pit-wall system</strong><br/>
  Watches live F1 23 / F1 24 UDP telemetry (or replays 2023 Austrian GP telemetry in Demo Mode), detects driving mistakes with deterministic physics rules, and delivers urgent radio coaching.
</p>

---

## System Architecture

<p align="center">
  <img src="assets/system-flow.jpg" alt="F1 AI Driver Coach System Flow" width="100%" />
</p>

---

## Key Features

### 1. Live Telemetry Ingestion (20Hz)
- **F1 23 / F1 24 UDP Listener (`0.0.0.0:20777`)**: Parses Motion, Session, Lap Data, and Car Telemetry packets (`speed`, `throttle`, `brake`, `steering`, `gear`, `rpm`, `drs`, `lap_number`, `lap_time`, `sector`, `x`/`y`, `track_id`).
- **Auto Demo Mode**: When no game is connected, automatically replays a **2023 Austrian GP (Red Bull Ring, 4,318m)** Verstappen lap profile with FastF1 support and `1x` / `2x` / `4x` playback speeds.
- **20Hz WebSocket Feed**: Streams live frames and coaching events via `ws://localhost:8000/ws/telemetry`.

### 2. Reference Lap & Corner Analysis
- Automatically saves **Lap 1** as the **Reference Lap** (and tracks your **Best Lap**).
- Computes live delta (`+0.245` / `-0.120`s) at every meter along the circuit.
- Extracts per-corner telemetry: braking point distance, entry speed, minimum corner speed, throttle application point, and exit speed.

### 3. Deterministic Rules + AI Race Engineer
Mistakes are detected deterministically before phrasing so numbers are never hallucinated:

| Rule | Trigger Condition | Severity |
| :--- | :--- | :--- |
| **Braking Too Late** | Brake `>90%` and speed still high before corner vs. reference | `Critical` |
| **Braking Too Early** | Braking starts `>30m` earlier than reference | `Warning` |
| **Coasting** | `0%` throttle & `0%` brake for `>0.8s` in a corner zone | `Warning` |
| **Throttle Too Early / Wheelspin** | Throttle `>80%` while steering `>0.6` | `Critical` |
| **Bad Exit** | Corner exit speed `5+ km/h` slower than reference | `Warning` |
| **Inconsistent Line** | Track `X/Y` deviates `>8m` from reference at same distance | `Warning` |

- **AI Radio Phrasing**: Uses **Gemini** (`GEMINI_API_KEY`) or **OpenAI** (`OPENAI_API_KEY`) to phrase urgent `<12`-word callouts (with an instant deterministic fallback if keys/quota are unavailable).
- **Voice & Cooldown**: Enforces an **8-second** voice cooldown via browser `SpeechSynthesis` by default, or **ElevenLabs TTS** when `ELEVENLABS_API_KEY` is configured.

### 4. Pit-Wall Dashboard & Session History (`/history`)
- **Top Bar**: Current Lap, Last Lap, Best Lap, Live Delta (green/red), and controls (`Start Session`, `Demo Mode`, `1x/2x/4x` speed, `Reset Reference`, `Mute Voice`, `History`).
- **Live Track Map**: Grey reference racing line, corner markers, glowing car trail, and moving live dot.
- **Car Telemetry**: Speed, Gear, RPM shift LEDs, DRS status, Steering angle, Sector splits, and live Throttle/Brake bars.
- **Overlapping Lap Chart**: Current lap vs. best lap Speed, Throttle, and Brake traces over distance.
- **Post-Lap Report & SQLite Archive**: Displays Lap Time, Delta vs. Best, Top 3 Mistakes, and 1 positive highlight, persisted to `laps.db` and viewable at `/history`.

---

## Project Structure

```text
F1-ai-driver-coach/
├── api/                             # Vercel Serverless Functions (Node.js)
│   ├── config.js                    # Returns active LLM & ElevenLabs TTS status
│   ├── coach.js                     # Serverless OpenAI / Gemini radio phrasing
│   └── tts.js                       # Serverless ElevenLabs TTS audio endpoint
├── assets/
│   ├── logo.png
│   └── system-flow.jpg
├── backend/                         # Local Python FastAPI + UDP :20777 engine
│   ├── main.py                      # FastAPI app, REST endpoints & 20Hz WebSocket loop
│   ├── db.py                        # SQLite persistence (laps.db)
│   ├── telemetry/
│   │   ├── udp_listener.py          # F1 23 / F1 24 UDP packet parser (port 20777)
│   │   └── fastf1_replay.py         # 2023 Austrian GP Demo Mode & FastF1 loader
│   └── coach/
│       ├── rules.py                 # Reference lap, corner metrics & deterministic rules
│       └── llm_coach.py             # Gemini / OpenAI radio phrasing, cooldown & ElevenLabs TTS
├── frontend/
│   ├── src/
│   │   ├── App.jsx                  # Main pit-wall dashboard & voice/WS controller
│   │   ├── components/
│   │   │   ├── TrackMap.jsx         # Live SVG circuit map & car position
│   │   │   ├── TelemetryBars.jsx    # Speed, Gear, RPM shift lights, Throttle & Brake bars
│   │   │   ├── CoachFeed.jsx        # Highlighted engineer callout & last 5 radio messages
│   │   │   ├── LapChart.jsx         # Current vs. Best lap overlapping traces
│   │   │   └── HistoryPage.jsx      # /history past sessions & best laps view
│   │   └── utils/
│   │       └── demoEngine.js        # Browser 20Hz Demo Engine for Vercel deployment
│   └── .env.example
├── .env.example
├── requirements.txt
└── vercel.json
```

---

## Local Setup & Run

### 1. Configure Environment Variables (Optional)
Copy `.env.example` to `.env` in the project root (never commit `.env`):

```bash
cp .env.example .env
```

```env
OPENAI_API_KEY=
GEMINI_API_KEY=
ELEVENLABS_API_KEY=
```

### 2. Start the Backend
From `F1-ai-driver-coach/`:

```bash
pip install -r requirements.txt
python -m backend.main
```

Backend runs at `http://localhost:8000` (WebSocket: `ws://localhost:8000/ws/telemetry`, UDP: `0.0.0.0:20777`).

### 3. Start the Frontend
In a second terminal from `F1-ai-driver-coach/`:

```bash
cd frontend && npm install && npm run dev
```

Open `http://localhost:5173` in your browser.

---

## Enabling UDP Telemetry in F1 24 / F1 23

1. Open **Settings** -> **Telemetry Settings** in F1 24 (or F1 23).
2. Set **UDP Telemetry** -> **On**.
3. Set **UDP Broadcast Mode** -> **Off** (or On for LAN).
4. Set **UDP IP Address** -> `127.0.0.1`.
5. Set **UDP Port** -> `20777`.
6. Set **UDP Send Rate** -> `20Hz` (or `60Hz`).
7. Set **UDP Format** -> `2024` (or `2023` for F1 23).

Once on track, the dashboard automatically switches from **Demo Mode** to **Live UDP :20777**.

---

## Deployment (Vercel Only — $0)

1. Import your GitHub repository (`likhilliki/F1-AI-Driver-couch`) in [vercel.com/new](https://vercel.com/new).
2. Keep **Root Directory** as `.` — [vercel.json](vercel.json) automatically builds `frontend/` into `frontend/dist`, serves `api/*.js` serverless functions, and handles `/history` SPA routing.
3. *(Optional)* In **Vercel -> Settings -> Environment Variables**, add:
   - `GEMINI_API_KEY` or `OPENAI_API_KEY` (for live AI radio phrasing via `/api/coach`)
   - `ELEVENLABS_API_KEY` (for ElevenLabs voice synthesis via `/api/tts`; falls back to browser `SpeechSynthesis` if omitted)
4. Click **Deploy**.

On Vercel, the dashboard automatically runs the 20Hz Red Bull Ring Demo Engine (`1x / 2x / 4x`) in the browser, calls `/api/coach` & `/api/tts` serverless endpoints when keys are configured, and persists session history in browser `localStorage` for `/history`.

*(To connect live F1 24 / F1 23 game UDP telemetry on port `20777`, run the local Python backend with `python -m backend.main`.)*

