"""Shared isolated harness, HTTP/Range/multipart client, Playwright factory,
WCAG/grayscale calculators, wiki-link/graph analyzers, media fixture generators,
and privacy-safe redacted leak scanner for Ouroboros Database E2E tests.
"""

from __future__ import annotations

import atexit
import http.client
import json
import math
import os
import re
import select
import shutil
import struct
import subprocess
import tempfile
import time
import urllib.parse
import wave
from pathlib import Path
from typing import Any

from playwright.sync_api import Browser, BrowserContext, Page, Playwright, sync_playwright

E2E_DIR = Path(__file__).resolve().parent
REPO_ROOT = E2E_DIR.parent.parent
DATA_DIR = REPO_ROOT / "data"
MEDIA_DIR = DATA_DIR / "media"
IMPORTS_DIR = DATA_DIR / "imports"
CLIENT_DIST_DIR = REPO_ROOT / "client" / "dist"
HARNESS_SCRIPT = E2E_DIR / "harness_server.mjs"
FFMPEG_BIN = Path("/opt/ms-playwright/ffmpeg-1013/ffmpeg-linux")

OUROBOROS_CATEGORIES = [
    "Incidents",
    "Communications",
    "Studio Hub",
    "Prime//Omega Hub",
    "Entities",
    "Factions",
    "Locations",
    "Systems",
    "Particulars",
]

CLEARANCE_NAMES = {
    1: "Visitor",
    2: "Member",
    3: "Outer Ouroboros",
    4: "Inner Ouroboros",
    5: "Administrator",
}

CLEARANCE_ORDER_DESC = [
    "Administrator",
    "Inner Ouroboros",
    "Outer Ouroboros",
    "Member",
    "Visitor",
]

EXTENDED_REDACT_FIELDS = (
    "wikiFiles",
    "aliases",
    "status",
    "affiliations",
    "knownLocations",
    "timeline",
    "originOrganization",
    "relatedIds",
    "incidents",
    "metadata",
    "sections",
    "referencedBy",
)

META_TAGS_FORBIDDEN = frozenset(
    {"miraheze", "discord", "local", "rp", "submission", "ooc", "live-sync"}
)

EXACT_IN_UNIVERSE_AUTHOR_NODES = frozenset(
    {
        "Ouroboros Database",
        "OUROBOROS DATABASE",
        "FRACTURA TERMINAL",
        "RSI ARCHIVE",
        "TMDC PERSONNEL ARCHIVE",
        "ARBANELL REGISTRY",
        "SÜGAV REGISTRY",
        "SANCGAILUM S.M BRANCH",
        "ATMOS WORKSHOP",
        "DATABASE COALITION",
        "PINZHAO ARCHIVE",
        "DOMINION OF PINZHAO",
        "ARCHIVE_NODE",
        "ARCHIVE NODE",
        "SYSTEM",
        "UNKNOWN_OPERATIVE",
        "UNKNOWN NODE",
        "REDACTED",
        "[REDACTED]",
    }
)

_ORG_NODE_WORD_RE = re.compile(
    r"\b("
    r"DATABASE|ARCHIVE|TERMINAL|REGISTRY|WORKSHOP|BRANCH|COALITION|SYSTEM|"
    r"COMMAND|BUREAU|DIRECTORATE|OPS|NODE|SECTOR|MINISTRY|INSTITUTE|"
    r"FOUNDATION|COUNCIL|DIVISION|CORP|NETWORK|FEED|LOG|SIGNAL|RELAY|"
    r"UNIT|OFFICE|DEPARTMENT|STATION|RECORD|RECORDS|HUB|FACILITY|"
    r"LABORATORY|AGENCY|AUTHORITY|CONSORTIUM|DOMINION|SYNDICATE|"
    r"OPERATIVE|COLLECTIVE|FEDERATION|COUNCIL|MONITOR|RELAY|DESK|CORPS|"
    r"COMM|COMMS|DISPATCH|BOARD|INDEX|CENTER|CENTRE|BUREAU"
    r")\b",
    re.IGNORECASE,
)

