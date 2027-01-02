#!/usr/bin/env python3
"""
tw-web — backend server
A lightweight Flask server for the tw-web Taskwarrior PWA
"""

from flask import Flask, jsonify, request, send_from_directory, Response
from flask_cors import CORS
from flask_sock import Sock
from simple_websocket import ConnectionClosed
import codecs
import signal
import socket
import subprocess
import json
import os
import re
import shlex
import shutil
import sys
import time
import threading
from queue import Queue, Empty
from pathlib import Path
from datetime import datetime
import tempfile
import contextlib
import tw_dash
from config import DEVELOPER_MODE, DEBUG_FILE

# Taskwarrior 2.6.2's virtual tags, as `man task` lists them. They aren't stored or exported;
# task works them out from other fields (tests/test_virtual_tags.py checks the list against task).
TW_VIRTUAL_TAG_HELP = {
    'ACTIVE':    'Matches if the task is started',
    'ANNOTATED': 'Matches if the task has annotations',
    'BLOCKED':   'Matches if the task is blocked',
    'BLOCKING':  'Matches if the task is blocking',
    'CHILD':     'Matches if the task has a parent (deprecated in 2.6.0)',
    'COMPLETED': 'Matches if the task has completed status',
    'DELETED':   'Matches if the task has deleted status',
    'DUE':       'Matches if the task is due',
    'INSTANCE':  'Matches if the task is a recurrent instance',
    'LATEST':    'Matches if the task is the newest added task',
    'MONTH':     'Matches if the task is due this month',
    'ORPHAN':    'Matches if the task has any orphaned UDA values',
    'OVERDUE':   'Matches if the task is overdue',
    'PARENT':    'Matches if the task is a parent (deprecated in 2.6.0)',
    'PENDING':   'Matches if the task has pending status',
    'PRIORITY':  'Matches if the task has a priority',
    'PROJECT':   'Matches if the task has a project',
    'QUARTER':   'Matches if the task is due this quarter',
    'READY':     'Matches if the task is actionable',
    'SCHEDULED': 'Matches if the task is scheduled',
    'TAGGED':    'Matches if the task has tags',
    'TEMPLATE':  'Matches if the task is a recurrence template',
    'TODAY':     'Matches if the task is due today',
    'TOMORROW':  'Matches if the task is due sometime tomorrow',
    'UDA':       'Matches if the task has any UDA values',
    'UNBLOCKED': 'Matches if the task is not blocked',
    'UNTIL':     'Matches if the task expires',
    'WAITING':   'Matches if the task is waiting',
    'WEEK':      'Matches if the task is due this week',
    'YEAR':      'Matches if the task is due this year',
    'YESTERDAY': 'Matches if the task was due sometime yesterday',
}
TW_VIRTUAL_DEPRECATED = {'CHILD', 'PARENT'}   # INSTANCE and TEMPLATE replace them
# Every name task reads as virtual: the binary also takes DUETODAY (= TODAY), unlisted
TW_VIRTUAL_TAGS = set(TW_VIRTUAL_TAG_HELP) | {'DUETODAY'}

# Accepts a UUID (xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx) or a plain integer task ID
_TASK_ID_RE = re.compile(
    r'^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d+)$',
    re.IGNORECASE
)

def _valid_task_id(task_id):
    return bool(_TASK_ID_RE.match(str(task_id)))

# ── Settings (settings.json > config.py > hardcoded defaults) ─────────────────
# TW_WEB_SETTINGS moves it: the scratch server keeps its own, so a page check that saves
# settings never writes the folder's (the live one, run from ~/dev/tw-web)
_SETTINGS_PATH = Path(os.environ.get('TW_WEB_SETTINGS') or Path(__file__).parent / 'settings.json')

def _valid_hour(v):
    """Accept 'HH:MM' or plain int/float hours, return 'HH:MM:00'."""
    s = str(v).strip()
    if ':' in s:
        parts = s.split(':')
        h, m = int(parts[0]), int(parts[1])
    else:
        h = int(float(s)); m = 0
    if not (0 <= h <= 24 and 0 <= m < 60):
        raise ValueError(f'Invalid hour value: {v}')
    return f'{h:02d}:{m:02d}:00'

_CAL_VIEWS     = {'timeGridWeek', 'timeGridDay', 'dayGridMonth'}
_CAL_SLOT_DURS = {'00:05:00', '00:10:00', '00:15:00', '00:20:00', '00:30:00', '01:00:00'}

# Calendar zoom: for Week and Day, three steps of [row size, start hour] and the step a view opens
# at. Clicking the active view's button moves to the next step; a reload goes back to the default.
_CAL_ZOOM_DEFAULT = {
    view: {'steps': [['00:15:00', '08:00:00'], ['00:30:00', '08:00:00'], ['01:00:00', '00:00:00']],
           'default': 1}
    for view in ('week', 'day')
}

def _valid_zoom(v):
    """cal_zoom: {'week'|'day': {'steps': three [slot, start], 'default': 0-2}}, times normalised."""
    if not isinstance(v, dict) or set(v) != {'week', 'day'}:
        raise ValueError('cal_zoom needs week and day')
    out = {}
    for view, z in v.items():
        steps = z.get('steps') if isinstance(z, dict) else None
        if not isinstance(steps, list) or len(steps) != 3:
            raise ValueError(f'cal_zoom.{view}: three steps')
        norm = []
        for step in steps:
            slot, start = (_valid_hour(x) for x in step)
            if slot not in _CAL_SLOT_DURS or start > '23:59:00':
                raise ValueError(f'cal_zoom.{view}: bad step {step!r}')
            norm.append([slot, start])
        default = z.get('default')
        if default not in (0, 1, 2):
            raise ValueError(f'cal_zoom.{view}: default is 0, 1 or 2')
        out[view] = {'steps': norm, 'default': default}
    return out

def _valid_bool(v):
    """A JSON boolean, or the strings a form might send."""
    if isinstance(v, bool):
        return v
    if str(v).strip().lower() in ('true', '1', 'yes', 'on'):
        return True
    if str(v).strip().lower() in ('false', '0', 'no', 'off'):
        return False
    raise ValueError(f'not a yes/no value: {v!r}')

_SETTINGS_SCHEMA = {
    'notification_timeout': {'type': int,  'default': 3000,
                              'validate': lambda v: v >= 0},
    'kanban_columns':       {'type': None, 'default': ['backlog','todo','started','review','done'],
                              'coerce': lambda v: [c.strip() for c in
                                  (v if isinstance(v, list) else str(v).split(',')) if c.strip()]},
    'cal_day_start':        {'type': None, 'default': '06:00:00', 'coerce': _valid_hour},
    'cal_day_end':          {'type': None, 'default': '23:00:00', 'coerce': _valid_hour},
    'cal_default_view':     {'type': str,  'default': 'timeGridWeek',
                              'validate': lambda v: v in _CAL_VIEWS},
    'cal_zoom':             {'type': None, 'default': _CAL_ZOOM_DEFAULT, 'coerce': _valid_zoom},
    # The Calendar's time column tints daylight (sun.js) for this place; default Toronto
    'cal_daylight':         {'type': None, 'default': True, 'coerce': _valid_bool},
    'cal_latitude':         {'type': float, 'default': 43.65,
                              'validate': lambda v: -90 <= v <= 90},
    'cal_longitude':        {'type': float, 'default': -79.38,
                              'validate': lambda v: -180 <= v <= 180},
    # Holidays from the taskrc (/api/holidays) in the Calendar and the Agenda; the Agenda gives a
    # holiday with no tasks its own date line up to this many days ahead (further if tasks are)
    'cal_holidays':         {'type': None, 'default': True, 'coerce': _valid_bool},
    'cal_moon':             {'type': None, 'default': True, 'coerce': _valid_bool},   # tw-events' sky.rc
    'cal_seasons':          {'type': None, 'default': True, 'coerce': _valid_bool},
    'cal_mine':             {'type': None, 'default': True, 'coerce': _valid_bool},   # tw-events' mine.rc
    'cal_clock':            {'type': None, 'default': True, 'coerce': _valid_bool},   # sky.rc's clock changes
    'agenda_holiday_days':  {'type': int,  'default': 30,
                              'validate': lambda v: 0 <= v <= 366},
    'pty_height':           {'type': int,  'default': 240,
                              'validate': lambda v: 60 <= v <= 1200},
    'pty_cwd':              {'type': str,  'default': '',
                              'coerce': lambda v: str(v).strip()},
    'pty_init':             {'type': str,  'default': '',
                              'coerce': lambda v: str(v).strip()},
    'sync_auto':            {'type': None, 'default': True, 'coerce': _valid_bool},   # gittw: see _auto_sync
    'annotation_launchers': {'type': None, 'default': {'file': 'xdg-open {value}', 'nb': 'http://localhost:5001/#{value}'},
                              'coerce': lambda v: {str(k).strip(): str(w).strip() for k, w in v.items()} if isinstance(v, dict) else {}},
}

def _load_settings():
    """Return merged settings: schema defaults ← config.py (KANBAN_COLUMNS only) ← settings.json."""
    out = {}
    for key, meta in _SETTINGS_SCHEMA.items():
        out[key] = meta['default']
    # config.py — only KANBAN_COLUMNS (deployment-level override; no other settings live here)
    try:
        import config as _cfg
        if hasattr(_cfg, 'KANBAN_COLUMNS'):
            out['kanban_columns'] = list(_cfg.KANBAN_COLUMNS)
    except Exception:
        pass
    # settings.json — single source of truth for all runtime settings; wins over defaults
    try:
        if _SETTINGS_PATH.exists():
            saved = json.loads(_SETTINGS_PATH.read_text())
            for key, meta in _SETTINGS_SCHEMA.items():
                if key in saved:
                    coerce = meta.get('coerce') or (lambda v, t=meta['type']: t(v))
                    out[key] = coerce(saved[key])
    except Exception:
        pass
    return out

def _save_settings(patch):
    """Atomically merge patch into settings.json."""
    existing = {}
    try:
        if _SETTINGS_PATH.exists():
            existing = json.loads(_SETTINGS_PATH.read_text())
    except Exception:
        pass
    existing.update(patch)
    fd, tmp = tempfile.mkstemp(dir=_SETTINGS_PATH.parent, prefix='.settings.')
    try:
        with os.fdopen(fd, 'w') as f:
            json.dump(existing, f, indent=2)
            f.write('\n')
        os.rename(tmp, str(_SETTINGS_PATH))
    except Exception:
        try: os.unlink(tmp)
        except Exception: pass
        raise

# Initialise module-level vars from settings (used by routes before first request)
_s = _load_settings()
NOTIFICATION_TIMEOUT = _s['notification_timeout']
KANBAN_COLUMNS       = _s['kanban_columns']

# Context filter cache — avoids mutating rc.context on every request
_ctx_cache: dict = {}
_ctx_cache_ts: float = 0.0

def _get_context_filters() -> dict:
    """Return {name: read_filter_string} for all defined contexts, cached 30s."""
    global _ctx_cache, _ctx_cache_ts
    if time.time() - _ctx_cache_ts < 30:
        return _ctx_cache
    result = run_task_command(['task', '_show'], readonly=True)
    filters = {}
    if result['success']:
        for line in result['stdout'].splitlines():
            m = re.match(r'^context\.(.+?)\.read=(.+)$', line)
            if m:
                filters[m.group(1)] = m.group(2)
    _ctx_cache, _ctx_cache_ts = filters, time.time()
    return filters

def log_command(args):
    """Log the command to the debug file with a timestamp"""
    timestamp = datetime.now().strftime('%Y-%m-%d %H:%M:%S')
    with open(DEBUG_FILE, 'a') as f:
        f.write(f"[{timestamp}] {' '.join(args)}\n")

# No Flask static folder: static_files() below is the only file route, so the
# asset rule there can't be bypassed (security review S7).
app = Flask(__name__, static_folder=None)
# The Firefox popup (firefox/popup.js) is the only cross-origin client, and it
# needs only these routes. Any installed extension can claim a moz-extension://
# origin, so nothing else is open to them (security review S8). Same-origin
# pages need no CORS.
_EXTENSION_ROUTES = ('/api/health', '/api/server/stop', '/api/task/add', '/api/bookmark')
CORS(app, resources={
    r'^/api/(health|server/stop|task/add|bookmark)$': {'origins': [re.compile(r'^moz-extension://.*')]},
})
sock = Sock(app)

# ── Network exposure guard (security review S1–S5, tw:docs/tw-web-dev-infra-plan.md) ──
# Binding: localhost, plus the Tailscale addresses when TW_WEB_TAILSCALE=1.
# Host allowlist blocks DNS rebinding; the Origin check blocks cross-site
# writes and cross-site WebSocket hijacking of /ws/pty. Requests without an
# Origin header (curl, scripts, the Firefox native host) are not browser
# attacks and pass.
_LOCAL_HOSTS = {'localhost', '127.0.0.1', '::1'}
_WILDCARD_HOSTS = {'0.0.0.0', '::', ''}
_SAFE_METHODS = {'GET', 'HEAD', 'OPTIONS'}

def _tailscale_info():
    """Return {'ips': [...], 'names': [...]} for this node, or None if Tailscale is unavailable."""
    try:
        r = subprocess.run(['tailscale', 'status', '--json'],
                           capture_output=True, text=True, timeout=5)
        me = json.loads(r.stdout)['Self']
    except Exception:
        return None
    names = [n for n in (me.get('HostName', ''), me.get('DNSName', '').rstrip('.')) if n]
    return {'ips': list(me.get('TailscaleIPs') or []), 'names': names}

def _allowed_hosts(env, ts):
    """Hostnames (no port) this server answers to."""
    hosts = set(_LOCAL_HOSTS)
    host = env.get('TW_WEB_HOST', '127.0.0.1')
    if host not in _WILDCARD_HOSTS:
        hosts.add(host)
    if ts:
        hosts.update(ts['ips'])
        hosts.update(n.lower() for n in ts['names'])
    hosts.update(h.strip().lower() for h in env.get('TW_WEB_ALLOWED_HOSTS', '').split(',') if h.strip())
    return hosts

def _server_options(env, ts):
    """Addresses to bind and whether the Werkzeug debugger may run."""
    host = env.get('TW_WEB_HOST', '127.0.0.1')
    binds = [host]
    if env.get('TW_WEB_TAILSCALE') == '1' and ts:
        binds += [ip for ip in ts['ips'] if ip not in binds]
    local_only = all(b in _LOCAL_HOSTS for b in binds)
    return {
        'binds': binds,
        # The debugger console runs arbitrary Python; never expose it beyond localhost.
        'debug': env.get('TW_WEB_DEBUG') == '1' and local_only,
        'use_reloader': True,
    }

def _split_host(netloc):
    """'[::1]:5000' → '::1', 'Yoga:5000' → 'yoga'."""
    netloc = netloc.strip().lower()
    if netloc.startswith('['):
        return netloc[1:].split(']', 1)[0]
    return netloc.rsplit(':', 1)[0] if netloc.count(':') == 1 else netloc

def _origin_allowed(origin, host, path):
    """Same-origin as the (already allowlisted) Host, or a Firefox extension on its own routes."""
    if origin.startswith('moz-extension://'):
        return path in _EXTENSION_ROUTES
    from urllib.parse import urlsplit
    try:
        return urlsplit(origin).netloc.lower() == host.lower()
    except ValueError:
        return False

_TS_INFO = _tailscale_info() if os.environ.get('TW_WEB_TAILSCALE') == '1' else None
_ALLOWED_HOSTS = _allowed_hosts(os.environ, _TS_INFO)

@app.before_request
def _guard_request():
    if _split_host(request.host) not in _ALLOWED_HOSTS:
        return jsonify({'success': False, 'error': 'Host not allowed'}), 400
    origin = request.headers.get('Origin')
    if origin is not None and (request.method not in _SAFE_METHODS or request.path == '/ws/pty'):
        if not _origin_allowed(origin, request.host, request.path):
            return jsonify({'success': False, 'error': 'Cross-origin request refused'}), 403

# ── Hook prompt system ────────────────────────────────────────────────────────
# ── Runtime files: hook prompts, spool, PID ─────────────────────────────────
# A private 0700 dir under $XDG_RUNTIME_DIR (Termux etc.: ~/.cache/tw-web),
# never world-writable /tmp, where another user could plant prompts or
# spooled commands (security review S9). tw-web-launch.sh and
# tw-web-native-host.py compute the same path.
def _runtime_dir(env):
    base = env.get('XDG_RUNTIME_DIR')
    return Path(base) / 'tw-web' if base else Path.home() / '.cache' / 'tw-web'

def _private_dir(path):
    path.mkdir(mode=0o700, parents=True, exist_ok=True)
    os.chmod(path, 0o700)
    return path

_RUN_DIR = _private_dir(_runtime_dir(os.environ))
_PID_FILE = _RUN_DIR / 'tw-web.pid'
_PROMPT_DIR = _private_dir(_RUN_DIR / 'prompts')

# ── Hook spool (deferred interactive commands) ────────────────────────────────
# Hooks that cannot run interactively write a shell command to this directory.
# Flask drains it after every write command and returns deferred_cmd to the UI,
# which offers an "Open in terminal" banner so the user can run it manually.
_SPOOL_DIR = _private_dir(_RUN_DIR / 'spool')

def _hook_reason(text):
    """A hook's reason (tw_needs_pty's "reason", a spooled .reason) as one short line of text."""
    line = (text or '').strip().split('\n')[0]
    line = re.sub(r'[\x00-\x1f\x7f]+', ' ', line).strip()
    return line[:200]

def _drain_spool():
    """Read and delete all *.cmd files from the spool dir, each with its <unique>.reason
    (CONVENTIONS §3); return [{'cmd', 'reason'}]. A reason without its command is deleted too."""
    spooled = []
    try:
        for f in sorted(_SPOOL_DIR.glob('*.cmd')):
            try:
                cmd = f.read_text().strip()
                f.unlink()
            except Exception:
                continue
            reason = ''
            rf = f.with_suffix('.reason')
            try:
                reason = _hook_reason(rf.read_text())
                rf.unlink()
            except Exception:
                pass
            spooled.append({'cmd': cmd, 'reason': reason})
        for rf in _SPOOL_DIR.glob('*.reason'):
            rf.unlink(missing_ok=True)
    except Exception:
        pass
    return spooled

