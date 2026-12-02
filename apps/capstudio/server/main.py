"""Caption Panel API.

Everything a job produces lives in DATA_DIR/<job-id>/ and is removed by the
retention sweeper:
  * DOWNLOAD_GRACE_MIN (20) after the first download of a finished video, or after a video
    made in the browser is saved,
  * JOB_TTL_MIN after the job was last touched, whatever its state,
  * immediately when the editor clicks "Delete now" or closes the tab,
  * on server start (nothing survives a restart).
Uploaded media and transcripts are never written anywhere else and never logged.
"""
from __future__ import annotations

import base64
import hashlib
import json
import logging
import os
import pathlib
import re
import shutil
import tempfile
import threading
import time
import urllib.parse
import urllib.request
import uuid
import zlib
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field

from contextlib import asynccontextmanager

import httpx
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from starlette.middleware.sessions import SessionMiddleware

from . import auth, enhance, keys, media, script, timeline, transcribe
from .fonts import FONTS_DIR, catalogue

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
log = logging.getLogger("captions")

ROOT = pathlib.Path(__file__).resolve().parent.parent
DATA_DIR = pathlib.Path(os.environ.get("DATA_DIR") or pathlib.Path(tempfile.gettempdir()) / "caption-panel")
MAX_UPLOAD_MB = int(os.environ.get("MAX_UPLOAD_MB", "4096"))
JOB_TTL_MIN = float(os.environ.get("JOB_TTL_MIN", "120"))
DOWNLOAD_GRACE_MIN = float(os.environ.get("DOWNLOAD_GRACE_MIN", "20"))
SWEEP_SECONDS = 30

# Captions are made by a hosted service, so several videos can be done at once.
transcribe_pool = ThreadPoolExecutor(int(os.environ.get("TRANSCRIBE_CONCURRENCY", "3")))
render_pool = ThreadPoolExecutor(int(os.environ.get("RENDER_CONCURRENCY", "2")))


@dataclass
class Task:
    status: str = "idle"  # idle | queued | running | done | error
    progress: float = 0.0
    error: str | None = None
    started: float | None = None
    finished: float | None = None
    queued_at: float = field(default_factory=time.time)

    def public(self, ahead: int = 0) -> dict:
        return {"status": self.status, "progress": round(self.progress, 3), "error": self.error,
                "elapsed": round((self.finished or time.time()) - self.started, 1)
                if self.started else None, "ahead": ahead}


@dataclass
class Job:
    id: str
    dir: pathlib.Path
    name: str
    source: pathlib.Path
    owner: str = ""
    info: dict = field(default_factory=dict)
    touched: float = field(default_factory=time.time)
    downloaded: float | None = None
    transcript: dict | None = None
    transcription: Task = field(default_factory=Task)
    render: Task = field(default_factory=Task)
    output: pathlib.Path | None = None
    output_name: str | None = None
    lock: threading.Lock = field(default_factory=threading.Lock)
    proc: object = None          # running ffmpeg export, so it can be cancelled
    cancel_requested: bool = False

    def public(self) -> dict:
        return {
            "id": self.id, "name": self.name, "info": self.info,
            "transcription": self.transcription.public(queue_ahead(self, "transcription")),
            "transcript": self.transcript if self.transcription.status == "done" else None,
            "render": {**self.render.public(queue_ahead(self, "render")), "file": self.output_name,
                       "size": self.output.stat().st_size if self.render.status == "done" and self.output
                       and self.output.exists() else None},
            "expiresAt": self.expires_at(),
        }

    def expires_at(self) -> float:
        t = self.touched + JOB_TTL_MIN * 60
        if self.downloaded:
            t = min(t, self.downloaded + DOWNLOAD_GRACE_MIN * 60)
        return t


jobs: dict[str, Job] = {}
jobs_lock = threading.Lock()
# Job ids whose upload is still streaming in; their folders are not orphans.
uploading: set[str] = set()

JOB_DIR_NAME = re.compile(r"^[0-9a-f]{32}$")
MARKER = ".caption-panel"


def queue_ahead(job: Job, kind: str) -> int:
    """How many queued videos will start before this one."""
    mine = getattr(job, kind)
    if mine.status != "queued":
        return 0
    return sum(1 for other in list(jobs.values())
               if other is not job and getattr(other, kind).status == "queued"
               and getattr(other, kind).queued_at < mine.queued_at)


def get_job(job_id: str, request: Request) -> Job:
    job = jobs.get(job_id)
    user = auth.current_user(request)
    if job and user and job.owner and job.owner != user["email"]:
        job = None  # someone else's job looks exactly like a missing one
    if not job:
        raise HTTPException(404, "This job has expired or was deleted. Please upload the video again.")
    job.touched = time.time()
    return job


