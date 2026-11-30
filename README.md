# F1 AI Driver Coach

A real-time F1 race engineer & telemetry coaching pit-wall app. It ingests live F1 23 / F1 24 UDP telemetry on port `20777` and automatically switches to **Demo Mode** (1x-speed 2023 Austrian GP Verstappen telemetry) when no game is connected.

## Features

- **20Hz Live Telemetry & WebSockets**: Streams Speed, Throttle, Brake, Steering, Gear, RPM, DRS, Lap/Sector times, and X/Y track coordinates over `ws://localhost:8000/ws/telemetry`.
- **Reference Lap & Corner Metrics**: Automatically saves Lap 1 as the Reference Lap, computes live delta (`+0.245` / `-0.120`), and tracks braking point, entry speed, minimum corner speed, throttle application point, and exit speed for every corner.
- **Deterministic Rules + LLM Race Engineer**: Detects late braking, early braking, corner coasting, wheelspin throttle, slow corner exits, and racing-line deviations (>8m) using deterministic physics rules, then phrases urgent `<12`-word radio callouts via OpenAI or Gemini (with a deterministic fallback when no API key is configured and an 8s voice cooldown).
- **Live Pit-Wall Dashboard + `/history`**: Track map with grey reference line & live car dot, live speed/gear/RPM/throttle/brake bars, AI Coach radio feed, overlapping current vs best lap chart, post-lap report cards, and SQLite (`laps.db`) session history at `/history`.

---

## Setup

### 1. Environment Variables (Optional for LLM & ElevenLabs TTS)

Copy `.env.example` to `.env` inside `F1-ai-driver-coach/` and fill in your API keys (never commit `.env`):

```bash
cp .env.example .env
```

- `OPENAI_API_KEY` or `GEMINI_API_KEY`: Used to phrase urgent race engineer radio lines. If left empty, built-in deterministic race engineer callouts are used automatically.
- `ELEVENLABS_API_KEY`: Optional. When set, voice callouts use ElevenLabs TTS; otherwise browser `SpeechSynthesis` is used by default.

### 2. Install & Run Backend

From the `F1-ai-driver-coach` directory:

```bash
pip install -r requirements.txt
python -m backend.main
```

The backend runs on `http://localhost:8000` (WebSocket: `ws://localhost:8000/ws/telemetry`, UDP listener: `0.0.0.0:20777`).

### 3. Install & Run Frontend

In a second terminal from `F1-ai-driver-coach`:

```bash
cd frontend && npm install && npm run dev
```

Open `http://localhost:5173` in your browser.

---

## Enabling UDP Telemetry in F1 24 (and F1 23)

1. Launch **F1 24** (or **F1 23**) and open **Settings** -> **Telemetry Settings**.
2. Set **UDP Telemetry** to **On**.
3. Set **UDP Broadcast Mode** to **Off** (or On if streaming on a LAN).
4. Set **UDP IP Address** to `127.0.0.1` (if running on the same PC) or the LAN IP of the PC running this backend.
5. Set **UDP Port** to `20777`.
6. Set **UDP Send Rate** to `20Hz` (or `60Hz`).
7. Set **UDP Format** to `2024` (or `2023` for F1 23).

Once you start driving on track, the dashboard automatically switches from **Demo Mode** to **Live UDP :20777**.

---

## Deploying to GitHub & Vercel

### Why Frontend = Vercel & Backend = Render/Railway
- **Vercel** hosts the React + Vite frontend (`vercel.json` builds `frontend/dist` and handles `/history` SPA routing).
- Vercel Serverless Functions **cannot** keep persistent 20Hz WebSockets (`/ws/telemetry`), listen on raw UDP port `20777`, or package heavy scientific libraries (`fastf1` + `matplotlib` + `scipy` exceed Vercel's 250MB Python serverless limit).
- Therefore:
  - **Vercel standalone**: If you deploy just to Vercel (without setting `VITE_WS_URL`), the dashboard automatically switches to the built-in **Browser Demo Engine** so the live Vercel URL works immediately at 20Hz (`1x / 2x / 4x`) with coaching & browser voice!
  - **Full Live Cloud Stack**: Deploy the backend on **Render** (`render.yaml` included) or **Railway**, then set `VITE_API_URL` and `VITE_WS_URL` in Vercel Project Settings -> Environment Variables (e.g., `VITE_API_URL=https://your-backend.onrender.com`, `VITE_WS_URL=wss://your-backend.onrender.com/ws/telemetry`).

### Push to GitHub

```bash
git add .
git commit -m "Initial commit: F1 AI Driver Coach"
git branch -M main
git remote add origin https://github.com/<YOUR_USERNAME>/F1-ai-driver-coach.git
git push -u origin main
```

