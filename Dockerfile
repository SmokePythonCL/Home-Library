# Stage 1: Build PWA Frontend
FROM node:22-alpine AS frontend-build
WORKDIR /frontend
ENV NPM_CONFIG_UPDATE_NOTIFIER=false
COPY frontend/package*.json ./
RUN npm ci --no-fund --no-audit
COPY frontend/ ./
RUN npm run build

# Stage 2: Python Backend + Static PWA
FROM python:3.12-slim

ARG DEBIAN_FRONTEND=noninteractive

# ONNX Runtime envía telemetría a Microsoft si no se desactiva.
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    DATA_DIR=/data \
    STATIC_DIR=/app/static \
    ORT_DISABLE_TELEMETRY=1

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    libgl1 \
    libglib2.0-0 \
    curl \
    && rm -rf /var/lib/apt/lists/*

# Versiones exactas con hash: reconstruir la imagen nunca trae algo que no se probó.
COPY backend/requirements.lock ./
RUN pip install --no-cache-dir --require-hashes -r requirements.lock

# Pre-download RapidOCR ONNX models (~15 MB) so container boots offline-ready
RUN python -c "from rapidocr_onnxruntime import RapidOCR; RapidOCR()"

COPY backend/app ./app
COPY --from=frontend-build /frontend/dist ./static

RUN mkdir -p /data/covers /data/ebooks

EXPOSE 8000

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
