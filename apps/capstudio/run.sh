#!/usr/bin/env bash
# Starts Caption Panel on http://localhost:8000 (or, with SITE_APP set, the whole site on one port: see below)
set -euo pipefail
cd "$(dirname "$0")"
[ -d .venv ] || python3 -m venv .venv
.venv/bin/pip install -q -r requirements.txt
[ -n "$(ls fonts/*.ttf 2>/dev/null)" ] || .venv/bin/python scripts/fetch_fonts.py
# The on-server speech model goes in ./models (not the machine's own cache). Skipped when captions run on
# Groq (GROQ_API_KEY) or you say SKIP_MODEL=1 — visitors' own Groq keys still work without it.
if [ -z "${GROQ_API_KEY:-}" ] && [ "${SKIP_MODEL:-0}" != "1" ]; then
  .venv/bin/python scripts/fetch_model.py || echo "(couldn't fetch the speech model — captions will need a Groq key)"
fi
if [ -n "${SITE_APP:-}" ]; then
  # one port for everything (npm run dev): the editor plus CapStudio, as deployed (deploy/site_app.py).
  # Restarts itself when CapStudio's Python changes.
  export PYTHONPATH="$SITE_APP${PYTHONPATH:+:$PYTHONPATH}"
  exec .venv/bin/uvicorn site_app:app --host "${HOST:-0.0.0.0}" --port "${PORT:-8901}" --reload --reload-dir server
fi
exec .venv/bin/uvicorn server.main:app --host "${HOST:-0.0.0.0}" --port "${PORT:-8000}"
