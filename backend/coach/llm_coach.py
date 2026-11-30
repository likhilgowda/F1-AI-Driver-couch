import asyncio
import json
import logging
import os
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from dotenv import load_dotenv

logger = logging.getLogger(__name__)

# Load .env from project root if present (override stale OS environment variables)
_ENV_PATH = Path(__file__).resolve().parent.parent.parent / ".env"
if _ENV_PATH.exists():
    load_dotenv(dotenv_path=_ENV_PATH, override=True)
else:
    load_dotenv()


def _trim_under_12_words(text: str) -> str:
    cleaned = " ".join(text.replace('"', "").replace("'", "").strip().split())
    words = cleaned.split()
    if len(words) > 12:
        cleaned = " ".join(words[:12]).rstrip(",;:")
    return cleaned


def _deterministic_fallback(event: Dict[str, Any]) -> str:
    rule = event.get("rule", "")
    corner = event.get("corner", 1)
    ref = event.get("reference", {})
    if rule == "braking_too_late":
        excess = ref.get("speed_excess", 15)
        return f"Turn {corner}, brake earlier, carrying {excess:.0f} km/h too much."
    if rule == "braking_too_early":
        early = ref.get("early_by_m", 30)
        return f"Brake {early:.0f}m later into Turn {corner}, too early."
    if rule == "coasting":
        return f"Stop coasting in Turn {corner}, get on throttle sooner."
    if rule == "throttle_too_early":
        return f"Ease throttle in Turn {corner}, too much steering lock."
    if rule == "bad_exit":
        loss = ref.get("speed_loss", 6)
        return f"Earlier throttle Turn {corner}, losing {loss:.0f} km/h on exit."
    if rule == "inconsistent_line":
        dev = ref.get("line_deviation_m", 9)
        return f"Tighten Turn {corner} line, {dev:.0f}m wide of reference."
    if rule == "good_exit":
        return f"Great exit out of Turn {corner}, keep pushing!"
    return _trim_under_12_words(event.get("detail", "Stay sharp, hit your apex."))


