"""The terminal console and the signals that lead to it (consolidation step 4).

- /ws/pty's first message says what to run: {kind: 'task' | 'shell' | 'fzf', cmd, cwd, init}.
- A write whose hook needs a terminal (tw_needs_pty, or the legacy marker), times out, or spools
  a command tells the browser so in one shape, built by _hook_signals; the command it names is
  what follows `task`, quoted so the console splits it back into the same arguments (bugs 3, H2).
- /api/commands lists task's commands and aliases, so command mode needs no hand-kept list (bug 9).
- Nothing opens a desktop terminal or runs a request's text through a shell any more; /api/run is
  gone (no client called it; the console gives Taskwarrior's own bulk confirmation).
"""
import shlex
import subprocess

import pytest

O = {'Origin': 'http://localhost'}
SH = '/bin/zsh'


# ── /ws/pty: what the first message runs ──────────────────────────────────────

@pytest.mark.parametrize('payload, argv, interactive', [
    ({'cmd': '12 done'},                         ['task', '12', 'done'], False),   # no kind = task
    ({'kind': 'task', 'cmd': "add -- 'a b'"},    ['task', 'add', '--', 'a b'], False),
    ({'kind': 'shell', 'cmd': 'hledger add; ls'}, [SH, '-c', 'hledger add; ls'], False),
    ({'cmd': ''},                                [SH], True),                      # empty = a shell
    ({'kind': 'shell', 'cmd': ''},               [SH], True),
])
def test_pty_request_kinds(app_module, payload, argv, interactive):
    assert app_module._pty_argv(payload, SH) == (argv, interactive)


@pytest.mark.parametrize('payload', [{'kind': 'bash', 'cmd': 'ls'}, {'kind': 'task', 'cmd': "add 'oops"}])
def test_pty_request_refuses_bad_input(app_module, payload):
    with pytest.raises(ValueError):
        app_module._pty_argv(payload, SH)


@pytest.mark.parametrize('payload, args', [
    ({'cmd': ''},                                        ['--context=none']),
    ({'cmd': "+work 'garden", 'context': 'work'},        ['--context=work', '+work', "'garden"]),   # ' is fzf's, not a quote
    ({'cmd': '$(id); ls', 'context': 'a b;c'},           ['--context=a b;c', '$(id);', 'ls']),      # arguments, no shell
])
def test_the_picker_gets_the_nav_bars_context(app_module, monkeypatch, payload, args):
    monkeypatch.setattr(app_module, '_picker', lambda: '/x/tw-fzf')
    assert app_module._pty_argv({'kind': 'fzf', **payload}, SH) == (['/x/tw-fzf', *args], False)


def test_no_picker_says_so(app_module, monkeypatch):
    monkeypatch.setattr(app_module.shutil, 'which', lambda name: None)
    with pytest.raises(ValueError, match='not installed'):
        app_module._pty_argv({'kind': 'fzf', 'cmd': ''}, SH)


@pytest.mark.parametrize('size, want', [({'rows': 31, 'cols': 100}, (31, 100)), ({}, (24, 80)), (None, (24, 80)),
                                        ({'rows': 'x', 'cols': 9}, (24, 80)), ({'rows': 0, 'cols': 99999}, (3, 500))])
def test_terminal_size(app_module, size, want):
    import os, pty
    master, slave = pty.openpty()
    try:
        app_module._pty_size(master, size)
        got = os.get_terminal_size(slave)
        assert (got.lines, got.columns) == want
    finally:
        os.close(master); os.close(slave)


# ── write results: the signals, one shape for every write route ───────────────

@pytest.fixture
def task_returns(app_module, monkeypatch):
    calls = []
    def setup(result):
        def fake(args, readonly=False, extra_overrides=None, extra_env=None):
            calls.append(list(args))
            return {'stdout': '', 'stderr': '', 'returncode': 1, **result}
        monkeypatch.setattr(app_module, 'run_task_command', fake)
        return calls
    return setup


TIMEOUT = {'success': False, 'timed_out': True, 'stderr': 'Command timed out after 15s'}
MARKER  = {'success': False, 'stderr': 'Hook on-modify_x: TW_INTERACTIVE_REQUIRED'}

WRITES = [
    ('post',   '/api/task/12/start', None,                        '12 start'),
    ('post',   '/api/task/12/stop',  None,                        '12 stop'),
    ('post',   '/api/task/12/done',  None,                        '12 done'),
    ('delete', '/api/task/12/delete', None,                       '12 delete'),
    ('put',    '/api/task/12/modify', {'project': 'home'},        '12 modify project:home'),
    ('post',   '/api/task/12/annotate', {'annotation': 'a; b'},   "12 annotate -- 'a; b'"),
    ('post',   '/api/task/add',      {'description': 'x $(id)'},  "add -- 'x $(id)'"),
    ('post',   '/api/task/log',      {'description': 'y'},        'log -- y'),
    ('post',   '/api/task/12/revert', None,                       '12 modify status:pending'),
    ('delete', '/api/task/12/annotation', {'annotation': 'old'},  '12 denotate -- old'),
    ('put',    '/api/task/12/annotation', {'old_annotation': 'o', 'new_annotation': 'n'}, '12 denotate -- o'),
]


