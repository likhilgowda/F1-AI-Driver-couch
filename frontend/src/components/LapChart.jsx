import React, { useMemo, useState } from "react";
import { Activity } from "lucide-react";

function buildPolyline(series, field, maxDist, maxVal, width, height, padLeft, padRight, padTop, padBottom) {
  if (!series || series.length < 2) return "";
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;
  return series
    .map((pt, i) => {
      const x = padLeft + (Math.min(maxDist, Math.max(0, pt.distance)) / maxDist) * plotW;
      const val = Math.min(maxVal, Math.max(0, pt[field] ?? 0));
      const y = padTop + plotH - (val / maxVal) * plotH;
      return `${i === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(" ");
}

export default function LapChart({
  currentSeries = [],
  bestSeries = [],
  currentDistance = 0,
  trackLength = 4318,
}) {
  const [viewMode, setViewMode] = useState("all"); // all | speed | inputs
  const maxDist = Math.max(500, trackLength || 4318);

  const width = 1100;
  const height = viewMode === "all" ? 210 : 185;
  const padLeft = 42;
  const padRight = 18;
  const padTop = 12;
  const padBottom = 22;

  const cursorX = useMemo(() => {
    const plotW = width - padLeft - padRight;
    return padLeft + (Math.min(maxDist, Math.max(0, currentDistance)) / maxDist) * plotW;
  }, [currentDistance, maxDist]);

  const speedBestPath = useMemo(
    () => buildPolyline(bestSeries, "speed", maxDist, 340, width, 105, padLeft, padRight, 10, 10),
    [bestSeries, maxDist]
  );
  const speedCurrPath = useMemo(
    () => buildPolyline(currentSeries, "speed", maxDist, 340, width, 105, padLeft, padRight, 10, 10),
    [currentSeries, maxDist]
  );

  const thrBestPath = useMemo(
    () => buildPolyline(bestSeries, "throttle", maxDist, 100, width, 95, padLeft, padRight, 8, 18),
    [bestSeries, maxDist]
  );
  const thrCurrPath = useMemo(
    () => buildPolyline(currentSeries, "throttle", maxDist, 100, width, 95, padLeft, padRight, 8, 18),
    [currentSeries, maxDist]
  );
  const brkBestPath = useMemo(
    () => buildPolyline(bestSeries, "brake", maxDist, 100, width, 95, padLeft, padRight, 8, 18),
    [bestSeries, maxDist]
  );
  const brkCurrPath = useMemo(
    () => buildPolyline(currentSeries, "brake", maxDist, 100, width, 95, padLeft, padRight, 8, 18),
    [currentSeries, maxDist]
  );

  const distTicks = [0, 0.25, 0.5, 0.75, 1].map((frac) => ({
    x: padLeft + frac * (width - padLeft - padRight),
    label: `${Math.round(frac * maxDist)}m`,
  }));

  return (
    <div className="bg-[#131720] border border-[#222938] rounded-xl p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
        <div className="flex items-center gap-2">
          <Activity className="w-4 h-4 text-[#00E676]" />
          <h2 className="text-xs font-bold uppercase tracking-widest text-slate-300">
            Current Lap vs Best Lap Telemetry Trace
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-[11px] font-mono">
          <span className="flex items-center gap-1.5 text-slate-300">
            <span className="w-3 h-0.5 bg-[#00D2FF] inline-block" /> Curr Speed
          </span>
          <span className="flex items-center gap-1.5 text-slate-400">
            <span className="w-3 h-0.5 bg-slate-400 border-b border-dashed inline-block" /> Best Speed
          </span>
          <span className="flex items-center gap-1.5 text-emerald-400">
            <span className="w-3 h-0.5 bg-[#00E676] inline-block" /> Throttle
          </span>
          <span className="flex items-center gap-1.5 text-red-400">
            <span className="w-3 h-0.5 bg-[#E10600] inline-block" /> Brake
          </span>

          <div className="flex bg-[#0B0D10] border border-[#222938] rounded-md p-0.5">
            {["all", "speed", "inputs"].map((m) => (
              <button
                key={m}
                onClick={() => setViewMode(m)}
                className={`px-2 py-0.5 rounded text-[10px] uppercase font-bold transition ${
                  viewMode === m
                    ? "bg-[#222938] text-white"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                {m}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="bg-[#0B0D10] border border-[#1E2433] rounded-lg p-2 space-y-1">
        {(viewMode === "all" || viewMode === "speed") && (
          <svg viewBox={`0 0 ${width} 105`} className="w-full h-[105px] block">
            {/* Grid lines */}
            {[0, 100, 200, 300].map((spd) => {
              const y = 10 + 85 - (spd / 340) * 85;
              return (
                <g key={spd}>
                  <line x1={padLeft} x2={width - padRight} y1={y} y2={y} stroke="#1B2230" strokeWidth="1" />
                  <text x={padLeft - 6} y={y + 3} textAnchor="end" fill="#64748B" fontSize="9" fontFamily="monospace">
                    {spd}
                  </text>
                </g>
              );
            })}
            <text x={6} y={18} fill="#64748B" fontSize="9" fontFamily="monospace">
              KM/H
            </text>

            {/* Best Lap Speed */}
            {speedBestPath && (
              <path
                d={speedBestPath}
                fill="none"
                stroke="#94A3B8"
                strokeOpacity="0.65"
                strokeWidth="1.75"
                strokeDasharray="5 4"
              />
            )}
            {/* Current Lap Speed */}
            {speedCurrPath && (
              <path d={speedCurrPath} fill="none" stroke="#00D2FF" strokeWidth="2.2" />
            )}

            {/* Cursor */}
            <line
              x1={cursorX}
              x2={cursorX}
              y1={6}
              y2={100}
              stroke="#FFFFFF"
              strokeOpacity="0.45"
              strokeWidth="1.2"
            />
          </svg>
        )}

        {(viewMode === "all" || viewMode === "inputs") && (
          <svg viewBox={`0 0 ${width} 95`} className="w-full h-[95px] block">
            {[0, 50, 100].map((pct) => {
              const y = 8 + 69 - (pct / 100) * 69;
              return (
                <g key={pct}>
                  <line x1={padLeft} x2={width - padRight} y1={y} y2={y} stroke="#1B2230" strokeWidth="1" />
                  <text x={padLeft - 6} y={y + 3} textAnchor="end" fill="#64748B" fontSize="9" fontFamily="monospace">
                    {pct}%
                  </text>
                </g>
              );
            })}

            {/* Best Throttle & Brake */}
            {thrBestPath && (
              <path
                d={thrBestPath}
                fill="none"
                stroke="#00E676"
                strokeOpacity="0.35"
                strokeWidth="1.5"
                strokeDasharray="4 4"
              />
            )}
            {brkBestPath && (
              <path
                d={brkBestPath}
                fill="none"
                stroke="#E10600"
                strokeOpacity="0.35"
                strokeWidth="1.5"
                strokeDasharray="4 4"
              />
            )}

            {/* Current Throttle & Brake */}
            {thrCurrPath && <path d={thrCurrPath} fill="none" stroke="#00E676" strokeWidth="2" />}
            {brkCurrPath && <path d={brkCurrPath} fill="none" stroke="#E10600" strokeWidth="2" />}

            {/* Distance Axis Labels */}
            {distTicks.map((t, i) => (
              <text
                key={i}
                x={t.x}
                y={91}
                textAnchor="middle"
                fill="#64748B"
                fontSize="9"
                fontFamily="monospace"
              >
                {t.label}
              </text>
            ))}

            {/* Cursor */}
            <line
              x1={cursorX}
              x2={cursorX}
              y1={4}
              y2={80}
              stroke="#FFFFFF"
              strokeOpacity="0.45"
              strokeWidth="1.2"
            />
          </svg>
        )}
      </div>
    </div>
  );
}
