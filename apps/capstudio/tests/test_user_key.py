"""A visitor's own Groq key (the AI key button): sent as X-Groq-Key, used for that work only."""
import httpx
import pytest
from fastapi.testclient import TestClient

from server import keys, main, script, transcribe


@pytest.fixture
def no_server_key(monkeypatch):
    monkeypatch.delenv("GROQ_API_KEY", raising=False)
    monkeypatch.setattr(transcribe, "ENGINE", "local")
    monkeypatch.setattr(transcribe, "_ENGINE_CHOSEN", False)


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setenv("AUTH_DISABLED", "1")
    with TestClient(main.app) as c:
        yield c


def test_a_visitors_key_switches_a_keyless_server_to_groq(no_server_key):
    assert transcribe.pick_engine() == "local" and not script.available()
    with keys.scope("gsk_visitor"):
        assert transcribe.pick_engine() == "groq" and script.available()
        assert keys.get() == "gsk_visitor"
    assert keys.get() is None   # nothing leaks past the scope


def test_the_visitors_key_wins_over_the_servers(monkeypatch):
    monkeypatch.setenv("GROQ_API_KEY", "gsk_server")
    assert keys.get() == "gsk_server"
    with keys.scope("gsk_visitor"):
        assert keys.get() == "gsk_visitor"


def test_a_pinned_engine_is_respected(no_server_key, monkeypatch):
    monkeypatch.setattr(transcribe, "_ENGINE_CHOSEN", True)   # the operator set TRANSCRIBE_ENGINE=local
    with keys.scope("gsk_visitor"):
        assert transcribe.pick_engine() == "local"


def test_config_reflects_the_visitors_key(no_server_key, client):
    plain = client.get("/api/config").json()
    assert (plain["engine"], plain["scriptConvert"], plain["serverKey"]) == ("local", False, False)
    mine = client.get("/api/config", headers={"X-Groq-Key": "gsk_visitor"}).json()
    assert (mine["engine"], mine["scriptConvert"], mine["model"]) == ("groq", True, "whisper-large-v3")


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