@pytest.mark.parametrize('method, url, body, cmd', WRITES)
def test_timeout_offers_the_command_without_task(client, task_returns, method, url, body, cmd):
    task_returns(TIMEOUT)
    r = getattr(client, method)(url, json=body, headers=O).get_json()
    assert r['timed_out'] is True and r['cmd'] == cmd


@pytest.mark.parametrize('method, url, body, cmd', WRITES)
def test_legacy_marker_opens_the_console(client, task_returns, method, url, body, cmd):
    task_returns(MARKER)
    r = getattr(client, method)(url, json=body, headers=O).get_json()
    assert r['needs_pty'] is True and r['cmd'] == cmd
    assert r['success'] is False


@pytest.mark.parametrize('method, url, body, cmd', WRITES)
def test_needs_pty_on_any_write(client, task_returns, method, url, body, cmd):
    task_returns({'success': False, 'stderr': '{"type": "tw_needs_pty", "cmd": ""}'})
    r = getattr(client, method)(url, json=body, headers=O).get_json()
    assert r['needs_pty'] is True and r['cmd'] == cmd


def test_spooled_command_is_offered(client, task_returns):
    task_returns({'success': True, 'deferred': [{'cmd': "hledger add 'Buy milk'", 'reason': ''}]})
    r = client.post('/api/task/12/stop', headers=O).get_json()
    assert r['deferred_cmd'] == "hledger add 'Buy milk'"


def test_offered_command_splits_back_into_the_same_arguments(app_module):
    # H2: a description with shell syntax stays one argument, and no shell ever sees it
    args = ['task', 'add', '--', 'buy milk; rm -rf ~ $(id)']
    sig = app_module._hook_signals(dict(MARKER), args)
    assert app_module._pty_argv({'cmd': sig['cmd']}, SH)[0] == args


def test_marker_never_launches_anything(app_module, monkeypatch):
    spawned = []
    monkeypatch.setattr(app_module.subprocess, 'Popen', lambda *a, **k: spawned.append(a[0]))
    monkeypatch.setattr(app_module, 'DEVELOPER_MODE', False)
    monkeypatch.setattr(app_module.subprocess, 'run', lambda *a, **k: subprocess.CompletedProcess(
        a[0], 1, '', 'TW_INTERACTIVE_REQUIRED'))
    out = app_module.run_task_command(['task', '12', 'modify', '+x'])
    assert spawned == [] and 'terminal_launched' not in out


def test_timeout_result_names_the_command_after_task(app_module, monkeypatch):
    def slow(*a, **k):
        raise subprocess.TimeoutExpired(a[0], 15)
    monkeypatch.setattr(app_module, 'DEVELOPER_MODE', False)
    monkeypatch.setattr(app_module.subprocess, 'run', slow)
    out = app_module.run_task_command(['task', '12', 'done'])
    assert out['timed_out'] is True and out['cmd'] == '12 done'


# ── what's gone ───────────────────────────────────────────────────────────────

@pytest.mark.parametrize('method, url', [
    ('post', '/api/run'), ('post', '/api/terminal'), ('get', '/api/terminal/check')])
def test_removed_routes(client, method, url):
    assert getattr(client, method)(url, json={'cmd': 'ls'}, headers=O).status_code in (404, 405)


@pytest.mark.parametrize('name', ['_launch_terminal', '_find_terminal', '_terminal_available',
                                  '_TERMINAL_CANDIDATES', 'api_run', '_parse_preflight',
                                  '_MUTATING_VERBS', '_BULK_SAFE_VERBS'])
def test_removed_helpers(app_module, name):
    assert not hasattr(app_module, name)


# ── /api/commands ─────────────────────────────────────────────────────────────

def test_commands_lists_commands_aliases_and_abbreviation(client, app_module, monkeypatch):
    calls = []
    out = {'_commands': 'add\nlist\nmine\nsynchronize\n', '_show': "alias.burndown=burndown.weekly\nalias.rm=delete\n"
           "alias.shop=description.has:'^(a|b)=c'\nalias...=+LATEST\nreport.alias.x=y\n", '_get': '3\n'}
    def fake(args, readonly=False, extra_overrides=None, extra_env=None):
        calls.append((list(args), readonly))
        return {'success': True, 'stdout': out[next(a for a in args if a in out)], 'stderr': ''}
    monkeypatch.setattr(app_module, 'run_task_command', fake)
    monkeypatch.setattr(app_module, '_picker', lambda: '/x/tw-fzf')
    app_module._commands_cache_ts = 0
    r = client.get('/api/commands').get_json()
    assert r == {'success': True, 'commands': ['add', 'list', 'mine', 'synchronize'],
                 'aliases': ['burndown', 'rm', 'shop', '..'],
                 'alias_values': {'burndown': 'burndown.weekly', 'rm': 'delete', 'shop': "description.has:'^(a|b)=c'", '..': '+LATEST'},
                 'abbreviation_minimum': 3, 'fzf': True}
    assert all(ro for _, ro in calls)                       # reads: hooks off
    n = len(calls)
    client.get('/api/commands')
    assert len(calls) == n                                  # cached


