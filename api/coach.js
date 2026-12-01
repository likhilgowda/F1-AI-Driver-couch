async function parseBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  if (typeof req.body === "string") {
    try {
      return JSON.parse(req.body);
    } catch {
      return {};
    }
  }
  try {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString("utf8");
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function trimUnder12Words(text) {
  const cleaned = String(text || "")
    .replace(/["']/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const words = cleaned.split(" ").filter(Boolean);
  if (words.length > 12) {
    return words.slice(0, 12).join(" ").replace(/[,;:]+$/, "");
  }
  return cleaned;
}

function deterministicFallback(event) {
  const rule = event.rule || "";
  const corner = event.corner || 1;
  const ref = event.reference || {};
  if (rule === "radio_check") {
    return "Radio check loud and clear, recording Lap 1 reference.";
  }
  if (rule === "braking_too_late") {
    return `Turn ${corner}, brake earlier, carrying ${Math.round(ref.speed_excess ?? 15)} km/h too much.`;
  }
  if (rule === "braking_too_early") {
    return `Brake ${Math.round(ref.early_by_m ?? 30)}m later into Turn ${corner}, too early.`;
  }
  if (rule === "coasting") {
    return `Stop coasting in Turn ${corner}, get on throttle sooner.`;
  }
  if (rule === "throttle_too_early") {
    return `Ease throttle in Turn ${corner}, too much steering lock.`;
  }
  if (rule === "bad_exit") {
    return `Earlier throttle Turn ${corner}, losing ${Math.round(ref.speed_loss ?? 6)} km/h on exit.`;
  }
  if (rule === "inconsistent_line") {
    return `Tighten Turn ${corner} line, ${Math.round(ref.line_deviation_m ?? 9)}m wide of reference.`;
  }
  if (rule === "good_exit") {
    return `Great exit out of Turn ${corner}, keep pushing!`;
  }
  return trimUnder12Words(event.detail || "Stay sharp, hit your apex.");
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }

  const event = await parseBody(req);
  const prompt =
    "You are an F1 race engineer talking live on team radio. " +
    "Write ONE urgent, direct coaching line strictly under 12 words. " +
    "Use ONLY the numbers provided below. Do not invent numbers. " +
    "Examples: 'Brake 20m later, you are too early' or 'Wait, more throttle on exit'.\n\n" +
    `Rule triggered: ${event.rule}\n` +
    `Severity: ${event.severity}\n` +
    `Corner number: ${event.corner} (${event.corner_name || ""})\n` +
    `Speed: ${event.speed} km/h\n` +
    `Brake: ${event.brake}%\n` +
    `Throttle: ${event.throttle}%\n` +
    `Live delta: ${Number(event.delta || 0).toFixed(3)}s\n` +
    `Reference values: ${JSON.stringify(event.reference || {})}\n` +
    `Fact: ${event.detail || ""}`;

  const geminiKey = (process.env.GEMINI_API_KEY || "").trim();
  const openaiKey = (process.env.OPENAI_API_KEY || "").trim();

  if (geminiKey) {
    for (const model of ["gemini-flash-lite-latest", "gemini-2.5-flash"]) {
      try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(
          geminiKey
        )}`;
        const r = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { maxOutputTokens: 32, temperature: 0.3 },
          }),
        });
        if (r.ok) {
          const data = await r.json();
          const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
          if (text && text.trim()) {
            res.status(200).json({ message: trimUnder12Words(text), provider: "gemini" });
            return;
          }
        }
      } catch {
        // Try next model
      }
    }
  }

  if (openaiKey) {
    try {
      const r = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${openaiKey}`,
        },
        body: JSON.stringify({
          model: "gpt-4o-mini",
          messages: [{ role: "user", content: prompt }],
          max_tokens: 32,
          temperature: 0.3,
        }),
      });
      if (r.ok) {
        const data = await r.json();
        const text = data?.choices?.[0]?.message?.content;
        if (text && text.trim()) {
          res.status(200).json({ message: trimUnder12Words(text), provider: "openai" });
          return;
        }
      }
    } catch {
      // Fall through to deterministic
    }
  }

  res.status(200).json({
    message: deterministicFallback(event),
    provider: "deterministic",
  });
};
