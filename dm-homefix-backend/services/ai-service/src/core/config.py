"""
Application configuration loaded from environment variables.
Set GEMINI_API_KEY in the root .env file — never commit real keys.
Get a free Gemini key at: https://aistudio.google.com/app/apikey
"""
from functools import lru_cache
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    # App
    app_env: str = "development"
    ai_service_port: int = 8000

    # Database (PostgreSQL + pgvector)
    database_url: str = (
        "postgresql+asyncpg://dmhomefix:dmhomefix_dev@postgres:5432/ai_service_db"
    )

    # Redis
    redis_url: str = "redis://redis:6379/0"

    # RabbitMQ
    rabbitmq_url: str = "amqp://dmhomefix:dmhomefix_dev@rabbitmq:5672"

    # Gemini — PRIMARY LLM
    gemini_api_key: str = ""
    gemini_default_model: str = "gemini-1.5-flash"
    gemini_pro_model: str = "gemini-1.5-pro"
    gemini_embedding_model: str = "text-embedding-004"
    gemini_timeout_seconds: int = 20

    # Ollama — FALLBACK (Docker container)
    ollama_base_url: str = "http://ollama:11434"
    ollama_default_model: str = "llama3.2"
    ollama_embedding_model: str = "nomic-embed-text"
    ollama_timeout_seconds: int = 60

    # MinIO
    object_storage_endpoint: str = "http://minio:9000"
    object_storage_bucket: str = "dm-homefix-private"
    object_storage_access_key: str = "dmhomefix"
    object_storage_secret_key: str = "dmhomefix_dev"

    # Business service URLs
    account_service_url: str = "http://account-service:3001"
    booking_service_url: str = "http://booking-service:3004"
    review_service_url: str = "http://review-complaint-service:3008"
    verification_service_url: str = "http://technician-verification-service:3002"
    job_service_url: str = "http://job-management-service:3006"

    # Limits
    ai_request_timeout_seconds: int = 20
    ai_max_output_tokens: int = 800

    # Auth
    internal_service_key: str = "dm-homefix-internal-2026"

    # Logging
    log_level: str = "INFO"
    log_format: str = "json"

    @property
    def gemini_available(self) -> bool:
        """True when a proper Gemini API key (AIzaSy...) is configured."""
        return bool(
            self.gemini_api_key
            and self.gemini_api_key not in ("", "your-gemini-api-key-here")
            and self.gemini_api_key.startswith("AIzaSy")
        )


@lru_cache
def get_settings() -> Settings:
    return Settings()
