# The whole site in one image: the Canvasmith editor (/) plus CapStudio's Caption studio
# (/index.html), Video editor (/edit) and API, all served by deploy/site_app.py.
# Sized for Render's free plan (512 MB memory, 0.1 CPU), like apps/capstudio/deploy/render:
# captions come from Groq, so the on-server speech model (faster-whisper, and PyAV it needs)
# is left out, and LOW_POWER=1 keeps exports within the memory limit.
FROM ubuntu:24.04

ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg python3 python3-venv ca-certificates \
 && rm -rf /var/lib/apt/lists/*

RUN python3 -m venv /opt/venv
ENV PATH=/opt/venv/bin:$PATH
WORKDIR /app

COPY apps/capstudio/requirements.txt ./
RUN grep -vE '^(faster-whisper|av)\b' requirements.txt > /tmp/requirements.txt \
 && pip install --no-cache-dir -r /tmp/requirements.txt

# CapStudio (fonts are committed, so the image uses exactly the files the preview was tested with)
COPY apps/capstudio/fonts fonts
COPY apps/capstudio/server server
COPY apps/capstudio/static static
COPY apps/capstudio/panel panel
# The Canvasmith editor runs straight off its source ES modules — no build step
COPY apps/demo site/apps/demo
COPY packages/core site/packages/core
COPY docs site/docs
COPY deploy/site_app.py site_app.py

ENV DATA_DIR=/tmp/caption-panel \
    CANVASMITH_DIR=/app/site \
    ALLOWED_EMAIL_DOMAINS=pickrr.com,shiprocket.com \
    LOCAL_FALLBACK=0 \
    LOW_POWER=1 \
    RENDER_CONCURRENCY=1 \
    MAX_UPLOAD_MB=1024
EXPOSE 10000
CMD ["sh", "-c", "exec uvicorn site_app:app --host 0.0.0.0 --port ${PORT:-10000} --workers 1 --proxy-headers --forwarded-allow-ips '*'"]