_LIVE_SERVERS: list["IsolatedServer"] = []


def _cleanup_all_servers() -> None:
    for srv in list(_LIVE_SERVERS):
        try:
            srv.stop()
        except Exception:
            pass


atexit.register(_cleanup_all_servers)


def _sanitized_env() -> dict[str, str]:
    env = dict(os.environ)
    env.pop("DISCORD_BOT_TOKEN", None)
    env.pop("DISCORD_CHANNEL_IDS", None)
    return env


class HttpTransportError(RuntimeError):
    """Raised when an HTTP request fails at the transport level (e.g. server crash/reset)."""


class IsolatedServer:
    """Ephemeral single-origin Node server backed by an isolated temp dataDir."""

    def __init__(
        self,
        mode: str = "cold",
        extra_entries: list[dict[str, Any]] | None = None,
        extra_media_dir: str | Path | None = None,
        data_dir: str | Path | None = None,
        keep_temp: bool = False,
        startup_timeout: float = 15.0,
    ) -> None:
        self.mode = mode
        self.extra_entries = extra_entries
        self.extra_media_dir = Path(extra_media_dir) if extra_media_dir else None
        self.external_data_dir = Path(data_dir) if data_dir else None
        self.keep_temp = keep_temp
        self.startup_timeout = startup_timeout

        self.proc: subprocess.Popen[str] | None = None
        self.url: str = ""
        self.port: int = 0
        self.data_dir: Path | None = None
        self._extra_entries_file: Path | None = None
        self._stopped = False

    def start(self) -> "IsolatedServer":
        if self.proc is not None:
            return self
        args = ["node", str(HARNESS_SCRIPT)]
        if self.external_data_dir is not None:
            args.append(f"--data-dir={self.external_data_dir}")
        else:
            args.append(f"--mode={self.mode}")
            if self.extra_entries is not None:
                fd, raw_path = tempfile.mkstemp(prefix="ouroboros-e2e-extra-", suffix=".json")
                with os.fdopen(fd, "w", encoding="utf-8") as fh:
                    json.dump(self.extra_entries, fh, ensure_ascii=False, indent=2)
                self._extra_entries_file = Path(raw_path)
                args.append(f"--extra-entries={self._extra_entries_file}")
            if self.extra_media_dir is not None:
                args.append(f"--extra-media={self.extra_media_dir}")
            if self.keep_temp:
                args.append("--keep-temp")

        self.proc = subprocess.Popen(
            args,
            cwd=str(REPO_ROOT),
            env=_sanitized_env(),
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            bufsize=1,
        )
        _LIVE_SERVERS.append(self)

        deadline = time.monotonic() + self.startup_timeout
        ready_line = ""
        assert self.proc.stdout is not None
        while time.monotonic() < deadline:
            if self.proc.poll() is not None:
                stderr_out = self._drain_stderr()
                self.stop()
                raise RuntimeError(
                    f"harness_server exited prematurely (rc={self.proc.returncode}): {stderr_out}"
                )
            remaining = max(0.05, deadline - time.monotonic())
            readable, _, _ = select.select([self.proc.stdout], [], [], remaining)
            if readable:
                line = self.proc.stdout.readline()
                if line:
                    ready_line = line.strip()
                    break

        if not ready_line:
            stderr_out = self._drain_stderr()
            self.stop()
            raise RuntimeError(f"harness_server timed out waiting for ready JSON: {stderr_out}")

        try:
            info = json.loads(ready_line)
        except json.JSONDecodeError as exc:
            stderr_out = self._drain_stderr()
            self.stop()
            raise RuntimeError(
                f"harness_server emitted invalid ready JSON {ready_line!r}: {exc} | stderr={stderr_out}"
            ) from exc

        self.url = str(info["url"])
        self.port = int(info["port"])
        self.data_dir = Path(str(info["dataDir"]))
        return self

    def _drain_stderr(self) -> str:
        if not self.proc or not self.proc.stderr:
            return ""
        try:
            if self.proc.poll() is not None:
                return self.proc.stderr.read().strip()
            chunks: list[str] = []
            while True:
                r, _, _ = select.select([self.proc.stderr], [], [], 0.05)
                if not r:
                    break
                chunk = self.proc.stderr.readline()
                if not chunk:
                    break
                chunks.append(chunk)
            return "".join(chunks).strip()
        except Exception:
            return ""

    def alive(self) -> bool:
        return self.proc is not None and self.proc.poll() is None

    def stop(self) -> None:
        if self._stopped:
            return
        self._stopped = True
        if self in _LIVE_SERVERS:
            _LIVE_SERVERS.remove(self)

        if self.proc is not None:
            if self.proc.poll() is None:
                try:
                    self.proc.terminate()
                    self.proc.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    self.proc.kill()
                    self.proc.wait(timeout=3)
                except Exception:
                    pass
            for pipe in (self.proc.stdout, self.proc.stderr):
                if pipe is not None:
                    try:
                        pipe.close()
                    except Exception:
                        pass

        if self._extra_entries_file is not None and self._extra_entries_file.exists():
            try:
                self._extra_entries_file.unlink()
            except OSError:
                pass

        if (
            not self.keep_temp
            and self.external_data_dir is None
            and self.data_dir is not None
            and self.data_dir.exists()
        ):
            shutil.rmtree(self.data_dir, ignore_errors=True)

    def __enter__(self) -> "IsolatedServer":
        return self.start()

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        self.stop()