def delete_job(job_id: str, reason: str) -> None:
    with jobs_lock:
        job = jobs.pop(job_id, None)
    if job:
        shutil.rmtree(job.dir, ignore_errors=True)
        log.info("deleted job %s (%s)", job_id, reason)


def sweep_once(now: float) -> None:
    # timelines still being sent from the Adobe panel, abandoned part-way
    for tl in list(timelines.values()):
        if tl.task.status != "running" and now - tl.touched > TIMELINE_IDLE_MIN * 60:
            drop_timeline(tl.id, "abandoned")
    for job in list(jobs.values()):
        busy = job.render.status == "running" or job.transcription.status == "running"
        if now > job.expires_at() and not busy:
            delete_job(job.id, "retention")
    # A job folder with no job behind it (e.g. a failed request) is an orphan.
    # Only folders named like job ids are ever touched.
    for d in DATA_DIR.iterdir() if DATA_DIR.exists() else []:
        if (JOB_DIR_NAME.match(d.name) and d.name not in jobs and d.name not in uploading
                and now - d.stat().st_mtime > 60):
            shutil.rmtree(d, ignore_errors=True)


def sweeper() -> None:
    while True:
        time.sleep(SWEEP_SECONDS)
        try:
            sweep_once(time.time())
        except Exception:  # noqa: BLE001 - the sweeper must never die
            log.exception("retention sweep failed")


def prepare_data_dir() -> None:
    """Empty DATA_DIR of old jobs, refusing to touch a folder we don't own.

    A marker file identifies the folder as ours. An existing, non-empty folder
    without the marker (say DATA_DIR=/tmp by mistake) stops the server instead
    of being wiped.
    """
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    entries = [e for e in DATA_DIR.iterdir() if e.name != MARKER]
    if entries and not (DATA_DIR / MARKER).exists():
        raise RuntimeError(
            f"DATA_DIR {DATA_DIR} is not empty and was not created by Caption Panel. "
            "Point DATA_DIR at an empty, dedicated folder.")
    (DATA_DIR / MARKER).touch()
    for e in entries:
        if e.is_dir() and JOB_DIR_NAME.match(e.name):
            shutil.rmtree(e, ignore_errors=True)


def keep_awake(url: str, every: float = 9 * 60) -> None:
    """Render's free plan puts a site to sleep after 15 minutes without requests, and
    the next visitor waits about a minute. The site asks for its own public address
    every 9 minutes, which counts as a visit, so it never falls asleep. (One service
    running all month uses about 744 of the 750 free hours.)"""
    while True:
        time.sleep(every)
        try:
            urllib.request.urlopen(url.rstrip("/") + "/api/health", timeout=30).read()
        except Exception as e:  # noqa: BLE001 - a missed ping is retried next round
            log.warning("keep-awake ping failed: %s", e)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    prepare_data_dir()
    threading.Thread(target=sweeper, daemon=True).start()
    threading.Thread(target=catalogue, daemon=True).start()  # first page load needs it
    if os.environ.get("RENDER_EXTERNAL_URL") and os.environ.get("KEEP_AWAKE", "1") == "1":
        threading.Thread(target=keep_awake, args=(os.environ["RENDER_EXTERNAL_URL"],), daemon=True).start()
    yield


app = FastAPI(title="Caption Panel", docs_url=None, redoc_url=None, lifespan=lifespan)
app.middleware("http")(auth.guard)
# Added last so it runs first: the guard needs the session.
# Over HTTPS the cookie is also sent when the site is shown inside the Adobe panel (a
# page within another page), so signing in works there; plain HTTP keeps "lax".
_HTTPS = bool(os.environ.get("RENDER_EXTERNAL_URL") or os.environ.get("PUBLIC_URL", "").startswith("https"))
app.add_middleware(SessionMiddleware, secret_key=auth.SESSION_SECRET, session_cookie="caption_panel",
                   max_age=14 * 24 * 3600, same_site="none" if _HTTPS else "lax", https_only=_HTTPS)
app.include_router(auth.router)


@app.get("/login")
def login_page():
    return FileResponse(ROOT / "static" / "login.html")


# ------------------------------------------------------------------ config


def load_glossary() -> list[str]:
    """The team glossary (server/glossary.txt): one term per line, # for comments."""
    path = pathlib.Path(__file__).parent / "glossary.txt"
    try:
        lines = path.read_text(encoding="utf-8").splitlines()
    except OSError:
        return []
    return [ln.strip() for ln in lines if ln.strip() and not ln.strip().startswith("#")][:200]


GLOSSARY = load_glossary()


@app.get("/api/config")
def config(request: Request):
    # engine and scriptConvert reflect the visitor's own Groq key too, when the browser sends one
    with keys.scope(keys.from_request(request)):
        return _config()