_sse_clients: dict[int, Queue] = {}
_sse_lock = threading.Lock()

def _sse_broadcast(event: dict):
    """Push an event to all connected SSE clients."""
    msg = f"data: {json.dumps(event)}\n\n"
    with _sse_lock:
        for q in list(_sse_clients.values()):
            try:
                q.put_nowait(msg)
            except Exception:
                pass

# ── Tasks changed (bug 19) ────────────────────────────────────────────────
# A change made outside the page (the CLI, vit, another tab, the phone's sync, a hook acting
# later) never reached an open page. The stamp names the data files' state; the watcher below
# pushes `tasks-changed` when it moves, /api/ping carries it (the fallback when the stream
# sleeps, as on a phone), and every /api/ answer has it in X-Tasks-Stamp, so a page knows which
# state it already has and skips its own writes. Stats only: never runs task per check.
_data_dir_cache: Path | None = None

def _data_dir() -> Path:
    global _data_dir_cache
    if _data_dir_cache is None:
        d = os.environ.get('TASKDATA')
        if not d:
            try:
                r = subprocess.run(['task', 'rc.hooks=off', '_get', 'rc.data.location'],
                                   capture_output=True, text=True, timeout=5, stdin=subprocess.DEVNULL)
                d = r.stdout.strip() if r.returncode == 0 else ''
            except (OSError, subprocess.SubprocessError):
                d = ''
        _data_dir_cache = Path(os.path.expanduser(d)) if d else Path.home() / '.task'
    return _data_dir_cache

def _tasks_stamp() -> str:
    parts = []
    for name in ('pending.data', 'completed.data'):
        try:
            st = (_data_dir() / name).stat()
            parts.append(f'{st.st_mtime_ns:x}.{st.st_size:x}')
        except OSError:
            parts.append('-')
    return '-'.join(parts)

@app.after_request
def _stamp_header(resp):
    if request.path.startswith('/api/') and request.path != '/api/events':
        resp.headers['X-Tasks-Stamp'] = _tasks_stamp()
    return resp

def _prompt_watcher():
    """Background thread: watch for .prompt files written by hooks, and for the task data
    changing (bug 19)."""
    seen: set[str] = set()
    stamp, tick = None, 0
    while True:
        tick += 1
        if tick % 3 == 0:                     # ~1 s: the data files, by stat
            try:
                now = _tasks_stamp()
                if stamp is not None and now != stamp:
                    _sse_broadcast({'type': 'tasks-changed', 'stamp': now})
                stamp = now
            except Exception:
                pass
        try:
            for pf in sorted(_PROMPT_DIR.glob('*.prompt')):
                stem = pf.stem
                if stem not in seen:
                    seen.add(stem)
                    try:
                        _sse_broadcast(json.loads(pf.read_text()))
                    except Exception:
                        pass
            # Prune stale entries no longer on disk
            seen &= {f.stem for f in _PROMPT_DIR.glob('*.prompt')}
        except Exception:
            pass
        time.sleep(0.3)

_watcher_thread = threading.Thread(target=_prompt_watcher, daemon=True, name='prompt-watcher')
_watcher_thread.start()

def _get_recurrence_filter():
    """Return the TW filter string for the 'recurring' status button.
    Reads recurrence.field from tw-web.rc (via task _show):
      recurrence.field=r    → status:recurring (recurrence-overhaul's live templates; not r.any:,
                              which a deleted template still matches: it keeps its r)
      recurrence.field=recur or unset → +RECURRING (standard TW)
    Uses rc.hooks=off so slow on-exit hooks don't block Flask startup.
    """
    try:
        result = subprocess.run(
            ['task', 'rc.hooks=off', 'rc.confirmation=no', '_show'],
            capture_output=True, text=True, timeout=5
        )
        for line in result.stdout.splitlines():
            if line.startswith('recurrence.field='):
                field = line.split('=', 1)[1].strip()
                if field and field != 'recur':
                    return 'status:recurring'
    except Exception:
        pass
    return '+RECURRING'

RECURRING_FILTER = _get_recurrence_filter()

def _is_termux(env):
    return 'TERMUX_VERSION' in env or env.get('PREFIX', '').startswith('/data/data/com.termux')

def _termux_preload(env):
    """On Termux, the termux-exec library LD_PRELOAD should name when it's missing, else None.
    termux-exec is what makes `#!/usr/bin/env python3` work on Android. A Termux session sets it;
    a server started by Termux:Widget doesn't have it, and then every hook fails "No such file
    or directory" (s5, 2026-10-22)."""
    if env.get('LD_PRELOAD') or not _is_termux(env):
        return None
    lib = Path(env.get('PREFIX', '/data/data/com.termux/files/usr')) / 'lib'
    for name in ('libtermux-exec-ld-preload.so', 'libtermux-exec.so'):
        if (lib / name).is_file():
            return str(lib / name)
    return None

# Every subprocess (task, hooks, the console, launchers) inherits this
if _preload := _termux_preload(os.environ):
    os.environ['LD_PRELOAD'] = _preload

# Environment passed to every task/hook subprocess.
# Fleet-wide non-interactive client conventions:
#   TW_WEB=1        — legacy; kept for existing hooks
#   TW_NOINTERACT=1 — any non-terminal client (tw-web, tw-gtk, Electron, …)
#   TW_CLIENT=web   — identifies this specific client for client-specific behaviour
#   TW_SPOOL_DIR    — hooks write deferred commands here instead of blocking
_TW_ENV = {
    **os.environ,
    'TW_WEB':        '1',
    'TW_NOINTERACT': '1',
    'TW_CLIENT':     'web',
    'TW_SPOOL_DIR':  str(_SPOOL_DIR),
}

# A real terminal (the /ws/pty console) can prompt, so none of the "no terminal here"
# variables may reach it: TW_SPOOL_DIR would make a hook queue a command instead of running it.
_NONINTERACTIVE_VARS = ('TW_NOINTERACT', 'TW_WEB', 'TW_SPOOL_DIR')


def _pty_env():
    env = {k: v for k, v in _TW_ENV.items()
           if k not in _NONINTERACTIVE_VARS and not k.startswith('TW_PREFLIGHT_')}
    env['TERM'] = 'xterm-256color'
    return env

# Timeout (seconds) for any single task command.
# Prevents a hung interactive hook from deadlocking the Flask request.
TASK_TIMEOUT = 15
# A sync goes over the network, and on a phone gittw's pull and push take a while (step 7, item 5)
SYNC_TIMEOUT = 120
FETCH_TIMEOUT = 45


class _RWLock:
    """Any number of task commands at once, or one sync alone. A sync commits, pulls and rebases
    the data files; task reads a file and writes the whole of it back, so a pull landing in between
    would be overwritten, and committed as deleted. Even reads write (until: expiry). Writers go
    first: a waiting sync holds back new task commands, so it can't be starved."""
    def __init__(self):
        self._cond = threading.Condition()
        self._readers = 0
        self._writer = False
        self._waiting = 0

    def acquire_shared(self, timeout=None):
        with self._cond:
            if not self._cond.wait_for(lambda: not self._writer and not self._waiting, timeout):
                return False
            self._readers += 1
            return True

    def release_shared(self):
        with self._cond:
            self._readers -= 1
            if not self._readers:
                self._cond.notify_all()

    def acquire_exclusive(self):
        with self._cond:
            self._waiting += 1
            self._cond.wait_for(lambda: not self._writer and not self._readers)
            self._waiting -= 1
            self._writer = True

    def release_exclusive(self):
        with self._cond:
            self._writer = False
            self._cond.notify_all()

    @contextlib.contextmanager
    def shared(self):
        self.acquire_shared()
        try:
            yield
        finally:
            self.release_shared()

    @contextlib.contextmanager
    def exclusive(self):
        self.acquire_exclusive()
        try:
            yield
        finally:
            self.release_exclusive()

_data_lock = _RWLock()

# Legacy marker: a hook that aborts because it needs a terminal may write this anywhere on
# stderr (CONVENTIONS §2). It means tw_needs_pty without a cmd; _hook_signals reads both.
TW_INTERACTIVE_MARKER = 'TW_INTERACTIVE_REQUIRED'

def _read_json(text):
    """What task (or another program) printed. It writes an ESC or a BEL in a description as it is, which strict JSON
    refuses: one pasted colour code, and no page had any tasks. jsonify escapes them on the way out."""
    return json.loads(text, strict=False)


# The attributes tw-web writes that aren't task's own, with their types. A new user's taskrc defines none.
_OUR_UDAS = {'state': 'string', 'due_duration': 'duration', 'sched_duration': 'duration', 'r': 'string', 'type': 'string',
             'rend': 'date', 'rwait': 'string', 'runtil': 'string', 'rscheduled': 'string'}


def _missing_udas(args):
    """rc overrides for those of _OUR_UDAS that args set and this task doesn't know: it would take
    `state:todo` for text, and make it the description. Yours, when defined, are left alone."""
    words = args[:args.index('--')] if '--' in args else args
    used = {w.split(':', 1)[0] for w in words if ':' in w} & set(_OUR_UDAS)
    if not used:
        return []
    r = subprocess.run(['task', 'rc.hooks=off', 'rc.verbose=nothing', '_udas'], capture_output=True, text=True,
                       errors='replace', env=_TW_ENV, timeout=TASK_TIMEOUT)
    if r.returncode:
        return []            # task can't run at all: the command itself says why
    return [f'rc.uda.{u}.type={_OUR_UDAS[u]}' for u in sorted(used - set(r.stdout.split()))]


def run_task_command(args, readonly=False, extra_overrides=None, extra_env=None):
    """Execute a TaskWarrior command and return the result.
    args must be a list, e.g. ['task', 'status:pending', 'export'].
    shell=True is intentionally not used.

    rc.confirmation=no is injected per-call (not via tw-web.rc) so it only
    applies to web-context commands, not CLI task/tw invocations.

    readonly=True injects rc.hooks=off to prevent on-exit recurrence hooks from
    firing on every read/export — avoids the reconcile() race condition where
    concurrent requests both see no active instance and both spawn duplicates.
    """
    try:
        if args[0] != 'task':
            args = ['task'] + args
        user_cmd = _console_cmd(args)   # what follows `task`, before the rc overrides
        # Inject web-only rc overrides immediately after 'task'
        overrides = ['rc.confirmation=no']
        if readonly:
            overrides.append('rc.hooks=off')
        else:
            overrides += _missing_udas(args)
        if extra_overrides:
            overrides.extend(extra_overrides)
        args = [args[0]] + overrides + args[1:]

        if DEVELOPER_MODE:
            # Developer mode logs the command instead of running it. Never log otherwise:
            # the log held every description and annotation, forever (H3).
            log_command(args)
            return {
                'success': True,
                'stdout': f'[DEV MODE] Command logged to {DEBUG_FILE}: {" ".join(args)}',
                'stderr': '',
                'returncode': 0
            }

        env = {**_TW_ENV, **(extra_env or {})}
        if not _data_lock.acquire_shared(timeout=SYNC_TIMEOUT):
            return {'success': False, 'stdout': '', 'returncode': -1,
                    'stderr': 'A sync is still running: try again in a moment.'}
        try:
            result = subprocess.run(
                args, capture_output=True, text=True, errors='replace',
                env=env, timeout=TASK_TIMEOUT
            )
        finally:
            _data_lock.release_shared()
            if not readonly:
                _auto_sync['pending'] = time.time()   # sync once things go quiet
        out = {
            'success': result.returncode == 0,
            'stdout': result.stdout,
            'stderr': result.stderr,
            'returncode': result.returncode
        }
        if not readonly:
            # Drain any spool files written by hooks
            spooled = _drain_spool()
            if spooled:
                out['deferred'] = spooled
        return out
    except subprocess.TimeoutExpired:
        return {
            'success':   False,
            'stdout':    '',
            'stderr':    f'Command timed out after {TASK_TIMEOUT}s — a hook likely needs terminal interaction.',
            'returncode': -1,
            'timed_out': True,
            'cmd':       user_cmd,
        }
    except Exception as e:
        return {
            'success': False,
            'stdout': '',
            'stderr': str(e),
            'returncode': -1
        }

def run_command(args, timeout=TASK_TIMEOUT, env=None, grace=10):
    """Run an arbitrary command (not task). Returns same dict as run_task_command.

    It runs in its own session: a hangup that reaches tw-web (its terminal closing) doesn't reach
    it. One that runs over is sent SIGTERM, with its group, and gets `grace` seconds to stop
    cleanly (gittw 0.3.8 undoes a pull it's stopped in), then SIGKILL: a kill alone left gittw's
    repo stopped mid-rebase (s5, 2026-10-30)."""
    try:
        proc = subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, errors='replace',
                                env={**_TW_ENV, **(env or {})}, start_new_session=True)
    except Exception as e:
        return {'success': False, 'stdout': '', 'stderr': str(e), 'returncode': -1}
    try:
        out, err = proc.communicate(timeout=timeout)
    except subprocess.TimeoutExpired:
        for sig, wait in ((signal.SIGTERM, grace), (signal.SIGKILL, None)):
            try:
                os.killpg(proc.pid, sig)
            except ProcessLookupError:
                pass
            try:
                out, err = proc.communicate(timeout=wait)
                break
            except subprocess.TimeoutExpired:
                continue
        said = (err or '').strip()
        return {'success': False, 'stdout': out or '',
                'stderr': f'Command timed out after {timeout}s.' + (f'\n{said}' if said else ''),
                'returncode': -1}
    return {
        'success': proc.returncode == 0,
        'stdout': out,
        'stderr': err,
        'returncode': proc.returncode
    }

# ── Hook signals → the terminal console (CONVENTIONS §2, §3) ────────────────
def _console_cmd(args):
    """The command as typed after `task`, quoted so the console's shlex.split gives back the
    same arguments: free text stays one argument and never reaches a shell (H2)."""
    if args and args[0] == 'task':
        args = args[1:]
    return shlex.join(_missing_udas(args) + args)

def _detect_signal(stderr, sig_type):
    """Return the first parsed JSON signal of sig_type from stderr, else None."""
    for line in stderr.splitlines():
        line = line.strip()
        if not line.startswith('{'):
            continue
        try:
            data = json.loads(line)
            if data.get('type') == sig_type:
                return data
        except json.JSONDecodeError:
            pass
    return None


def _hook_signals(result, args):
    """The write-result signals for the browser (tw-api.js handleWriteResult), from one
    run_task_command result. args is the command that ran; the console runs it as kind 'task'.
      needs_pty + cmd     a hook needs a terminal (tw_needs_pty, or the legacy marker); + reason
                          when the hook said why
      timed_out + cmd     the call hit TASK_TIMEOUT: offer to run it in the console
      deferred_cmd        a hook spooled a shell command (offered as kind 'shell'); + deferred_reason
    """
    out = {}
    if result.get('timed_out'):
        out.update(timed_out=True, cmd=_console_cmd(args))
    elif not result.get('success'):
        stderr = result.get('stderr', '')
        sig = _detect_signal(stderr, 'tw_needs_pty')
        if sig is not None or TW_INTERACTIVE_MARKER in stderr:
            out.update(needs_pty=True, cmd=(sig or {}).get('cmd') or _console_cmd(args))
            reason = _hook_reason(str((sig or {}).get('reason') or ''))
            if reason:
                out['reason'] = reason
    dc = _deferred(result)
    if dc:
        out['deferred_cmd'] = dc['cmd']
        if dc['reason']:
            out['deferred_reason'] = dc['reason']
    return out


def _pty_argv(payload, shell_bin):
    """argv for /ws/pty's first message {kind, cmd}, and whether it's an interactive shell.
    kind 'task' (the default) runs `task <cmd>`; 'shell' runs cmd with `$SHELL -c` (a spooled
    command is a shell command line, CONVENTIONS §3); an empty cmd opens a shell. 'tw' runs
    `tw -I|-u|-r APP` (Menu → Apps) and nothing else of tw's, with no shell: the names come from
    a registry on the network. 'fzf' runs the picker, tw-fzf, in the nav bar's context.
    Raises ValueError for an unknown kind, a task command that doesn't split, or another tw command."""
    kind = payload.get('kind') or 'task'
    cmd  = (payload.get('cmd') or '').strip()
    if kind not in ('task', 'shell', 'tw', 'fzf'):
        raise ValueError(f'unknown kind {kind!r}')
    if kind == 'fzf':
        picker = _picker()
        if not picker:
            raise ValueError('tw-fzf or fzf is not installed')
        # Split at spaces, as tw-fzf does itself: in a search, a ' asks for an exact match and isn't a quote
        return [picker, f"--context={payload.get('context') or 'none'}"] + cmd.split(), False
    if kind == 'tw':
        words = cmd.split()
        if len(words) != 2 or words[0] not in ('-I', '-u', '-r') or not _APP_NAME.fullmatch(words[1]):
            raise ValueError(f'not a tw command the console runs: {cmd!r}')
        tw = _tw()
        if not tw:
            raise ValueError('tw is not installed')
        return [tw] + words, False
    if not cmd:
        return [shell_bin], True
    if kind == 'shell':
        return [shell_bin, '-c', cmd], False
    return ['task'] + shlex.split(cmd), False


# What verbose=on stands for (Taskwarrior's Context.cpp)
_ALL_VERBOSE = ('affected,blank,context,default,edit,filter,footnote,header,label,new-id,new-uuid,'
                'override,project,recur,special,sync')


def _without_override(verbose):
    """A verbose setting that says all it did but the rc. overrides; None when it doesn't tell those."""
    if verbose.lower() in ('on', '1', 'yes', 'y', 'true', 't'):
        verbose = _ALL_VERBOSE
    words = verbose.split(',')
    if 'override' not in words:
        return None
    if 'footnote' not in words:
        words.append('footnote')            # override implies it
    return ','.join(w for w in words if w != 'override')