def http_raw(
    base_url: str,
    raw_path: str,
    method: str = "GET",
    headers: dict[str, str] | None = None,
    body: bytes | None = None,
    timeout: float = 15.0,
) -> tuple[int, dict[str, str], bytes]:
    """Send an HTTP request without normalizing '.', '..', or percent-encoding."""
    parsed = urllib.parse.urlparse(base_url)
    host = parsed.hostname or "127.0.0.1"
    port = parsed.port or (443 if parsed.scheme == "https" else 80)
    conn = http.client.HTTPConnection(host, port, timeout=timeout)
    try:
        conn.putrequest(method, raw_path, skip_accept_encoding=True)
        if headers:
            for k, v in headers.items():
                conn.putheader(k, v)
        if body is not None:
            has_len = any(k.lower() == "content-length" for k in (headers or {}))
            if not has_len:
                conn.putheader("Content-Length", str(len(body)))
        conn.endheaders(body)
        resp = conn.getresponse()
        data = resp.read()
        resp_headers = {k.lower(): v for k, v in resp.getheaders()}
        return resp.status, resp_headers, data
    except (OSError, http.client.HTTPException) as exc:
        raise HttpTransportError(f"{method} {raw_path} failed: {type(exc).__name__}: {exc}") from exc
    finally:
        conn.close()


def api_json(
    base_url: str,
    path: str,
    method: str = "GET",
    payload: Any = None,
    headers: dict[str, str] | None = None,
    timeout: float = 15.0,
) -> tuple[int, dict[str, str], Any]:
    req_headers = dict(headers or {})
    body: bytes | None = None
    if payload is not None:
        body = json.dumps(payload).encode("utf-8")
        req_headers.setdefault("Content-Type", "application/json")
    status, resp_headers, raw = http_raw(
        base_url, path, method=method, headers=req_headers, body=body, timeout=timeout
    )
    text = raw.decode("utf-8", errors="replace")
    try:
        parsed = json.loads(text)
    except json.JSONDecodeError:
        parsed = text
    return status, resp_headers, parsed