def _config():
    return {
        "engine": transcribe.ENGINE,
        "model": transcribe.HOSTED[transcribe.ENGINE][1],
        "serverKey": keys.server_has(),
        "captionsReady": transcribe.has_key(),   # false until a key is added (server's or the visitor's)
        "languages": [{"id": i, "label": label, "group": g} for i, _, label, g in transcribe.LANGUAGES]
        + [{"id": u, "label": label, "group": "Indian", "unsupported": True} for u, label in transcribe.UNSUPPORTED],
        "maxUploadMB": MAX_UPLOAD_MB,
        "lowPower": media.LOW_POWER,
        "maxBurnPixels": media.MAX_BURN_PIXELS,
        "retention": {"jobTtlMin": JOB_TTL_MIN, "downloadGraceMin": DOWNLOAD_GRACE_MIN},
        "glossary": GLOSSARY,
        "scriptConvert": script.available(),
    }


@app.get("/api/health")
def health():
    # RENDER_GIT_COMMIT is set by Render: shows which version of the code is live
    version = os.environ.get("RENDER_GIT_COMMIT", "")[:7] or None
    # readable from other sites, so the github.io page can tell when the server is awake
    return JSONResponse({"status": "ok", "version": version, "jobs": len(jobs), **transcribe.model_status()},
                        headers={"Access-Control-Allow-Origin": "*"})


@app.get("/api/fonts")
def fonts():
    return catalogue()


# -------------------------------------------------------------------- jobs

SAFE_NAME = re.compile(r"[^\w.\- ]+", re.UNICODE)
UNSAFE_IN_NAME = re.compile(r'[\x00-\x1f\x7f/\\:*?"<>|]')


def clean_name(filename: str) -> str:
    """The uploaded file's own name, minus anything that can't be in a file name."""
    base = re.split(r"[/\\]", filename)[-1]
    name = UNSAFE_IN_NAME.sub("", base).strip(" .")[:200]
    return name if pathlib.Path(name).stem else "video.mp4"


def export_name(original: str, ext: str) -> str:
    """Exports keep the original name; the extension changes only with the format."""
    path = pathlib.Path(original)
    return original if path.suffix.lower() == ext.lower() else f"{path.stem}{ext}"


@app.post("/api/jobs")
async def create_job(request: Request):
    # The name travels in a header, not the URL, so access logs never record it.
    filename = urllib.parse.unquote(request.headers.get("x-filename", "")) or "video.mp4"
    name = clean_name(filename)
    ext = SAFE_NAME.sub("_", pathlib.Path(name).suffix.lower())[:10] or ".mp4"
    job_id = uuid.uuid4().hex
    jdir = DATA_DIR / job_id
    uploading.add(job_id)
    jdir.mkdir(parents=True)
    src = jdir / f"source{ext}"
    limit = MAX_UPLOAD_MB * 1024 * 1024
    size = 0
    try:
        with open(src, "wb") as f:
            async for chunk in request.stream():
                size += len(chunk)
                if size > limit:
                    raise HTTPException(413, f"File is larger than {MAX_UPLOAD_MB} MB.")
                f.write(chunk)
        info = media.probe(str(src))
    except media.MediaError as e:
        shutil.rmtree(jdir, ignore_errors=True)
        raise HTTPException(400, str(e))
    except BaseException:
        shutil.rmtree(jdir, ignore_errors=True)
        raise
    finally:
        uploading.discard(job_id)
    user = auth.current_user(request)
    job = Job(id=job_id, dir=jdir, name=name, source=src, info=info, owner=user["email"] if user else "")
    with jobs_lock:
        jobs[job_id] = job
    log.info("job %s created (%.1f MB, %sx%s)", job_id, size / 1e6, info["width"], info["height"])
    return job.public()


# ------------------------------------------------- whole timelines (Adobe panel)
# A Premiere Pro sequence or After Effects composition with many clips, voice-overs
# and layers: the panel sends which part of which file sits where, then each file
# once; the server rebuilds the timeline as one video (server/timeline.py), which
# then is a job like any upload, captioned over its full length.

TIMELINE_IDLE_MIN = 30
TIMELINE_MAX_SECONDS = 4 * 3600


class TimelineFile(BaseModel):
    name: str = Field(..., max_length=300)
    size: int = Field(..., ge=0)


class TimelineSegment(BaseModel):
    file: int = Field(..., ge=0, lt=64)
    kind: str = Field(..., pattern="^(video|audio)$")
    start: float = Field(..., ge=0, le=TIMELINE_MAX_SECONDS)
    end: float = Field(..., ge=0, le=TIMELINE_MAX_SECONDS)
    inPoint: float = Field(0, ge=0)
    speed: float = Field(1, gt=0, le=100)
    track: int = Field(0, ge=0, le=999)


class TimelineReq(BaseModel):
    name: str = Field("Timeline", max_length=200)
    width: int = Field(..., ge=16, le=8192)
    height: int = Field(..., ge=16, le=8192)
    fps: float = Field(..., gt=0, le=240)
    duration: float = Field(..., gt=0, le=TIMELINE_MAX_SECONDS)
    files: list[TimelineFile] = Field(..., min_length=1, max_length=64)
    segments: list[TimelineSegment] = Field(..., min_length=1, max_length=400)


