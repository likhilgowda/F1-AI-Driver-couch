import React from "react";
import { Gauge } from "lucide-react";

const TOTAL_LEDS = 15;

export default function TelemetryBars({ telemetry }) {
  const speed = Math.round(telemetry?.speed ?? 0);
  const gear = telemetry?.gear ?? 0;
  const rpm = Math.round(telemetry?.rpm ?? 0);
  const throttle = Math.min(100, Math.max(0, telemetry?.throttle ?? 0));
  const brake = Math.min(100, Math.max(0, telemetry?.brake ?? 0));
  const steering = Math.min(1, Math.max(-1, telemetry?.steering ?? 0));
  const drs = Boolean(telemetry?.drs);
  const sector = telemetry?.sector ?? 1;
  const sectorTimes = telemetry?.sector_times ?? [0, 0, 0];

  const gearLabel = gear === 0 ? "N" : gear < 0 ? "R" : String(gear);
  const rpmRatio = Math.min(1, Math.max(0, (rpm - 4500) / (12800 - 4500)));
  const activeLeds = Math.round(rpmRatio * TOTAL_LEDS);

  const steerPercent = ((steering + 1) / 2) * 100;

  return (
    <div className="flex flex-col h-full bg-[#131720] border border-[#222938] rounded-xl p-4 justify-between">
      {/* Header + DRS */}
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <Gauge className="w-4 h-4 text-[#00D2FF]" />
          <h2 className="text-xs font-bold uppercase tracking-widest text-slate-300">
            Car Telemetry
          </h2>
        </div>
        <div className="flex items-center gap-2">
          <span
            className={`px-2.5 py-0.5 rounded text-[11px] font-mono font-bold tracking-wider border ${
              drs
                ? "bg-emerald-500/20 text-emerald-400 border-emerald-400/50 shadow-[0_0_10px_rgba(0,230,118,0.25)]"
                : "bg-slate-800/70 text-slate-500 border-slate-700"
            }`}
          >
            DRS {drs ? "OPEN" : "OFF"}
          </span>
        </div>
      </div>

      {/* RPM Shift Lights */}
      <div className="bg-[#0B0D10] border border-[#1E2433] rounded-lg p-3 mb-3">
        <div className="flex items-center justify-between text-[11px] font-mono text-slate-400 mb-2">
          <span>ENGINE RPM</span>
          <span className="text-slate-200 font-bold">{rpm.toLocaleString()} RPM</span>
        </div>
        <div className="grid grid-cols-15 gap-1.5" style={{ gridTemplateColumns: "repeat(15, minmax(0, 1fr))" }}>
          {Array.from({ length: TOTAL_LEDS }).map((_, idx) => {
            const lit = idx < activeLeds;
            let colorClass = "bg-slate-800";
            if (lit) {
              if (idx < 5) colorClass = "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.7)]";
              else if (idx < 10) colorClass = "bg-red-500 shadow-[0_0_8px_rgba(239,68,68,0.7)]";
              else colorClass = "bg-cyan-400 shadow-[0_0_8px_rgba(34,211,238,0.8)]";
            }
            return <div key={idx} className={`h-2.5 rounded-sm transition-colors duration-75 ${colorClass}`} />;
          })}
        </div>
      </div>

      {/* Big Speed + Gear + Live Vertical Throttle/Brake Bars */}
      <div className="grid grid-cols-12 gap-3 items-stretch flex-1">
        {/* Speed & Gear */}
        <div className="col-span-7 bg-[#0B0D10] border border-[#1E2433] rounded-lg p-4 flex flex-col justify-between">
          <div>
            <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500">
              Speed
            </div>
            <div className="flex items-baseline gap-2 mt-1">
              <span className="text-5xl xl:text-6xl font-black font-mono tracking-tight text-white tabular-nums">
                {speed}
              </span>
              <span className="text-xs font-mono text-slate-400 font-semibold">KM/H</span>
            </div>
          </div>

          <div className="flex items-end justify-between mt-4 pt-3 border-t border-[#1E2433]">
            <div>
              <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500">
                Gear
              </div>
              <div className="text-4xl font-black font-mono text-[#E10600] leading-none mt-1">
                {gearLabel}
              </div>
            </div>
            <div className="text-right">
              <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500">
                Lap Time
              </div>
              <div className="text-lg font-mono font-bold text-slate-100 tabular-nums mt-1">
                {formatTime(telemetry?.lap_time ?? 0)}
              </div>
            </div>
          </div>
        </div>

        {/* Live Throttle & Brake Bars */}
        <div className="col-span-5 bg-[#0B0D10] border border-[#1E2433] rounded-lg p-3 flex justify-around items-end gap-3">
          {/* Brake */}
          <div className="flex flex-col items-center h-full justify-between flex-1">
            <span className="text-[11px] font-mono font-bold text-red-400 tabular-nums">
              {Math.round(brake)}%
            </span>
            <div className="w-full max-w-[38px] flex-1 my-1.5 bg-[#161B26] rounded border border-[#252D3F] relative overflow-hidden flex items-end">
              <div
                className="w-full bg-gradient-to-t from-red-600 to-rose-400 transition-[height] duration-75"
                style={{ height: `${brake}%` }}
              />
            </div>
            <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
              BRK
            </span>
          </div>

          {/* Throttle */}
          <div className="flex flex-col items-center h-full justify-between flex-1">
            <span className="text-[11px] font-mono font-bold text-emerald-400 tabular-nums">
              {Math.round(throttle)}%
            </span>
            <div className="w-full max-w-[38px] flex-1 my-1.5 bg-[#161B26] rounded border border-[#252D3F] relative overflow-hidden flex items-end">
              <div
                className="w-full bg-gradient-to-t from-emerald-600 to-emerald-400 transition-[height] duration-75"
                style={{ height: `${throttle}%` }}
              />
            </div>
            <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
              THR
            </span>
          </div>
        </div>
      </div>

      {/* Steering + Sector Strip */}
      <div className="mt-3 space-y-2.5">
        <div className="bg-[#0B0D10] border border-[#1E2433] rounded-lg px-3 py-2">
          <div className="flex justify-between text-[10px] font-mono text-slate-400 mb-1">
            <span>STEER L</span>
            <span className="text-slate-200">{steering.toFixed(2)}</span>
            <span>STEER R</span>
          </div>
          <div className="relative h-2 bg-[#1A202E] rounded-full overflow-hidden">
            <div className="absolute left-1/2 top-0 bottom-0 w-px bg-slate-600" />
            <div
              className="absolute top-0 bottom-0 w-3 -ml-1.5 rounded-full bg-[#00D2FF]"
              style={{ left: `${steerPercent}%` }}
            />
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2">
          {[1, 2, 3].map((s) => {
            const val = sectorTimes[s - 1] ?? 0;
            const active = sector === s;
            return (
              <div
                key={s}
                className={`rounded-lg px-2.5 py-1.5 border font-mono text-xs flex items-center justify-between ${
                  active
                    ? "bg-[#1A2232] border-[#00D2FF]/60 text-white"
                    : "bg-[#0B0D10] border-[#1E2433] text-slate-400"
                }`}
              >
                <span className="text-[10px] font-bold">S{s}</span>
                <span className="tabular-nums">{val > 0 ? val.toFixed(2) : "--.--"}</span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function formatTime(sec) {
  if (!sec || sec <= 0) return "0:00.000";
  const mins = Math.floor(sec / 60);
  const rem = sec - mins * 60;
  return `${mins}:${rem < 10 ? "0" : ""}${rem.toFixed(3)}`;
}