def build_multipart(
    field_name: str,
    filename: str,
    content_bytes: bytes,
    content_type: str = "application/octet-stream",
) -> tuple[bytes, str]:
    boundary = f"----OuroborosE2EBoundary{int(time.time() * 1000)}"
    parts = [
        f"--{boundary}\r\n".encode("utf-8"),
        (
            f'Content-Disposition: form-data; name="{field_name}"; filename="{filename}"\r\n'
            f"Content-Type: {content_type}\r\n\r\n"
        ).encode("utf-8"),
        content_bytes,
        f"\r\n--{boundary}--\r\n".encode("utf-8"),
    ]
    return b"".join(parts), f"multipart/form-data; boundary={boundary}"


def make_query(path: str, **params: Any) -> str:
    clean = {k: str(v) for k, v in params.items() if v is not None}
    if not clean:
        return path
    return f"{path}?{urllib.parse.urlencode(clean)}"


class BrowserSession:
    """Wraps a fresh Playwright BrowserContext + error/network collectors."""

    def __init__(
        self,
        browser: Browser,
        viewport: tuple[int, int] = (1440, 900),
        ignore_http_error_patterns: list[re.Pattern[str]] | None = None,
    ) -> None:
        self.context: BrowserContext = browser.new_context(
            viewport={"width": viewport[0], "height": viewport[1]}
        )
        self.page: Page = self.context.new_page()
        self.page.set_default_timeout(10000)
        self.console_errors: list[str] = []
        self.page_errors: list[str] = []
        self.http_errors: list[str] = []
        self._ignore_patterns = ignore_http_error_patterns or []

        self.page.on("console", self._on_console)
        self.page.on("pageerror", self._on_pageerror)
        self.page.on("response", self._on_response)

    def _on_console(self, msg: Any) -> None:
        if msg.type == "error":
            self.console_errors.append(msg.text)

    def _on_pageerror(self, exc: Any) -> None:
        self.page_errors.append(str(exc))

    def _on_response(self, resp: Any) -> None:
        if resp.status >= 400:
            url = resp.url
            if any(p.search(url) for p in self._ignore_patterns):
                return
            self.http_errors.append(f"{resp.status} {url}")

    def errors(self) -> list[str]:
        out: list[str] = []
        for e in self.console_errors:
            out.append(f"console.error: {e}")
        for e in self.page_errors:
            out.append(f"pageerror: {e}")
        for e in self.http_errors:
            out.append(f"http>=400: {e}")
        return out

    def goto_and_wait(self, url: str) -> None:
        self.page.goto(url, wait_until="networkidle")
        self.page.locator("header").wait_for(state="visible", timeout=10000)
        self.page.locator("main h1").wait_for(state="visible", timeout=10000)

    def close(self) -> None:
        try:
            self.context.close()
        except Exception:
            pass

    def __enter__(self) -> "BrowserSession":
        return self

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        self.close()


class PlaywrightController:
    """Class-scoped Playwright Chromium manager."""

    def __init__(self) -> None:
        self._pw: Playwright | None = None
        self.browser: Browser | None = None

    def start(self) -> "PlaywrightController":
        if self._pw is None:
            self._pw = sync_playwright().start()
            self.browser = self._pw.chromium.launch(headless=True)
        return self

    def new_session(
        self,
        viewport: tuple[int, int] = (1440, 900),
        ignore_http_error_patterns: list[re.Pattern[str]] | None = None,
    ) -> BrowserSession:
        assert self.browser is not None, "PlaywrightController not started"
        return BrowserSession(
            self.browser,
            viewport=viewport,
            ignore_http_error_patterns=ignore_http_error_patterns,
        )

    def stop(self) -> None:
        if self.browser is not None:
            try:
                self.browser.close()
            except Exception:
                pass
            self.browser = None
        if self._pw is not None:
            try:
                self._pw.stop()
            except Exception:
                pass
            self._pw = None


# ---- Color / Grayscale / WCAG 2.1 Helpers ----