@dataclass
class Timeline:
    id: str
    dir: pathlib.Path
    spec: dict
    owner: str = ""
    files: dict = field(default_factory=dict)   # file index -> path, once received
    task: Task = field(default_factory=Task)
    touched: float = field(default_factory=time.time)
    job: str | None = None
    used: dict | None = None

    def public(self) -> dict:
        job = jobs.get(self.job) if self.job else None
        return {"id": self.id, "received": sorted(self.files), "build": self.task.public(), "used": self.used,
                "job": job.public() if job else None}


timelines: dict[str, Timeline] = {}


def drop_timeline(tl_id: str, reason: str) -> None:
    tl = timelines.pop(tl_id, None)
    uploading.discard(tl_id)
    if tl and not tl.job:
        shutil.rmtree(tl.dir, ignore_errors=True)
    if tl:
        log.info("timeline %s closed (%s)", tl_id, reason)


def get_timeline(tl_id: str, request: Request) -> Timeline:
    tl = timelines.get(tl_id)
    user = auth.current_user(request)
    if tl and user and tl.owner and tl.owner != user["email"]:
        tl = None
    if not tl:
        raise HTTPException(404, "This timeline has expired. Please caption it again.")
    tl.touched = time.time()
    return tl


@app.post("/api/timelines")
def create_timeline(req: TimelineReq, request: Request):
    total = sum(f.size for f in req.files)
    if total > MAX_UPLOAD_MB * 1024 * 1024:
        raise HTTPException(413, f"The timeline's media files add up to more than {MAX_UPLOAD_MB} MB.")
    if any(s.file >= len(req.files) or s.end <= s.start for s in req.segments):
        raise HTTPException(400, "The timeline's clips don't add up.")
    if not any(s.kind == "audio" for s in req.segments):
        raise HTTPException(400, "There's no sound on the timeline to caption. Unmute the voice-over or video tracks and try again.")
    tl_id = uuid.uuid4().hex
    jdir = DATA_DIR / tl_id
    jdir.mkdir(parents=True)
    uploading.add(tl_id)  # the folder isn't an orphan while files arrive
    user = auth.current_user(request)
    timelines[tl_id] = Timeline(id=tl_id, dir=jdir, spec=req.model_dump(), owner=user["email"] if user else "")
    log.info("timeline %s started (%d files, %d clips, %.1f s)", tl_id, len(req.files), len(req.segments), req.duration)
    return timelines[tl_id].public()


@app.post("/api/timelines/{tl_id}/files/{index}")
async def timeline_file(tl_id: str, index: int, request: Request):
    tl = get_timeline(tl_id, request)
    declared = tl.spec["files"]
    if not 0 <= index < len(declared):
        raise HTTPException(404, "No such file in this timeline.")
    ext = SAFE_NAME.sub("_", pathlib.Path(clean_name(declared[index]["name"])).suffix.lower())[:10] or ".bin"
    dest = tl.dir / f"part{index}{ext}"
    limit = declared[index]["size"] + 1024 * 1024
    size = 0
    try:
        with open(dest, "wb") as f:
            async for chunk in request.stream():
                size += len(chunk)
                if size > limit:
                    raise HTTPException(413, "That file is larger than the panel said.")
                f.write(chunk)
                tl.touched = time.time()
    except BaseException:
        dest.unlink(missing_ok=True)
        raise
    tl.files[index] = str(dest)
    return tl.public()


@app.post("/api/timelines/{tl_id}/build")
def build_timeline(tl_id: str, request: Request):
    tl = get_timeline(tl_id, request)
    missing = [i for i in range(len(tl.spec["files"])) if i not in tl.files]
    if missing:
        raise HTTPException(400, f"{len(missing)} of the timeline's files haven't arrived yet.")
    if tl.task.status in ("queued", "running", "done"):
        return tl.public()
    tl.task = Task(status="queued")
    user = auth.current_user(request)
    render_pool.submit(_run_timeline, tl, user["email"] if user else "")
    return tl.public()


def _run_timeline(tl: Timeline, owner: str) -> None:
    task = tl.task
    task.status, task.started = "running", time.time()
    dest = tl.dir / "source.mp4"
    try:
        def progress(p: float) -> None:
            task.progress = p
            tl.touched = time.time()

        tl.used = timeline.compose(tl.spec, tl.files, str(dest), progress, str(tl.dir))
        info = media.probe(str(dest))
        for p in tl.files.values():
            pathlib.Path(p).unlink(missing_ok=True)
        (tl.dir / "timeline.filter").unlink(missing_ok=True)
        name = clean_name(f"{tl.spec['name']}.mp4")
        job = Job(id=tl.id, dir=tl.dir, name=name, source=dest, info=info, owner=owner)
        with jobs_lock:
            jobs[job.id] = job
        tl.job = job.id
        uploading.discard(tl.id)
        task.progress, task.status = 1.0, "done"
        log.info("timeline %s built (%s)", tl.id, tl.used)
    except Exception as e:  # noqa: BLE001 - shown in the panel
        log.exception("timeline %s failed", tl.id)
        task.status, task.error = "error", str(e)
    finally:
        task.finished = time.time()