def test_commands_route_is_not_open_to_the_extension(app_module):
    assert not app_module._origin_allowed('moz-extension://abc', 'localhost:5000', '/api/commands')


def test_debug_route_is_gone(client):
    assert client.post('/api/debug', json={'msg': 'x'}, headers=O).status_code in (404, 405)


def test_nothing_follows_the_close_frame(app_module):
    # 2026-12-23: Werkzeug's HTTP response came after it on the same socket. A browser that read both
    # at once said "Invalid frame header" and dropped the command's last output.
    import base64
    import json
    import socket
    import threading
    from werkzeug.serving import make_server
    server = make_server('127.0.0.1', 0, app_module.app, threaded=True)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        with socket.create_connection(('127.0.0.1', server.server_port), timeout=10) as s:
            host = f'localhost:{server.server_port}'
            s.sendall((f'GET /ws/pty HTTP/1.1\r\nHost: {host}\r\nOrigin: http://{host}\r\n'
                       'Upgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\n'
                       f'Sec-WebSocket-Key: {base64.b64encode(b"0" * 16).decode()}\r\n\r\n').encode())
            while not s.recv(1024).endswith(b'\r\n\r\n'):
                pass
            first = json.dumps({'kind': 'shell', 'cmd': 'echo hello'}).encode()
            s.sendall(bytes([0x81, 0x80 | len(first)]) + bytes(4) + first)   # masked with zeros
            got = b''
            while data := s.recv(4096):
                got += data
    finally:
        server.shutdown()
        server.server_close()
    assert b'hello' in got and b'[done]' in got
    assert got.endswith(b'\x88\x02\x03\xe8'), got[-80:]     # close, 1000: the last thing sent


# ── info in a pager (Taskwarrior 2.7): one q, and no second key ───────────────

@pytest.mark.parametrize('version, pager, paged', [
    ('2.7.0-dev', 'less -FRX', True), ('2.7.0', '/usr/bin/less', True),
    ('2.6.5', 'less -FRX', False), ('2.7.0', '', False), ('2.7.0', 'more', False), ('2.7.0', 'less; rm x', False),
])
def test_less_waits_and_says_when_it_was_read(app_module, monkeypatch, tmp_path, version, pager, paged):
    def fake(args, **k):
        out = version if args[1] == '_version' else pager if args[2] == 'rc.pager.info' else ''
        return {'success': True, 'stdout': out + '\n', 'stderr': ''}
    monkeypatch.setattr(app_module, 'run_task_command', fake)
    want = [f'rc.pager.info=: > {tmp_path}/open; {pager} -+F && : > {tmp_path}/read'] if paged else []
    assert app_module._waiting_pager(tmp_path) == want


@pytest.mark.parametrize('verbose, quiet', [
    ('affected,blank,override,recur', 'affected,blank,recur,footnote'),       # override implies footnote
    ('footnote,override', 'footnote'),
    ('on', 'affected,blank,context,default,edit,filter,footnote,header,label,new-id,new-uuid,project,recur,'
           'special,sync'),
    ('override', 'footnote'),
    ('nothing', None), ('affected,footnote', None), ('off', None),
])
def test_the_consoles_own_overrides_are_not_announced(app_module, monkeypatch, tmp_path, verbose, quiet):
    """With `override` in verbose, every console command ended in the long rc.pager lines tw-web adds."""
    said = {'rc.pager.info': 'less -FR', 'rc.verbose': verbose}
    monkeypatch.setattr(app_module, 'run_task_command', lambda args, **k: {
        'success': True, 'stderr': '', 'stdout': ('2.7.0' if args[1] == '_version' else said.get(args[2], '')) + '\n'})
    got = [a for a in app_module._waiting_pager(tmp_path) if a.startswith('rc.verbose')]
    assert got == ([f'rc.verbose={quiet}'] if quiet else [])


def test_no_pager_leaves_verbose_alone(app_module, monkeypatch, tmp_path):
    said = {'rc.verbose': 'footnote,override'}
    monkeypatch.setattr(app_module, 'run_task_command', lambda args, **k: {
        'success': True, 'stderr': '', 'stdout': ('2.7.0' if args[1] == '_version' else said.get(args[2], '')) + '\n'})
    assert app_module._waiting_pager(tmp_path) == []
