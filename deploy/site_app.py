"""One server for the whole site, so a single deployment serves everything from one address:

    /                 the Canvasmith editor (apps/demo, which imports packages/core/src directly)
    /index.html       Caption studio  (CapStudio's captions page)
    /edit             Video editor    (CapStudio's editor page)
    /api/...          CapStudio's API

It is CapStudio's own FastAPI app (apps/capstudio/server, unchanged) with the editor's static files
added in front of it. Run from the folder holding CapStudio's server/ static/ fonts/ panel/:

    CANVASMITH_DIR=/path/to/repo uvicorn site_app:app
"""
from __future__ import annotations

import mimetypes
import os
import pathlib

from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from starlette.routing import Mount, Route

from server.main import app

# Slim images don't always know these; a module served as text/plain is refused by the browser.
mimetypes.add_type("text/javascript", ".mjs")
mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("application/wasm", ".wasm")

SITE = pathlib.Path(os.environ.get("CANVASMITH_DIR") or pathlib.Path(__file__).resolve().parent / "site")


async def editor(request):
    return FileResponse(SITE / "apps/demo/index.html", headers={"Cache-Control": "no-cache"})


# CapStudio's "/" (its captions page — still served at /index.html) gives way to the editor, and the
# editor's files go ahead of CapStudio's catch-all static mount at "/", which would otherwise answer
# (with a 404) for every path it doesn't have.
app.router.routes[:] = [r for r in app.router.routes if getattr(r, "path", None) != "/"]
app.router.routes[0:0] = [
    Route("/", editor, methods=["GET"]),
    Mount("/apps/demo", StaticFiles(directory=SITE / "apps/demo", html=True)),
    Mount("/packages/core", StaticFiles(directory=SITE / "packages/core")),
    Mount("/docs", StaticFiles(directory=SITE / "docs", html=True)),
]
