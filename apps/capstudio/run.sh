#!/usr/bin/env bash
# Starts Caption Panel on http://localhost:8000 (or, with SITE_APP set, the whole site on one port: see below)
set -euo pipefail
cd "$(dirname "$0")"
[ -d .venv ] || python3 -m venv .venv
.venv/bin/pip install -q -r requirements.txt
[ -n "$(ls fonts/*.ttf 2>/dev/null)" ] || .venv/bin/python scripts/fetch_fonts.py
if [ -n "${SITE_APP:-}" ]; then
  # one port for everything (npm run dev): the editor plus CapStudio, as deployed (deploy/site_app.py).
  # Restarts itself when CapStudio's Python changes.
  export PYTHONPATH="$SITE_APP${PYTHONPATH:+:$PYTHONPATH}"
  exec .venv/bin/uvicorn site_app:app --host "${HOST:-0.0.0.0}" --port "${PORT:-8901}" --reload --reload-dir server
fi
exec .venv/bin/uvicorn server.main:app --host "${HOST:-0.0.0.0}" --port "${PORT:-8000}"