def parse_css_color(value: str) -> tuple[int, int, int, float] | None:
    s = value.strip().lower()
    if not s or s == "transparent":
        return (0, 0, 0, 0.0)
    if s.startswith("#"):
        h = s[1:]
        if len(h) == 3:
            r, g, b = (int(ch * 2, 16) for ch in h)
            return (r, g, b, 1.0)
        if len(h) == 4:
            r, g, b, a = (int(ch * 2, 16) for ch in h)
            return (r, g, b, a / 255.0)
        if len(h) == 6:
            return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16), 1.0)
        if len(h) == 8:
            return (
                int(h[0:2], 16),
                int(h[2:4], 16),
                int(h[4:6], 16),
                int(h[6:8], 16) / 255.0,
            )
        return None
    m = re.match(
        r"rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)",
        s,
    )
    if m:
        r = int(round(float(m.group(1))))
        g = int(round(float(m.group(2))))
        b = int(round(float(m.group(3))))
        a = float(m.group(4)) if m.group(4) is not None else 1.0
        return (max(0, min(255, r)), max(0, min(255, g)), max(0, min(255, b)), max(0.0, min(1.0, a)))
    return None


def blend_over(fg: tuple[int, int, int, float], bg: tuple[int, int, int]) -> tuple[int, int, int]:
    a = fg[3]
    r = int(round(fg[0] * a + bg[0] * (1.0 - a)))
    g = int(round(fg[1] * a + bg[1] * (1.0 - a)))
    b = int(round(fg[2] * a + bg[2] * (1.0 - a)))
    return (r, g, b)


def relative_luminance(rgb: tuple[int, int, int]) -> float:
    def channel(v: int) -> float:
        c = v / 255.0
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

    r, g, b = rgb
    return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)


def contrast_ratio(rgb1: tuple[int, int, int], rgb2: tuple[int, int, int]) -> float:
    l1 = relative_luminance(rgb1)
    l2 = relative_luminance(rgb2)
    lighter, darker = (l1, l2) if l1 >= l2 else (l2, l1)
    return (lighter + 0.05) / (darker + 0.05)


def rgb_channel_delta(rgb: tuple[int, int, int]) -> int:
    return max(rgb) - min(rgb)


# ---- Wiki Links, Media Refs & Graph Analysis ----

_INNER_OUROBOROS_RE = re.compile(r"\|\|INNER_OUROBOROS:(.*?)\|\|", re.DOTALL)
_WIKI_LINK_RE = re.compile(r"\[\[([^\[\]]+)\]\]")
_MEDIA_MD_RE = re.compile(r"!\[[^\]]*\]\(/api/media/([^)\s]+)\)")
_IGNORED_LINK_PREFIXES = ("file:", "category:", "image:", "media:")


def unwrap_inner_ouroboros(text: str) -> str:
    """Replace ||INNER_OUROBOROS:...| | wrapper with inner text so naive pipe checks don't trip."""
    return _INNER_OUROBOROS_RE.sub(lambda m: m.group(1), text)


def extract_wiki_links(markdown: str) -> list[dict[str, str]]:
    unwrapped = unwrap_inner_ouroboros(markdown or "")
    links: list[dict[str, str]] = []
    for m in _WIKI_LINK_RE.finditer(unwrapped):
        inner = m.group(1).strip()
        if not inner:
            continue
        if "|" in inner:
            target_raw, label = inner.split("|", 1)
        else:
            target_raw, label = inner, inner
        target_raw = target_raw.strip()
        if target_raw.lower().startswith(_IGNORED_LINK_PREFIXES):
            continue
        hash_idx = target_raw.find("#")
        if hash_idx > 0:
            target = target_raw[:hash_idx].strip()
            anchor = target_raw[hash_idx + 1 :].strip()
        else:
            target = target_raw
            anchor = ""
        links.append(
            {
                "raw": m.group(0),
                "target": target,
                "label": label.strip(),
                "anchor": anchor,
            }
        )
    return links


def extract_media_filenames(entry: dict[str, Any]) -> list[str]:
    names: list[str] = []
    body = entry.get("bodyMarkdown") or ""
    for m in _MEDIA_MD_RE.finditer(body):
        raw_name = m.group(1).strip()
        names.append(urllib.parse.unquote(raw_name))
    for att in entry.get("media") or []:
        url = str(att.get("url") or "")
        if "/api/media/" in url:
            tail = url.split("/api/media/", 1)[1].split("?", 1)[0]
            names.append(urllib.parse.unquote(tail))
    return names