def _waiting_pager(marks):
    """rc. overrides for a console `task`, so that info (or a report) in less needs one q and no second
    key: where the taskrc's pager.info or pager.report is less, it waits even for a short text (-+F). It
    leaves the file `open` in the folder `marks` when it starts, and `read` once it has been read.
    Another pager, or none, or Taskwarrior before 2.7: no override, and the console waits for a key.
    Where verbose announces overrides, it is told not to, or these would end every command's output
    (any rc. typed in the console goes unannounced too)."""
    v = run_task_command(['task', '_version'], readonly=True)
    v = re.match(r'(\d+)\.(\d+)', v['stdout'].strip()) if v['success'] else None
    if not v or not (2, 7) <= tuple(map(int, v.groups())) < (3, 0):
        return []
    opened, read = (shlex.quote(str(Path(marks) / name)) for name in ('open', 'read'))
    out = []
    for key in ('rc.pager.info', 'rc.pager.report'):
        r = run_task_command(['task', '_get', key], readonly=True)
        pager = r['stdout'].strip() if r['success'] else ''
        if re.fullmatch(r'(\S*/)?less(\s+[\w+=-]+)*', pager):
            out.append(f'{key}=: > {opened}; {pager} -+F && : > {read}')
    if out:
        r = run_task_command(['task', '_get', 'rc.verbose'], readonly=True)
        quiet = _without_override(r['stdout'].strip()) if r['success'] else None
        if quiet:
            out.append(f'rc.verbose={quiet}')
    return out


def _pty_size(fd, size):
    """Tell the terminal its size, {rows, cols}, which reaches the program as SIGWINCH."""
    import fcntl, termios, struct
    try:
        rows, cols = (max(low, min(500, int(size[k]))) for k, low in (('rows', 3), ('cols', 20)))
    except (KeyError, TypeError, ValueError, OverflowError):
        rows, cols = 24, 80
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack('HHHH', rows, cols, 0, 0))


@sock.route('/ws/pty')
def ws_pty(ws):
    """A terminal (_pty_session). Once it returns, flask-sock has Werkzeug write an HTTP response on the
    same socket, after the close frame. When the browser reads that together with the last output it
    reports "Invalid frame header" and drops the output, [done] included: so end the sending here."""
    try:
        _pty_session(ws)
    finally:
        try:
            ws.close()
            ws.sock.shutdown(socket.SHUT_WR)   # Werkzeug's write fails quietly, as for a client that left
        except (ConnectionClosed, OSError):
            pass


def _pty_session(ws):
    """WebSocket PTY: run a command in a real pseudo-terminal.
    Client sends first message: JSON {"kind": "task"|"shell", "cmd": "start 111", "cwd", "init"}
    (see _pty_argv)
    Then relays stdin as raw text; receives stdout/stderr as raw text.
    The first message has the terminal's rows and cols (a pager and the picker draw by them), and a
    binary frame of JSON says when they change. The picker (kind 'fzf') ends when the browser leaves,
    and so does a pager.
    Server closes the socket when the process exits, after [done], or [read] when a pager was left.
    """
    import pty, select, fcntl, termios

    first = ws.receive(timeout=10)
    if not first:
        return
    try:
        payload = json.loads(first)
        if not isinstance(payload, dict):
            raise ValueError
    except ValueError:
        payload = {'cmd': first}
    cwd_str  = (payload.get('cwd')  or '').strip()
    init_str = (payload.get('init') or '').strip()

    shell_bin = os.environ.get('SHELL') or shutil.which('bash') or 'sh'
    try:
        cmd_argv, shell_mode = _pty_argv(payload, shell_bin)
    except ValueError as e:
        ws.send(f'\r\n[pty] {e}\r\n')
        return

    is_tw = payload.get('kind') == 'tw'
    is_picker = payload.get('kind') == 'fzf'
    if is_tw and not _wait_for_sync(ws.send):
        return

    marks = None
    if cmd_argv[0] == 'task':
        marks = Path(tempfile.mkdtemp(prefix='tw-web-console-'))
        cmd_argv[1:1] = _waiting_pager(marks)

    # Resolve cwd — fall back to home dir if path doesn't exist
    cwd = None
    if cwd_str:
        cwd_path = Path(cwd_str).expanduser()
        cwd = str(cwd_path) if cwd_path.is_dir() else None

    master_fd, slave_fd = pty.openpty()

    _pty_size(slave_fd, payload)        # 24 × 80 unless it says

    env = _pty_env()

    def _pty_preexec():
        os.setsid()
        fcntl.ioctl(0, termios.TIOCSCTTY, 0)

    try:
        proc = subprocess.Popen(
            cmd_argv,
            stdin=slave_fd, stdout=slave_fd, stderr=slave_fd,
            close_fds=True, env=env, cwd=cwd,
            preexec_fn=_pty_preexec,
        )
    except Exception as e:
        os.close(master_fd); os.close(slave_fd)
        if marks:
            shutil.rmtree(marks, ignore_errors=True)
        ws.send(f'\r\n[pty] Failed to start: {e}\r\n')
        return

    # Send init script line-by-line after a brief settle
    if shell_mode and init_str:
        time.sleep(0.15)
        for line in init_str.splitlines():
            line = line.strip()
            if line:
                os.write(master_fd, (line + '\n').encode())
                time.sleep(0.05)


    os.close(slave_fd)
    decoder = codecs.getincrementaldecoder('utf-8')('replace')     # a character can span two reads

    read = left = False
    try:
        while True:
            # Nobody left to choose or to read: closing the terminal ends it. Any other command goes on
            if left and (is_picker or (marks and (marks / 'open').exists())):
                break
            r, _, _ = select.select([master_fd], [], [], 0.05)
            if r:
                try:
                    data = os.read(master_fd, 4096)
                except OSError:
                    break
                if not data:
                    break
                ws.send(decoder.decode(data))

            # Forward input from browser to PTY
            try:
                inp = ws.receive(timeout=0)
                if isinstance(inp, bytes):
                    said = json.loads(inp)
                    left = left or bool(said.get('left'))       # closed with ×
                    if 'rows' in said:
                        _pty_size(master_fd, said)
                elif inp:
                    os.write(master_fd, inp.encode('utf-8'))
            except ConnectionClosed:
                left = True
            except Exception:
                pass

            if proc.poll() is not None:
                # Drain remaining output
                try:
                    while True:
                        r2, _, _ = select.select([master_fd], [], [], 0.1)
                        if not r2:
                            break
                        data = os.read(master_fd, 4096)
                        if data:
                            ws.send(decoder.decode(data))
                except OSError:
                    pass
                break
    finally:
        try:
            os.close(master_fd)
        except OSError:
            pass
        proc.wait()
        if marks:
            read = (marks / 'read').exists()
            shutil.rmtree(marks, ignore_errors=True)
        if is_tw:
            _apps_forget()      # what's installed changed

    if read:
        ws.send('\r\n[read]\r\n')
    elif not shell_mode:
        ws.send('\r\n[done]\r\n')

@app.route('/')
def index():
    """Serve the main HTML page"""
    return send_from_directory('.', 'index.html')

_ORIGIN_HOST = re.compile(r'[A-Za-z0-9.-]+(:\d{1,5})?')

def _nb_origin():
    """nb-web's origin (scheme://host[:port]) from the `nb` annotation launcher, or None.
    Strictly validated: it goes into a CSP header and the embed page's postMessage target."""
    from urllib.parse import urlsplit
    template = (_load_settings().get('annotation_launchers') or {}).get('nb') or ''
    try:
        parts = urlsplit(template.replace('{value}', ''))
    except ValueError:
        return None
    if parts.scheme not in ('http', 'https') or not _ORIGIN_HOST.fullmatch(parts.netloc or ''):
        return None
    return f'{parts.scheme}://{parts.netloc.lower()}'

@app.route('/embed-add')
@app.route('/embed-edit')
def embed_add():
    """tw-web's own Add dialog for nb-web to frame (tw-nb-interop M6): the task is added
    here, with tw-web's endpoint and hooks; the page posts the new uuid to nb-web, which
    makes the task's note. /embed-edit?uuid= is the same page in Edit mode. Only nb-web (the
    `nb` launcher's origin) may frame it."""
    origin = _nb_origin()
    html = Path('embed-add.html').read_text().replace('__NB_ORIGIN__', json.dumps(origin))
    resp = Response(html, mimetype='text/html')
    resp.headers['Content-Security-Policy'] = "frame-ancestors 'self'" + (f' {origin}' if origin else '')
    resp.headers['Cache-Control'] = 'no-store'
    return resp

# Only top-level app assets are served — never subfolders, dotfiles, source,
# settings or logs (security review S7). A new asset of these types needs no
# change here. The one subfolder is images/: one level, lowercase names, image
# files only (help plan step 5: help's pictures, later the logos).
_ASSET_EXTS = {'.html', '.js', '.css', '.png', '.svg', '.ico', '.woff', '.woff2', '.webmanifest'}
_ASSET_NAMES = {'manifest.json'}
_NOT_ASSETS = {'rollup.cm.config.js', 'playwright.config.js', 'codemirror-entry.js'}  # build/dev files

_IMAGE_RE = re.compile(r'images/[a-z0-9][a-z0-9_-]*\.(png|svg|jpg|webp)')

def _is_asset(filename):
    if _IMAGE_RE.fullmatch(filename):
        return True
    if '/' in filename or '\\' in filename or filename.startswith('.') or filename in _NOT_ASSETS:
        return False
    return filename in _ASSET_NAMES or Path(filename).suffix.lower() in _ASSET_EXTS

@app.route('/<path:filename>')
def static_files(filename):
    """Serve app assets (HTML, JS, CSS, images) from the repo root."""
    if not _is_asset(filename):
        return jsonify({'success': False, 'error': 'Not found'}), 404
    return send_from_directory('.', filename)

@app.route('/api/tasks/dated')
def get_dated_tasks():
    """Tasks with any of scheduled, due, wait or until, for the Agenda and Calendar, which place
    each at its one effective date (TW.edate; tw:docs/tw-web-edate-plan.md). Under Pending, waiting
    tasks too: there they're what's coming up, not hidden (djp 2026-11-23)."""
    try:
        words, args = _task_filter_args(request.args, pending_with_waiting=True)
    except ValueError as e:
        return jsonify({'success': False, 'error': f'Invalid filter: {e}'}), 400
    result, keep = _filtered_export(words, args + ['(', 'scheduled.any:', 'or', 'due.any:', 'or', 'wait.any:', 'or', 'until.any:', ')'])
    if result['success']:
        try:
            return jsonify({'success': True, 'data': keep(_read_json(result['stdout']))})
        except json.JSONDecodeError as e:
            return jsonify({'success': False, 'error': f'JSON decode error: {str(e)}'}), 500
    return jsonify({'success': False, 'error': _task_error('Failed to retrieve dated tasks', result),
                    'stderr': result['stderr']}), 500

def _stderr_lines(result):
    """stderr's lines, less Taskwarrior's override notices (TASKRC, TASKDATA, rc.*): what a hook
    or task itself said."""
    return [l.rstrip() for l in (result.get('stderr') or '').splitlines()
            if l.strip() and not l.startswith(('TASKRC override', 'TASKDATA override', 'Configuration override'))]


def _task_error(message, result):
    """`message`, plus Taskwarrior's own reason (last stderr line that isn't an rc override notice),
    so a view says "Could not read include file …" instead of only "Failed to retrieve tasks"."""
    lines = [l.strip() for l in _stderr_lines(result)]
    return f'{message}: {lines[-1]}' if lines else message


_RC_WORD_RE = re.compile(r'rc[.:=]')


def _filter_words(expr):
    """A filter someone wrote, as argv. Raises ValueError if it can't be split, or would change task's settings.

    These words must only ever follow a command, one that takes nothing but a filter (_matching_uuids, _dash_run).
    task's command is the first word that can be one, wherever it stands, so before `export`, `execute …` in a
    filter ran a shell command: from any web page, as these are GETs (2026-12-26). After the command, `execute` or
    `done` is a word to look for. `export` itself won't do: it reads what follows it as a report's name."""
    words = shlex.split(expr)
    bad = next((w for w in words if _RC_WORD_RE.match(w)), None)
    if bad:
        raise ValueError(f'a filter can\'t change settings: {bad}')
    return words


_LIMIT_WORD_RE = re.compile(r'li(?:m(?:it?)?)?:(\d+)')


def _split_limit(words):
    """(The words without any limit:N, the last N or None). It counts the tasks that are left after tw-web's own
    terms, so it can't go to _matching_uuids."""
    found = [m for m in map(_LIMIT_WORD_RE.fullmatch, words) if m]
    return [w for w in words if not _LIMIT_WORD_RE.fullmatch(w)], int(found[-1][1]) if found else None


def _matching_uuids(words):
    """(The UUIDs of the tasks that match a filter, whatever their status, or None if it failed; task's result)."""
    r = run_task_command(['task', 'rc.context=none', 'rc.verbose=nothing', '_uuids', '('] + words + [')'], readonly=True)
    if not r['success'] and _stderr_lines(r):
        return None, r
    return set(r['stdout'].split()), r


def _filtered_export(words, args):
    """`task <args> export`, args being tw-web's own terms, and a function that keeps the tasks `words` matches."""
    uuids, (words, limit) = None, _split_limit(words)
    if words:
        uuids, r = _matching_uuids(words)
        if uuids is None:
            return r, None
    return (run_task_command(['task'] + args + ['export'], readonly=True),
            lambda tasks: [t for t in tasks if uuids is None or t['uuid'] in uuids][:limit])


def _task_filter_args(params, pending_with_waiting=False):
    """(the words of the filter, tw-web's own terms) for a task-list read (/api/tasks, /api/tasks/dated), for
    _filtered_export: the words never go before `export` (_filter_words).

    rawfilter= is a whole TW expression: it replaces context, and goes with status= (ids, OR'd) unless it
    names a status itself or the tasks by uuid (_names_status; dev task 145). Otherwise context= (a
    context name) and status=, AND'd. Every read says rc.context=none: in 2.6.2 `export`
    ignores the active context but reports apply it, and tw-web takes context only from the nav bar.
    Expressions are split like a shell would (shlex), so a context or raw filter with quotes and
    `or` reaches task as separate terms. Raises ValueError for a raw filter that can't be used.
    """
    raw = params.get('rawfilter', '').strip()
    args = ['rc.context=none']
    if raw:
        words = _filter_words(raw)
        if _names_status(words):
            return words, args
    else:
        words = _context_words(params)
    statuses = [s.strip() for s in params.get('status', 'pending').split(',') if s.strip()]
    # pending_with_waiting: the Agenda and Calendar show waiting tasks under Pending (/dated)
    if pending_with_waiting and 'pending' in statuses and 'waiting' not in statuses:
        statuses.append('waiting')
    return words, args + _build_task_filter(statuses)


# A filter term that says which status, or which tasks: status:x, status.not:x, +/-PENDING, uuid:…
_STATUS_TERM_RE = re.compile(r'\(*(status[.:]|uuid[.:]|[+-](PENDING|COMPLETED|DELETED|WAITING)\b)')


def _names_status(terms):
    return any(_STATUS_TERM_RE.match(t) for t in terms)


def _context_words(params):
    """The nav bar context's filter, or nothing."""
    context = params.get('context', '').strip()
    expr = _get_context_filters().get(context) if context else None
    if not expr:
        return []
    try:
        shlex.split(expr)
    except ValueError:
        return [expr]
    return _filter_words(expr)


# A tag name 2.6.2 reads as a `+tag`/`-tag` term. It takes others ($-13, a-b, 1x, a:b …) for
# description words, and in `modify` bare words replace the description, so those go as one
# whole-list `tags:` attribute, which takes any name. Erring narrow costs nothing: a plain name
# this misses still works through `tags:`.
_PLAIN_TAG_RE = re.compile(r'(?!\d)[\w.]+')
# What a tag can't hold: a comma splits the list; a space or `"` breaks task's own export
_BAD_TAG_RE = re.compile(r'[\s,"]')


def _tag_args(add, remove=(), current=None):
    """argv terms for a write's tag changes: `-t`/`+t`, or `tags:<the whole list>` when a name
    isn't a plain tag term. current: the task's tags now (modify). Raises ValueError for a name
    a tag can't hold."""
    add    = [str(t).strip() for t in add    if t and str(t).strip()]
    remove = [str(t).strip() for t in remove if t and str(t).strip()]
    bad = next((t for t in add if _BAD_TAG_RE.search(t)), None)
    if bad:
        raise ValueError(f'A tag can\'t contain a space, a comma or a quote: {bad}')
    if all(_PLAIN_TAG_RE.fullmatch(t) for t in add + remove):
        return [f'-{t}' for t in remove] + [f'+{t}' for t in add]
    tags = [t for t in (current or []) if t not in remove]
    tags += [t for t in add if t not in tags]
    return ['tags:' + ','.join(tags)]


def _build_task_filter(statuses):
    """TW filter args for status ids; several are OR'd in parentheses."""
    STATUS_MAP = {
        'pending':   'status:pending',
        'waiting':   'status:waiting',
        'completed': 'status:completed',
        'deleted':   'status:deleted',
        'recurring': RECURRING_FILTER,
    }
    parts = [STATUS_MAP[s] for s in statuses if s in STATUS_MAP]
    if not parts:
        parts = ['status:pending']

    if len(parts) == 1:
        return parts
    return ['('] + [p for pair in zip(parts, ['or'] * len(parts)) for p in pair][:-1] + [')']


@app.route('/api/tasks')
def get_tasks():
    """Get all pending tasks in JSON format.
    Query params: status (comma-separated), filter (text), context (name).
    rawfilter: a whole TW filter expression: replaces context; status too when it names one (_task_filter_args).
    """
    try:
        words, args = _task_filter_args(request.args)
    except ValueError as e:
        return jsonify({'success': False, 'error': f'Invalid filter: {e}'}), 400

    result, keep = _filtered_export(words, args)

    if result['success']:
        try:
            tasks = keep(_read_json(result['stdout']))
            warnings = [l for l in result['stderr'].splitlines() if l.strip()]
            if request.args.get('sort') == 'end':   # the Kanban Done lane: newest first
                tasks.sort(key=lambda x: x.get('end', ''), reverse=True)
            else:
                tasks.sort(key=lambda x: x.get('urgency', 0), reverse=True)
            out = {'success': True, 'tasks': tasks, 'warnings': warnings}
            if request.args.get('limit'):            # a page of them, and how many there are
                try:
                    limit  = max(1, int(request.args['limit']))
                    offset = max(0, int(request.args.get('offset', 0)))
                except ValueError:
                    return jsonify({'success': False, 'error': 'limit and offset are numbers'}), 400
                out.update(tasks=tasks[offset:offset + limit], total=len(tasks))
            return jsonify(out)
        except json.JSONDecodeError as e:
            return jsonify({
                'success': False,
                'error': f'JSON decode error: {str(e)}',
                'stdout': result['stdout'],
                'stderr': result['stderr']
            }), 500
    else:
        return jsonify({
            'success': False,
            'error': _task_error('Failed to retrieve tasks', result),
            'stderr': result['stderr']
        }), 500

