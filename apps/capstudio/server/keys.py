"""The Groq API key for the current piece of work.

A visitor can bring their own key: the browser keeps it (localStorage, never on this server) and sends
it with each API call in the X-Groq-Key header. Inside `scope(key)` that key is used; otherwise the
server's own GROQ_API_KEY, if it has one. Background work (transcription runs on a worker thread)
reads the header in the request handler and opens the scope itself in the worker.
"""
from __future__ import annotations

import contextvars
import os
from contextlib import contextmanager

HEADER = "x-groq-key"
_user_key: contextvars.ContextVar[str | None] = contextvars.ContextVar("groq_user_key", default=None)


def from_request(request) -> str | None:
    key = (request.headers.get(HEADER) or "").strip()
    return key[:256] if key else None   # real keys are ~56 characters; refuse to carry anything huge


@contextmanager
def scope(key: str | None):
    token = _user_key.set(key)
    try:
        yield
    finally:
        _user_key.reset(token)


def get(var: str = "GROQ_API_KEY") -> str | None:
    """The key to use for `var`: the visitor's own Groq key if one is in scope, else the server's."""
    return (_user_key.get() if var == "GROQ_API_KEY" else None) or os.environ.get(var)


def server_has(var: str = "GROQ_API_KEY") -> bool:
    return bool(os.environ.get(var))