@app.get("/api/timelines/{tl_id}")
def timeline_status(tl_id: str, request: Request):
    tl = get_timeline(tl_id, request)
    out = tl.public()
    if tl.task.status == "done":
        timelines.pop(tl.id, None)  # the job lives on; the timeline was read for the last time
    elif tl.task.status == "error":
        drop_timeline(tl.id, "failed")
    return out


@app.get("/api/jobs/{job_id}")
def job_status(job_id: str, request: Request):
    return get_job(job_id, request).public()


@app.delete("/api/jobs/{job_id}")
@app.post("/api/jobs/{job_id}/delete")  # sendBeacon from a closing tab can only POST
def remove_job(job_id: str, request: Request):
    get_job(job_id, request)
    delete_job(job_id, "requested by editor")
    return {"deleted": True}


@app.get("/api/jobs/{job_id}/source")
def job_source(job_id: str, request: Request):
    job = get_job(job_id, request)
    return FileResponse(job.source)


@app.get("/api/jobs/{job_id}/proxy")
def job_proxy(job_id: str, request: Request):
    job = get_job(job_id, request)
    proxy = job.dir / "preview.mp4"
    with job.lock:
        if not proxy.exists():
            media.make_proxy(str(job.source), str(proxy))
    return FileResponse(proxy, media_type="video/mp4")


# ----------------------------------------------------------- transcription


class TranscribeReq(BaseModel):
    language: str = "auto"
    vocabulary: str = Field("", max_length=4000)


@app.post("/api/jobs/{job_id}/transcribe")
def start_transcription(job_id: str, req: TranscribeReq, request: Request):
    job = get_job(job_id, request)
    if req.language not in transcribe.LANG_INDEX:
        raise HTTPException(400, "Unsupported language")
    if job.transcription.status in ("queued", "running"):
        raise HTTPException(409, "Captions are already being generated.")
    if not job.info.get("acodec"):
        raise HTTPException(400, "This video has no audio track to caption.")
    user_key = keys.from_request(request)
    with keys.scope(user_key):
        if not transcribe.has_key():   # say so now, rather than queue a job that can only fail
            raise HTTPException(400, "Captions need a Groq API key — add yours with the Groq key button at the top.")
    job.transcription = Task(status="queued")
    # the visitor's key is read here and carried to the worker thread (a context var doesn't cross it)
    transcribe_pool.submit(_run_transcription, job, req, user_key)
    return job.public()


def _run_transcription(job: Job, req: TranscribeReq, user_key: str | None = None) -> None:
    with keys.scope(user_key):
        _transcribe_job(job, req)


def _transcribe_job(job: Job, req: TranscribeReq) -> None:
    task = job.transcription
    task.status, task.started = "running", time.time()
    audio = job.dir / "audio.mp3"   # small enough to send to the hosted service
    try:
        media.extract_audio(str(job.source), str(audio), mp3=True)
        task.progress = 0.03

        def progress(p: float) -> None:
            task.progress = 0.03 + 0.97 * p
            job.touched = time.time()

        job.transcript = transcribe.transcribe(str(audio), job.info["duration"], req.language,
                                               req.vocabulary, progress, glossary=GLOSSARY)
        task.progress, task.status = 1.0, "done"
    except Exception as e:  # noqa: BLE001 - surfaced to the editor
        log.exception("transcription failed for job %s", job.id)
        task.status, task.error = "error", str(e)
    finally:
        task.finished = time.time()
        audio.unlink(missing_ok=True)


# ---------------------------------------------------------------- script


class ConvertItem(BaseModel):
    id: str = Field(..., max_length=64)
    words: list[str] = Field(..., max_length=200)


class ConvertReq(BaseModel):
    mode: str = Field(..., pattern="^(roman|devanagari|english)$")
    items: list[ConvertItem] = Field(..., max_length=3000)


@app.post("/api/convert")
def convert_script(req: ConvertReq, request: Request):
    """Rewrite caption words in another script, or translate them to English."""
    try:
        with keys.scope(keys.from_request(request)):
            return {"items": script.convert(req.mode, [i.model_dump() for i in req.items], GLOSSARY)}
    except script.ScriptError as e:
        raise HTTPException(503, str(e))


class EnhanceReq(BaseModel):
    items: list[ConvertItem] = Field(..., max_length=3000)
    emoji: bool = True
    keywords: bool = True


