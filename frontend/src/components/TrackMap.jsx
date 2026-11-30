import React, { useMemo } from "react";
import { MapPin } from "lucide-react";

export default function TrackMap({
  trackOutline = [],
  referencePoints = [],
  corners = [],
  carX = 0,
  carY = 0,
  trail = [],
  trackName = "Red Bull Ring",
  hasReference = false,
  lapDistance = 0,
  trackLength = 4318,
}) {
  const basePoints = referencePoints.length > 10 ? referencePoints : trackOutline;

  const { bounds, refPath, outlinePath, cornerMarkers, project } = useMemo(() => {
    if (!basePoints || basePoints.length < 2) {
      return {
        bounds: null,
        refPath: "",
        outlinePath: "",
        cornerMarkers: [],
        project: () => ({ px: 200, py: 165 }),
      };
    }

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of basePoints) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }

    const width = 400;
    const height = 330;
    const pad = 34;
    const spanX = Math.max(1, maxX - minX);
    const spanY = Math.max(1, maxY - minY);
    const scale = Math.min((width - pad * 2) / spanX, (height - pad * 2) / spanY);
    const offsetX = (width - spanX * scale) / 2;
    const offsetY = (height - spanY * scale) / 2;

    const proj = (x, y) => ({
      px: offsetX + (x - minX) * scale,
      py: height - (offsetY + (y - minY) * scale),
    });

    const buildPath = (pts) => {
      if (!pts || pts.length < 2) return "";
      return (
        pts
          .map((pt, i) => {
            const { px, py } = proj(pt.x, pt.y);
            return `${i === 0 ? "M" : "L"} ${px.toFixed(1)} ${py.toFixed(1)}`;
          })
          .join(" ") + " Z"
      );
    };

    const markers = corners
      .map((c) => {
        const targetD = c.apex_m ?? 0;
        let closest = basePoints[0];
        let bestDiff = Infinity;
        for (const p of basePoints) {
          const diff = Math.abs((p.lap_distance ?? 0) - targetD);
          if (diff < bestDiff) {
            bestDiff = diff;
            closest = p;
          }
        }
        const { px, py } = proj(closest.x, closest.y);
        return { number: c.number, name: c.name, px, py };
      })
      .filter(Boolean);

    return {
      bounds: { minX, maxX, minY, maxY },
      refPath: buildPath(referencePoints),
      outlinePath: buildPath(trackOutline),
      cornerMarkers: markers,
      project: proj,
    };
  }, [basePoints, referencePoints, trackOutline, corners]);

  const carPos = bounds ? project(carX, carY) : { px: 200, py: 165 };
  const startPos =
    basePoints && basePoints.length > 0 ? project(basePoints[0].x, basePoints[0].y) : null;

  const trailPath = useMemo(() => {
    if (!bounds || trail.length < 2) return "";
    return trail
      .map((pt, i) => {
        const { px, py } = project(pt.x, pt.y);
        return `${i === 0 ? "M" : "L"} ${px.toFixed(1)} ${py.toFixed(1)}`;
      })
      .join(" ");
  }, [bounds, trail, project]);

  return (
    <div className="flex flex-col h-full bg-[#131720] border border-[#222938] rounded-xl p-4">
      <div className="flex items-center justify-between mb-2">
        <div className="flex items-center gap-2">
          <MapPin className="w-4 h-4 text-[#E10600]" />
          <h2 className="text-xs font-bold uppercase tracking-widest text-slate-300">
            Live Track Map
          </h2>
        </div>
        <span
          className={`text-[11px] font-mono px-2 py-0.5 rounded border ${
            hasReference
              ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
              : "bg-amber-500/10 text-amber-400 border-amber-500/30"
          }`}
        >
          {hasReference ? "REF LOCKED" : "RECORDING REF"}
        </span>
      </div>

      <div className="text-xs text-slate-400 mb-2 flex items-center justify-between font-mono">
        <span className="truncate">{trackName}</span>
        <span>
          {Math.round(lapDistance)}m / {Math.round(trackLength)}m
        </span>
      </div>

      <div className="relative flex-1 min-h-[260px] bg-[#0B0D10] rounded-lg border border-[#1E2433] flex items-center justify-center overflow-hidden">
        {basePoints.length < 2 ? (
          <div className="text-xs text-slate-500 font-mono">Waiting for track coordinates...</div>
        ) : (
          <svg viewBox="0 0 400 330" className="w-full h-full">
            <defs>
              <filter id="carGlow" x="-50%" y="-50%" width="200%" height="200%">
                <feGaussianBlur stdDeviation="3.5" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>

            {/* Track tarmac shadow */}
            <path
              d={refPath || outlinePath}
              fill="none"
              stroke="#1C2230"
              strokeWidth="15"
              strokeLinejoin="round"
              strokeLinecap="round"
            />

            {/* Reference racing line in grey */}
            <path
              d={refPath || outlinePath}
              fill="none"
              stroke="#6B7280"
              strokeWidth="2.75"
              strokeDasharray={hasReference ? "none" : "5 4"}
              strokeLinejoin="round"
              strokeLinecap="round"
            />

            {/* Live car trail */}
            {trailPath && (
              <path
                d={trailPath}
                fill="none"
                stroke="#00D2FF"
                strokeWidth="2.5"
                strokeOpacity="0.65"
                strokeLinecap="round"
              />
            )}

            {/* Start / Finish line */}
            {startPos && (
              <g>
                <circle
                  cx={startPos.px}
                  cy={startPos.py}
                  r="4.5"
                  fill="#FFFFFF"
                  stroke="#0B0D10"
                  strokeWidth="1.5"
                />
                <text
                  x={startPos.px + 7}
                  y={startPos.py + 3}
                  fill="#94A3B8"
                  fontSize="8.5"
                  fontFamily="monospace"
                  fontWeight="bold"
                >
                  S/F
                </text>
              </g>
            )}

            {/* Corner numbers */}
            {cornerMarkers.map((c) => (
              <g key={c.number}>
                <circle cx={c.px} cy={c.py} r="8" fill="#131720" stroke="#334155" strokeWidth="1" />
                <text
                  x={c.px}
                  y={c.py + 3}
                  textAnchor="middle"
                  fill="#CBD5E1"
                  fontSize="8"
                  fontFamily="monospace"
                  fontWeight="bold"
                >
                  T{c.number}
                </text>
              </g>
            ))}

            {/* Moving Car Position */}
            <g filter="url(#carGlow)">
              <circle cx={carPos.px} cy={carPos.py} r="10" fill="#E10600" fillOpacity="0.28" />
              <circle
                cx={carPos.px}
                cy={carPos.py}
                r="5.5"
                fill="#E10600"
                stroke="#FFFFFF"
                strokeWidth="1.8"
              />
            </g>
          </svg>
        )}
      </div>

      <div className="mt-2.5 flex items-center justify-between text-[11px] text-slate-400 font-mono">
        <div className="flex items-center gap-3">
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-0.5 bg-[#6B7280] inline-block" /> Reference Line
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[#E10600] border border-white inline-block" />{" "}
            Car
          </span>
        </div>
        <span>
          X:{carX.toFixed(0)} Y:{carY.toFixed(0)}
        </span>
      </div>
    </div>
  );
}
