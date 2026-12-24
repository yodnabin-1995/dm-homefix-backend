FROM python:3.11-slim

WORKDIR /app

# System dependencies — Tesseract for OCR, curl for healthcheck
RUN apt-get update && apt-get install -y --no-install-recommends \
    curl \
    build-essential \
    tesseract-ocr \
    tesseract-ocr-eng \
    tesseract-ocr-amh \
    libglib2.0-0 \
    libsm6 \
    libxext6 \
    && rm -rf /var/lib/apt/lists/*

# Install Python dependencies
COPY services/ai-service/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Copy application source (context is dm-homefix-backend root)
COPY services/ai-service/src ./src

EXPOSE 8000

HEALTHCHECK --interval=15s --timeout=5s --retries=3 \
    CMD curl -sf http://localhost:8000/ai/v1/health || exit 1

CMD ["uvicorn", "src.main:app", "--host", "0.0.0.0", "--port", "8000"]