def _parse_task_projects(output):
    """Parse `task projects` report into {full_name: count} dict.
    Reconstructs dotted full names from indented short names.
    """
    result = {}
    stack = []   # list of (indent, full_name)
    for raw in output.split('\n'):
        line = raw.rstrip()
        if not line:
            continue
        # Skip header, separator, summary line
        if re.match(r'^\s*-+', line) or re.match(r'^\s*Project\s+Tasks', line, re.I):
            continue
        if re.match(r'^\s*\d+\s+projects?', line, re.I):
            continue
        # Match: <indent><name><2+ spaces><count>
        m = re.match(r'^( *)(.*?)\s{2,}(\d+)\s*$', line)
        if not m:
            continue
        short = m.group(2).strip()
        if not short or short == '(none)':
            continue
        indent = len(m.group(1))
        count  = int(m.group(3))
        # Pop stack to parent level
        while stack and stack[-1][0] >= indent:
            stack.pop()
        full = (stack[-1][1] + '.' + short) if stack else short
        stack.append((indent, full))
        result[full] = count
    return result


@app.route('/api/projects')
def get_projects():
    """Return projects with pending-task counts parsed from `task projects`.
    ?active=1: only projects with pending tasks (alpha order).
    Without:   all known names via _projects, counts from pending.
    Returned list preserves alpha order; client sorts by count if needed.
    """
    active_only = request.args.get('active', '0') == '1'

    r = run_task_command(['task', 'rc.context=none', 'projects'], readonly=True)
    counts = _parse_task_projects(r['stdout']) if r['success'] else {}

    if active_only:
        names = sorted(counts.keys())
    else:
        r2 = run_task_command(['task', 'rc.context=none', 'rc.complete.all.projects=yes', '_projects'], readonly=True)
        all_names = sorted({p.strip() for p in r2['stdout'].split('\n') if p.strip()}) \
                    if r2['success'] else sorted(counts.keys())
        names = all_names

    projects = [{'name': n, 'count': counts.get(n, 0)} for n in names]
    return jsonify({'success': True, 'projects': projects})

@app.route('/api/tags')
def get_tags():
    """Get user-visible tags with pending-task counts.
    ?all=1: all tags including completed/deleted (no counts, names only via rc.complete.all.tags).
    Default: pending tags with counts derived from a pending export.
    Active-mode sidebar uses client-side counts from tw-tasks-loaded event instead.
    """
    all_tags = request.args.get('all', '0') == '1'
    if all_tags:
        result = run_task_command(['task', 'rc.context=none', 'rc.complete.all.tags=yes', '_tags'], readonly=True)
        if result['success']:
            tags = sorted({t.strip() for t in result['stdout'].split('\n')
                           if t.strip() and t.strip() not in TW_VIRTUAL_TAGS})
            counts = {t: 0 for t in tags}
            return jsonify({'success': True, 'tags': tags, 'counts': counts})
        return jsonify({'success': False, 'error': result['stderr']}), 500

    result = run_task_command(['task', 'rc.context=none', 'status:pending', 'export'], readonly=True)
    if result['success']:
        try:
            tasks = _read_json(result['stdout'] or '[]')
        except Exception:
            tasks = []
        counts = {}
        for t in tasks:
            for tag in (t.get('tags') or []):
                if tag and tag not in TW_VIRTUAL_TAGS:
                    counts[tag] = counts.get(tag, 0) + 1
        tags = sorted(counts.keys())
        return jsonify({'success': True, 'tags': tags, 'counts': counts})
    return jsonify({'success': False, 'error': result['stderr']}), 500

@app.route('/api/vtags')
def get_virtual_tags():
    """The virtual tags, with man task's descriptions, for the Tags sidebar.
    ?match=DUE,OVERDUE also gives {TAG: [uuid…]}: the tasks task says have each one (all
    statuses; the page intersects with what it shows). Unknown names are ignored, so nothing
    from the request reaches task but a name from TW_VIRTUAL_TAGS.
    """
    tags = [{'name': n, 'description': d, 'deprecated': n in TW_VIRTUAL_DEPRECATED}
            for n, d in sorted(TW_VIRTUAL_TAG_HELP.items())]
    out = {'success': True, 'tags': tags, 'names': sorted(TW_VIRTUAL_TAGS)}
    wanted = dict.fromkeys(n.strip() for n in request.args.get('match', '').split(','))
    names = [n for n in wanted if n in TW_VIRTUAL_TAGS]
    if names:
        out['uuids'] = {}
        for name in names:
            result = run_task_command(['task', 'rc.context=none', f'+{name}', '_uuids'], readonly=True)
            if not result['success']:
                return jsonify({'success': False,
                                'error': _task_error(f'Failed to read +{name}', result)}), 500
            out['uuids'][name] = result['stdout'].split()
    return jsonify(out)

_HOLIDAY_RE = re.compile(r'^holiday\.([^.=]+)\.(name|date|start|end|type|region|kind|at)=(.*)$')
_DATEFMT_PARTS = {'Y': r'(?P<Y>\d{4})', 'y': r'(?P<y>\d{2})', 'M': r'(?P<M>\d{2})',
                  'm': r'(?P<M>\d{1,2})', 'D': r'(?P<D>\d{2})', 'd': r'(?P<D>\d{1,2})'}


def _holiday_date_parser(fmt):
    """dateformat.holiday (2.6.2's letters Y y M m D d; anything non-alphabetic is literal)
    → a function from a value to YYYYMMDD, or None when the value doesn't fit."""
    if any(ch.isalpha() and ch not in _DATEFMT_PARTS for ch in fmt):
        return lambda v: None
    rx = re.compile('^' + ''.join(_DATEFMT_PARTS.get(ch, re.escape(ch)) for ch in fmt) + '$')
    def parse(value):
        m = rx.match(value.strip())
        if not m:
            return None
        g = m.groupdict()
        year = int(g['Y']) if g.get('Y') else 2000 + int(g.get('y') or 0)
        try:
            return datetime(year, int(g['M']), int(g['D'])).strftime('%Y%m%d')
        except (KeyError, TypeError, ValueError):
            return None
    return parse


@app.route('/api/holidays')
def get_holidays():
    """The CLI's holidays: holiday.<key>.name with .date (or .start/.end), as `task calendar`
    shows them. tw-events writes them and adds .type/.region; its moon phases and seasons are
    holiday entries too, with .kind (moon, season, clock, mine: your own events; else holiday) and .at
    (the moment, UTC).
    tw-web never fetches or computes them.
    ?start=YYYYMMDD&end=YYYYMMDD (inclusive, both optional) keeps those that overlap."""
    start, end = request.args.get('start', ''), request.args.get('end', '')
    if any(v and not re.fullmatch(r'\d{8}', v) for v in (start, end)):
        return jsonify({'success': False, 'error': 'start and end are YYYYMMDD'}), 400
    result = run_task_command(['task', 'rc.context=none', '_show'], readonly=True)
    if not result['success']:
        return jsonify({'success': False, 'error': _task_error('Failed to read holidays', result)}), 500
    fmt, entries = 'YMD', {}
    for line in result['stdout'].splitlines():
        if line.startswith('dateformat.holiday='):
            fmt = line.split('=', 1)[1].strip() or 'YMD'
        m = _HOLIDAY_RE.match(line)
        if m:
            entries.setdefault(m.group(1), {})[m.group(2)] = m.group(3).strip()
    parse = _holiday_date_parser(fmt)
    out = []
    for e in entries.values():
        first = parse(e.get('start') or e.get('date') or '')
        last = parse(e.get('end') or e.get('date') or '') or first
        if not first or not e.get('name') or last < first:
            continue
        if (start and last < start) or (end and first > end):
            continue
        out.append({'start': first, 'end': last, 'title': e['name'],
                    'type': e.get('type', ''), 'region': e.get('region', ''),
                    'kind': e.get('kind') or 'holiday', 'at': e.get('at', '')})
    out.sort(key=lambda h: (h['start'], h['title']))
    return jsonify({'success': True, 'holidays': out})

@app.route('/api/extension/info')
def extension_info():
    """Return install path for the bundled Firefox extension."""
    manifest = Path(__file__).parent / 'firefox' / 'manifest.json'
    return jsonify({'manifest_path': str(manifest), 'exists': manifest.exists()})

_START_TIME = time.time()

@app.route('/api/health')
def server_health():
    """Return server uptime and basic TW stats."""
    import signal as _signal
    uptime = int(time.time() - _START_TIME)
    tw = run_task_command(['task', 'rc.context=none', 'status:pending', 'count'], readonly=True)
    count = tw['stdout'].strip() if tw['success'] else '?'
    ver   = run_task_command(['task', '_version'], readonly=True)
    version = ver['stdout'].strip() if ver['success'] else '?'
    return jsonify({
        'uptime_seconds': uptime,
        'pending_count': count,
        'tw_version': version,
    })

@app.route('/api/ping')
def server_ping():
    """The page's "is the server there?": cheap, runs no task command."""
    return jsonify({'ok': True, 'termux': _is_termux(os.environ), 'started': _START_TIME,
                    'stamp': _tasks_stamp()})

# ── tw-nb-interop M7 (a): what of nb is here, asked before acting (djp 2026-11-04) ─────────
# The phone's scenarios: tw-web local with nb-web over Tailscale, with nb + Documents, with nb
# alone. Each feature asks this (and TW.nbHealth, which probes nb-web from the browser: the
# launcher is the browser's address) instead of finding out by failing.

def _nb_web_url():
    """nb-web's base address from the `nb` annotation launcher, or '' when that's not a web one."""
    from urllib.parse import urlsplit, urlunsplit
    template = (_load_settings().get('annotation_launchers') or {}).get('nb') or ''
    try:
        parts = urlsplit(template.replace('{value}', ''))
    except ValueError:
        return ''
    if parts.scheme not in ('http', 'https') or not _ORIGIN_HOST.fullmatch(parts.netloc or ''):
        return ''
    return urlunsplit((parts.scheme, parts.netloc.lower(), parts.path or '/', '', ''))


@app.route('/api/nb/health')
def nb_health():
    """nb, the nb-plugin tw, a tasknotes notebook, the ~/.task/notes link (the read-only
    view's way in), termux-open (Android: Documents opens a note), and nb-web's address."""
    home = Path.home()
    nb_root = Path(os.environ.get('NB_DIR') or home / '.nb')
    notes = Path(os.environ.get('TW_TASK_DIR') or home / '.task') / 'notes'
    notes_ok = notes.is_dir()                                # a link must resolve
    return jsonify({
        'nb':          {'ok': bool(shutil.which('nb'))},
        'plugin':      {'ok': (nb_root / '.plugins' / 'tw.nb-plugin').exists()},
        'tasknotes':   {'ok': (nb_root / 'tasknotes').is_dir()},
        'notes':       {'ok': notes_ok, 'path': str(notes.resolve()) if notes_ok else ''},
        'termux_open': {'ok': bool(shutil.which('termux-open') or (_documents_app() and shutil.which('am')))},
        'nb_web_url':  _nb_web_url(),
    })


# A task's note when nb-web doesn't answer (M7 step 3, djp 2026-11-04): termux-open hands it to
# Documents (Android), else tw-web shows it read-only. Only notes in tasknotes: tw-web has no
# login and may listen on Tailscale, so never another notebook, a dotfile, an encrypted note, a
# folder or a path out of it; a numeric id (tasks:5) needs nb itself.
_NOTE_MAX = 1_000_000


def _tasknote_file(value):
    """(path, selector, None) for an `nb:` annotation value naming a note in tasknotes, else
    (None, None, (message, status))."""
    v = str(value or '').strip()
    notebook, sep, rel = v.partition(':')
    if not sep:
        notebook, rel = 'tasknotes', v                      # bare: tasknotes (M1)
    if not rel:
        return None, None, ('no note named', 400)
    if notebook != 'tasknotes':
        return None, None, (f'only notes in tasknotes: open here, not {notebook}:', 403)
    parts = rel.split('/')
    if rel.startswith('/') or any(x in ('', '.', '..') or x.startswith('.') for x in parts):
        return None, None, ('not a note in tasknotes', 403)
    if rel.isdigit():
        return None, None, ('a numeric id needs nb itself', 404)
    root = Path(os.environ.get('NB_DIR') or Path.home() / '.nb') / 'tasknotes'
    for cand in (root / rel, root / (rel + '.md')):
        try:
            real = cand.resolve()
            real.relative_to(root.resolve())
        except (OSError, ValueError):
            return None, None, ('not a note in tasknotes', 403)
        if real.is_file():
            if real.name.endswith('.enc') or real.stat().st_size > _NOTE_MAX:
                return None, None, ('not readable here (encrypted, or too big)', 403)
            return real, 'tasknotes:' + str(real.relative_to(root.resolve())), None
    return None, None, ('no such note on this device', 404)


@app.route('/api/nb/note')
def nb_note_read():
    path, selector, err = _tasknote_file(request.args.get('value', ''))
    if err:
        return jsonify({'success': False, 'error': err[0]}), err[1]
    return jsonify({'success': True, 'selector': selector, 'name': path.name,
                    'text': path.read_text(errors='replace')})


# Documents (nb Docs, or Fossify's): a note opens through the tasknotes folder Documents was
# given (+ → Open folder → Termux → .nb/tasknotes), by its address in Termux's documents
# provider, so Documents reads it with its own access (djp 2026-11-05). termux-open hands a
# Termux file to another app only with allow-external-apps=true: without it Documents got
# nothing and closed. termux-open stays the way for anything else.
# nb Docs first (the fork, rebranded: io.github.linuxcaffe.nbdocs, 2026-11-05), then Fossify's own.
# The activity keeps Fossify's class name in all of them (nb Docs kept Fossify's code package).
_DOCUMENTS_APPS = ('io.github.linuxcaffe.nbdocs', 'io.github.linuxcaffe.nbdocs.debug',
                   'org.fossify.documents.debug', 'org.fossify.documents')
_DOCUMENTS_OPEN = 'org.fossify.documents.activities.DocumentOpenActivity'
_documents_found = None

def _documents_app():
    """The installed Documents package, or ''. Asked once (pm, Android only)."""
    global _documents_found
    if _documents_found is None:
        _documents_found = ''
        if shutil.which('pm'):
            try:
                # every package: a filter is a substring, and nb Docs' id doesn't contain Fossify's
                out = subprocess.run(['pm', 'list', 'packages'], capture_output=True,
                                     text=True, timeout=10, stdin=subprocess.DEVNULL).stdout
            except (OSError, subprocess.SubprocessError):
                out = ''
            have = {line.split(':', 1)[-1].strip() for line in out.splitlines()}
            _documents_found = next((a for a in _DOCUMENTS_APPS if a in have), '')
    return _documents_found

def _documents_argv(path):
    from urllib.parse import quote
    root = (Path(os.environ.get('NB_DIR') or Path.home() / '.nb') / 'tasknotes').resolve()
    uri = (f'content://com.termux.documents/tree/{quote(str(root), safe="")}'
           f'/document/{quote(str(path), safe="")}')
    return ['am', 'start', '-a', 'android.intent.action.VIEW', '-t', 'text/markdown', '-d', uri,
            '-n', f'{_documents_app()}/{_DOCUMENTS_OPEN}']

