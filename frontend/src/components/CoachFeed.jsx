import React from "react";
import { Radio, Volume2, VolumeX } from "lucide-react";

const SEVERITY_STYLES = {
  Critical: {
    border: "border-red-500/60",
    bg: "bg-red-500/10",
    badge: "bg-red-600 text-white",
    dot: "bg-red-500",
  },
  Warning: {
    border: "border-amber-500/50",
    bg: "bg-amber-500/10",
    badge: "bg-amber-500 text-slate-950",
    dot: "bg-amber-400",
  },
  Good: {
    border: "border-emerald-500/50",
    bg: "bg-emerald-500/10",
    badge: "bg-emerald-500 text-slate-950",
    dot: "bg-emerald-400",
  },
};

export default function CoachFeed({
  messages = [],
  muted = false,
  elevenlabsEnabled = false,
  llmProvider = "deterministic",
  audioBlocked = false,
  onTestRadio,
}) {
  const latest = messages[0] || null;
  const history = messages.slice(1, 6);

  return (
    <div className="flex flex-col h-full bg-[#131720] border border-[#222938] rounded-xl p-4">
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <Radio className="w-4 h-4 text-[#E10600]" />
          <h2 className="text-xs font-bold uppercase tracking-widest text-slate-300">
            AI Race Engineer
          </h2>
        </div>
        <div className="flex items-center gap-2 text-[10px] font-mono text-slate-400">
          {muted ? (
            <VolumeX className="w-3.5 h-3.5 text-slate-500" />
          ) : (
            <Volume2 className="w-3.5 h-3.5 text-emerald-400" />
          )}
          <span className="uppercase">{elevenlabsEnabled ? "11Labs" : "WebSpeech"}</span>
          <span className="text-slate-600">•</span>
          <span className="uppercase">{llmProvider}</span>
          {onTestRadio && (
            <button
              onClick={onTestRadio}
              className={`ml-1 px-2 py-0.5 rounded border text-[10px] font-bold uppercase transition ${
                audioBlocked
                  ? "bg-amber-500 text-slate-950 border-amber-400 animate-pulse"
                  : "bg-[#1A202E] hover:bg-[#232B3D] text-slate-200 border-[#2C354A]"
              }`}
              title="Unlock browser audio and test Race Engineer radio"
            >
              {audioBlocked ? "Enable Radio" : "Test Radio"}
            </button>
          )}
        </div>
      </div>

      {audioBlocked && !muted && (
        <button
          onClick={onTestRadio}
          className="w-full mb-2.5 px-3 py-1.5 rounded-lg bg-amber-500/15 border border-amber-500/50 text-amber-300 text-xs font-mono text-left hover:bg-amber-500/25 transition"
        >
          Browser blocked autoplay audio — click here to enable voice radio.
        </button>
      )}

      {/* Latest Highlighted Coaching Callout */}
      {latest ? (
        <div
          className={`rounded-xl border p-3.5 mb-3 transition-all ${
            (SEVERITY_STYLES[latest.severity] || SEVERITY_STYLES.Warning).border
          } ${(SEVERITY_STYLES[latest.severity] || SEVERITY_STYLES.Warning).bg}`}
        >
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-2">
              <span
                className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded ${
                  (SEVERITY_STYLES[latest.severity] || SEVERITY_STYLES.Warning).badge
                }`}
              >
                {latest.severity}
              </span>
              <span className="text-xs font-mono font-semibold text-slate-200">
                {latest.corner > 0 ? `Turn ${latest.corner}` : "Track"}
              </span>
            </div>
            <span className="text-[11px] font-mono text-slate-400">{latest.timestamp}</span>
          </div>

          <p className="text-base font-bold text-white leading-snug">“{latest.message}”</p>
          {latest.detail && (
            <p className="text-[11px] font-mono text-slate-300/80 mt-1.5">{latest.detail}</p>
          )}
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-[#2A3245] bg-[#0B0D10] p-4 mb-3 text-center">
          <p className="text-xs font-mono text-slate-400">
            Radio quiet. Watching corner braking, throttle, and racing line...
          </p>
        </div>
      )}

      {/* Last 5 Messages */}
      <div className="text-[10px] font-mono uppercase tracking-widest text-slate-500 mb-2">
        Recent Radio Feed (Last 5)
      </div>

      <div className="flex-1 space-y-2 overflow-y-auto pr-1 min-h-[160px]">
        {history.length === 0 ? (
          <div className="text-xs text-slate-500 font-mono py-4 text-center">
            No previous radio calls yet.
          </div>
        ) : (
          history.map((m) => {
            const st = SEVERITY_STYLES[m.severity] || SEVERITY_STYLES.Warning;
            return (
              <div
                key={m.id}
                className="bg-[#0B0D10] border border-[#1E2433] rounded-lg px-3 py-2 flex items-start gap-2.5"
              >
                <span className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${st.dot}`} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between text-[10px] font-mono text-slate-400 mb-0.5">
                    <span>
                      {m.corner > 0 ? `T${m.corner}` : "TRK"} • {m.severity}
                    </span>
                    <span>{m.timestamp}</span>
                  </div>
                  <p className="text-xs font-medium text-slate-200 leading-snug">{m.message}</p>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
