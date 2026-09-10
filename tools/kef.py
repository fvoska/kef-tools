"""Tiny client for the KEF speaker HTTP API.

Intentionally small. Wraps `GET /api/getData` and `POST /api/setData` and
nothing else. Reads `KEF_IP` from the environment (loads `.env` if
present). Designed to be replaced by a real library once we've verified
the protocol against firmware 1.6.
"""

from __future__ import annotations

import json
import os
import sys
from typing import Any
from urllib.parse import urlencode

import requests

try:
    from dotenv import load_dotenv

    load_dotenv()
except ImportError:
    pass


def _base() -> str:
    ip = os.environ.get("KEF_IP")
    if not ip:
        sys.exit(
            "KEF_IP not set. Copy .env.example to .env and fill in your "
            "speaker's IP, or `export KEF_IP=192.168.x.x`."
        )
    return f"http://{ip}"


def get_data(path: str, role: str = "value", timeout: float = 5.0) -> Any:
    """GET /api/getData?path=<path>&roles=<role>.

    Returns the parsed JSON response. Raises `requests.HTTPError` on
    non-2xx and `ValueError` if the body isn't JSON.
    """
    url = f"{_base()}/api/getData"
    r = requests.get(url, params={"path": path, "roles": role}, timeout=timeout)
    r.raise_for_status()
    return r.json()


def set_data(path: str, value: dict, role: str = "value", timeout: float = 5.0) -> Any:
    """POST /api/setData?path=<path>&roles=<role> with value envelope.

    The `value` arg must already be in the typed envelope shape — use
    `wrap()` to build it. Returns parsed JSON (or `None` if empty body).
    """
    url = f"{_base()}/api/setData"
    params = {"path": path, "roles": role, "value": json.dumps(value)}
    r = requests.post(f"{url}?{urlencode(params)}", timeout=timeout)
    r.raise_for_status()
    if not r.content:
        return None
    try:
        return r.json()
    except ValueError:
        return r.text


def wrap(value: Any) -> dict:
    """Build a KEF value envelope from a Python value.

    Maps Python int -> i32_, str -> string_, bool -> bool_. Anything
    else: raise — we want explicit envelopes for unusual types so we can
    learn what the speaker accepts.
    """
    if isinstance(value, bool):
        return {"type": "bool_", "bool_": [value]}
    if isinstance(value, int):
        return {"type": "i32_", "i32_": [value]}
    if isinstance(value, str):
        return {"type": "string_", "string_": [value]}
    raise TypeError(
        f"Don't know how to wrap {type(value).__name__}. Build the envelope "
        "manually and pass it to set_data() directly so we can document the "
        "new type tag."
    )