class LLMCoach:
    """
    Converts deterministic rule detections into urgent <12-word race engineer
    coaching messages via OpenAI or Gemini, with an 8-second voice cooldown.
    """

    def __init__(self, voice_cooldown_seconds: float = 8.0) -> None:
        self.voice_cooldown_seconds = voice_cooldown_seconds
        self.last_voice_time: float = 0.0
        self.feed: List[Dict[str, Any]] = []
        self._msg_counter: int = 0

        self.openai_key = os.getenv("OPENAI_API_KEY", "").strip()
        self.gemini_key = os.getenv("GEMINI_API_KEY", "").strip()
        self.elevenlabs_key = os.getenv("ELEVENLABS_API_KEY", "").strip()

        self._openai_client = None
        self._gemini_model = None
        self._openai_backoff_until: float = 0.0
        self._gemini_backoff_until: float = 0.0
        self._init_clients()

    def _init_clients(self) -> None:
        if self.openai_key:
            try:
                from openai import OpenAI

                self._openai_client = OpenAI(api_key=self.openai_key, max_retries=0, timeout=4.0)
                logger.info("LLMCoach initialized OpenAI client.")
            except Exception as exc:
                logger.warning("OpenAI client init failed: %s", exc)

        if self.gemini_key:
            try:
                import google.generativeai as genai

                genai.configure(api_key=self.gemini_key)
                self._gemini_models = [
                    genai.GenerativeModel("gemini-flash-lite-latest"),
                    genai.GenerativeModel("gemini-2.5-flash"),
                ]
                self._gemini_model = self._gemini_models[0]
                logger.info("LLMCoach initialized Gemini client (gemini-flash-lite-latest).")
            except Exception as exc:
                self._gemini_models = []
                logger.warning("Gemini client init failed: %s", exc)
        else:
            self._gemini_models = []

    @property
    def elevenlabs_enabled(self) -> bool:
        return bool(self.elevenlabs_key)

    @property
    def llm_provider(self) -> str:
        if self._openai_client is not None:
            return "openai"
        if self._gemini_model is not None:
            return "gemini"
        return "deterministic"

    def _build_prompt(self, event: Dict[str, Any]) -> str:
        return (
            "You are an F1 race engineer talking live on team radio. "
            "Write ONE urgent, direct coaching line strictly under 12 words. "
            "Use ONLY the numbers provided below. Do not invent numbers. "
            "Examples: 'Brake 20m later, you are too early' or 'Wait, more throttle on exit'.\n\n"
            f"Rule triggered: {event.get('rule')}\n"
            f"Severity: {event.get('severity')}\n"
            f"Corner number: {event.get('corner')} ({event.get('corner_name')})\n"
            f"Speed: {event.get('speed')} km/h\n"
            f"Brake: {event.get('brake')}%\n"
            f"Throttle: {event.get('throttle')}%\n"
            f"Live delta: {event.get('delta'):+.3f}s\n"
            f"Reference values: {json.dumps(event.get('reference', {}))}\n"
            f"Fact: {event.get('detail')}"
        )

    def _call_llm_sync(self, event: Dict[str, Any]) -> str:
        prompt = self._build_prompt(event)
        now = time.monotonic()

        if self._openai_client is not None and now >= self._openai_backoff_until:
            try:
                resp = self._openai_client.chat.completions.create(
                    model="gpt-4o-mini",
                    messages=[{"role": "user", "content": prompt}],
                    max_tokens=32,
                    temperature=0.3,
                )
                text = resp.choices[0].message.content or ""
                if text.strip():
                    return _trim_under_12_words(text)
            except Exception as exc:
                logger.warning("OpenAI coaching call failed (%s); falling back.", exc)
                err_str = str(exc).lower()
                if "insufficient_quota" in err_str or "invalid_api_key" in err_str or "401" in err_str:
                    self._openai_client = None
                else:
                    # Back off for 120s on connection/transient errors to avoid repeated 4s stalls
                    self._openai_backoff_until = time.monotonic() + 120.0

        if self._gemini_model is not None and now >= self._gemini_backoff_until:
            for model in getattr(self, "_gemini_models", [self._gemini_model]):
                try:
                    resp = model.generate_content(prompt)
                    text = getattr(resp, "text", "") or ""
                    if text.strip():
                        self._gemini_backoff_until = 0.0
                        return _trim_under_12_words(text)
                except Exception as exc:
                    err_str = str(exc)
                    logger.warning("Gemini coaching call failed (%s); falling back.", err_str.splitlines()[0])
                    if "PerDay" in err_str or "daily" in err_str.lower():
                        self._gemini_backoff_until = time.monotonic() + 3600.0
                    elif "429" in err_str:
                        self._gemini_backoff_until = time.monotonic() + 30.0
                    else:
                        self._gemini_backoff_until = time.monotonic() + 120.0
                        break

        return _deterministic_fallback(event)

    async def generate_coaching_message(self, event: Dict[str, Any]) -> Dict[str, Any]:
        """Phrase a deterministic mistake/good event via LLM and enforce 8s voice cooldown."""
        phrase = await asyncio.to_thread(self._call_llm_sync, event)

        now = time.monotonic()
        should_speak = False
        if event.get("severity") in ("Critical", "Warning", "Good"):
            if (now - self.last_voice_time) >= self.voice_cooldown_seconds:
                should_speak = True
                self.last_voice_time = now

        self._msg_counter += 1
        msg = {
            "id": self._msg_counter,
            "timestamp": datetime.now(timezone.utc).strftime("%H:%M:%S"),
            "corner": int(event.get("corner", 0)),
            "corner_name": event.get("corner_name", ""),
            "severity": event.get("severity", "Warning"),
            "rule": event.get("rule", ""),
            "message": phrase,
            "detail": event.get("detail", ""),
            "speak": should_speak,
        }
        self.feed.insert(0, msg)
        self.feed = self.feed[:25]
        return msg

    def get_recent_feed(self, limit: int = 6) -> List[Dict[str, Any]]:
        return self.feed[:limit]

    def clear_feed(self) -> None:
        self.feed = []
        self.last_voice_time = 0.0

    def synthesize_elevenlabs_tts(self, text: str) -> Optional[bytes]:
        """Synthesize voice audio using ElevenLabs API if ELEVENLABS_API_KEY is configured."""
        if not self.elevenlabs_key:
            return None
        voice_id = os.getenv("ELEVENLABS_VOICE_ID", "pNInz6obpgDQGcFmaJgB")  # Adam
        url = f"https://api.elevenlabs.io/v1/text-to-speech/{voice_id}"
        payload = json.dumps(
            {
                "text": text,
                "model_id": "eleven_turbo_v2_5",
                "voice_settings": {"stability": 0.55, "similarity_boost": 0.75},
            }
        ).encode("utf-8")
        req = urllib.request.Request(
            url,
            data=payload,
            method="POST",
            headers={
                "xi-api-key": self.elevenlabs_key,
                "Content-Type": "application/json",
                "Accept": "audio/mpeg",
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=8) as resp:
                return resp.read()
        except Exception as exc:
            logger.warning("ElevenLabs TTS failed: %s", exc)
            return None
