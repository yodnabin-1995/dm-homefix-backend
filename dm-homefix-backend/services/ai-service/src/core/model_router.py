"""
Model Router — Ollama primary (local Docker), Gemini fallback (cloud).

For local development Ollama is always preferred:
  - Free, runs in Docker container, no API key needed
  - Works offline
  - Privacy: sensitive data never leaves your machine

Gemini fallback activates only when:
  - Ollama is unreachable AND
  - GEMINI_API_KEY is set and valid (starts with AIzaSy)
"""
from __future__ import annotations
import httpx
from tenacity import retry, stop_after_attempt, wait_exponential, retry_if_exception_type
from src.core.config import get_settings
from src.core.logging import get_logger

logger = get_logger(__name__)


class ModelRouter:
    def __init__(self) -> None:
        self.settings = get_settings()
        self._ollama_client: httpx.AsyncClient | None = None

    # ── Ollama (PRIMARY) ──────────────────────────────────────────────────────

    async def _get_ollama(self) -> httpx.AsyncClient:
        if self._ollama_client is None or self._ollama_client.is_closed:
            self._ollama_client = httpx.AsyncClient(
                base_url=self.settings.ollama_base_url,
                timeout=self.settings.ollama_timeout_seconds,
            )
        return self._ollama_client

    @retry(
        stop=stop_after_attempt(2),
        wait=wait_exponential(min=1, max=5),
        retry=retry_if_exception_type((httpx.TimeoutException, httpx.ConnectError)),
    )
    async def _ollama_generate(
        self,
        prompt: str,
        system: str | None = None,
        model: str | None = None,
        temperature: float = 0.1,
        max_tokens: int | None = None,
    ) -> str:
        s = self.settings
        payload: dict = {
            "model": model or s.ollama_default_model,
            "prompt": prompt,
            "stream": False,
            "options": {
                "temperature": temperature,
                "num_predict": max_tokens or s.ai_max_output_tokens,
            },
        }
        if system:
            payload["system"] = system
        client = await self._get_ollama()
        resp = await client.post("/api/generate", json=payload)
        resp.raise_for_status()
        return resp.json().get("response", "")

    async def _ollama_embed(self, text: str) -> list[float]:
        client = await self._get_ollama()
        resp = await client.post(
            "/api/embeddings",
            json={"model": self.settings.ollama_embedding_model, "prompt": text},
        )
        resp.raise_for_status()
        return resp.json().get("embedding", [])

    async def _ollama_available(self) -> bool:
        try:
            client = await self._get_ollama()
            r = await client.get("/api/tags")
            return r.status_code == 200
        except Exception:
            return False

    # ── Gemini (FALLBACK) ─────────────────────────────────────────────────────

    async def _gemini_generate(
        self,
        prompt: str,
        system: str | None = None,
        model: str | None = None,
        temperature: float = 0.1,
        max_tokens: int | None = None,
    ) -> str:
        """Call Gemini via official google-generativeai SDK."""
        import asyncio
        import google.generativeai as genai
        from google.generativeai.types import GenerationConfig

        genai.configure(api_key=self.settings.gemini_api_key)
        model_name = model or self.settings.gemini_default_model
        full_prompt = f"{system}\n\nUser: {prompt}" if system else prompt

        def _call() -> str:
            m = genai.GenerativeModel(model_name)
            config = GenerationConfig(
                temperature=temperature,
                max_output_tokens=max_tokens or self.settings.ai_max_output_tokens,
            )
            return m.generate_content(full_prompt, generation_config=config).text

        loop = asyncio.get_event_loop()
        return await loop.run_in_executor(None, _call)

    async def _gemini_embed(self, text: str) -> list[float]:
        import asyncio
        import google.generativeai as genai

        genai.configure(api_key=self.settings.gemini_api_key)

        def _call() -> list[float]:
            result = genai.embed_content(
                model=f"models/{self.settings.gemini_embedding_model}",
                content=text,
            )
            return result["embedding"]

        loop = asyncio.get_event_loop()
        return await loop.run_in_executor(None, _call)

    async def _gemini_available(self) -> bool:
        if not self.settings.gemini_available:
            return False
        try:
            import asyncio
            import google.generativeai as genai

            genai.configure(api_key=self.settings.gemini_api_key)

            def _list() -> bool:
                return len(list(genai.list_models())) > 0

            loop = asyncio.get_event_loop()
            return await asyncio.wait_for(
                loop.run_in_executor(None, _list), timeout=5
            )
        except Exception:
            return False

    # ── Public interface (Ollama → Gemini fallback) ───────────────────────────

    async def generate(
        self,
        prompt: str,
        system: str | None = None,
        model: str | None = None,
        temperature: float = 0.1,
        max_tokens: int | None = None,
        force_cloud: bool = False,
    ) -> tuple[str, str]:
        """
        Returns (response_text, provider_used).
        Tries Ollama first, falls back to Gemini if Ollama unavailable.
        force_cloud=True skips Ollama (use when you explicitly want cloud).
        """
        # Try Ollama first (unless cloud forced)
        if not force_cloud:
            try:
                text = await self._ollama_generate(
                    prompt, system, model, temperature, max_tokens
                )
                logger.info("generate_ok", provider="ollama", chars=len(text))
                return text, "ollama"
            except Exception as e:
                logger.warning("ollama_failed_fallback_to_gemini", error=str(e))

        # Fallback to Gemini
        if self.settings.gemini_available:
            try:
                text = await self._gemini_generate(
                    prompt, system, model, temperature, max_tokens
                )
                logger.info("generate_ok", provider="gemini", chars=len(text))
                return text, "gemini"
            except Exception as e:
                logger.error("gemini_failed", error=str(e))

        logger.error("both_providers_failed")
        return "", "none"

    async def embed(
        self, text: str, force_cloud: bool = False
    ) -> tuple[list[float], str]:
        """Returns (vector, provider_used). Ollama first, Gemini fallback."""
        if not force_cloud:
            try:
                vec = await self._ollama_embed(text)
                return vec, "ollama"
            except Exception as e:
                logger.warning("ollama_embed_failed", error=str(e))

        if self.settings.gemini_available:
            try:
                vec = await self._gemini_embed(text)
                return vec, "gemini"
            except Exception as e:
                logger.error("gemini_embed_failed", error=str(e))

        return [], "none"

    async def provider_status(self) -> dict[str, bool]:
        """Check both providers. Ollama listed first (primary)."""
        ollama = await self._ollama_available()
        gemini = await self._gemini_available()
        return {
            "ollama": ollama,
            "gemini": gemini,
            "primary": "ollama",
            "fallback": "gemini" if self.settings.gemini_available else "none",
        }

    async def is_available(self) -> bool:
        status = await self.provider_status()
        return status["ollama"] or status["gemini"]

    async def close(self) -> None:
        if self._ollama_client and not self._ollama_client.is_closed:
            await self._ollama_client.aclose()


_router: ModelRouter | None = None


def get_model_router() -> ModelRouter:
    global _router
    if _router is None:
        _router = ModelRouter()
    return _router