def normalize_lookup_key(raw: str, aliases: dict[str, str] | None = None) -> str:
    s = raw.strip()
    hash_idx = s.find("#")
    if hash_idx > 0:
        s = s[:hash_idx]
    s = s.replace("_", " ").strip().lower()
    if aliases:
        lowered = {k.lower(): v for k, v in aliases.items()}
        if s in lowered:
            return lowered[s].replace("_", " ").strip().lower()
    return s


def build_entry_lookup(entries: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    idx: dict[str, dict[str, Any]] = {}
    for e in entries:
        eid = str(e.get("id") or "")
        title = str(e.get("title") or "")
        if eid:
            idx[eid.replace("_", " ").strip().lower()] = e
        if title:
            idx[title.replace("_", " ").strip().lower()] = e
        for alias in e.get("aliases") or []:
            if isinstance(alias, str) and alias.strip():
                idx[alias.replace("_", " ").strip().lower()] = e
    return idx


def resolve_target(
    target: str,
    lookup: dict[str, dict[str, Any]],
    aliases: dict[str, str] | None = None,
) -> dict[str, Any] | None:
    key = normalize_lookup_key(target, aliases)
    if key in lookup:
        return lookup[key]
    raw_key = target.replace("_", " ").strip().lower()
    return lookup.get(raw_key)


def analyze_graph(
    entries: list[dict[str, Any]],
    aliases: dict[str, str] | None = None,
) -> dict[str, Any]:
    lookup = build_entry_lookup(entries)
    broken_links: list[tuple[str, str]] = []
    incoming: dict[str, set[str]] = {str(e["id"]): set() for e in entries}

    for entry in entries:
        src_id = str(entry["id"])
        for link in extract_wiki_links(entry.get("bodyMarkdown") or ""):
            resolved = resolve_target(link["target"], lookup, aliases)
            if resolved is None:
                broken_links.append((src_id, link["target"]))
            else:
                dst_id = str(resolved["id"])
                if dst_id != src_id:
                    incoming.setdefault(dst_id, set()).add(src_id)
        for rel_id in entry.get("relatedIds") or []:
            resolved = resolve_target(str(rel_id), lookup, aliases)
            if resolved is not None:
                dst_id = str(resolved["id"])
                if dst_id != src_id:
                    incoming.setdefault(dst_id, set()).add(src_id)

    orphans = [
        str(e["id"])
        for e in entries
        if str(e["id"]) != "Ouroboros Database"
        and str(e.get("title") or "").upper() != "OFFLINE"
        and len(incoming.get(str(e["id"]), set())) == 0
    ]
    return {
        "broken_links": broken_links,
        "orphans": orphans,
        "incoming": incoming,
    }


# ---- Synthetic Valid Media Fixtures ----

def generate_minimal_wav(
    dest_path: str | Path,
    duration_sec: float = 1.5,
    sample_rate: int = 8000,
    freq_hz: float = 440.0,
) -> Path:
    dest = Path(dest_path)
    dest.parent.mkdir(parents=True, exist_ok=True)
    n_samples = int(duration_sec * sample_rate)
    frames = bytearray()
    for i in range(n_samples):
        val = int(12000.0 * math.sin(2.0 * math.pi * freq_hz * i / sample_rate))
        frames.extend(struct.pack("<h", val))
    with wave.open(str(dest), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(bytes(frames))
    return dest


def generate_minimal_webm(dest_path: str | Path, duration_sec: float = 1.5) -> Path:
    system_ffmpeg = shutil.which("ffmpeg")
    ffmpeg_exec = system_ffmpeg or (str(FFMPEG_BIN) if FFMPEG_BIN.exists() else "")
    if not ffmpeg_exec:
        raise RuntimeError(f"No ffmpeg binary found on PATH or at {FFMPEG_BIN}")
    dest = Path(dest_path)
    dest.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        ffmpeg_exec,
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        f"color=c=gray:s=160x120:r=10",
        "-t",
        f"{duration_sec:.2f}",
        "-c:v",
        "libvpx",
        "-b:v",
        "50k",
        "-an",
        "-y",
        str(dest),
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, timeout=20)
    if res.returncode != 0 or not dest.exists() or dest.stat().st_size == 0:
        raise RuntimeError(f"ffmpeg webm generation failed: {res.stderr.strip()}")
    return dest


# ---- Privacy-Safe Redacted Leak Scanner ----

_LEAK_BODY_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("discord_user_role_mention", re.compile(r"<@[!&]?\d+>")),
    ("discord_channel_mention", re.compile(r"<#\d+>")),
    ("discord_everyone_here", re.compile(r"@(?:everyone|here)\b", re.IGNORECASE)),
    ("discord_snowflake_id", re.compile(r"\b\d{17,20}\b")),
    ("wiki_user_link", re.compile(r"\[\[User:", re.IGNORECASE)),
    ("user_namespace_token", re.compile(r"\bUser:(?!\s*<)[A-Za-z0-9_]+", re.IGNORECASE)),
    ("adobe_firefly", re.compile(r"adobe\s+firefly", re.IGNORECASE)),
    ("old_discord_messages", re.compile(r"old\s+discord\s+messages", re.IGNORECASE)),
    ("ooc_credit_leak", re.compile(r"culzeniatempicon\.webp|\b(?:phantoniumluven|jormungandrprophet|glacierthecat|bobvious)\b", re.IGNORECASE)),
    ("credits_heading", re.compile(r"(?:^|\n)(?:#{1,6}\s*|={2,}\s*)credits\b", re.IGNORECASE)),
    ("ooc_marker", re.compile(r"\booc\b|out\s+of\s+character", re.IGNORECASE)),
    ("external_google_doc_url", re.compile(r"docs\.google\.com", re.IGNORECASE)),
    ("external_discord_cdn_url", re.compile(r"cdn\.discordapp\.com", re.IGNORECASE)),
    ("discord_word_in_prose", re.compile(r"\bdiscord\b", re.IGNORECASE)),
]