@app.post("/api/enhance")
def enhance_captions(req: EnhanceReq, request: Request):
    """Pick each caption's keyword and, now and then, an emoji (by AI when a Groq key is set)."""
    with keys.scope(keys.from_request(request)):
        items, source = enhance.enhance([i.model_dump() for i in req.items], emoji=req.emoji, keywords=req.keywords)
    return {"items": items, "source": source}


@app.post("/api/key/check")
def check_key(request: Request):
    """Is the Groq key in the X-Groq-Key header good? Asked once when a visitor saves their own key.
    The key is only used for this one call and never stored or logged here."""
    key = keys.from_request(request)
    if not key:
        raise HTTPException(400, "Paste a key first.")
    try:
        r = httpx.get(f"{transcribe.HOSTED['groq'][0]}/models", headers={"Authorization": f"Bearer {key}"}, timeout=15)
    except httpx.HTTPError:
        raise HTTPException(502, "Couldn't reach Groq to check the key. Try again in a moment.") from None
    if r.status_code in (401, 403):
        raise HTTPException(400, "Groq didn't accept that key. Check it was copied in full.")
    if r.status_code != 200:
        raise HTTPException(502, f"Groq answered {r.status_code} while checking the key. Try again in a moment.")
    return {"ok": True}


# ---------------------------------------------------------------- render


class Watermark(BaseModel):
    tone: str = Field("light", pattern="^(light|dark)$")
    format: str = Field("auto", pattern="^(auto|1x1|9x16)$")
    size: float = Field(100, ge=20, le=100)
    opacity: float = Field(100, ge=0, le=100)


def watermark_overlay(wm: Watermark, w: int, h: int) -> dict:
    """Where the watermark goes in a w x h frame (same rules as static/js/engine/watermark.js)."""
    fmt = wm.format if wm.format != "auto" else ("9x16" if w / h < 0.8 else "1x1")
    ar = 9 / 16 if fmt == "9x16" else 1
    ow = min(w, h * ar)
    oh = ow / ar
    k = wm.size / 100
    ow, oh = ow * k, oh * k
    return {"path": str(STATIC / "watermarks" / f"fastrr-{wm.tone}-{fmt}.png"),
            "x": round((w - ow) / 2), "y": round((h - oh) / 2), "w": max(2, round(ow)), "h": max(2, round(oh)),
            "alpha": wm.opacity / 100}


class Reframe(BaseModel):
    """Another format of the video (see static/js/engine/reframe.js)."""
    width: int = Field(..., ge=64, le=4096)
    height: int = Field(..., ge=64, le=4096)
    mode: str = Field("fill", pattern="^(fill|fit)$")
    fx: float = Field(0.5, ge=0, le=1)
    fy: float = Field(0.5, ge=0, le=1)
    suffix: str = Field("", max_length=16, pattern=r"^[0-9x]*$")


class RenderReq(BaseModel):
    mode: str = Field("burn", pattern="^(burn|soft)$")
    ass: str = Field("", max_length=20_000_000)
    ass_gz: str = Field("", max_length=60_000_000)  # base64 gzip of the ASS script
    srt: str = Field("", max_length=20_000_000)
    quality: str = Field("high", pattern="^(max|high|fast)$")
    language: str = "und"
    watermark: Watermark | None = None
    reframe: Reframe | None = None


ISO3 = {"en": "eng", "hi": "hin", "bn": "ben", "ta": "tam", "te": "tel", "mr": "mar", "gu": "guj",
        "kn": "kan", "ml": "mal", "pa": "pan", "ur": "urd", "as": "asm", "ne": "nep", "ar": "ara",
        "zh": "zho", "fr": "fra", "de": "deu", "es": "spa", "pt": "por", "ja": "jpn", "ko": "kor",
        "ru": "rus", "it": "ita", "nl": "nld", "tr": "tur", "id": "ind", "ms": "msa", "th": "tha",
        "vi": "vie", "sa": "san", "sd": "snd"}


@app.post("/api/jobs/{job_id}/render")
def start_render(job_id: str, req: RenderReq, request: Request):
    job = get_job(job_id, request)
    if job.render.status in ("queued", "running"):
        raise HTTPException(409, "A render is already in progress.")
    if req.ass_gz:
        req.ass = _gunzip(req.ass_gz)
    if req.mode == "burn" and not req.ass.startswith("[Script Info]"):
        raise HTTPException(400, "Invalid caption data.")
    if req.mode == "burn" and media.too_large_to_burn(job.info):
        raise HTTPException(400, "This server can draw captions into videos up to 1080p. "
                                 "For larger videos, export with a subtitle track or download caption files.")
    if req.mode == "soft" and not req.srt.strip():
        raise HTTPException(400, "There are no captions to embed.")
    job.render = Task(status="queued")
    job.downloaded = None
    job.cancel_requested = False
    render_pool.submit(_run_render, job, req)
    return job.public()


