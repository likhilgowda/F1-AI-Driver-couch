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

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }

  const elevenlabsKey = (process.env.ELEVENLABS_API_KEY || "").trim();
  if (!elevenlabsKey) {
    res.status(404).json({ error: "ElevenLabs API key not configured" });
    return;
  }

  const body = await parseBody(req);
  const text = String(body?.text || "").trim();
  if (!text) {
    res.status(400).json({ error: "Missing text" });
    return;
  }

  const voiceId = (process.env.ELEVENLABS_VOICE_ID || "pNInz6obpgDQGcFmaJgB").trim();
  try {
    const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}`, {
      method: "POST",
      headers: {
        "xi-api-key": elevenlabsKey,
        "Content-Type": "application/json",
        Accept: "audio/mpeg",
      },
      body: JSON.stringify({
        text,
        model_id: "eleven_turbo_v2_5",
        voice_settings: { stability: 0.55, similarity_boost: 0.75 },
      }),
    });

    if (!r.ok) {
      const errText = await r.text().catch(() => "");
      res.status(502).json({
        error: "ElevenLabs TTS generation failed",
        upstream_status: r.status,
        detail: errText.slice(0, 200),
      });
      return;
    }

    const buf = Buffer.from(await r.arrayBuffer());
    res.setHeader("Content-Type", "audio/mpeg");
    res.status(200).send(buf);
  } catch (err) {
    res.status(502).json({ error: "ElevenLabs TTS request error", detail: String(err) });
  }
};