def is_in_universe_author_node(node: str) -> bool:
    s = (node or "").strip()
    if not s:
        return False
    if s in EXACT_IN_UNIVERSE_AUTHOR_NODES:
        return True
    if any(ch.isspace() for ch in s) or "_" in s or "-" in s:
        if _ORG_NODE_WORD_RE.search(s):
            return True
    return False


def scan_entry_leaks(entry: dict[str, Any]) -> list[tuple[str, str, int]]:
    """Return redacted tuples (entry_id, category, count) — NEVER raw matched text."""
    eid = str(entry.get("id") or "UNKNOWN_ID")
    leaks: list[tuple[str, str, int]] = []

    author_node = str(entry.get("authorNode") or "")
    if not is_in_universe_author_node(author_node):
        leaks.append((eid, "non_in_universe_author_node", 1))

    tags = entry.get("tags") or []
    meta_tag_count = sum(1 for t in tags if str(t).strip().lower() in META_TAGS_FORBIDDEN)
    if meta_tag_count:
        leaks.append((eid, "forbidden_meta_tag", meta_tag_count))

    fields_to_scan = [
        str(entry.get("title") or ""),
        str(entry.get("summary") or ""),
        str(entry.get("bodyMarkdown") or ""),
    ]
    joined = "\n".join(fields_to_scan)
    for category, pattern in _LEAK_BODY_PATTERNS:
        matches = pattern.findall(joined)
        if matches:
            leaks.append((eid, category, len(matches)))

    return leaks


def format_leaks(leaks: list[tuple[str, str, int]]) -> str:
    return "\n".join(f"{eid}: category={cat} count={count}" for eid, cat, count in leaks)