def _gunzip(data: str, limit: int = 400_000_000) -> str:
    try:
        d = zlib.decompressobj(wbits=31)
        raw = d.decompress(base64.b64decode(data), limit)
        if d.unconsumed_tail:
            raise HTTPException(413, "The caption data is too large.")
        return raw.decode("utf-8")
    except (ValueError, zlib.error, UnicodeDecodeError):
        raise HTTPException(400, "Invalid caption data.")


@app.post("/api/jobs/{job_id}/render/cancel")
def cancel_render(job_id: str, request: Request):
    job = get_job(job_id, request)
    job.cancel_requested = True
    proc = job.proc
    if proc is not None and proc.poll() is None:
        proc.terminate()
    if job.render.status == "queued":
        job.render.status = "cancelled"
    return job.public()


def _run_render(job: Job, req: RenderReq) -> None:
    task = job.render
    if job.cancel_requested or task.status == "cancelled":
        task.status = "cancelled"
        return
    task.status, task.started = "running", time.time()
    src_ext = job.source.suffix
    try:
        if job.output:
            job.output.unlink(missing_ok=True)
        if req.mode == "burn":
            (job.dir / "captions.ass").write_text(req.ass, encoding="utf-8")
            venc, ext = media.output_plan(job.info, src_ext, req.quality)
            out = job.dir / f"output{ext}"

            def progress(p: float) -> None:
                task.progress = p
                job.touched = time.time()

            rf = req.reframe
            w, h = (rf.width, rf.height) if rf else (job.info["width"], job.info["height"])
            overlay = watermark_overlay(req.watermark, w, h) if req.watermark else None
            media.burn(str(job.source), "captions.ass", str(out), job.info, venc, str(job.dir),
                       progress, on_start=lambda p: _export_started(job, p), overlay=overlay,
                       reframe=rf.model_dump() if rf else None)
            job.output_name = (f"{pathlib.Path(job.name).stem} {rf.suffix}{ext}" if rf and rf.suffix
                               else export_name(job.name, ext))
        else:
            (job.dir / "captions.srt").write_text(req.srt, encoding="utf-8")
            ext = src_ext.lower() if src_ext.lower() in (".mov", ".mkv") else ".mp4"
            out = job.dir / f"output{ext}"
            media.mux_soft(str(job.source), str(job.dir / "captions.srt"), str(out), job.info,
                           ISO3.get(req.language.split("-")[0], "und"))
            job.output_name = export_name(job.name, ext)
        job.output = out
        task.progress, task.status = 1.0, "done"
    except media.Cancelled:
        task.status = "cancelled"
        _discard_output(job)
    except Exception as e:  # noqa: BLE001
        log.exception("render failed for job %s", job.id)
        task.status, task.error = "error", str(e)
        _discard_output(job)
    finally:
        job.proc = None
        task.finished = time.time()


def _export_started(job: Job, proc) -> None:
    job.proc = proc
    if job.cancel_requested:  # cancelled just before ffmpeg started
        proc.terminate()


def _discard_output(job: Job) -> None:
    """A failed or cancelled export leaves no partial file behind."""
    for f in job.dir.glob("output.*"):
        f.unlink(missing_ok=True)
    job.output = None


@app.get("/api/jobs/{job_id}/waveform")
def job_waveform(job_id: str, request: Request):
    job = get_job(job_id, request)
    cache = job.dir / "waveform.json"
    with job.lock:
        if not cache.exists():
            rate = 50
            cache.write_text(json.dumps({"rate": rate, "peaks": media.waveform(str(job.source), rate)}))
    return JSONResponse(json.loads(cache.read_text()))


@app.get("/api/jobs/{job_id}/download")
def download(job_id: str, request: Request):
    job = get_job(job_id, request)
    if job.render.status != "done" or not job.output or not job.output.exists():
        raise HTTPException(404, "Nothing to download yet.")
    if not job.downloaded:
        job.downloaded = time.time()
        log.info("job %s downloaded; deleting in %s min", job.id, DOWNLOAD_GRACE_MIN)
    return FileResponse(job.output, filename=job.output_name)


@app.post("/api/jobs/{job_id}/downloaded")
def downloaded_in_browser(job_id: str, request: Request):
    """The video was made and saved in the browser: the uploaded copy is only kept a
    little longer, in case the server has to export it again."""
    job = get_job(job_id, request)
    if not job.downloaded:
        job.downloaded = time.time()
        log.info("job %s exported in the browser; deleting in %s min", job.id, DOWNLOAD_GRACE_MIN)
    return {"ok": True}


@app.exception_handler(media.MediaError)
def media_error(_, exc: media.MediaError):
    return JSONResponse({"detail": str(exc)}, status_code=500)


# ------------------------------------------------------------------ static

STATIC = ROOT / "static"


