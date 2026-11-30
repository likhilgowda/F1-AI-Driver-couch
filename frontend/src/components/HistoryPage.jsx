import React, { useEffect, useState } from "react";
import { ArrowLeft, Award, Clock, RefreshCw, Trophy, AlertTriangle } from "lucide-react";
import { getBrowserHistory } from "../utils/demoEngine.js";

const API_BASE = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");
const isLocalHost =
  typeof window !== "undefined" &&
  (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1");

function formatLapTime(sec) {
  if (!sec || sec <= 0) return "--:--.---";
  const mins = Math.floor(sec / 60);
  const rem = sec - mins * 60;
  return `${mins}:${rem < 10 ? "0" : ""}${rem.toFixed(3)}`;
}

export default function HistoryPage({ onBack }) {
  const [data, setData] = useState({ sessions: [], best_laps: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const loadHistory = async () => {
    setLoading(true);
    setError(null);
    if (!API_BASE && !isLocalHost) {
      setData(getBrowserHistory());
      setLoading(false);
      return;
    }
    try {
      const res = await fetch(`${API_BASE}/api/history`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      setData(json);
    } catch (err) {
      if (!isLocalHost) {
        setData(getBrowserHistory());
      } else {
        setError(err.message || "Failed to load session history");
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadHistory();
  }, []);

  const totalLaps = data.sessions.reduce((acc, s) => acc + (s.lap_count || 0), 0);
  const fastestOverall = data.best_laps[0] || null;

  return (
    <div className="min-h-screen bg-[#0B0D10] text-slate-100 p-4 md:p-6">
      <div className="max-w-7xl mx-auto space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 bg-[#131720] border border-[#222938] rounded-xl px-5 py-4">
          <div className="flex items-center gap-3">
            <button
              onClick={onBack}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1A202E] hover:bg-[#242C3E] border border-[#2D364B] text-xs font-semibold text-slate-200 transition"
            >
              <ArrowLeft className="w-4 h-4" />
              Live Telemetry
            </button>
            <div>
              <h1 className="text-lg font-black tracking-tight text-white">
                SESSION & LAP HISTORY
              </h1>
              <p className="text-xs font-mono text-slate-400">
                Persisted SQLite telemetry archive (laps.db)
              </p>
            </div>
          </div>

          <button
            onClick={loadHistory}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#E10600] hover:bg-red-600 text-xs font-bold uppercase tracking-wider text-white transition"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>

        {/* Summary Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="bg-[#131720] border border-[#222938] rounded-xl p-4">
            <div className="text-[11px] font-mono uppercase text-slate-400">Total Sessions</div>
            <div className="text-3xl font-black font-mono text-white mt-1">
              {data.sessions.length}
            </div>
          </div>
          <div className="bg-[#131720] border border-[#222938] rounded-xl p-4">
            <div className="text-[11px] font-mono uppercase text-slate-400">Completed Laps</div>
            <div className="text-3xl font-black font-mono text-[#00D2FF] mt-1">{totalLaps}</div>
          </div>
          <div className="bg-[#131720] border border-[#222938] rounded-xl p-4">
            <div className="text-[11px] font-mono uppercase text-slate-400">
              All-Time Fastest Lap
            </div>
            <div className="text-3xl font-black font-mono text-[#00E676] mt-1">
              {fastestOverall ? formatLapTime(fastestOverall.lap_time) : "--:--.---"}
            </div>
            {fastestOverall && (
              <div className="text-[11px] font-mono text-slate-400 mt-1">
                {fastestOverall.track_name} • Lap {fastestOverall.lap_number}
              </div>
            )}
          </div>
        </div>

        {error && (
          <div className="bg-red-500/10 border border-red-500/40 rounded-xl p-4 text-sm font-mono text-red-300">
            Error loading history: {error}
          </div>
        )}

        {/* Top Best Laps */}
        <div className="bg-[#131720] border border-[#222938] rounded-xl p-5">
          <div className="flex items-center gap-2 mb-4">
            <Trophy className="w-4 h-4 text-[#FFB300]" />
            <h2 className="text-xs font-bold uppercase tracking-widest text-slate-300">
              Fastest Laps Leaderboard
            </h2>
          </div>
          {data.best_laps.length === 0 ? (
            <p className="text-xs font-mono text-slate-500">
              No completed laps saved yet. Complete a lap on the live dashboard to record it.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left font-mono text-xs">
                <thead>
                  <tr className="border-b border-[#222938] text-slate-400">
                    <th className="pb-2 pr-4">POS</th>
                    <th className="pb-2 pr-4">TRACK</th>
                    <th className="pb-2 pr-4">MODE</th>
                    <th className="pb-2 pr-4">LAP</th>
                    <th className="pb-2 pr-4">TIME</th>
                    <th className="pb-2">SECTORS (S1 / S2 / S3)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1B2230]">
                  {data.best_laps.map((lap, idx) => (
                    <tr key={lap.id} className="hover:bg-[#171C27]">
                      <td className="py-2.5 pr-4 font-bold text-[#FFB300]">#{idx + 1}</td>
                      <td className="py-2.5 pr-4 text-slate-200">{lap.track_name}</td>
                      <td className="py-2.5 pr-4 uppercase text-slate-400">{lap.mode}</td>
                      <td className="py-2.5 pr-4 text-slate-300">L{lap.lap_number}</td>
                      <td className="py-2.5 pr-4 font-bold text-emerald-400">
                        {formatLapTime(lap.lap_time)}
                      </td>
                      <td className="py-2.5 text-slate-400">
                        {(lap.sector_times || []).map((s) => s.toFixed(2)).join(" / ")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Past Sessions */}
        <div className="space-y-4">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-[#00D2FF]" />
            <h2 className="text-xs font-bold uppercase tracking-widest text-slate-300">
              Past Sessions
            </h2>
          </div>

          {data.sessions.length === 0 ? (
            <div className="bg-[#131720] border border-[#222938] rounded-xl p-6 text-center text-xs font-mono text-slate-500">
              No sessions recorded yet.
            </div>
          ) : (
            data.sessions.map((sess) => (
              <div
                key={sess.id}
                className="bg-[#131720] border border-[#222938] rounded-xl p-5 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#222938] pb-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold text-white">{sess.track_name}</span>
                      <span
                        className={`text-[10px] font-mono uppercase px-2 py-0.5 rounded border ${
                          sess.mode === "live"
                            ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
                            : "bg-cyan-500/10 text-cyan-400 border-cyan-500/30"
                        }`}
                      >
                        {sess.mode}
                      </span>
                    </div>
                    <div className="text-[11px] font-mono text-slate-400 mt-0.5">
                      {sess.id} • {new Date(sess.started_at).toLocaleString()}
                    </div>
                  </div>

                  <div className="text-right font-mono">
                    <div className="text-[10px] text-slate-400 uppercase">Session Best</div>
                    <div className="text-base font-bold text-[#00E676]">
                      {formatLapTime(sess.best_lap_time)}
                    </div>
                  </div>
                </div>

                {sess.laps.length === 0 ? (
                  <p className="text-xs font-mono text-slate-500">No completed laps in this session.</p>
                ) : (
                  <div className="space-y-2">
                    {sess.laps.map((lap) => (
                      <div
                        key={lap.id}
                        className="bg-[#0B0D10] border border-[#1E2433] rounded-lg px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-3 font-mono text-xs">
                          <span className="font-bold text-slate-300">LAP {lap.lap_number}</span>
                          <span className="font-bold text-white text-sm">
                            {formatLapTime(lap.lap_time)}
                          </span>
                          {lap.is_best && (
                            <span className="inline-flex items-center gap-1 text-[10px] bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 px-1.5 py-0.5 rounded">
                              <Award className="w-3 h-3" /> BEST
                            </span>
                          )}
                          <span className="text-slate-500">
                            S: {(lap.sector_times || []).map((s) => s.toFixed(2)).join(" / ")}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {lap.mistakes && lap.mistakes.length > 0 ? (
                            lap.mistakes.slice(0, 3).map((m, i) => (
                              <span
                                key={i}
                                className="inline-flex items-center gap-1 text-[10px] font-mono bg-amber-500/10 text-amber-300 border border-amber-500/30 px-2 py-0.5 rounded"
                              >
                                <AlertTriangle className="w-3 h-3" /> T{m.corner}: {m.rule.replace(/_/g, " ")}
                              </span>
                            ))
                          ) : (
                            <span className="text-[11px] font-mono text-emerald-400/80">
                              Clean lap — 0 rule mistakes
                            </span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
