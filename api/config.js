module.exports = function handler(_req, res) {
  const openaiKey = (process.env.OPENAI_API_KEY || "").trim();
  const geminiKey = (process.env.GEMINI_API_KEY || "").trim();
  const elevenlabsKey = (process.env.ELEVENLABS_API_KEY || "").trim();

  let llm_provider = "deterministic";
  if (openaiKey) llm_provider = "openai";
  else if (geminiKey) llm_provider = "gemini";

  res.status(200).json({
    llm_provider,
    elevenlabs_enabled: Boolean(elevenlabsKey),
  });
}