_FINGERPRINTED = (".js", ".css", ".html", ".svg")


def _app_files() -> list[pathlib.Path]:
    return sorted(f for f in STATIC.rglob("*") if f.is_file() and f.suffix in _FINGERPRINTED)


def _app_version() -> str:
    """A fingerprint of the app's files. The page loads its scripts and styles from
    /v/<fingerprint>/, so each release has new addresses and a browser can never mix
    an old cached script with a new page."""
    h = hashlib.sha1()
    for f in _app_files():
        h.update(str(f.relative_to(STATIC)).encode())
        h.update(f.read_bytes())
    return h.hexdigest()[:12]


def _files_stamp() -> tuple:
    return tuple((str(f), st.st_mtime_ns, st.st_size) for f in _app_files() for st in (f.stat(),))


APP_VERSION = _app_version()
_version_stamp, _version_checked = _files_stamp(), time.monotonic()


def current_version() -> str:
    """APP_VERSION, re-taken when a file has changed since. Fingerprinting only once at start-up
    froze it while the files were edited under a running server: the page kept pointing at the old
    /v/ address, which the browser had cached for a year as immutable — so it ran the old scripts.
    A stat of each file (cheap, at most once a second — a page asks for dozens of modules) decides
    whether the contents need hashing again."""
    global APP_VERSION, _version_stamp, _version_checked
    if time.monotonic() - _version_checked >= 1:
        _version_checked = time.monotonic()
        stamp = _files_stamp()
        if stamp != _version_stamp:
            APP_VERSION, _version_stamp = _app_version(), stamp
    return APP_VERSION


def _versioned_page(name: str) -> HTMLResponse:
    html = (STATIC / name).read_text()
    html = re.sub(r'(href|src)="(css|js)/', rf'\1="/v/{current_version()}/\2/', html)
    return HTMLResponse(html, headers={"Cache-Control": "no-cache"})


@app.get("/")
@app.get("/index.html")
def index_page():
    return _versioned_page("index.html")


@app.get("/edit")
@app.get("/edit.html")
def editor_page():
    """The video editor (static/js/editor/)."""
    return _versioned_page("edit.html")


@app.get("/v/{version}/{path:path}")
def versioned_file(version: str, path: str):
    f = (STATIC / path).resolve()
    if not f.is_relative_to(STATIC) or not f.is_file():
        raise HTTPException(404, "Not found.")
    # this release's files never change at this address; an older page gets today's files
    cache = "public, max-age=31536000, immutable" if version == current_version() else "no-cache"
    return FileResponse(f, headers={"Cache-Control": cache})


# ------------------------------------------------------------------ Premiere Pro / After Effects panel

PANEL = ROOT / "panel"


def site_url(request: Request) -> str:
    return auth.public_url(request)


@app.get("/panel/capstudio-panel.zip")
@app.get("/premiere/capstudio-premiere.zip")  # the first address, still in use by earlier installs
def panel_zip(request: Request):
    """The panel's files (panel/, without the installers), pointed at this server."""
    import io
    import zipfile
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for f in sorted(PANEL.rglob("*")):
            rel = f.relative_to(PANEL).as_posix()
            if f.is_dir() or rel.startswith("install/"):
                continue
            data = f.read_bytes()
            if rel == "index.html":
                data = re.sub(rb'data-site="[^"]*"', b'data-site="' + site_url(request).encode() + b'"', data)
            # each file dated by its own modification time, so the same files give the same zip
            info = zipfile.ZipInfo(rel, date_time=time.localtime(max(f.stat().st_mtime, 315532800))[:6])
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            z.writestr(info, data)
    return Response(buf.getvalue(), media_type="application/zip",
                    headers={"Content-Disposition": 'attachment; filename="capstudio-panel.zip"',
                             "Cache-Control": "no-cache"})


@app.get("/panel/install.{kind}")
@app.get("/premiere/install.{kind}")
def panel_installer(kind: str, request: Request):
    if kind not in ("ps1", "sh"):
        raise HTTPException(404, "Not found.")
    text = (PANEL / "install" / f"install.{kind}").read_text().replace("__SITE__", site_url(request))
    return Response(text, media_type="text/plain; charset=utf-8", headers={"Cache-Control": "no-cache"})


@app.middleware("http")
async def revalidate_app_files(request: Request, call_next):
    """Pages, scripts and styles are checked for changes on every load, so an update
    shows up straight away instead of an old cached copy (fonts and clips stay cached)."""
    response = await call_next(request)
    path = request.url.path
    if path.endswith((".html", ".js", ".css", ".json", ".svg")) and not path.startswith(("/fonts/", "/v/")):
        response.headers.setdefault("Cache-Control", "no-cache")
    return response


app.mount("/fonts", StaticFiles(directory=FONTS_DIR), name="fonts")
app.mount("/", StaticFiles(directory=STATIC, html=True), name="static")