@app.route('/api/nb/open', methods=['POST'])
def nb_note_open():
    path, _, err = _tasknote_file((request.get_json(silent=True) or {}).get('value', ''))
    if err:
        return jsonify({'success': False, 'error': err[0]}), err[1]
    app = ''
    if _documents_app() and shutil.which('am'):
        argv = _documents_argv(path)
        app = 'nb Docs' if _documents_app().startswith('io.github.linuxcaffe.nbdocs') else 'Documents'
    elif shutil.which('termux-open'):
        argv = ['termux-open', str(path)]
    else:
        return jsonify({'success': False, 'error': 'no termux-open here (Android only)'}), 409
    subprocess.Popen(argv, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return jsonify({'success': True, 'app': app})     # the app it opened in, for the card to name


def _restart_soon():
    """Exit the serving process with code 3 after the response has gone out: Werkzeug's reloader
    (the parent process) then starts a fresh one, as it does when a file changes."""
    threading.Timer(0.3, os._exit, (3,)).start()

@app.route('/api/server/restart', methods=['POST'])
def server_restart():
    """Restart the server: new code, cleared state. The reloader's parent keeps the port and its
    environment, so the page reconnects on its own after a few seconds."""
    if os.environ.get('WERKZEUG_RUN_MAIN') != 'true':
        return jsonify({'success': False, 'error': 'Not running under the reloader: restart it by hand'}), 409
    _restart_soon()
    return jsonify({'success': True})

# ── Updates (the menu's pill): tw-web's own git checkout ─────────────────────
# The server fetches its upstream now and then; /api/version says how far behind it is, and
# /api/update pulls (fast-forward only, on main, with no local edits, so work in progress is safe).
_WEB_DIR = Path(__file__).resolve().parent
UPDATE_CHECK_EVERY = 3600
STALE_AFTER = 3 * 3600      # checks failing for this long are told; less is a phone out of reach for a while
# checked, ok: the last check. good: the last one that worked. failing: the first of the failures since
_update_state = {'checked': None, 'ok': None, 'good': None, 'failing': None}

def _web_git(*args, timeout=TASK_TIMEOUT):
    try:
        r = subprocess.run(['git', '-C', str(_WEB_DIR), *args], capture_output=True, text=True, timeout=timeout)
    except (OSError, subprocess.SubprocessError):
        return None
    return r.stdout.strip() if r.returncode == 0 else None

def _fetch_web():
    """Fetch tw-web's upstream (network). True when it worked."""
    ok = _web_git('fetch', '-q', timeout=FETCH_TIMEOUT) is not None
    now = time.time()
    _update_state.update(checked=now, ok=ok, **({'good': now, 'failing': None} if ok else
                                                {'failing': _update_state['failing'] or now}))
    return ok

def _stale_since():
    """When updates were last checked for, if checks have kept failing since; else None. Without it a
    failed check looks like "nothing new" (s5 2026-12-31)."""
    s = _update_state
    if not s['failing'] or s['checked'] - s['failing'] < STALE_AFTER:
        return None
    return s['good'] or s['failing']

def _version_info():
    described = _web_git('describe', '--tags', '--always')
    if described is None:
        return {'version': None, 'behind': 0, 'subjects': [], 'can_update': False,
                'reason': 'not a git checkout', 'checked': _update_state['checked'], 'stale_since': None}
    # v2.0.0-27-g5627e03 → v2.0.0-27 (the commit hash says nothing to a reader)
    version = re.sub(r'-g[0-9a-f]+$', '', described)
    branch = _web_git('rev-parse', '--abbrev-ref', 'HEAD') or ''
    behind = int(_web_git('rev-list', '--count', 'HEAD..@{u}') or 0)
    subjects = (_web_git('log', '--format=%s', '-20', 'HEAD..@{u}') or '').splitlines() if behind else []
    edits = _local_edits()
    ahead = int(_web_git('rev-list', '--count', '@{u}..HEAD') or 0)
    reason = ('' if branch == 'main' and edits == [] else
              f'on branch {branch}, not main' if branch != 'main' else 'there are local changes')
    help_only = bool(edits) and all(f.startswith(_SENDABLE) for f in edits)
    if reason and branch == 'main' and edits and not help_only:
        reason = 'there are local changes outside docs/help/'
    return {'version': version, 'behind': behind, 'subjects': subjects, 'can_update': not reason,
            'reason': reason, 'checked': _update_state['checked'], 'stale_since': _stale_since(), 'edits': edits,
            'can_send': branch == 'main' and help_only and ahead == 0}

# Help edits made on a station (djp edits help pages on the phone) can be sent home: anything
# else there is work in progress and blocks the update, as before.
_SENDABLE = 'docs/help/'

def _local_edits():
    """Tracked files changed in tw-web's checkout (untracked files don't block a pull)."""
    out = _web_git('diff', '--name-only', '--no-renames', 'HEAD')
    return out.splitlines() if out else []

def _update_check_due(checked, now):
    """By the clock: time.sleep runs on the monotonic clock, which stops while a phone sleeps, so a
    sleep of an hour took s5 more than three (2026-10-23)."""
    return checked is None or now - checked >= UPDATE_CHECK_EVERY

def _update_check_loop():
    time.sleep(60)
    while True:
        if _update_check_due(_update_state['checked'], time.time()):
            _fetch_web()
        time.sleep(60)

@app.route('/api/version')
def web_version():
    return jsonify(_version_info())

CHECK_AT_MOST_EVERY = 60

def _check_now():
    """Fetch now, unless a fetch ran in the last minute (whoever asked). The version info after."""
    checked = _update_state['checked']
    if checked is None or time.time() - checked >= CHECK_AT_MOST_EVERY:
        _fetch_web()
    return _version_info()

def _check_soon():
    """_check_now in the background, so a sync answers without waiting on the fetch."""
    threading.Thread(target=_check_now, daemon=True).start()

@app.route('/api/version/check', methods=['POST'])
def web_version_check():
    """Check for an update now (djp 2026-11-05): the hourly fetch made the pill up to an hour
    late. The phone's m-sync calls this on every run; tw-web's own Sync starts one."""
    return jsonify(_check_now())

@app.route('/api/update', methods=['POST'])
def web_update():
    """git pull --ff-only. The reloader restarts the server when Python files change; the page
    then reloads (and its service worker fetches the new shell)."""
    info = _version_info()
    if not info['can_update']:
        return jsonify({'success': False, 'error': f"Can't update: {info['reason']}"}), 409
    if _web_git('pull', '--ff-only', '-q', timeout=SYNC_TIMEOUT) is None:
        return jsonify({'success': False, 'error': 'git pull failed (offline, or not a fast-forward)'}), 502
    return jsonify({'success': True, 'version': _version_info()['version']})

@app.route('/api/update/send-edits', methods=['POST'])
def web_send_edits():
    """Send this station's help edits home, then update (djp 2026-11-25): commit them, rebase
    onto the upstream, push. Any failure puts the edits back as they were, uncommitted."""
    info = _version_info()
    if not info['can_send']:
        return jsonify({'success': False, 'error': f"Can't send: {info['reason'] or 'no help edits'}"}), 409
    if not _fetch_web():
        return jsonify({'success': False, 'error': 'git fetch failed (offline?)'}), 502
    start = _web_git('rev-parse', 'HEAD')
    files = info['edits']
    msg = f"Help: edits from {_station_name() or 'a station'}\n\n" + '\n'.join(files)
    if _web_git('commit', '-q', '-m', msg, '--', *files) is None:
        return jsonify({'success': False, 'error': 'git commit failed (is user.name set?)'}), 500
    mine = _web_git('rev-parse', 'HEAD')

    def put_back():
        # The edits commit on the old base, then HEAD back to where it was: the edits are left
        # in the tree, uncommitted. --hard is safe: only these help files differed from HEAD.
        _web_git('reset', '-q', '--hard', mine)
        _web_git('reset', '-q', start)

    if _web_git('rebase', '-q', '@{u}', timeout=SYNC_TIMEOUT) is None:
        _web_git('rebase', '--abort')
        put_back()
        return jsonify({'success': False, 'error': 'An update changes the same lines (a conflict): '
                        'your edits are still here; send them from a desktop'}), 409
    if _web_git('push', '-q', 'origin', 'HEAD:main', timeout=SYNC_TIMEOUT) is None:
        put_back()
        return jsonify({'success': False, 'error': 'git push failed (offline, or no push access): '
                        'your edits are still here'}), 502
    return jsonify({'success': True, 'version': _version_info()['version'], 'sent': files})

@app.route('/api/server/stop', methods=['POST'])
def server_stop():
    """Shut down the Flask server. Kills the reloader parent via PID file."""
    import signal as _signal
    pid_file = _PID_FILE
    def _kill():
        time.sleep(0.15)
        if pid_file.exists():
            try:
                pid = int(pid_file.read_text().strip())
                os.kill(pid, _signal.SIGTERM)
                pid_file.unlink(missing_ok=True)
                return
            except (ValueError, ProcessLookupError):
                pid_file.unlink(missing_ok=True)
        # Fallback: kill process group so reloader parent dies too
        os.killpg(os.getpgid(os.getpid()), _signal.SIGTERM)
    threading.Thread(target=_kill, daemon=True).start()
    return jsonify({'success': True})

def _open_allowed(path, home):
    """Only real paths under $HOME (symlinks resolved), never .desktop launchers (S10)."""
    try:
        real = Path(path).resolve(strict=True)
    except OSError:
        return False
    home = Path(home).resolve()
    if real != home and home not in real.parents:
        return False
    return real.suffix.lower() != '.desktop'

@app.route('/api/open', methods=['POST'])
def open_file():
    """Open a local file or directory with xdg-open (server-side, local machine only)."""
    data = request.get_json(silent=True) or {}
    path = data.get('path', '').strip()
    if not path.startswith('/'):
        return jsonify({'success': False, 'error': 'Absolute path required'}), 400
    if not os.path.exists(path):
        return jsonify({'success': False, 'error': 'Path not found'}), 404
    if not _open_allowed(path, Path.home()):
        return jsonify({'success': False, 'error': 'Only files under your home directory can be opened'}), 403
    subprocess.Popen([_opener(), path])
    return jsonify({'success': True})

def _opener():
    """xdg-open, or on Termux (which has no xdg-open) termux-open."""
    if not shutil.which('xdg-open') and shutil.which('termux-open'):
        return 'termux-open'
    return 'xdg-open'

def _launch_argv(template, value):
    """Split the launcher template first, then substitute: the value is always ONE argument (S10)."""
    tokens = shlex.split(template)
    if tokens and tokens[0] == 'xdg-open':
        tokens[0] = _opener()      # the default 'file' launcher, on Termux
    if not any('{value}' in t for t in tokens):
        tokens.append('{value}')
    return [t.replace('{value}', value) for t in tokens]

@app.route('/api/launch', methods=['POST'])
def launch_annotation():
    """Dispatch an annotation label to a configured launcher command."""
    data  = request.get_json(silent=True) or {}
    label = data.get('label', '').strip().lower()
    value = data.get('value', '').strip()

    if not label or not value:
        return jsonify({'success': False, 'error': 'label and value required'}), 400

    # Reject shell metacharacters (belt and braces: no shell is involved) and
    # values that would read as an option to the launcher program.
    if value.startswith('-') or re.search(r'[;&|`$<>()\\\n]', value):
        return jsonify({'success': False, 'error': 'Invalid characters in value'}), 400

    launchers = _load_settings().get('annotation_launchers', {})
    template  = launchers.get(label)
    if not template:
        return jsonify({'success': False, 'error': f'No launcher configured for label: {label}'}), 404

    try:
        argv = _launch_argv(template, value)
        subprocess.Popen(argv)
        return jsonify({'success': True, 'cmd': shlex.join(argv)})
    except Exception as e:
        return jsonify({'success': False, 'error': str(e)}), 500

@app.route('/api/bookmark', methods=['POST'])
def add_bookmark():
    """Add a bookmark task: description=title, +bkmk tag, url annotated as bare URL."""
    data = request.get_json(silent=True) or {}
    title = data.get('title', '').strip()
    url   = data.get('url',   '').strip()
    if not title or not url:
        return jsonify({'success': False, 'error': 'title and url are required'}), 400

    args = ['task', 'add']
    if data.get('project'):
        args.append(f'project:{data["project"].strip()}')
    try:
        args += _tag_args(['bkmk'] + [t.lstrip('+') for t in (data.get('tags') or '').split()])
    except ValueError as e:
        return jsonify({'success': False, 'error': str(e)}), 400

    args += ['--', title]   # free text last, after `--` (S11)
    add_result = run_task_command(args)
    if not add_result['success']:
        return jsonify({'success': False, 'error': add_result['stderr']}), 500

    # Annotate the newly created task with the URL
    ann_result = run_task_command(['task', '+LATEST', 'annotate', '--', url])
    if not ann_result['success']:
        return jsonify({'success': False, 'error': ann_result['stderr']}), 500

    export_result = run_task_command(['task', '+LATEST', 'export'], readonly=True)
    try:
        task = _read_json(export_result['stdout'])[0]
        return jsonify({'success': True, 'task': task})
    except Exception:
        return jsonify({'success': True})

@app.route('/api/stats')
def get_stats():
    """Return the output of `task stats` for display in the UI"""
    result = run_task_command(['task', 'rc.context=none', 'stats'], readonly=True)
    return jsonify({'success': result['success'], 'output': result['stdout'], 'error': result['stderr']})

# Command mode tells a command from a filter with task's own vocabulary (bug 9), cached 30s
_commands_cache: dict = {}
_commands_cache_ts: float = 0.0

@app.route('/api/commands')
def get_commands():
    """task _commands (reports included, custom ones too), the aliases and what they stand for, and abbreviation.minimum;
    and whether `fzf` opens the picker here."""
    global _commands_cache, _commands_cache_ts
    if time.time() - _commands_cache_ts < 30:
        return jsonify(_commands_cache)
    def words(*args):
        r = run_task_command(['task', 'rc.context=none'] + list(args), readonly=True)
        return r['stdout'].split() if r['success'] else None
    commands = words('_commands')
    show = run_task_command(['task', 'rc.context=none', '_show'], readonly=True)
    aliases = dict(line[len('alias.'):].partition('=')[::2] for line in show['stdout'].splitlines()
                   if line.startswith('alias.')) if show['success'] else {}
    if commands is None:
        return jsonify({'success': False, 'error': 'task _commands failed'}), 500
    minimum = words('_get', 'rc.abbreviation.minimum') or ['2']
    _commands_cache = {'success': True, 'commands': commands, 'aliases': list(aliases), 'alias_values': aliases,
                       'abbreviation_minimum': int(minimum[0]) if minimum[0].isdigit() else 2,
                       'fzf': bool(_picker())}
    _commands_cache_ts = time.time()
    return jsonify(_commands_cache)

# ── Apps (Menu → Apps; tw:docs/tw-web-extensions-plan.md) ─────────────────────
# tw-web shows what `tw -l --json` says and installs nothing itself: Install, Update and Remove run
# the real tw in the console (_pty_argv, kind 'tw'), where it asks its own questions.
TW_NEEDS = '2.25.0'          # the first tw with -l --json
APPS_TIMEOUT = 25            # tw may fetch the registry
APPS_CACHE = 60
_APP_NAME = re.compile(r'[A-Za-z0-9][A-Za-z0-9._-]{0,63}')
_apps_cache = {'at': 0.0, 'data': None}


def _tw():
    """tw's path: on PATH, or in ~/.task/scripts, where its installer puts it (as _gittw)."""
    found = shutil.which('tw')
    if found:
        return found
    candidate = Path.home() / '.task' / 'scripts' / 'tw'
    return str(candidate) if os.access(candidate, os.X_OK) else None


def _picker():
    """tw-fzf's path, found as tw is, or None: it needs fzf too."""
    if not shutil.which('fzf'):
        return None
    candidate = Path.home() / '.task' / 'scripts' / 'tw-fzf'
    return shutil.which('tw-fzf') or (str(candidate) if os.access(candidate, os.X_OK) else None)


def _apps_forget():
    _apps_cache['data'] = None


def _wait_for_sync(say):
    """Before a tw command (it may gittw pull): let a running sync finish. It doesn't keep the lock:
    a question left unanswered in the console would then hold up every sync. False: gave up."""
    if not _git_net_lock.acquire(blocking=False):
        say('Waiting for the running sync to finish…\r\n')
        if not _git_net_lock.acquire(timeout=SYNC_TIMEOUT):
            say('The sync is still running. Try again when it has finished.\r\n')
            return False
    _git_net_lock.release()
    return True


def _apps():
    """(answer, HTTP status) for /api/apps: tw's list, or that there's no tw, or that it's too old."""
    if _apps_cache['data'] and time.time() - _apps_cache['at'] < APPS_CACHE:
        return _apps_cache['data'], 200
    none = {'success': True, 'tw': None, 'usable': False, 'need': TW_NEEDS, 'apps': []}
    tw = _tw()
    if not tw:
        return none, 200
    r = run_command([tw, '-l', '--json'], timeout=APPS_TIMEOUT)
    try:
        d = _read_json(r['stdout']) if r['success'] else None
    except ValueError:
        d = None
    if not isinstance(d, dict) or not isinstance(d.get('apps'), list):
        # An older tw ignores --json; a program that isn't ours has another version line
        v = run_command([tw, '--version'])
        m = re.search(r'^tw v(\d[\w.]*)', v['stdout'], re.M)
        if not m:
            return none, 200
        numbers = lambda s: tuple(int(n) for n in re.findall(r'\d+', s))
        if numbers(m.group(1)) < numbers(TW_NEEDS):
            return {**none, 'tw': m.group(1)}, 200
        why = (r['stderr'].strip().splitlines() or ['no list'])[-1]
        return {'success': False, 'error': f'tw -l --json failed: {why}'}, 502
    apps = []
    for a in d['apps']:
        if not isinstance(a, dict) or not _APP_NAME.fullmatch(str(a.get('name') or '')):
            continue
        repo = str(a.get('repo') or '')
        apps.append({**a, 'repo': repo if re.match(r'https?://', repo) else None})
    data = {**d, 'success': True, 'usable': True, 'need': TW_NEEDS, 'apps': apps}
    if data.get('registry'):
        _apps_cache.update(at=time.time(), data=data)
    return data, 200


@app.route('/api/apps')
def get_apps():
    """The fleet, as `tw -l --json` tells it. tw null: not installed; usable false: too old (need)."""
    data, status = _apps()
    return jsonify(data), status


@app.route('/api/apps/readme/<name>')
def get_app_readme(name):
    """An installed app's README, by its name in the list: the file tw names, if it's a markdown
    file in ~/.task/docs (links followed). No request text is joined into a path."""
    data, _ = _apps()
    entry = next((a for a in data.get('apps', []) if a['name'] == name), None)
    docs = (Path.home() / '.task' / 'docs').resolve()
    path = Path(str((entry or {}).get('readme') or '/')).expanduser().resolve()
    if path.suffix != '.md' or docs not in path.parents or not path.is_file():
        return jsonify({'success': False, 'error': 'No README here for that app'}), 404
    return jsonify({'success': True, 'name': name, 'repo': entry['repo'],
                    'markdown': path.read_text(encoding='utf-8', errors='replace')})


# ── Help (tw:docs/tw-web-help-plan.md) ────────────────────────────────────────
# Pages are markdown files under docs/help/, served only by name from the index
# built from their front matter: no request text is ever joined into a path.
_HELP_DIR = Path(__file__).resolve().parent / 'docs' / 'help'
_HELP_TABS = {  # tab -> folder under docs/help/ ('' = docs/help itself)
    'keys': '', 'tw-web': 'tw-web', 'commands': 'taskwarrior/commands', 'taskwarrior': 'taskwarrior',
}
_HELP_NAME = re.compile(r'[a-z0-9_-]{1,64}')


def _help_front(text):
    """(front-matter dict, body) of a help page. Values may be JSON-quoted."""
    m = re.match(r'---\n(.*?)\n---\n', text, re.S)
    if not m:
        return {}, text
    front = {}
    for line in m.group(1).splitlines():
        k, sep, v = line.partition(':')
        if not sep:
            continue
        v = v.strip()
        if v.startswith('"'):
            try:
                v = json.loads(v)
            except ValueError:
                v = v.strip('"')
        front[k.strip()] = v
    return front, text[m.end():]


def _help_index():
    """{tab: {name: {title, category, summary, path}}} from the files on disk."""
    index = {}
    for tab, folder in _HELP_TABS.items():
        pages = {}
        base = _HELP_DIR / folder if folder else _HELP_DIR
        files = [base / 'keys.md'] if tab == 'keys' else sorted(base.glob('*.md'))
        for f in files:
            if not f.is_file() or not _HELP_NAME.fullmatch(f.stem):
                continue
            front, _ = _help_front(f.read_text(encoding='utf-8'))
            pages[f.stem] = {'title': front.get('title') or f.stem,
                             'category': front.get('category', ''),
                             'summary': front.get('summary', ''), 'path': f}
        index[tab] = pages
    return index


def _help_categories():
    try:
        return json.loads((_HELP_DIR / 'categories.json').read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return {}


@app.route('/api/help')
def get_help_index():
    """The help index: each tab's pages (name, title, category, summary) and category order."""
    index = _help_index()
    tabs = {tab: [{'name': n, **{k: v for k, v in p.items() if k != 'path'}} for n, p in pages.items()]
            for tab, pages in index.items()}
    return jsonify({'success': True, 'tabs': tabs, 'categories': _help_categories()})


@app.route('/api/help/page/<tab>/<name>')
def get_help_page(tab, name):
    """One help page's markdown (front matter removed), by tab and name from the index, and its
    `note:` (a caveat help.js shows above the page, as text)."""
    page = _help_index().get(tab, {}).get(name) if _HELP_NAME.fullmatch(name or '') else None
    if not page:
        return jsonify({'success': False, 'error': 'No such help page'}), 404
    front, body = _help_front(page['path'].read_text(encoding='utf-8'))
    return jsonify({'success': True, 'tab': tab, 'name': name, 'title': page['title'],
                    'category': page['category'], 'note': front.get('note', ''), 'markdown': body})


_help_commands_cache: dict = {}
_help_commands_ts: float = 0.0


def _parse_task_commands(text):
    """Rows of `task commands` (2.6.2): [{command, category, description}].
    Column spans come from the dashed rule under the header."""
    lines = text.splitlines()
    rule = next((i for i, l in enumerate(lines) if l.startswith('---')), None)
    if rule is None:
        return []
    spans = [(m.start(), m.end()) for m in re.finditer(r'-+', lines[rule])]
    if len(spans) < 3:
        return []
    rows = []
    for line in lines[rule + 1:]:
        if not line.strip():
            continue
        cells = [line[a:b].strip() for a, b in spans[:-1]] + [line[spans[-1][0]:].strip()]
        if cells[0]:
            rows.append({'command': cells[0], 'category': cells[1], 'description': cells[-1]})
        elif rows and cells[-1]:                     # a wrapped description
            rows[-1]['description'] += ' ' + cells[-1]
    return rows


@app.route('/api/help/commands')
def get_help_commands():
    """Every command `task commands` lists (custom reports too), with its category and description."""
    global _help_commands_cache, _help_commands_ts
    if time.time() - _help_commands_ts < 60:
        return jsonify(_help_commands_cache)
    r = run_task_command(['task', 'rc.context=none', 'rc.defaultwidth=0', 'rc.verbose=nothing',
                          'commands'], readonly=True)
    if not r['success']:
        return jsonify({'success': False, 'error': 'task commands failed'}), 500
    _help_commands_cache = {'success': True, 'commands': _parse_task_commands(r['stdout'])}
    _help_commands_ts = time.time()
    return jsonify(_help_commands_cache)

@app.route('/api/contexts')
def get_contexts():
    """Get all defined contexts, their filter definitions, and the active context."""
    filters = _get_context_filters()
    # Exclude cmx composite contexts (contain ':') — they're internal plumbing
    contexts = [k for k in filters if ':' not in k]

    active_result = run_task_command(['task', '_get', 'rc.context'], readonly=True)
    active = active_result['stdout'].strip() if active_result['success'] else ''

    return jsonify({'success': True, 'contexts': contexts, 'filters': filters, 'active': active})

def _warnings(result):
    """stderr's lines as a warnings list (a hook's notes), less the override notices."""
    return _stderr_lines(result)


def _write_error(result, fallback):
    """A failed write's reason: what the hook or task said, less the override notices."""
    return '\n'.join(_stderr_lines(result)) or result.get('stderr') or fallback

def _deferred(result):
    """The first command a hook spooled during this write, {'cmd', 'reason'} (CONVENTIONS §3), or None."""
    spooled = result.get('deferred', [])
    return spooled[0] if spooled else None

def _export_one(task_id):
    """The task as it is now, or None (read-only export)."""
    r = run_task_command(['task', task_id, 'export'], readonly=True)
    try:
        tasks = _read_json(r['stdout']) if r['success'] and r['stdout'].strip() else []
    except json.JSONDecodeError:
        tasks = []
    return tasks[0] if tasks else None

@app.route('/api/task/<task_id>', methods=['GET'])
def get_task(task_id):
    """Return a single task by UUID or ID (used for annotation refresh)."""
    if not _valid_task_id(task_id):
        return jsonify({'success': False, 'error': 'Invalid task ID'}), 400
    result = run_task_command(['task', task_id, 'export'], readonly=True)
    if not result['success'] or not result['stdout'].strip():
        return jsonify({'success': False, 'error': 'Task not found'}), 404
    try:
        tasks = _read_json(result['stdout'])
        if not tasks:
            return jsonify({'success': False, 'error': 'Task not found'}), 404
        return jsonify(tasks[0])
    except (json.JSONDecodeError, IndexError):
        return jsonify({'success': False, 'error': 'Failed to parse task'}), 500

@app.route('/api/task/<task_id>/start', methods=['POST'])
def start_task(task_id):
    """Start a task"""
    if not _valid_task_id(task_id):
        return jsonify({'success': False, 'message': 'Invalid task ID'}), 400
    args = [task_id, 'start']
    result = run_task_command(args, extra_env={'TW_PREFLIGHT_CMD': _console_cmd(args)})
    signals = _hook_signals(result, args)
    if signals.get('needs_pty'):
        return jsonify({'success': False, **signals})
    resp = {'success': result['success'],
            'message': result['stdout'] if result['success'] else result['stderr'],
            'warnings': _warnings(result), **signals}
    if result['success']:
        resp['task'] = _export_one(task_id)   # so the page can redraw the card (bug 7)
    return jsonify(resp)

@app.route('/api/task/<task_id>/stop', methods=['POST'])
def stop_task(task_id):
    """Stop a task"""
    if not _valid_task_id(task_id):
        return jsonify({'success': False, 'message': 'Invalid task ID'}), 400
    args = ['task', task_id, 'stop'] + _kb_leaving_started(_export_one(task_id))
    result = run_task_command(args)
    resp = {'success': result['success'],
            'message': result['stdout'] if result['success'] else result['stderr'],
            'warnings': _warnings(result), **_hook_signals(result, args)}
    if result['success']:
        resp['task'] = _export_one(task_id)
    return jsonify(resp)

@app.route('/api/task/<task_id>/done', methods=['POST'])
def complete_task(task_id):
    """Mark a task as done"""
    if not _valid_task_id(task_id):
        return jsonify({'success': False, 'message': 'Invalid task ID'}), 400
    args = [task_id, 'done']
    result = run_task_command(args, extra_env={'TW_PREFLIGHT_CMD': _console_cmd(args)})
    signals = _hook_signals(result, args)
    if signals.get('needs_pty'):
        return jsonify({'success': False, **signals})
    return jsonify({'success': result['success'],
                    'message': result['stdout'] if result['success'] else result['stderr'],
                    'warnings': _warnings(result), **signals})

@app.route('/api/task/<task_id>/revert', methods=['POST'])
def revert_task(task_id):
    """Revert a completed or deleted task back to pending"""
    if not _valid_task_id(task_id):
        return jsonify({'success': False, 'message': 'Invalid task ID'}), 400
    # completing dropped its start time: a task from Started comes back to the lane before
    args = ['task', task_id, 'modify', 'status:pending'] + _kb_leaving_started(_export_one(task_id))
    result = run_task_command(args)
    signals = _hook_signals(result, args)
    if result['success']:
        export_result = run_task_command(['task', task_id, 'export'], readonly=True)
        if export_result['success'] and export_result['stdout'].strip():
            try:
                tasks = _read_json(export_result['stdout'])
                if tasks:
                    return jsonify({'success': True, 'task': tasks[0], 'warnings': _warnings(result),
                                    **signals})
            except (json.JSONDecodeError, IndexError):
                pass
    return jsonify({
        'success': result['success'],
        'message': result['stdout'] if result['success'] else result['stderr'],
        'warnings': _warnings(result),
        **signals,
    })

@app.route('/api/task/<task_id>/delete', methods=['DELETE'])
def delete_task(task_id):
    """Delete a task"""
    if not _valid_task_id(task_id):
        return jsonify({'success': False, 'message': 'Invalid task ID'}), 400
    args = ['task', task_id, 'delete']
    result = run_task_command(args)
    return jsonify({'success': result['success'],
                    'message': result['stdout'] if result['success'] else result['stderr'],
                    'warnings': _warnings(result), **_hook_signals(result, args)})

# recurrence-overhaul's fields the editor sets: the rule, its type and end, and a template's
# wait, until and scheduled relative to its anchor (`due-604800s`)
RECUR_KEYS = ('r', 'type', 'rend', 'rwait', 'runtil', 'rscheduled')

# The four date fields, sent as typed (eom, friday, due-2d, 2026-12-20): task is the judge.
# 2.6.2 works a reference like wait:due-2d out once, left to right, against the values set so far
# in the same command (else the stored one), so a referenced date goes before the one that refers
# to it. A circle goes in the routes' own order, for task to decide.
DATE_FIELDS = ('due', 'scheduled', 'wait', 'until')
_DATE_REF = re.compile(r'\b(due|scheduled|sched|wait|until)\b')


def _date_args(data, present=lambda data, k: k in data):
    """The date fields present in data as task arguments ('wait:' clears), referenced first."""
    fields = [k for k in DATE_FIELDS if present(data, k)]
    refs = {k: {('scheduled' if m == 'sched' else m) for m in _DATE_REF.findall(str(data[k] or '').lower())}
                  & set(fields) - {k}
            for k in fields}
    ordered = []
    while fields:
        ready = next((k for k in fields if not refs[k] - set(ordered)), None)
        if ready is None:              # a circle: the rest as they are
            ordered += fields
            break
        ordered.append(ready)
        fields.remove(ready)
    return [f'{k}:{data[k]}' if data[k] else f'{k}:' for k in ordered]


def _export_one(ref):
    """One task's export by ID or UUID, or None."""
    r = run_task_command(['task', str(ref), 'export'], readonly=True)
    try:
        found = _read_json(r['stdout']) if r['success'] and r['stdout'].strip() else []
    except json.JSONDecodeError:
        return None
    return found[0] if found else None

def _parent_task(parent_id):
    """The deps field's `-ID` (this task blocks ID): (task ID's export, None), or (None, why not).
    ID must be a pending or waiting task."""
    try:
        parent_id = int(parent_id)
    except (TypeError, ValueError):
        return None, f'Invalid parent ID: {parent_id}'
    if parent_id < 1:
        return None, f'Invalid parent ID: {parent_id}'
    parent = _export_one(parent_id)
    if not parent:
        return None, f'Parent task {parent_id} not found'
    status = parent.get('status', '')
    if status not in ('pending', 'waiting'):
        return None, f'Parent task {parent_id} is {status} — cannot add deps to it'
    return {**parent, 'id': parent_id}, None

def _link_parent(parent, uuid):
    """Make parent depend on uuid (2.6.2's depends: adds to the list). [] or a warning."""
    r = run_task_command(['task', parent['uuid'], 'modify', f'depends:{uuid}'])
    if r['success']:
        return []
    why = ' '.join(_stderr_lines(r)) or 'task refused'
    return [f"Saved, but task {parent['id']} could not be made to wait for this one: {why}"]

@app.route('/api/task/<task_id>/modify', methods=['PUT'])
def modify_task(task_id):
    """Modify a task"""
    if not _valid_task_id(task_id):
        return jsonify({'success': False, 'message': 'Invalid task ID'}), 400

    data = request.get_json()
    modifications = []

    # The deps field's -ID: this task blocks ID. Checked before anything is written.
    parent = own = None
    if data.get('parent_id'):
        parent, err = _parent_task(data['parent_id'])
        if not err:
            own = _export_one(task_id)
            if not own:
                err = 'Task not found'
            elif own['uuid'] == parent['uuid']:
                err = f"−{parent['id']} is this task: a task can't wait for itself"
        if err:
            return jsonify({'success': False, 'error': err, 'message': err}), 400

    if 'description' in data and data['description']:
        modifications.append(f'description:{data["description"]}')

    tags_add, tags_remove = data.get('tags_add') or [], data.get('tags_remove') or []
    if tags_add or tags_remove:
        try:
            terms = _tag_args(tags_add, tags_remove)
            if terms and terms[0].startswith('tags:'):   # a whole list: it needs the tags now
                current = run_task_command(['task', task_id, 'export'], readonly=True)
                found = _read_json(current['stdout']) if current['success'] else []
                if not found:
                    return jsonify({'success': False, 'message': 'Task not found'}), 404
                terms = _tag_args(tags_add, tags_remove, found[0].get('tags'))
        except ValueError as e:
            return jsonify({'success': False, 'message': str(e), 'error': str(e)}), 400
        modifications += terms

    if 'priority' in data:
        modifications.append(f'priority:{data["priority"]}' if data['priority'] else 'priority:')

    if 'project' in data:
        modifications.append(f'project:{data["project"]}' if data['project'] else 'project:')

    if 'sched_duration' in data and data['sched_duration']:
        modifications.append(f'sched_duration:{data["sched_duration"]}')

    if 'due_duration' in data and data['due_duration']:
        modifications.append(f'due_duration:{data["due_duration"]}')

    if 'state' in data:
        modifications.append(f'state:{data["state"]}' if data['state'] else 'state:')

    # 2.6.2's depends:X adds to the list: clear it first, in the same modify, so the field's list
    # is the whole list (removing one in the dialog did nothing)
    if 'depends' in data:
        modifications.append('depends:')
        if data['depends']:
            modifications.append(f'depends:{data["depends"]}')


    modifications += _date_args(data)

    # Recurrence (recurrence-overhaul): the rule, its type and end, and a template's dates
    # relative to its anchor. The hook checks them all; an empty value clears.
    for key in RECUR_KEYS:
        if key in data:
            modifications.append(f'{key}:{data[key]}' if data[key] else f'{key}:')

    if modifications:
        args = ['task', task_id, 'modify'] + modifications
        result = run_task_command(args)
        signals = _hook_signals(result, args)
        if result['success']:
            linked = _link_parent(parent, own['uuid']) if parent else []
            export_result = run_task_command(['task', task_id, 'export'], readonly=True)
            if export_result['success'] and export_result['stdout'].strip():
                try:
                    task = _read_json(export_result['stdout'])
                    if task:
                        return jsonify({'success': True, 'message': result['stdout'], 'task': task[0],
                                        'warnings': (_warnings(result) or []) + _recurrence_warning(data.get('r'))
                                                    + linked,
                                        **signals})
                except (json.JSONDecodeError, IndexError) as e:
                    print(f"Error parsing task data: {e}")
                    return jsonify({'success': True, 'message': result['stdout'], 'task': None,
                                    'warnings': (_warnings(result) or []) + linked, **signals})

        return jsonify({
            'success': False,
            'error': _write_error(result, 'Failed to update task'),
            'task': None,
            'warnings': _warnings(result),
            **signals,
        })
    elif parent:
        linked = _link_parent(parent, own['uuid'])
        return jsonify({'success': not linked, 'message': f"Task {parent['id']} now waits for this one",
                        'error': linked[0] if linked else None, 'task': own, 'warnings': linked})
    else:
        return jsonify({'success': True, 'message': 'No changes to apply', 'task': None, 'warnings': []})

def _station_name():
    """This station's name (gittw.device); '' when it isn't named."""
    r = run_task_command(['task', '_get', 'rc.gittw.device'], readonly=True)
    name = r['stdout'].strip() if r['success'] else ''
    return name if re.fullmatch(r'[\w.-]{1,64}', name) else ''

def _runs_recurrence():
    """Whether this station makes recurring tasks: Taskwarrior 2.7 does (rc.recurrence.rules, which 2.6
    doesn't have), else recurrence-overhaul's add and modify hooks. A 2.6 station
    can run a few hooks of its own (mobilize's hooks.location: s5 has no recurrence), and there r is
    stored as a plain field and no template is made. Doesn't see hooks=off (reads override it)."""
    r = run_task_command(['task', '_get', 'rc.recurrence.rules'], readonly=True)
    if r['success'] and r['stdout'].strip().lower() in ('1', 'y', 'yes', 'on', 'true'):
        return True
    r = run_task_command(['task', '_get', 'rc.hooks.location'], readonly=True)
    loc = r['stdout'].strip() if r['success'] else ''
    hooks = Path(loc).expanduser() if loc else _task_dir() / 'hooks'
    return all(any(p.is_file() and os.access(p, os.X_OK) for p in hooks.glob(f'on-{event}_recurrence*'))
               for event in ('add', 'modify'))

def _recurrence_warning(r_value):
    """A note for a write that sets r on a station without the recurrence hook (djp 2026-11-24:
    recurring tasks are made on one station); [] otherwise. Never a refusal."""
    if not r_value or _runs_recurrence():
        return []
    here = _station_name() or 'This station'
    return [f"{here} doesn't run the recurrence hook: r is saved as a plain field and no template "
            "is made. Make recurring tasks on the station that runs it."]

@app.route('/api/station')
def station():
    """This station's name (gittw.device), for the menu footer, and whether it runs the recurrence
    hook (the editor's Recur line warns when it doesn't)."""
    return jsonify({'station': _station_name(), 'recurrence': _runs_recurrence()})

_INDICATOR_RE = re.compile(r'uda\.([^.=]+)\.(?:([^=]+)\.)?indicator=(.*\S.*)')
_TAG_INDICATOR_RE = re.compile(r'tag\.(.+)\.indicator=(.*\S.*)')

@app.route('/api/config', methods=['GET'])
def get_config():
    """Return current UI settings (settings.json > config.py > defaults), plus two of task's own,
    read-only here: priority_values (uda.priority.values), the order TW.sort uses, and indicators,
    {uda: {value: symbol}} from uda.<uda>.<value>.indicator, with uda.<uda>.indicator (what task's
    own reports show) under the value ''; and tag_indicators, {tag: symbol} from tag.<tag>.indicator."""
    r = run_task_command(['task', 'rc.context=none', '_show'], readonly=True)
    priorities, indicators, tag_indicators = '', {}, {}
    for line in r['stdout'].splitlines() if r['success'] else []:
        if line.startswith('uda.priority.values='):
            priorities = line.split('=', 1)[1].strip()
        m = _INDICATOR_RE.match(line)
        if m:
            indicators.setdefault(m.group(1), {})[m.group(2) or ''] = m.group(3).strip()
        m = _TAG_INDICATOR_RE.match(line)
        if m:
            tag_indicators[m.group(1)] = m.group(2).strip()
    return jsonify({**_load_settings(), 'priority_values': priorities, 'indicators': indicators,
                    'tag_indicators': tag_indicators})

@app.route('/api/config', methods=['POST'])
def set_config():
    """Write one or more settings to settings.json."""
    data = request.get_json(silent=True) or {}
    patch = {}
    for key, val in data.items():
        if key not in _SETTINGS_SCHEMA:
            return jsonify({'success': False, 'error': f'Unknown setting: {key!r}'}), 400
        meta = _SETTINGS_SCHEMA[key]
        try:
            coerce = meta.get('coerce') or (lambda v, t=meta['type']: t(v))
            coerced = coerce(val)
            if 'validate' in meta and not meta['validate'](coerced):
                return jsonify({'success': False, 'error': f'Invalid value for {key!r}'}), 400
            patch[key] = coerced
        except (ValueError, TypeError) as e:
            return jsonify({'success': False, 'error': str(e)}), 400
    try:
        _save_settings(patch)
    except Exception as e:
        return jsonify({'success': False, 'error': str(e)}), 500
    # Update in-memory globals so remaining requests in this process see the change
    global NOTIFICATION_TIMEOUT, KANBAN_COLUMNS
    if 'notification_timeout' in patch: NOTIFICATION_TIMEOUT = patch['notification_timeout']
    if 'kanban_columns'       in patch: KANBAN_COLUMNS       = patch['kanban_columns']
    return jsonify({'success': True, 'settings': patch})

@app.route('/api/kanban/columns')
def get_kanban_columns():
    """Return configured kanban column names (live from settings)"""
    return jsonify({'success': True, 'columns': _load_settings()['kanban_columns']})

@app.route('/api/kanban/order', methods=['GET'])
def get_kanban_order():
    """Return saved manual sort order: { col: [uuid, ...] }"""
    # Read raw file — _load_settings() only returns schema-defined keys
    try:
        if _SETTINGS_PATH.exists():
            raw = json.loads(_SETTINGS_PATH.read_text())
            return jsonify({'success': True, 'order': raw.get('kanban_order', {})})
    except Exception:
        pass
    return jsonify({'success': True, 'order': {}})

@app.route('/api/kanban/order', methods=['PUT'])
def set_kanban_order():
    """Save manual sort order for one column."""
    data  = request.get_json() or {}
    col   = data.get('col')
    order = data.get('order', [])
    if col is None:
        return jsonify({'success': False, 'error': 'col required'}), 400
    # Read the raw file: _load_settings() returns only schema keys, so every other lane's
    # order was lost on each save
    try:
        raw = json.loads(_SETTINGS_PATH.read_text()) if _SETTINGS_PATH.exists() else {}
    except Exception:
        raw = {}
    ko = dict(raw.get('kanban_order') or {})
    ko[col] = [str(u) for u in order]
    # Keep pending tasks only, in every lane: a completed or deleted one never comes back to a
    # lane's order (a reopened task goes after the placed ones, by urgency)
    r = run_task_command(['task', 'rc.context=none', 'status:pending', '_uuids'], readonly=True)
    if r['success']:
        pending = set(r['stdout'].split())
        ko = {k: [u for u in v if u in pending] for k, v in ko.items()}
    _save_settings({'kanban_order': ko})
    return jsonify({'success': True})

# Two Kanban lanes mean more than a state, by name (tests/test_kanban.py)
_KB_STARTED, _KB_DONE = 'started', 'done'

def _kb_leaving_started(task):
    """A task in Started that loses its start time (stop, an undone completion) goes to the lane
    before Started: the modification that says so, or none. Started means started."""
    if not task or task.get('state') != _KB_STARTED:
        return []
    cols = _load_settings()['kanban_columns']
    i = cols.index(_KB_STARTED) if _KB_STARTED in cols else 0
    return [f'state:{cols[i - 1]}' if i > 0 else 'state:']

@app.route('/api/kanban/move', methods=['POST'])
def kanban_move():
    """Move a card to a lane: one `task` call.
    Into `started` sets a start time (a started task keeps its own); out of it clears it.
    Into `done` completes the task; a completed task moved out is reopened into that lane."""
    data = request.get_json(silent=True) or {}
    uuid, to = str(data.get('uuid', '')), data.get('to')
    if not _valid_task_id(uuid):
        return jsonify({'success': False, 'error': 'Invalid task ID'}), 400
    if not isinstance(to, str) or (to and to not in _load_settings()['kanban_columns']):
        return jsonify({'success': False, 'error': f'Not a Kanban lane: {to!r}'}), 400
    task = _export_one(uuid)
    if not task:
        return jsonify({'success': False, 'error': 'Task not found'}), 404
    status = task.get('status')
    if status not in ('pending', 'completed'):
        return jsonify({'success': False, 'error': f'A {status} task has no Kanban lane'}), 400

    if to == _KB_DONE:
        if status == 'completed':
            return jsonify({'success': True, 'task': task})
        args = [uuid, 'done']
        result = run_task_command(args, extra_env={'TW_PREFLIGHT_CMD': _console_cmd(args)})
    else:
        mods = [f'state:{to}' if to else 'state:']
        if status == 'completed':
            mods += ['status:pending', 'end:']
        if to == _KB_STARTED:
            if status == 'completed' or not task.get('start'):
                mods.append('start:now')
        elif task.get('state') == _KB_STARTED and task.get('start') and status == 'pending':
            mods.append('start:')
        args = ['task', uuid, 'modify'] + mods
        result = run_task_command(args)
    signals = _hook_signals(result, args)
    if signals.get('needs_pty'):
        return jsonify({'success': False, **signals})
    resp = {'success': result['success'], 'warnings': _warnings(result), **signals}
    if result['success']:
        resp['task'] = _export_one(uuid)
    else:
        resp['error'] = _write_error(result, 'Failed to move the task')
    return jsonify(resp)

@app.route('/api/task/add', methods=['POST'])
def add_task():
    """Add a new task"""
    data = request.get_json()

    if not data.get('description'):
        return jsonify({'success': False, 'error': 'Description is required'}), 400

    # Validate parent_id before creating the task; capture existing deps for later merge
    parent_id = data.get('parent_id')
    parent_existing_deps = []
    if parent_id:
        parent, err = _parent_task(parent_id)
        if err:
            return jsonify({'success': False, 'error': err}), 400
        parent_id = parent['id']
        raw = parent.get('depends', [])
        parent_existing_deps = raw if isinstance(raw, list) else [u.strip() for u in raw.split(',') if u.strip()]

    args = ['task', 'add']

    if isinstance(data.get('tags'), list):
        try:
            args += _tag_args(data['tags'])
        except ValueError as e:
            return jsonify({'success': False, 'error': str(e)}), 400

    args += _date_args(data, lambda data, k: bool(data.get(k)))

    if data.get('priority'):
        args.append(f'priority:{data["priority"]}')

    if data.get('project'):
        args.append(f'project:{data["project"]}')

    if data.get('sched_duration'):
        args.append(f'sched_duration:{data["sched_duration"]}')

    if data.get('due_duration'):
        args.append(f'due_duration:{data["due_duration"]}')

    if data.get('state'):
        args.append(f'state:{data["state"]}')

    if data.get('depends'):
        args.append(f'depends:{data["depends"]}')


    # Recurrence (recurrence-overhaul): r makes the new task a template; the hook does the rest
    if data.get('r'):
        args += [f'{key}:{data[key]}' for key in RECUR_KEYS if data.get(key)]

    args += ['--', data['description']]   # free text last, after `--` (S11)
    create_result = run_task_command(args)
    signals = _hook_signals(create_result, args)
    if create_result['success']:
        export_result = run_task_command(['task', '+LATEST', 'export'], readonly=True)
        if export_result['success'] and export_result['stdout'].strip():
            try:
                task = _read_json(export_result['stdout'])
                if task:
                    new_uuid = task[0]['uuid']
                    warnings = (_warnings(create_result) or []) + _recurrence_warning(data.get('r'))

                    # Wire parent dep: make the new task a prerequisite of parent_id
                    if parent_id:
                        all_deps = ','.join(parent_existing_deps + [new_uuid])
                        mod = run_task_command(['task', str(parent_id), 'modify',
                                                f'depends:{all_deps}'])
                        if not mod['success']:
                            warnings = (warnings or []) + [
                                f'Task created but could not link to parent {parent_id}: '
                                + mod.get('stderr', '').strip()]

                    return jsonify({'success': True, 'message': 'Task created successfully',
                                    'task': task[0], 'warnings': warnings, **signals})
            except (json.JSONDecodeError, IndexError) as e:
                print(f"Error parsing task data: {e}")

    return jsonify({
        'success': create_result.get('success', False),
        'error': _write_error(create_result, 'Failed to create task'),
        'task': None,
        'warnings': _warnings(create_result),
        **signals,
    })

def _completed_uuids():
    """Uuids of every completed task, or None if task couldn't say."""
    r = run_task_command(['task', 'status:completed', '_uuids'], readonly=True)
    return set(r['stdout'].split()) if r['success'] else None

@app.route('/api/task/log', methods=['POST'])
def log_task():
    """Log a completed task via 'task log' — same args as add but marks done immediately."""
    data = request.get_json()
    if not data.get('description'):
        return jsonify({'success': False, 'error': 'Description is required'}), 400

    args = ['task', 'log']

    if isinstance(data.get('tags'), list):
        try:
            args += _tag_args(data['tags'])
        except ValueError as e:
            return jsonify({'success': False, 'error': str(e)}), 400
    args += _date_args({k: data.get(k) for k in ('due', 'scheduled')},
                       lambda data, k: bool(data.get(k)))
    if data.get('priority'):
        args.append(f'priority:{data["priority"]}')
    if data.get('project'):
        args.append(f'project:{data["project"]}')
    if data.get('sched_duration'):
        args.append(f'sched_duration:{data["sched_duration"]}')
    if data.get('due_duration'):
        args.append(f'due_duration:{data["due_duration"]}')

    args += ['--', data['description']]   # free text last, after `--` (S11)
    # Like add, return the task (a logged task is one added already completed), so a page can
    # use it; nb-web's embedded Add makes its note from the uuid (tw-nb-interop M6). +LATEST
    # doesn't see logged tasks, and the output's wording depends on the user's rc.verbose,
    # so: the one completed uuid that wasn't there before. None if that isn't exactly one.
    before = _completed_uuids()
    result = run_task_command(args)
    task = None
    if result['success'] and before is not None:
        new = (_completed_uuids() or set()) - before
        if len(new) == 1:
            export = run_task_command(['task', f'uuid:{new.pop()}', 'export'], readonly=True)
            try:
                found = _read_json(export['stdout']) if export['success'] else []
                task = found[0] if found else None
            except (json.JSONDecodeError, IndexError, KeyError):
                task = None
    return jsonify({'success': result['success'],
                    'error':   result.get('stderr', '') if not result['success'] else None,
                    'task': task,
                    'warnings': _warnings(result), **_hook_signals(result, args)})

@app.route('/api/task/<task_id>/annotate', methods=['POST'])
def annotate_task(task_id):
    """Add an annotation to an existing task."""
    if not _valid_task_id(task_id):
        return jsonify({'success': False, 'error': 'Invalid task ID'}), 400
    data = request.get_json() or {}
    text = (data.get('annotation') or '').strip()
    if not text:
        return jsonify({'success': False, 'error': 'Annotation text is required'}), 400
    args = ['task', task_id, 'annotate', '--', text]
    result = run_task_command(args)
    return jsonify({'success': result['success'],
                    'error':   result['stderr'] if not result['success'] else None,
                    **_hook_signals(result, args)})

@app.route('/api/task/<task_id>/annotation', methods=['DELETE'])
def delete_annotation(task_id):
    """Remove an annotation by matching its text."""
    if not _valid_task_id(task_id):
        return jsonify({'success': False, 'error': 'Invalid task ID'}), 400
    data = request.get_json() or {}
    text = (data.get('annotation') or '').strip()
    if not text:
        return jsonify({'success': False, 'error': 'Annotation text is required'}), 400
    args = ['task', task_id, 'denotate', '--', text]
    result = run_task_command(args)
    return jsonify({
        'success': result['success'],
        'error':   result['stderr'] if not result['success'] else None,
        **_hook_signals(result, args),
    })

@app.route('/api/task/<task_id>/annotation', methods=['PUT'])
def edit_annotation(task_id):
    """Edit an annotation: denotate old text, then annotate with new text."""
    if not _valid_task_id(task_id):
        return jsonify({'success': False, 'error': 'Invalid task ID'}), 400
    data = request.get_json() or {}
    old_text = (data.get('old_annotation') or '').strip()
    new_text = (data.get('new_annotation') or '').strip()
    if not old_text or not new_text:
        return jsonify({'success': False, 'error': 'old_annotation and new_annotation are required'}), 400
    args = ['task', task_id, 'denotate', '--', old_text]
    denotate = run_task_command(args)
    if not denotate['success']:
        return jsonify({'success': False, 'error': denotate['stderr'], **_hook_signals(denotate, args)})
    args = ['task', task_id, 'annotate', '--', new_text]
    annotate = run_task_command(args)
    return jsonify({
        'success': annotate['success'],
        'error':   annotate['stderr'] if not annotate['success'] else None,
        **_hook_signals(annotate, args),
    })

def _task_dir():
    """The task folder: the fleet's TW_TASK_DIR, else the TASKDATA task itself is told to use (a scratch
    server's, a test's), else ~/.task. Never ~/.task when the data is elsewhere: scratch servers did
    once, and every page-check run synced the real repo (2026-10-22)."""
    return Path(os.environ.get('TW_TASK_DIR') or os.environ.get('TASKDATA') or Path.home() / '.task')

def _gittw():
    """gittw's path: on PATH, or in the task dir's scripts/ (a widget-started server's PATH lacks it)."""
    found = shutil.which('gittw')
    if found:
        return found
    candidate = _task_dir() / 'scripts' / 'gittw'
    return str(candidate) if os.access(candidate, os.X_OK) else None

def _gittw_env():
    """gittw works on TW_TASK_DIR, else ~/.task: tell it the folder tw-web means."""
    return {'TW_TASK_DIR': str(_task_dir())}

# git's network work in the task folder, one at a time: the Sync dialog's fetch and a sync. Two
# fetches at once both write FETCH_HEAD, and a pull reading it then finds the branch twice ("fatal:
# Cannot rebase onto multiple branches", 2026-10-23). Taken before _data_lock, never inside it.
_git_net_lock = threading.Lock()

def _gittw_status(gittw, fetch=False):
    """gittw status --json: station, incoming by station, behind, stations last seen. None on failure."""
    args = [gittw, 'status'] + (['--fetch'] if fetch else []) + ['--json']
    if fetch:
        with _git_net_lock:
            r = run_command(args, timeout=FETCH_TIMEOUT, env=_gittw_env())
    else:
        r = run_command(args, timeout=TASK_TIMEOUT, env=_gittw_env())
    try:
        return _read_json(r['stdout']) if r['success'] else None
    except ValueError:
        return None

def _git_head(td):
    r = subprocess.run(['git', '-C', str(td), 'rev-parse', 'HEAD'], capture_output=True, text=True)
    return r.stdout.strip() if r.returncode == 0 else ''

def _pulled_since(td, old, own):
    """{station: commits} that arrived since old, by their Station: trailer; this station's own left out."""
    r = subprocess.run(['git', '-C', str(td), 'log', '--format=%(trailers:key=Station,valueonly,separator=%x2C)',
                        f'{old}..HEAD'], capture_output=True, text=True)
    out = {}
    if r.returncode == 0:
        for line in r.stdout.splitlines():
            name = line.strip().split(',')[0].strip() or '(untagged)'
            if name != own:
                out[name] = out.get(name, 0) + 1
    return out

# ── Automatic sync (gittw): soon after the server starts, a minute after the last write, every
# 15 minutes; after a failure (offline) every 5. A background thread (main block) checks every 15 s.
# Pages hear of incoming changes over SSE ({'type': 'synced', 'pulled': {station: n}}).
AUTO_SYNC_START, AUTO_SYNC_QUIET, AUTO_SYNC_EVERY, AUTO_SYNC_RETRY = 10, 60, 900, 300
_auto_sync = {'started': time.time(), 'last': None, 'last_ok': None, 'last_note': '', 'pending': None}

def _auto_sync_due(s, now):
    if not s['enabled']:
        return False
    if s['last'] is None:
        return now - s['started'] >= AUTO_SYNC_START
    since = now - s['last']
    if s['last_ok'] is False and since < AUTO_SYNC_RETRY:
        return False
    if s['pending'] is not None and now - s['pending'] >= AUTO_SYNC_QUIET:
        return True
    return since >= AUTO_SYNC_EVERY

def _auto_sync_enabled():
    return bool(_load_settings().get('sync_auto')) and bool(_gittw()) and (_task_dir() / '.git').exists()

_NETWORK_TROUBLE = re.compile(r'connection abort|connection reset|connection refused|timed out|'
                              r'could not resolve|network is unreachable|no route to host|read from remote host',
                              re.I)

def _sync_note(stderr, stdout='', returncode=1):
    """What a failed sync says went wrong, in one line. git ends with "Please make sure you have the
    correct access rights / and the repository exists" whatever the cause; the cause is above it.
    On s5 the note once read just "Pulling...": the network had dropped the connection (2026-10-22)."""
    progress = [l.strip() for l in (stdout or '').splitlines() if l.strip()]
    step = progress[-1].rstrip('.').lower() if progress else ''
    during = f' during the {step[:-3]}' if step in ('pulling', 'pushing') else ''
    if returncode is not None and returncode < 0:
        return f'stopped from outside{during} (signal {-returncode})'
    lines = [l.strip() for l in (stderr or '').splitlines() if l.strip()]
    generic = 'fatal: Could not read from remote repository.'
    for test in (lambda l: l.startswith('gittw:'),
                 lambda l: bool(_NETWORK_TROUBLE.search(l)),
                 lambda l: l.startswith(('ERROR:', 'error:')),
                 lambda l: l.startswith('ssh:'),
                 lambda l: l.startswith('fatal:') and l != generic):
        for line in lines:
            if test(line):
                return line[:200]
    if not lines and during:
        return f'stopped{during} with no error (the network dropped, or Android stopped it?)'
    return (lines or progress or [''])[-1][:200]

def _rebase_stopped(td):
    return any((td / '.git' / name).exists() for name in ('rebase-merge', 'rebase-apply'))

def _log_sync(kind, result, pulled):
    """One line per sync in the server's log (stderr: tw-web.log, or server.out on a phone); a failure
    adds everything gittw said, indented, and a success its warnings (gittw 0.3.5: a mirror refused). Until 2026-10-23 a failure showed only on screen."""
    stamp = time.strftime('%d/%b/%Y %H:%M:%S')
    if result['success']:
        got = ', '.join(f'{n} from {st}' for st, n in pulled.items()) or 'nothing new'
        said = [l for l in result['stderr'].splitlines() if l.strip()]    # gittw's warnings (a mirror)
        print(f'[{stamp}] sync ({kind}) ok: {got}' + ''.join(f'\n  {l}' for l in said),
              file=sys.stderr, flush=True)
        return
    note = _sync_note(result['stderr'], result['stdout'], result.get('returncode', 1))
    lines = [l for l in (result['stdout'] + '\n' + result['stderr']).splitlines() if l.strip()]
    print(f'[{stamp}] sync ({kind}) failed: {note}' + ''.join(f'\n  {l}' for l in lines),
          file=sys.stderr, flush=True)

def _sync_now(message='', kind='manual'):
    """One sync, alone (no task command runs meanwhile). Returns run_command's dict plus 'pulled'."""
    gittw, td = _gittw(), _task_dir()
    if not gittw:
        lines = []
        if message and (td / '.git').exists():
            with _data_lock.exclusive():
                cr = subprocess.run(['git', '-C', str(td), 'commit', '-a', '-m', message],
                                    capture_output=True, text=True)
            if cr.returncode == 0:
                lines.append(f'Committed: {message}')
        result = run_task_command(['task', 'sync'])
        if lines:
            result['stdout'] = '\n'.join(lines + [result['stdout']])
        _log_sync(kind, result, {})
        return {**result, 'pulled': {}}
    with _git_net_lock, _data_lock.exclusive():
        old = _git_head(td)
        result = run_command([gittw, 'sync'] + (['-m', message] if message else []), timeout=SYNC_TIMEOUT,
                             env=_gittw_env())
    pulled = {}
    if result['success'] and old:
        st = _gittw_status(gittw) or {}
        pulled = _pulled_since(td, old, own=st.get('station', ''))
    _auto_sync.update(last=time.time(), last_ok=result['success'],
                      last_note='' if result['success'] else
                      _sync_note(result['stderr'], result['stdout'], result.get('returncode', 1)))
    if result['success']:
        _auto_sync['pending'] = None
    _log_sync(kind, result, pulled)
    return {**result, 'pulled': pulled}

def _auto_sync_run():
    r = _sync_now(kind='auto')
    if r['success'] and r['pulled']:
        _sse_broadcast({'type': 'synced', 'pulled': r['pulled']})

def _auto_sync_loop():
    while True:
        time.sleep(15)
        try:
            if _auto_sync_due({**_auto_sync, 'enabled': _auto_sync_enabled()}, time.time()):
                _auto_sync_run()
        except Exception as e:      # never let the thread die
            print(f'auto sync: {e}', file=sys.stderr, flush=True)

@app.route('/api/sync/status')
def sync_status():
    """Uncommitted files and unpushed commits; with gittw also what's incoming (by station), how far
    behind, and when each station last synced (the advisory). ?fetch=1 fetches first (network)."""
    task_dir = _task_dir()
    if not (task_dir / '.git').exists():
        return jsonify({'changes': 0, 'git': False, 'files': [], 'unpushed': 0})

    # Primary: count unpushed commits
    unpushed_r = subprocess.run(
        ['git', '-C', str(task_dir), 'rev-list', '@{u}..HEAD', '--count'],
        capture_output=True, text=True
    )
    unpushed = int(unpushed_r.stdout.strip() or '0') if unpushed_r.returncode == 0 else 0

    # Secondary: uncommitted working-tree changes
    dirty_r = subprocess.run(
        ['git', '-C', str(task_dir), 'status', '--porcelain'],
        capture_output=True, text=True
    )
    files = []
    for line in dirty_r.stdout.splitlines():
        if line.strip():
            files.append({'status': line[:2].strip(), 'path': line[3:].strip()})

    out = {'changes': unpushed + len(files), 'git': True, 'files': files, 'unpushed': unpushed,
           'rebase_stopped': _rebase_stopped(task_dir)}
    gittw = _gittw()
    if gittw:
        st = _gittw_status(gittw, fetch=request.args.get('fetch') == '1')
        if st:
            out.update(station=st.get('station'), incoming=st.get('incoming') or {},
                       behind=st.get('behind', 0), last_seen=st.get('last_seen') or {})
        out['auto'] = {'enabled': _auto_sync_enabled(), 'last': _auto_sync['last'],
                       'last_ok': _auto_sync['last_ok'], 'last_note': _auto_sync['last_note']}
    return jsonify(out)

@app.route('/api/sync/info')
def sync_info():
    import shutil
    if shutil.which('gittw'):
        return jsonify({'method': 'gittw (git-based sync)'})
    result = run_task_command(['task', '_show'], readonly=True)
    has_server = any(
        line.startswith('taskd.server=') and line.split('=', 1)[1].strip()
        for line in result['stdout'].splitlines()
    )
    return jsonify({'method': 'task sync' + (' — server configured' if has_server else ' — no server configured')})

@app.route('/api/sync/log')
def sync_log():
    """Return recent git log for the task directory."""
    task_dir = _task_dir()
    if not (task_dir / '.git').exists():
        return jsonify({'success': False, 'log': 'No git repository in ~/.task'})
    r = subprocess.run(
        ['git', '-C', str(task_dir), 'log', '--oneline', '-20'],
        capture_output=True, text=True
    )
    return jsonify({'success': r.returncode == 0, 'log': r.stdout.strip() or '(no commits yet)'})

# ── History (Menu → History): gittw's record of what changed, when, and by which user and station.
# Read-only, as `gittw history` is; needs gittw 0.6.0, the first that lists changes without a task.
HISTORY_N, HISTORY_MAX = 50, 500

def _history_error(error, status):
    return jsonify({'success': False, 'error': error}), status

@app.route('/api/history')
def task_history():
    """?filter= an ID, a UUID or any filter (none: every task), ?by= a user or station, ?n= how many,
    newest. Answers {changes: [{date, user, station, commit, uuid, description, changes: […]}]},
    oldest first, and uuid when the filter named one task."""
    gittw, td = _gittw(), _task_dir()
    if not gittw or not (td / '.git').exists():
        return _history_error('History comes from gittw, which isn\'t set up here: tw -I gittw', 503)
    try:
        words = _filter_words(request.args.get('filter', ''))
    except ValueError as e:
        return _history_error(f'Invalid filter: {e}', 400)
    n = max(1, min(request.args.get('n', HISTORY_N, type=int), HISTORY_MAX))
    by = request.args.get('by', '').strip()
    args = [gittw, 'history', '--json', '-n', str(n)] + ([f'--by={by}'] if by else []) + (['--'] + words if words else [])
    with _data_lock.shared():
        r = run_command(args, timeout=TASK_TIMEOUT, env=_gittw_env())
    if not r['success']:
        said = r['stderr'].strip()
        if 'no task matches' in said or 'gittw: no task ' in said:
            return jsonify({'success': True, 'changes': []})
        if r.get('returncode') == 2 and 'usage:' in said:      # argparse: this gittw has no such command
            return _history_error('History needs gittw 0.6.0 or later: tw -u gittw', 503)
        lines = said.splitlines()
        return _history_error(lines[-1].removeprefix('gittw: ') if lines else 'gittw history failed', 400)
    try:
        d = _read_json(r['stdout'])
        changes = d['changes']
    except (ValueError, KeyError, TypeError):
        return _history_error('gittw history gave no list', 500)
    out = {'success': True, 'changes': changes}
    if d.get('uuid'):           # one task: its name once, at the top; put it on each line as in the list
        out['uuid'] = d['uuid']
        out['changes'] = [{**c, 'uuid': d['uuid'], 'description': d.get('description', '')} for c in changes]
    return jsonify(out)

# ── Dashboard (tw_dash.py): the data files now, and as git recorded them. Read-only.
_dash_history = tw_dash.History()

@app.route('/api/dash')
def dash_tasks():
    """Every task, with only the fields the page needs; ?at= a commit from /api/dash/days: as it was then."""
    commit = request.args.get('at', '')
    if commit:                  # a commit never changes, so no lock
        tasks = _dash_history.tasks(commit)
        if tasks is None:
            return jsonify({'success': False, 'error': 'No such day'}), 404
        return jsonify({'success': True, 'tasks': tasks})
    with _data_lock.shared():
        d = tw_dash.now(_data_dir())
    return jsonify({'success': True, **d})

@app.route('/api/dash/days')
def dash_days():
    """The last commit of each day that changed the data files, oldest first, with the task versions open
    then; no days without git."""
    return jsonify({'success': True, **_dash_history.days(_data_dir())})

@app.route('/api/dash/settings')
def dash_settings():
    """The page's panels, from config/dashboard.rc and local.rc. open: the panel's filter names no status, so it
    means open tasks, as with the status buttons elsewhere."""
    d = tw_dash.settings(_task_dir())
    for name, panel in d['own'].items():
        try:
            panel['open'] = not _names_status(_filter_words(panel['filter']))
        except ValueError:
            panel['open'] = True            # /api/dash/match says what's wrong, in the panel
    return jsonify({'success': True, **d})

@app.route('/api/dash/nag')
def dash_nag():
    """What smart-nag would nag about, all of it in order (tw_dash.nags); nags: null without smart-nag."""
    rules = tw_dash.nag_rules(_task_dir())
    if rules is None:
        return jsonify({'success': True, 'nags': None, 'problems': []})
    r = run_task_command(['task', 'rc.context=none', 'rc.json.array=on', '(', 'status:pending', 'or', 'status:waiting', ')', 'export'], readonly=True)
    if not r['success']:
        return jsonify({'success': False, 'error': _dash_error(r)}), 500

    def matching(expr):
        uuids, r = _matching_uuids(_split_limit(_filter_words(expr))[0])
        if uuids is None:
            raise ValueError(_dash_error(r))
        return uuids
    return jsonify({'success': True, **tw_dash.nags(*rules, _read_json(r['stdout'] or '[]'), matching)})

@app.route('/api/dash/match')
def dash_match():
    """?context= a name, or ?rawfilter= an expression, which replaces it: the UUIDs that match now, and the
    versions that match on past days (after /api/dash/days). expr is the filter, for links to the List.
    Status isn't part of it: the page shows them all. &now=1: only the UUIDs, soon; past days take a phone seconds."""
    raw = request.args.get('rawfilter', '').strip()
    try:
        terms = _split_limit(_filter_words(raw) if raw else _context_words(request.args))[0]
    except ValueError as e:
        return jsonify({'success': False, 'error': f'Invalid filter: {e}'}), 400
    if not terms:
        return jsonify({'success': True, 'expr': '', 'uuids': None, 'versions': None})
    uuids, r = _matching_uuids(terms)
    if uuids is None:
        return jsonify({'success': False, 'error': _dash_error(r)}), 400
    expr = raw or _get_context_filters().get(request.args.get('context', '').strip(), '')
    if request.args.get('now') == '1':
        return jsonify({'success': True, 'expr': expr, 'uuids': sorted(uuids)})
    try:
        versions = _dash_history.matching(terms, _dash_run)
    except ValueError as e:
        return jsonify({'success': False, 'error': str(e)}), 400
    return jsonify({'success': True, 'expr': expr, 'uuids': sorted(uuids), 'versions': versions})

def _dash_run(words, folder):
    """The marks of the tasks in a data folder that match. A report made up for this comes first, so that nothing
    in the filter can be the command (_filter_words)."""
    mark, report = tw_dash.MARK, 'rc.report.dashmatch.'
    r = run_task_command(['task', 'rc.context=none', 'rc.verbose=nothing', 'rc.gc=off', f'rc.uda.{mark}.type=string',
                          f'{report}description=x', f'{report}columns={mark}', f'{report}labels={mark}',
                          f'{report}sort={mark}+', 'dashmatch', '('] + words + [')'],
                         readonly=True, extra_env={'TASKDATA': folder})
    if not r['success'] and _stderr_lines(r):
        raise ValueError(_dash_error(r))
    return r['stdout'].split()

def _dash_error(r):
    """What task said, without its lines about overrides."""
    said = [l for l in r['stderr'].splitlines() if l.strip() and 'override' not in l]
    return said[-1].strip() if said else 'task could not use that filter'

@app.route('/api/sync/undo', methods=['POST'])
def sync_undo():
    """Undo the last task modification via `task undo`."""
    result = run_task_command(['task', 'undo'])
    output = result['stdout'].strip() or result['stderr'].strip()
    return jsonify({'success': result['success'], 'output': output})

@app.route('/api/sync', methods=['POST'])
def sync_tasks():
    """Sync now. With gittw the note becomes the commit message (gittw sync -m), so that commit
    carries this station's Station: trailer like every other."""
    data    = request.get_json(silent=True) or {}
    message = (data.get('message') or '').strip()
    result  = _sync_now(message)
    _check_soon()                                   # and tw-web's own update, while we're online
    # all of it: gittw's progress, then git's errors (showing only stdout hid why a pull failed)
    output  = ('\n'.join(x for x in (result['stdout'].strip(), result['stderr'].strip()) if x)
               or ('Sync complete.' if result['success'] else 'Sync failed.'))
    return jsonify({
        'success':  result['success'],
        'output':   output,
        'pulled':   result['pulled'],
        'warnings': _warnings(result)
    })

@app.route('/api/events')
def sse_stream():
    """Server-Sent Events stream — delivers hook prompts to the browser."""
    def generate():
        q: Queue = Queue()
        client_id = id(q)
        with _sse_lock:
            _sse_clients[client_id] = q
        try:
            # Replay any prompt files already waiting (e.g. page reload mid-prompt)
            for pf in sorted(_PROMPT_DIR.glob('*.prompt')):
                if not (_PROMPT_DIR / (pf.stem + '.answer')).exists():
                    try:
                        yield f"data: {json.dumps(json.loads(pf.read_text()))}\n\n"
                    except Exception:
                        pass
            while True:
                try:
                    yield q.get(timeout=20)
                except Empty:
                    yield ': ka\n\n'   # keepalive — prevents proxy timeouts
        finally:
            with _sse_lock:
                _sse_clients.pop(client_id, None)

    return Response(generate(), mimetype='text/event-stream',
                    headers={'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no'})


@app.route('/api/hook-answer', methods=['POST'])
def hook_answer():
    """Receive the user's answer to a hook prompt and write it for the hook to read."""
    data = request.get_json(silent=True) or {}
    prompt_id = data.get('id', '')
    answer    = data.get('answer', 'no')
    if not prompt_id or '/' in prompt_id or '..' in prompt_id:
        return jsonify({'ok': False, 'error': 'invalid id'}), 400
    answer_file = _PROMPT_DIR / f'{prompt_id}.answer'
    prompt_file = _PROMPT_DIR / f'{prompt_id}.prompt'
    answer_file.write_text(json.dumps({'answer': answer}))
    # Clean up the prompt file so the watcher stops re-broadcasting it
    prompt_file.unlink(missing_ok=True)
    return jsonify({'ok': True})


if __name__ == '__main__':
    check_result = run_task_command(['task', 'version'], readonly=True)
    if not check_result['success']:
        print("Warning: TaskWarrior doesn't seem to be installed or accessible")
        print("Please install TaskWarrior: sudo apt-get install taskwarrior")
    else:
        print("TaskWarrior found:", check_result['stdout'].split('\n')[0])

    from werkzeug.serving import make_server, is_running_from_reloader
    print("Starting tw-web...")
    opts = _server_options(os.environ, _TS_INFO)
    port = int(os.environ.get('TW_WEB_PORT', 5000))
    if opts['binds'][0] in _WILDCARD_HOSTS:
        print("WARNING: TW_WEB_HOST is a wildcard — tw-web is reachable from every network "
              "this machine joins, with no login. Prefer TW_WEB_TAILSCALE=1.")
    if os.environ.get('TW_WEB_TAILSCALE') == '1' and not _TS_INFO:
        print("WARNING: TW_WEB_TAILSCALE=1 but Tailscale is unavailable — serving localhost only.")
    if os.environ.get('TW_WEB_DEBUG') == '1' and not opts['debug']:
        print("WARNING: TW_WEB_DEBUG refused — the debugger is only allowed on a localhost-only bind.")
    # Extra binds (Tailscale) run as plain threads in the serving process; the
    # reloader's parent only holds the first bind. On reload the child exits
    # and releases them.
    if not opts['use_reloader'] or is_running_from_reloader():
        threading.Thread(target=_auto_sync_loop, daemon=True, name='auto-sync').start()
        threading.Thread(target=_update_check_loop, daemon=True, name='update-check').start()
        for extra in opts['binds'][1:]:
            srv = make_server(extra, port, app, threaded=True)
            threading.Thread(target=srv.serve_forever, daemon=True, name=f'serve-{extra}').start()
    for b in opts['binds']:
        print(f"Access the interface at: http://{'[' + b + ']' if ':' in b else b}:{port}")
    app.run(host=opts['binds'][0], port=port, debug=opts['debug'],
            use_reloader=opts['use_reloader'], threaded=True)
