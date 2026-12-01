// Browser-side 20Hz Red Bull Ring Demo Engine used ONLY when deployed on static hosting
// (e.g. Vercel without VITE_WS_URL pointing to a hosted FastAPI WebSocket server).

export const RED_BULL_RING_CORNERS = [
  { number: 1, name: "Niki Lauda Kurve", start_m: 580, apex_m: 730, end_m: 880 },
  { number: 3, name: "Remus", start_m: 1380, apex_m: 1560, end_m: 1730 },
  { number: 4, name: "Schlossgold", start_m: 2160, apex_m: 2340, end_m: 2500 },
  { number: 6, name: "Rauch", start_m: 2740, apex_m: 2910, end_m: 3050 },
  { number: 7, name: "Turn 7", start_m: 3080, apex_m: 3210, end_m: 3350 },
  { number: 9, name: "Rindt", start_m: 3590, apex_m: 3740, end_m: 3880 },
  { number: 10, name: "Red Bull Mobile", start_m: 3910, apex_m: 4070, end_m: 4220 },
];

const TRACK_LENGTH = 4318;
const HISTORY_KEY = "f1_coach_vercel_history_v1";

function buildTrackPoints(n = 360) {
  const ctrl = [
    [200, -320], [-140, -270], [-480, -210], [-530, -175], [-450, 20], [-270, 310],
    [-120, 560], [-80, 620], [140, 520], [420, 380], [470, 310], [390, 140],
    [490, 35], [670, -20], [690, -160], [520, -230], [430, -390], [300, -355],
  ];
  const raw = [];
  const segs = 24;
  for (let i = 0; i < ctrl.length; i++) {
    const p0 = ctrl[(i - 1 + ctrl.length) % ctrl.length];
    const p1 = ctrl[i];
    const p2 = ctrl[(i + 1) % ctrl.length];
    const p3 = ctrl[(i + 2) % ctrl.length];
    for (let j = 0; j < segs; j++) {
      const t = j / segs;
      const t2 = t * t;
      const t3 = t2 * t;
      const x = 0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3);
      const y = 0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);
      raw.push([x, y]);
    }
  }
  const dists = [0];
  for (let i = 1; i <= raw.length; i++) {
    const a = raw[i - 1];
    const b = raw[i % raw.length];
    dists.push(dists[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const scale = TRACK_LENGTH / dists[dists.length - 1];
  const pts = [];
  for (let k = 0; k < n; k++) {
    const target = (k / n) * TRACK_LENGTH;
    let idx = 0;
    while (idx < raw.length - 1 && dists[idx + 1] * scale < target) idx++;
    const a = raw[idx];
    const b = raw[(idx + 1) % raw.length];
    const d0 = dists[idx] * scale;
    const d1 = dists[idx + 1] * scale;
    const f = d1 > d0 ? (target - d0) / (d1 - d0) : 0;
    pts.push({
      x: (a[0] + (b[0] - a[0]) * f) * scale,
      y: (a[1] + (b[1] - a[1]) * f) * scale,
      lap_distance: target,
    });
  }
  return pts;
}

const TRACK_POINTS = buildTrackPoints(420);

function interpSpeed(d, lapNum) {
  const kps = [
    [0, 294], [300, 310], [610, 318], [730, 134], [880, 198], [1150, 288],
    [1445, 317], [1560, 74], [1710, 178], [2000, 292], [2235, 310], [2340, 118],
    [2520, 224], [2770, 258], [2910, 178], [3080, 212], [3210, 192], [3460, 276],
    [3635, 286], [3740, 204], [3930, 248], [4070, 144], [4220, 238], [4318, 294],
  ];
  for (let i = 0; i < kps.length - 1; i++) {
    if (d >= kps[i][0] && d <= kps[i + 1][0]) {
      const f = (d - kps[i][0]) / (kps[i + 1][0] - kps[i][0]);
      let s = kps[i][1] + (kps[i + 1][1] - kps[i][1]) * f;
      if (lapNum === 2) s *= 0.985;
      if (lapNum >= 3) s *= 1.003;
      return s;
    }
  }
  return 294;
}

export function getBrowserHistory() {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (raw) return JSON.parse(raw);
  } catch {}
  return { sessions: [], best_laps: [] };
}

function saveBrowserLap(sessionId, lap) {
  try {
    const data = getBrowserHistory();
    let sess = data.sessions.find((s) => s.id === sessionId);
    if (!sess) {
      sess = {
        id: sessionId,
        mode: "demo",
        track_id: 17,
        track_name: "Austria (Red Bull Ring)",
        started_at: new Date().toISOString(),
        best_lap_time: lap.lap_time,
        lap_count: 0,
        laps: [],
      };
      data.sessions.unshift(sess);
    }
    sess.laps.push(lap);
    sess.lap_count = sess.laps.length;
    if (!sess.best_lap_time || lap.lap_time < sess.best_lap_time) {
      sess.best_lap_time = lap.lap_time;
    }
    data.best_laps.push({ ...lap, session_id: sessionId, track_name: sess.track_name, mode: "demo" });
    data.best_laps.sort((a, b) => a.lap_time - b.lap_time);
    data.best_laps = data.best_laps.slice(0, 10);
    localStorage.setItem(HISTORY_KEY, JSON.stringify(data));
  } catch {}
}

export class BrowserDemoEngine {
  constructor() {
    this.sessionId = `demo_${Date.now()}`;
    this.speedMultiplier = 1;
    this.lapNumber = 1;
    this.lapElapsed = 0;
    this.distance = 0;
    this.lastLapTime = null;
    this.bestLapTime = null;
    this.refLapTime = null;
    this.hasReference = false;
    this.bestLapSeries = [];
    this.currentSeries = [];
    this.feed = [];
    this.firedKeys = new Set();
    this.lastVoiceTs = 0;
    this.msgId = 0;
    this.mistakes = [];
    this.llmProvider = "deterministic";
    this.elevenlabsEnabled = false;
  }

  setServerConfig(cfg) {
    if (!cfg) return;
    if (cfg.llm_provider) this.llmProvider = cfg.llm_provider;
    if (typeof cfg.elevenlabs_enabled === "boolean") {
      this.elevenlabsEnabled = cfg.elevenlabs_enabled;
    }
  }

  updateMessageText(id, text) {
    const item = this.feed.find((m) => m.id === id);
    if (item && text) {
      item.message = text;
    }
  }

  reset(clearRef = true) {
    this.lapNumber = 1;
    this.lapElapsed = 0;
    this.distance = 0;
    this.currentSeries = [];
    this.firedKeys.clear();
    this.mistakes = [];
    if (clearRef) {
      this.hasReference = false;
      this.bestLapTime = null;
      this.refLapTime = null;
      this.lastLapTime = null;
      this.bestLapSeries = [];
      this.feed = [];
    }
  }

  getInitPayload() {
    return {
      type: "init",
      session: this.getSessionPayload(null),
      track_outline: TRACK_POINTS,
      reference_points: this.hasReference ? TRACK_POINTS : [],
      corners: RED_BULL_RING_CORNERS,
      best_lap_series: this.bestLapSeries,
      current_lap_series: this.currentSeries,
      coach_feed: this.feed.slice(0, 6),
    };
  }

  getSessionPayload(liveDelta) {
    return {
      session_id: this.sessionId,
      active: true,
      mode: "demo",
      game_connected: false,
      demo_forced: true,
      has_reference: this.hasReference,
      reference_lap_time: this.refLapTime,
      best_lap_time: this.bestLapTime,
      last_lap_time: this.lastLapTime,
      live_delta: liveDelta,
      llm_provider: this.llmProvider,
      elevenlabs_enabled: this.elevenlabsEnabled,
      demo_speed: this.speedMultiplier,
    };
  }

  step(dtSeconds) {
    const simDt = dtSeconds * this.speedMultiplier;
    const speed = interpSpeed(this.distance, this.lapNumber);
    const speedMs = Math.max(15, speed / 3.6);
    this.distance += speedMs * simDt;
    this.lapElapsed += simDt;

    const newMsgs = [];
    const lapReports = [];

    if (this.distance >= TRACK_LENGTH) {
      const completedTime = Number(this.lapElapsed.toFixed(3));
      const isRef = !this.hasReference;
      const prevBest = this.bestLapTime;
      const isBest = !prevBest || completedTime < prevBest;
      if (isRef) {
        this.hasReference = true;
        this.refLapTime = completedTime;
      }
      if (isBest) {
        this.bestLapTime = completedTime;
        this.bestLapSeries = [...this.currentSeries];
      }
      this.lastLapTime = completedTime;
      const s1 = Number((completedTime * 0.252).toFixed(3));
      const s2 = Number((completedTime * 0.432).toFixed(3));
      const s3 = Number((completedTime - s1 - s2).toFixed(3));
      const report = {
        lap_number: this.lapNumber,
        lap_time: completedTime,
        sector_times: [s1, s2, s3],
        delta_vs_best: prevBest ? Number((completedTime - prevBest).toFixed(3)) : 0,
        is_reference: isRef,
        is_best: isBest,
        top_mistakes: this.mistakes.slice(0, 3),
        good_highlight: isRef
          ? "Baseline reference lap locked across all 10 corners."
          : isBest
          ? "Strong Turn 9 & Turn 10 exit speed improved lap time."
          : "Clean braking release into Turn 3 hairpin.",
      };
      lapReports.push(report);
      saveBrowserLap(this.sessionId, {
        id: Date.now(),
        lap_number: this.lapNumber,
        lap_time: completedTime,
        sector_times: [s1, s2, s3],
        mistakes: this.mistakes,
        is_best: isBest,
      });

      this.lapNumber += 1;
      this.distance -= TRACK_LENGTH;
      this.lapElapsed = 0;
      this.currentSeries = [];
      this.firedKeys.clear();
      this.mistakes = [];
    }

    const ptIdx = Math.min(TRACK_POINTS.length - 1, Math.floor((this.distance / TRACK_LENGTH) * TRACK_POINTS.length));
    const pt = TRACK_POINTS[ptIdx];
    const nextSpd = interpSpeed(Math.min(TRACK_LENGTH, this.distance + 30), this.lapNumber);
    const dv = nextSpd - speed;
    const brake = dv < -6 ? Math.min(100, Math.round(-dv * 3.2)) : 0;
    const throttle = brake > 5 ? 0 : Math.min(100, Math.max(30, Math.round(70 + dv * 4)));
    const gear = speed < 85 ? 2 : speed < 145 ? 3 : speed < 195 ? 4 : speed < 235 ? 5 : speed < 270 ? 6 : speed < 298 ? 7 : 8;
    const rpm = Math.round(9200 + ((speed % 45) / 45) * 3200);
    const drs = (this.distance > 180 && this.distance < 550) || (this.distance > 960 && this.distance < 1350) ? 1 : 0;

    let liveDelta = null;
    if (this.hasReference && this.bestLapTime) {
      const refElapsed = (this.distance / TRACK_LENGTH) * this.bestLapTime;
      liveDelta = Number((this.lapElapsed - refElapsed).toFixed(3));
    }

    // Immediate Lap 1 radio check (~2s in) so AI + Voice activate right away
    if (this.lapNumber === 1 && !this.firedKeys.has("1_0_radio_check") && this.distance >= 140) {
      this.firedKeys.add("1_0_radio_check");
      this.lastVoiceTs = Date.now();
      this.msgId += 1;
      const m = {
        id: this.msgId,
        timestamp: new Date().toTimeString().slice(0, 8),
        corner: 1,
        corner_name: "Pit Straight",
        severity: "Good",
        rule: "radio_check",
        message: "Radio check loud and clear, recording Lap 1 reference.",
        detail: "Recording Lap 1 baseline telemetry for all 10 corners.",
        speak: true,
        eventContext: {
          corner: 1,
          corner_name: "Pit Straight",
          rule: "radio_check",
          severity: "Good",
          speed: Number(speed.toFixed(1)),
          brake: 0,
          throttle: 100,
          delta: 0,
          reference: { target_lap: "1:04.391" },
          detail: "Recording Lap 1 baseline reference lap at Red Bull Ring.",
        },
      };
      this.feed.unshift(m);
      this.feed = this.feed.slice(0, 6);
      newMsgs.push(m);
    }

    // Coaching rules on Lap 2+
    if (this.hasReference && this.lapNumber >= 2) {
      const lapRules =
        this.lapNumber % 2 === 0
          ? [
              { dist: 615, corner: 1, corner_name: "Niki Lauda Kurve", sev: "Warning", rule: "braking_too_early", ref: { early_by_m: 38 }, msg: "Brake 38m later into Turn 1, too early.", detail: "T1: Braked 38m earlier than reference" },
              { dist: 1520, corner: 3, corner_name: "Remus", sev: "Warning", rule: "coasting", ref: { coast_seconds: 0.9 }, msg: "Stop coasting in Turn 3, get on throttle sooner.", detail: "T3: Coasted 0.9s with zero throttle/brake" },
              { dist: 2345, corner: 4, corner_name: "Schlossgold", sev: "Critical", rule: "throttle_too_early", ref: { steering: 0.72 }, msg: "Ease throttle in Turn 4, too much steering lock.", detail: "T4: 88% throttle at 0.72 steering angle" },
              { dist: 2875, corner: 6, corner_name: "Rauch", sev: "Critical", rule: "braking_too_late", ref: { speed_excess: 16 }, msg: "Turn 6, brake earlier, carrying 16 km/h too much.", detail: "T6: 96% brake, +16 km/h over reference" },
              { dist: 3740, corner: 9, corner_name: "Rindt", sev: "Warning", rule: "inconsistent_line", ref: { line_deviation_m: 11.2 }, msg: "Tighten Turn 9 line, 11m wide of reference.", detail: "T9: Racing line 11.2m off reference" },
              { dist: 4190, corner: 10, corner_name: "Red Bull Mobile", sev: "Warning", rule: "bad_exit", ref: { speed_loss: 9 }, msg: "Earlier throttle Turn 10, losing 9 km/h on exit.", detail: "T10: Exit speed 9.0 km/h slower than reference" },
            ]
          : [
              { dist: 860, corner: 1, corner_name: "Niki Lauda Kurve", sev: "Good", rule: "good_exit", ref: { gain_kmh: 4 }, msg: "Great exit out of Turn 1, keep pushing!", detail: "Turn 1 exit speed +4.0 km/h faster than reference." },
              { dist: 4190, corner: 10, corner_name: "Red Bull Mobile", sev: "Good", rule: "good_exit", ref: { gain_kmh: 5 }, msg: "Strong traction out of Turn 10, good lap!", detail: "Turn 10 exit speed +5.0 km/h faster than reference." },
            ];
      for (const r of lapRules) {
        const key = `${this.lapNumber}_${r.corner}_${r.rule}`;
        if (!this.firedKeys.has(key) && Math.abs(this.distance - r.dist) < 35) {
          this.firedKeys.add(key);
          if (r.sev !== "Good") {
            this.mistakes.push({ corner: r.corner, rule: r.rule, severity: r.sev, detail: r.detail });
          }
          const nowMs = Date.now();
          const speak = nowMs - this.lastVoiceTs >= 8000;
          if (speak) this.lastVoiceTs = nowMs;
          this.msgId += 1;
          const m = {
            id: this.msgId,
            timestamp: new Date().toTimeString().slice(0, 8),
            corner: r.corner,
            corner_name: r.corner_name,
            severity: r.sev,
            rule: r.rule,
            message: r.msg,
            detail: r.detail,
            speak,
            eventContext: {
              corner: r.corner,
              corner_name: r.corner_name,
              rule: r.rule,
              severity: r.sev,
              speed: Number(speed.toFixed(1)),
              brake: 0,
              throttle: 85,
              delta: liveDelta || 0,
              reference: r.ref,
              detail: r.detail,
            },
          };
          this.feed.unshift(m);
          this.feed = this.feed.slice(0, 6);
          newMsgs.push(m);
        }
      }
    }

    if (this.currentSeries.length === 0 || this.distance - this.currentSeries[this.currentSeries.length - 1].distance >= 22) {
      this.currentSeries.push({ distance: this.distance, speed: Number(speed.toFixed(1)), throttle, brake });
    }

    const sector = this.distance < 1580 ? 1 : this.distance < 2850 ? 2 : 3;
    const telemetry = {
      speed: Number(speed.toFixed(1)),
      throttle,
      brake,
      steering: Number((Math.sin(this.distance / 280) * 0.45).toFixed(3)),
      gear,
      rpm,
      drs,
      lap_number: this.lapNumber,
      lap_time: Number(this.lapElapsed.toFixed(3)),
      last_lap_time: this.lastLapTime || 0,
      sector,
      sector_times: [
        sector >= 2 ? Number((this.lapElapsed * 0.35).toFixed(2)) : Number(this.lapElapsed.toFixed(2)),
        sector === 2 ? Number((this.lapElapsed * 0.4).toFixed(2)) : sector === 3 ? 27.8 : 0,
        sector === 3 ? Number((this.lapElapsed * 0.3).toFixed(2)) : 0,
      ],
      x: Number(pt.x.toFixed(2)),
      y: Number(pt.y.toFixed(2)),
      track_id: 17,
      track_name: "Austria (Red Bull Ring)",
      lap_distance: Number(this.distance.toFixed(1)),
      track_length: TRACK_LENGTH,
      source: "demo",
    };

    return {
      type: "telemetry",
      telemetry,
      session: this.getSessionPayload(liveDelta),
      coach_feed: this.feed.slice(0, 6),
      new_coach_messages: newMsgs,
      lap_reports: lapReports,
      best_lap_series: lapReports.length ? this.bestLapSeries : undefined,
      reference_points: lapReports.length ? TRACK_POINTS : undefined,
    };
  }
}
