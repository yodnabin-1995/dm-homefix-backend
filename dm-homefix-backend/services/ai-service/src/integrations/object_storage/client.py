"""
MinIO/S3 object storage client.
Used by OCR module to fetch verification documents.
Per spec: store object keys in DB, never base64 files in messages.
"""
from __future__ import annotations
import io
from src.core.config import get_settings
from src.core.logging import get_logger

logger = get_logger(__name__)


async def get_object_bytes(object_key: str) -> bytes | None:
    """Fetch object bytes from MinIO. Returns None on failure."""
    try:
        from minio import Minio
        settings = get_settings()

        endpoint = settings.object_storage_endpoint.replace("http://", "").replace("https://", "")
        client = Minio(
            endpoint,
            access_key=settings.object_storage_access_key,
            secret_key=settings.object_storage_secret_key,
            secure=False,
        )

        response = client.get_object(settings.object_storage_bucket, object_key)
        data = response.read()
        response.close()
        response.release_conn()
        return data

    except Exception as e:
        logger.warning("minio_get_failed", object_key=object_key, error=str(e))
        return None


async def object_exists(object_key: str) -> bool:
    """Check if an object exists in MinIO."""
    try:
        from minio import Minio
        settings = get_settings()
        endpoint = settings.object_storage_endpoint.replace("http://", "").replace("https://", "")
        client = Minio(
            endpoint,
            access_key=settings.object_storage_access_key,
            secret_key=settings.object_storage_secret_key,
            secure=False,
        )
        client.stat_object(settings.object_storage_bucket, object_key)
        return True
    except Exception:
        return False
