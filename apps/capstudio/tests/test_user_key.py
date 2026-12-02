"""A visitor's own Groq key (the AI key button): sent as X-Groq-Key, used for that work only."""
import httpx
import pytest
from fastapi.testclient import TestClient

from server import keys, main, script, transcribe


@pytest.fixture
def no_server_key(monkeypatch):
    monkeypatch.delenv("GROQ_API_KEY", raising=False)


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setenv("AUTH_DISABLED", "1")
    with TestClient(main.app) as c:
        yield c


def test_a_visitors_key_enables_captions_on_a_keyless_server(no_server_key):
    assert not transcribe.has_key() and not script.available()
    with keys.scope("gsk_visitor"):
        assert transcribe.has_key() and script.available()
        assert keys.get() == "gsk_visitor"
    assert keys.get() is None   # nothing leaks past the scope


def test_the_visitors_key_wins_over_the_servers(monkeypatch):
    monkeypatch.setenv("GROQ_API_KEY", "gsk_server")
    assert keys.get() == "gsk_server"
    with keys.scope("gsk_visitor"):
        assert keys.get() == "gsk_visitor"


def test_config_reflects_the_visitors_key(no_server_key, client):
    plain = client.get("/api/config").json()
    assert (plain["engine"], plain["captionsReady"], plain["scriptConvert"], plain["serverKey"]) == ("groq", False, False, False)
    mine = client.get("/api/config", headers={"X-Groq-Key": "gsk_visitor"}).json()
    assert (mine["engine"], mine["captionsReady"], mine["scriptConvert"], mine["model"]) == ("groq", True, True, "whisper-large-v3")


def test_starting_captions_without_a_key_says_how_to_add_one(no_server_key, client, tmp_path):
    job = main.Job(id="j1", dir=tmp_path, name="x.mp4", source=tmp_path / "x.mp4")   # only the key check is exercised
    job.info = {"acodec": "aac", "duration": 5}
    main.jobs["j1"] = job
    try:
        r = client.post("/api/jobs/j1/transcribe", json={"language": "auto"})
        assert r.status_code == 400 and "Groq key button" in r.json()["detail"], r.text
        ok = client.post("/api/jobs/j1/transcribe", json={"language": "auto"}, headers={"X-Groq-Key": "gsk_visitor"})
        assert ok.status_code == 200, ok.text   # queued (the worker then fails on the missing file; not what's tested)
    finally:
        main.jobs.pop("j1", None)


def test_convert_sends_the_visitors_key_to_groq(no_server_key, client, monkeypatch):
    seen = []

    def post(url, headers=None, **kw):
        seen.append(headers["Authorization"])
        return httpx.Response(200, json={"choices": [{"message": {"content": '{"items": [{"id": "1", "text": "Hello"}]}'}}]})
    monkeypatch.setattr(script.httpx, "post", post)
    body = {"mode": "english", "items": [{"id": "1", "words": ["नमस्ते"]}]}
    assert client.post("/api/convert", json=body).status_code == 503   # no key anywhere
    r = client.post("/api/convert", json=body, headers={"X-Groq-Key": "gsk_visitor"})
    assert r.status_code == 200, r.text
    assert seen and set(seen) == {"Bearer gsk_visitor"}


def test_key_check(client, monkeypatch):
    def get(url, headers=None, **kw):
        return httpx.Response(200 if headers["Authorization"] == "Bearer gsk_good" else 401, json={})
    monkeypatch.setattr(main.httpx, "get", get)
    assert client.post("/api/key/check").status_code == 400
    assert client.post("/api/key/check", headers={"X-Groq-Key": "gsk_bad"}).status_code == 400
    assert client.post("/api/key/check", headers={"X-Groq-Key": "gsk_good"}).json() == {"ok": True}
