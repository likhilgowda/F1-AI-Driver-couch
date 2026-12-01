import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Flag,
  History,
  Play,
  RotateCcw,
  Sparkles,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  X,
  AlertTriangle,
  CheckCircle2,
} from "lucide-react";
import TrackMap from "./components/TrackMap.jsx";
import TelemetryBars from "./components/TelemetryBars.jsx";
import CoachFeed from "./components/CoachFeed.jsx";
import LapChart from "./components/LapChart.jsx";
import HistoryPage from "./components/HistoryPage.jsx";
import { BrowserDemoEngine } from "./utils/demoEngine.js";

const API_BASE = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");
const ENV_WS_URL = (import.meta.env.VITE_WS_URL || "").trim();
const isLocalHost =
  typeof window !== "undefined" &&
  (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1");

function formatLapTime(sec) {
  if (!sec || sec <= 0) return "--:--.---";
  const mins = Math.floor(sec / 60);
  const rem = sec - mins * 60;
  return `${mins}:${rem < 10 ? "0" : ""}${rem.toFixed(3)}`;
}

function formatDelta(delta) {
  if (delta === null || delta === undefined) return "0.000";
  const sign = delta >= 0 ? "+" : "-";
  return `${sign}${Math.abs(delta).toFixed(3)}`;
}

export default function App() {
  const [route, setRoute] = useState(() => window.location.pathname || "/");
  const [wsConnected, setWsConnected] = useState(false);

  const [telemetry, setTelemetry] = useState(null);
  const [session, setSession] = useState({
    mode: "demo",
    game_connected: false,
    demo_forced: false,
    has_reference: false,
    best_lap_time: null,
    last_lap_time: null,
    live_delta: null,
    llm_provider: "deterministic",
    elevenlabs_enabled: false,
    demo_speed: 1,
  });

  const [trackOutline, setTrackOutline] = useState([]);
  const [referencePoints, setReferencePoints] = useState([]);
  const [corners, setCorners] = useState([]);
  const [bestLapSeries, setBestLapSeries] = useState([]);
  const [currentLapSeries, setCurrentLapSeries] = useState([]);
  const [trail, setTrail] = useState([]);
  const [coachFeed, setCoachFeed] = useState([]);
  const [lapReport, setLapReport] = useState(null);

  const [muted, setMuted] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const mutedRef = useRef(muted);
  mutedRef.current = muted;

  const elevenlabsRef = useRef(false);
  elevenlabsRef.current = Boolean(session.elevenlabs_enabled);

  const pendingSpeechRef = useRef(null);
  const lastLapNumRef = useRef(1);
  const lastChartSampleDistRef = useRef(-999);
  const browserEngineRef = useRef(null);
  const usingBrowserDemoRef = useRef(false);

  // Sync browser back/forward navigation
  useEffect(() => {
    const onPop = () => setRoute(window.location.pathname || "/");
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const navigate = (path) => {
    if (window.location.pathname !== path) {
      window.history.pushState({}, "", path);
      setRoute(path);
    }
  };

  // Voice synthesis helper (ElevenLabs if configured, else browser SpeechSynthesis)
  const speakMessage = useCallback(async (text) => {
    if (!text || mutedRef.current) return;

    if (elevenlabsRef.current) {
      try {
        const res = await fetch(`${API_BASE}/api/tts`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text }),
        });
        if (res.ok) {
          const blob = await res.blob();
          const url = URL.createObjectURL(blob);
          const audio = new Audio(url);
          audio.onended = () => URL.revokeObjectURL(url);
          try {
            await audio.play();
            setAudioBlocked(false);
            return;
          } catch (playErr) {
            URL.revokeObjectURL(url);
            if (playErr?.name === "NotAllowedError") {
              pendingSpeechRef.current = text;
              setAudioBlocked(true);
              return;
            }
          }
        } else {
          console.warn("ElevenLabs TTS returned HTTP", res.status);
        }
      } catch (err) {
        console.warn("ElevenLabs TTS error, falling back to SpeechSynthesis:", err);
      }
    }

    if ("speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(text);
        utter.rate = 1.12;
        utter.pitch = 0.95;
        utter.volume = 1.0;
        utter.onerror = (e) => {
          if (e?.error === "not-allowed") {
            pendingSpeechRef.current = text;
            setAudioBlocked(true);
          }
        };
        window.speechSynthesis.speak(utter);
      } catch {
        // Ignore browser autoplay restrictions
      }
    }
  }, []);

  // Unlock browser audio/speech on first user gesture and flush any blocked speech
  useEffect(() => {
    const unlock = () => {
      setAudioBlocked(false);
      if (pendingSpeechRef.current) {
        const txt = pendingSpeechRef.current;
        pendingSpeechRef.current = null;
        speakMessage(txt);
      }
    };
    window.addEventListener("pointerdown", unlock, { passive: true });
    window.addEventListener("keydown", unlock, { passive: true });
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, [speakMessage]);

  const applyInitPayload = useCallback((data) => {
    if (!data) return;
    if (data.session) setSession(data.session);
    if (data.track_outline) setTrackOutline(data.track_outline);
    if (data.reference_points) setReferencePoints(data.reference_points);
    if (data.corners) setCorners(data.corners);
    if (data.best_lap_series) setBestLapSeries(data.best_lap_series);
    if (data.current_lap_series) setCurrentLapSeries(data.current_lap_series);
    if (data.coach_feed) setCoachFeed(data.coach_feed);
    if (data.latest_lap_report) setLapReport(data.latest_lap_report);
  }, []);

  const handleTelemetryPayload = useCallback(
    (msg) => {
      if (msg.type === "init") {
        applyInitPayload(msg);
        return;
      }

      if (msg.type === "telemetry") {
        const t = msg.telemetry;
        setTelemetry(t);
        if (msg.session) setSession(msg.session);
        if (msg.coach_feed) setCoachFeed(msg.coach_feed);

        if (msg.reference_points) setReferencePoints(msg.reference_points);
        if (msg.best_lap_series) setBestLapSeries(msg.best_lap_series);
        if (msg.corners) setCorners(msg.corners);

        if (t) {
          const lapChanged = t.lap_number !== lastLapNumRef.current;
          if (lapChanged || t.lap_distance < lastChartSampleDistRef.current - 500) {
            lastLapNumRef.current = t.lap_number;
            lastChartSampleDistRef.current = -999;
            setCurrentLapSeries([]);
            setTrail([]);
          }

          if (t.lap_distance - lastChartSampleDistRef.current >= 18) {
            lastChartSampleDistRef.current = t.lap_distance;
            setCurrentLapSeries((prev) => [
              ...prev,
              {
                distance: t.lap_distance,
                speed: t.speed,
                throttle: t.throttle,
                brake: t.brake,
              },
            ]);
            setTrail((prev) => [...prev.slice(-34), { x: t.x, y: t.y }]);
          }
        }

        if (msg.new_coach_messages && msg.new_coach_messages.length > 0) {
          for (const cm of msg.new_coach_messages) {
            if (
              usingBrowserDemoRef.current &&
              cm.eventContext &&
              browserEngineRef.current?.llmProvider &&
              browserEngineRef.current.llmProvider !== "deterministic"
            ) {
              fetch(`${API_BASE}/api/coach`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(cm.eventContext),
              })
                .then((r) => (r.ok ? r.json() : null))
                .then((data) => {
                  const finalText = data?.message || cm.message;
                  if (data?.message) {
                    browserEngineRef.current?.updateMessageText(cm.id, data.message);
                    setCoachFeed([...(browserEngineRef.current?.feed || []).slice(0, 6)]);
                  }
                  if (cm.speak) speakMessage(finalText);
                })
                .catch(() => {
                  if (cm.speak) speakMessage(cm.message);
                });
            } else if (cm.speak) {
              speakMessage(cm.message);
            }
          }
        }

        if (msg.lap_reports && msg.lap_reports.length > 0) {
          setLapReport(msg.lap_reports[msg.lap_reports.length - 1]);
        }
      }
    },
    [applyInitPayload, speakMessage]
  );

  // WebSocket connection (with automatic Browser Demo Engine fallback on static Vercel hosting)
  useEffect(() => {
    let ws = null;
    let reconnectTimer = null;
    let demoInterval = null;
    let closed = false;

    const startBrowserDemo = () => {
      if (demoInterval) return;
      usingBrowserDemoRef.current = true;
      const eng = new BrowserDemoEngine();
      browserEngineRef.current = eng;
      setWsConnected(true);
      handleTelemetryPayload(eng.getInitPayload());
      fetch(`${API_BASE}/api/config`)
        .then((r) => (r.ok ? r.json() : null))
        .then((cfg) => {
          if (cfg && browserEngineRef.current) {
            browserEngineRef.current.setServerConfig(cfg);
            setSession((prev) => ({
              ...prev,
              llm_provider: cfg.llm_provider || prev.llm_provider,
              elevenlabs_enabled: Boolean(cfg.elevenlabs_enabled),
            }));
          }
        })
        .catch(() => {});
      let lastTick = performance.now();
      demoInterval = setInterval(() => {
        const now = performance.now();
        const dt = Math.min(0.15, (now - lastTick) / 1000);
        lastTick = now;
        handleTelemetryPayload(eng.step(dt));
      }, 50);
    };

    const wsUrl = ENV_WS_URL || (isLocalHost ? "ws://localhost:8000/ws/telemetry" : "");
    if (!wsUrl) {
      startBrowserDemo();
      return () => {
        closed = true;
        if (demoInterval) clearInterval(demoInterval);
      };
    }

    const connect = () => {
      ws = new WebSocket(wsUrl);

      ws.onopen = () => {
        if (closed) {
          ws.close();
          return;
        }
        usingBrowserDemoRef.current = false;
        setWsConnected(true);
      };

      ws.onmessage = (evt) => {
        try {
          handleTelemetryPayload(JSON.parse(evt.data));
        } catch {
          // Ignore malformed packets
        }
      };

      ws.onclose = () => {
        setWsConnected(false);
        if (!closed) {
          reconnectTimer = setTimeout(connect, 1500);
        }
      };

      ws.onerror = () => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.close();
        }
      };
    };

    connect();
    return () => {
      closed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (demoInterval) clearInterval(demoInterval);
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.close();
      }
    };
  }, [handleTelemetryPayload]);

  const handleStartSession = async () => {
    if (usingBrowserDemoRef.current && browserEngineRef.current) {
      browserEngineRef.current.reset(true);
      setCurrentLapSeries([]);
      setTrail([]);
      setLapReport(null);
      applyInitPayload(browserEngineRef.current.getInitPayload());
      return;
    }
    try {
      const res = await fetch(`${API_BASE}/api/session/start`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const json = await res.json();
      setCurrentLapSeries([]);
      setTrail([]);
      setLapReport(null);
      if (json.init) applyInitPayload(json.init);
    } catch (e) {
      console.error(e);
    }
  };

  const handleDemoMode = async () => {
    if (usingBrowserDemoRef.current && browserEngineRef.current) {
      browserEngineRef.current.reset(false);
      setCurrentLapSeries([]);
      setTrail([]);
      applyInitPayload(browserEngineRef.current.getInitPayload());
      return;
    }
    try {
      const res = await fetch(`${API_BASE}/api/session/demo`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: !session.demo_forced }),
      });
      const json = await res.json();
      setCurrentLapSeries([]);
      setTrail([]);
      if (json.init) applyInitPayload(json.init);
    } catch (e) {
      console.error(e);
    }
  };

  const handleResetReference = async () => {
    if (usingBrowserDemoRef.current && browserEngineRef.current) {
      browserEngineRef.current.reset(true);
      setLapReport(null);
      applyInitPayload(browserEngineRef.current.getInitPayload());
      return;
    }
    try {
      const res = await fetch(`${API_BASE}/api/session/reset-reference`, { method: "POST" });
      const json = await res.json();
      setLapReport(null);
      if (json.init) applyInitPayload(json.init);
    } catch (e) {
      console.error(e);
    }
  };

  const handleDemoSpeed = async (multiplier) => {
    if (usingBrowserDemoRef.current && browserEngineRef.current) {
      browserEngineRef.current.speedMultiplier = multiplier;
      setSession(browserEngineRef.current.getSessionPayload(session.live_delta));
      return;
    }
    try {
      const res = await fetch(`${API_BASE}/api/session/speed`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ multiplier }),
      });
      const json = await res.json();
      if (json.session) setSession(json.session);
    } catch (e) {
      console.error(e);
    }
  };

  const handleToggleMute = () => {
    setMuted((prev) => {
      const next = !prev;
      if (next && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
      return next;
    });
  };

  if (route === "/history") {
    return <HistoryPage onBack={() => navigate("/")} />;
  }

  const liveDelta = session.live_delta;
  const deltaColor =
    liveDelta === null || liveDelta === undefined
      ? "text-slate-300"
      : liveDelta <= 0
      ? "text-[#00E676]"
      : "text-[#E10600]";

  return (
    <div className="min-h-screen bg-[#0B0D10] text-slate-100 flex flex-col">
      {/* TOP PIT-WALL BAR */}
      <header className="border-b border-[#222938] bg-[#10141C] px-4 py-3">
        <div className="max-w-[1600px] mx-auto flex flex-wrap items-center justify-between gap-4">
          {/* Brand + Mode */}
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-[#E10600] flex items-center justify-center shadow-[0_0_16px_rgba(225,6,0,0.4)]">
              <Flag className="w-5 h-5 text-white" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-sm md:text-base font-black tracking-wider uppercase text-white">
                  F1 AI Driver Coach
                </h1>
                <span
                  className={`inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded border ${
                    wsConnected
                      ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
                      : "bg-red-500/10 text-red-400 border-red-500/30"
                  }`}
                >
                  {wsConnected ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
                  {wsConnected ? "20HZ LIVE" : "OFFLINE"}
                </span>
              </div>
              <div className="text-[11px] font-mono text-slate-400">
                {session.mode === "live"
                  ? `F1 UDP :20777 • ${telemetry?.track_name || "Live Session"}`
                  : "DEMO MODE • 2023 Austrian GP (Verstappen 1x)"}
              </div>
            </div>
          </div>

          {/* Lap & Delta KPIs */}
          <div className="flex flex-wrap items-center gap-3 md:gap-6 bg-[#0B0D10] border border-[#222938] rounded-xl px-4 py-2">
            <div>
              <div className="text-[10px] font-mono uppercase text-slate-500">Current Lap</div>
              <div className="text-base md:text-lg font-black font-mono text-white">
                LAP {telemetry?.lap_number ?? 1}
              </div>
            </div>
            <div className="h-7 w-px bg-[#222938]" />
            <div>
              <div className="text-[10px] font-mono uppercase text-slate-500">Last Lap</div>
              <div className="text-base md:text-lg font-bold font-mono text-slate-200 tabular-nums">
                {formatLapTime(session.last_lap_time ?? telemetry?.last_lap_time)}
              </div>
            </div>
            <div className="h-7 w-px bg-[#222938]" />
            <div>
              <div className="text-[10px] font-mono uppercase text-slate-500">Best Lap</div>
              <div className="text-base md:text-lg font-bold font-mono text-purple-400 tabular-nums">
                {formatLapTime(session.best_lap_time)}
              </div>
            </div>
            <div className="h-7 w-px bg-[#222938]" />
            <div>
              <div className="text-[10px] font-mono uppercase text-slate-500">Live Delta</div>
              <div className={`text-base md:text-lg font-black font-mono tabular-nums ${deltaColor}`}>
                {formatDelta(liveDelta)}
              </div>
            </div>
          </div>

          {/* Action Buttons */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={handleStartSession}
              className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#E10600] hover:bg-red-600 text-xs font-bold uppercase tracking-wide text-white transition"
            >
              <Play className="w-3.5 h-3.5" />
              Start Session
            </button>
            <button
              onClick={handleDemoMode}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-bold uppercase tracking-wide transition ${
                session.mode === "demo"
                  ? "bg-cyan-500/15 border-cyan-500/50 text-cyan-300"
                  : "bg-[#1A202E] border-[#2C354A] text-slate-300 hover:bg-[#232B3D]"
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              Demo Mode
            </button>
            {session.mode === "demo" && (
              <div className="flex items-center bg-[#0B0D10] border border-[#2C354A] rounded-lg p-0.5">
                {[1, 2, 4].map((spd) => (
                  <button
                    key={spd}
                    onClick={() => handleDemoSpeed(spd)}
                    className={`px-2 py-1.5 rounded text-[11px] font-mono font-bold transition ${
                      (session.demo_speed ?? 1) === spd
                        ? "bg-cyan-500 text-slate-950"
                        : "text-slate-400 hover:text-white"
                    }`}
                    title={`Replay at ${spd}x speed`}
                  >
                    {spd}x
                  </button>
                ))}
              </div>
            )}
            <button
              onClick={handleResetReference}
              className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#1A202E] hover:bg-[#232B3D] border border-[#2C354A] text-xs font-bold uppercase tracking-wide text-slate-200 transition"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset Reference
            </button>
            <button
              onClick={handleToggleMute}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-bold uppercase tracking-wide transition ${
                muted
                  ? "bg-amber-500/15 border-amber-500/40 text-amber-300"
                  : "bg-[#1A202E] hover:bg-[#232B3D] border-[#2C354A] text-slate-200"
              }`}
            >
              {muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
              {muted ? "Muted" : "Mute Voice"}
            </button>
            <button
              onClick={() => navigate("/history")}
              className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#1A202E] hover:bg-[#232B3D] border border-[#2C354A] text-xs font-bold uppercase tracking-wide text-slate-200 transition"
            >
              <History className="w-3.5 h-3.5" />
              History
            </button>
          </div>
        </div>
      </header>

      {/* MAIN PIT-WALL GRID */}
      <main className="flex-1 max-w-[1600px] w-full mx-auto p-4 space-y-4">
        {/* Session Summary / Lap Report Card */}
        {lapReport && (
          <div className="bg-[#131720] border border-[#2E3850] rounded-xl p-4 shadow-lg">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex flex-wrap items-center gap-4">
                <span className="px-2.5 py-1 rounded bg-[#E10600] text-white text-xs font-black uppercase tracking-wider">
                  Lap {lapReport.lap_number} Report
                </span>
                <div className="font-mono">
                  <span className="text-xs text-slate-400 mr-2">TIME</span>
                  <span className="text-lg font-black text-white">
                    {formatLapTime(lapReport.lap_time)}
                  </span>
                </div>
                <div className="font-mono">
                  <span className="text-xs text-slate-400 mr-2">DELTA VS BEST</span>
                  <span
                    className={`text-base font-bold ${
                      lapReport.delta_vs_best <= 0 ? "text-[#00E676]" : "text-[#E10600]"
                    }`}
                  >
                    {formatDelta(lapReport.delta_vs_best)}s
                  </span>
                </div>
                {lapReport.is_reference && (
                  <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                    Saved as Reference Lap
                  </span>
                )}
              </div>

              <button
                onClick={() => setLapReport(null)}
                className="text-slate-400 hover:text-white p-1"
                aria-label="Dismiss lap report"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 mt-3 pt-3 border-t border-[#222938]">
              {/* Top 3 Mistakes */}
              <div className="bg-[#0B0D10] border border-[#1E2433] rounded-lg p-3">
                <div className="text-[10px] font-mono uppercase tracking-wider text-amber-400 mb-2 flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5" /> Top 3 Mistakes
                </div>
                {lapReport.top_mistakes && lapReport.top_mistakes.length > 0 ? (
                  <ul className="space-y-1 text-xs font-mono text-slate-200">
                    {lapReport.top_mistakes.map((m, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span className="text-amber-400 font-bold">{idx + 1}.</span>
                        <span>{m.detail}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs font-mono text-slate-400">
                    Zero major rule mistakes detected on this lap.
                  </p>
                )}
              </div>

              {/* 1 Thing You Did Well */}
              <div className="bg-[#0B0D10] border border-[#1E2433] rounded-lg p-3">
                <div className="text-[10px] font-mono uppercase tracking-wider text-emerald-400 mb-2 flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5" /> What You Did Well
                </div>
                <p className="text-xs font-mono text-emerald-200">{lapReport.good_highlight}</p>
              </div>
            </div>
          </div>
        )}

        {/* Top 3-Column Telemetry Grid: Left TrackMap, Center TelemetryBars, Right CoachFeed */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-4 min-h-[380px]">
            <TrackMap
              trackOutline={trackOutline}
              referencePoints={referencePoints}
              corners={corners}
              carX={telemetry?.x ?? 0}
              carY={telemetry?.y ?? 0}
              trail={trail}
              trackName={telemetry?.track_name || "Austria (Red Bull Ring)"}
              hasReference={session.has_reference}
              lapDistance={telemetry?.lap_distance ?? 0}
              trackLength={telemetry?.track_length ?? 4318}
            />
          </div>

          <div className="lg:col-span-4 min-h-[380px]">
            <TelemetryBars telemetry={telemetry} />
          </div>

          <div className="lg:col-span-4 min-h-[380px]">
            <CoachFeed
              messages={coachFeed}
              muted={muted}
              elevenlabsEnabled={session.elevenlabs_enabled}
              llmProvider={session.llm_provider}
              audioBlocked={audioBlocked}
              onTestRadio={() => {
                setAudioBlocked(false);
                setMuted(false);
                const latestMsg = coachFeed[0]?.message || "Radio check loud and clear, push hard!";
                speakMessage(latestMsg);
              }}
            />
          </div>
        </div>

        {/* Bottom Overlapping Lap Telemetry Chart */}
        <LapChart
          currentSeries={currentLapSeries}
          bestSeries={bestLapSeries}
          currentDistance={telemetry?.lap_distance ?? 0}
          trackLength={telemetry?.track_length ?? 4318}
        />
      </main>
    </div>
  );
}
