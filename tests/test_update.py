"""The update pill: /api/version (tw-web's own version, and how far behind its upstream it is) and
/api/update (git pull --ff-only, only on main with no local edits). Every test points _WEB_DIR at a
throwaway clone: nothing here fetches or pulls tw-web itself."""
import subprocess

import pytest

LOCAL = {'Host': 'localhost:5000'}
TRUSTED = {**LOCAL, 'Origin': 'http://localhost:5000'}
ENV = {'GIT_AUTHOR_NAME': 't', 'GIT_AUTHOR_EMAIL': 't@x.invalid', 'GIT_COMMITTER_NAME': 't',
       'GIT_COMMITTER_EMAIL': 't@x.invalid', 'PATH': '/usr/bin:/bin', 'HOME': '/nonexistent'}


def git(path, *args):
    return subprocess.run(['git', '-C', str(path), *args], check=True, capture_output=True, text=True, env=ENV).stdout


@pytest.fixture
def repos(app_module, monkeypatch, tmp_path):
    """remote ← web (the running copy) and dev (where new commits come from)."""
    remote, web, dev = tmp_path / 'remote.git', tmp_path / 'web', tmp_path / 'dev'
    subprocess.run(['git', 'init', '-q', '--bare', '-b', 'main', str(remote)], check=True, env=ENV)
    subprocess.run(['git', 'clone', '-q', str(remote), str(dev)], check=True, env=ENV, capture_output=True)
    (dev / 'app.py').write_text('v1\n')
    git(dev, 'add', '-A')
    git(dev, 'commit', '-qm', 'first')
    git(dev, 'tag', 'v2.0.0')
    git(dev, 'push', '-q', '--tags', 'origin', 'main')
    subprocess.run(['git', 'clone', '-q', str(remote), str(web)], check=True, env=ENV, capture_output=True)
    monkeypatch.setattr(app_module, '_WEB_DIR', web)
    monkeypatch.setattr(app_module, '_update_state', {'checked': None, 'ok': None, 'good': None, 'failing': None})

    def publish(*subjects):
        for s in subjects:
            (dev / 'app.py').write_text((dev / 'app.py').read_text() + s + '\n')
            git(dev, 'commit', '-qam', s)
        git(dev, 'push', '-q', 'origin', 'main')
    return web, publish


def test_version_when_current(client, repos):
    d = client.get('/api/version', headers=LOCAL).get_json()
    assert d['version'] == 'v2.0.0' and d['behind'] == 0 and d['subjects'] == []


def test_version_after_a_fetch_says_what_is_new(client, app_module, repos):
    web, publish = repos
    publish('Calendar: a fix', 'Sync: a feature')
    assert client.get('/api/version', headers=LOCAL).get_json()['behind'] == 0, 'nothing fetched yet'
    assert app_module._fetch_web()
    d = client.get('/api/version', headers=LOCAL).get_json()
    assert d['behind'] == 2 and d['subjects'] == ['Sync: a feature', 'Calendar: a fix']
    assert d['can_update'] is True and d['checked'] is not None


def test_checks_that_keep_failing_are_told(client, app_module, repos, monkeypatch):
    """s5 2026-12-31: Codeberg timed out, and 'couldn't check' looked just like 'nothing new'."""
    web, publish = repos
    now = [1_800_000_000.0]
    monkeypatch.setattr(app_module.time, 'time', lambda: now[0])
    stale = lambda: client.get('/api/version', headers=LOCAL).get_json()['stale_since']
    assert stale() is None, 'not checked yet'
    assert app_module._fetch_web()
    good = now[0]
    git(web, 'remote', 'set-url', 'origin', '/nonexistent')
    now[0] += 3600
    assert not app_module._fetch_web()
    assert stale() is None, 'one failure is only a moment offline'
    now[0] += 3 * 3600
    assert not app_module._fetch_web()
    assert stale() == good, 'since the last check that worked'
    git(web, 'remote', 'set-url', 'origin', str(web.parent / 'remote.git'))
    assert app_module._fetch_web()
    assert stale() is None, 'a check that works clears it'


def test_never_checked_since_the_start_counts_from_the_first_failure(client, app_module, repos, monkeypatch):
    web, _ = repos
    now = [1_800_000_000.0]
    monkeypatch.setattr(app_module.time, 'time', lambda: now[0])
    git(web, 'remote', 'set-url', 'origin', '/nonexistent')
    app_module._fetch_web()
    now[0] += 4 * 3600
    app_module._fetch_web()
    assert client.get('/api/version', headers=LOCAL).get_json()['stale_since'] == 1_800_000_000.0


def test_update_pulls_and_reports_the_new_version(client, app_module, repos):
    web, publish = repos
    publish('one', 'two')
    app_module._fetch_web()
    r = client.post('/api/update', headers=TRUSTED)
    d = r.get_json()
    assert r.status_code == 200 and d['success'] is True and d['version'] == 'v2.0.0-2'
    assert (web / 'app.py').read_text() == 'v1\none\ntwo\n'
    assert client.get('/api/version', headers=LOCAL).get_json()['behind'] == 0


def test_no_update_over_local_edits(client, app_module, repos):
    web, publish = repos
    publish('one')
    app_module._fetch_web()
    (web / 'app.py').write_text('my edit\n')
    d = client.get('/api/version', headers=LOCAL).get_json()
    assert d['can_update'] is False and 'local changes' in d['reason']
    r = client.post('/api/update', headers=TRUSTED)
    assert r.status_code == 409 and (web / 'app.py').read_text() == 'my edit\n'


def test_no_update_off_main(client, app_module, repos):
    web, publish = repos
    publish('one')
    app_module._fetch_web()
    git(web, 'checkout', '-q', '-b', 'topic')
    d = client.get('/api/version', headers=LOCAL).get_json()
    assert d['can_update'] is False and 'topic' in d['reason']
    assert client.post('/api/update', headers=TRUSTED).status_code == 409


def test_update_is_a_post_and_origin_checked(client, app_module, repos):
    web, publish = repos
    publish('one')
    app_module._fetch_web()
    r = client.post('/api/update', headers={**LOCAL, 'Origin': 'http://attacker.example'})
    assert r.status_code == 403 and (web / 'app.py').read_text() == 'v1\n'
    assert client.get('/api/update', headers=LOCAL).status_code in (404, 405)
    assert (web / 'app.py').read_text() == 'v1\n'


def test_version_without_git_says_so(client, app_module, monkeypatch, tmp_path):
    monkeypatch.setattr(app_module, '_WEB_DIR', tmp_path)
    d = client.get('/api/version', headers=LOCAL).get_json()
    assert d['version'] is None and d['can_update'] is False


# ── Checking now (djp 2026-11-05: "every sync") ──────────────────────────────
# The server fetched only hourly, so the pill came up to an hour late. POST /api/version/check
# fetches now: the phone's m-sync calls it on every run (scheduled every 15 min, or by hand),
# and tw-web's own Sync starts one. At most one fetch a minute, whoever asks.

def test_check_fetches_now_and_says_what_is_new(client, repos):
    web, publish = repos
    publish('Menu: an nb-web entry')
    d = client.post('/api/version/check', headers=TRUSTED).get_json()
    assert d['behind'] == 1 and d['subjects'] == ['Menu: an nb-web entry'] and d['checked']


def test_check_is_a_post_and_origin_checked(client, repos):
    assert client.get('/api/version/check', headers=LOCAL).status_code in (404, 405)
    assert client.post('/api/version/check', headers={**LOCAL, 'Origin': 'http://evil.example'}).status_code == 403


def test_check_fetches_at_most_once_a_minute(client, app_module, repos, monkeypatch):
    calls = []
    real = app_module._fetch_web
    monkeypatch.setattr(app_module, '_fetch_web', lambda: calls.append(1) or real())
    client.post('/api/version/check', headers=TRUSTED)
    client.post('/api/version/check', headers=TRUSTED)
    assert len(calls) == 1


def test_a_sync_also_checks(client, app_module, repos, monkeypatch):
    calls = []
    monkeypatch.setattr(app_module, '_sync_now', lambda message: {'success': True, 'stdout': '', 'stderr': '',
                                                                   'pulled': False})
    monkeypatch.setattr(app_module, '_check_soon', lambda: calls.append(1))
    assert client.post('/api/sync', headers=TRUSTED, json={}).status_code == 200
    assert calls == [1]


# ── Sending help edits home (djp 2026-11-25) ─────────────────────────────────
# djp edits help pages on the phone, in its deployed checkout; those edits blocked every update
# there. Edits only under docs/help/ can be sent: commit, rebase onto the update, push. Any
# failure undoes the commit and leaves the edits as they were. Code edits are never sent.

@pytest.fixture
def helped(repos):
    web, publish = repos
    git(web, 'config', 'user.name', 't')
    git(web, 'config', 'user.email', 't@x.invalid')
    remote = web.parent / 'remote.git'
    dev = web.parent / 'dev'
    (dev / 'docs' / 'help').mkdir(parents=True)
    (dev / 'docs' / 'help' / 'list.md').write_text('most urgent first\n')
    git(dev, 'add', '-A')
    git(dev, 'commit', '-qm', 'help page')
    git(dev, 'push', '-q', 'origin', 'main')
    git(web, 'pull', '-q', '--ff-only')
    return web, publish, remote


def test_version_says_help_edits_can_be_sent(client, app_module, helped):
    web, publish, remote = helped
    (web / 'docs/help/list.md').write_text('sorted most urgent first\n')
    d = client.get('/api/version', headers=LOCAL).get_json()
    assert d['can_update'] is False and d['can_send'] is True and d['edits'] == ['docs/help/list.md']


def test_code_edits_cannot_be_sent(client, app_module, helped):
    web, publish, remote = helped
    (web / 'docs/help/list.md').write_text('sorted\n')
    (web / 'app.py').write_text('my edit\n')
    d = client.get('/api/version', headers=LOCAL).get_json()
    assert d['can_send'] is False and 'outside docs/help' in d['reason']
    r = client.post('/api/update/send-edits', headers=TRUSTED)
    assert r.status_code == 409 and (web / 'app.py').read_text() == 'my edit\n'
    assert git(web, 'rev-list', '--count', '@{u}..HEAD').strip() == '0', 'committed anyway'


def test_send_edits_pushes_them_and_updates(client, app_module, helped):
    web, publish, remote = helped
    publish('Calendar: a fix')
    (web / 'docs/help/list.md').write_text('sorted most urgent first\n')
    r = client.post('/api/update/send-edits', headers=TRUSTED)
    d = r.get_json()
    assert r.status_code == 200 and d['success'] is True, d
    assert 'Calendar: a fix' in (web / 'app.py').read_text(), 'not updated'
    assert git(remote, 'show', 'main:docs/help/list.md') == 'sorted most urgent first\n', 'not pushed'
    assert git(remote, 'log', '-1', '--format=%s', 'main').startswith('Help: edits from')
    v = client.get('/api/version', headers=LOCAL).get_json()
    assert v['behind'] == 0 and v['edits'] == [] and v['can_update'] is True


def test_a_failed_push_leaves_the_edits_as_they_were(client, app_module, helped, monkeypatch):
    web, publish, remote = helped
    (web / 'docs/help/list.md').write_text('sorted most urgent first\n')
    git(web, 'remote', 'set-url', '--push', 'origin', str(web.parent / 'nowhere.git'))
    head = git(web, 'rev-parse', 'HEAD')
    r = client.post('/api/update/send-edits', headers=TRUSTED)
    assert r.status_code == 502 and 'push' in r.get_json()['error']
    assert git(web, 'rev-parse', 'HEAD') == head, 'the commit stayed'
    assert (web / 'docs/help/list.md').read_text() == 'sorted most urgent first\n'
    assert git(web, 'diff', '--name-only', 'HEAD').split() == ['docs/help/list.md']


def test_a_conflict_leaves_the_edits_as_they_were(client, app_module, helped):
    web, publish, remote = helped
    dev = web.parent / 'dev'
    (dev / 'docs/help/list.md').write_text('upstream wording\n')
    git(dev, 'commit', '-qam', 'Help: upstream wording')
    git(dev, 'push', '-q', 'origin', 'main')
    (web / 'docs/help/list.md').write_text('phone wording\n')
    head = git(web, 'rev-parse', 'HEAD')
    r = client.post('/api/update/send-edits', headers=TRUSTED)
    assert r.status_code == 409 and 'conflict' in r.get_json()['error']
    assert git(web, 'rev-parse', 'HEAD') == head
    assert (web / 'docs/help/list.md').read_text() == 'phone wording\n'
    assert git(remote, 'show', 'main:docs/help/list.md') == 'upstream wording\n'


def test_send_edits_is_a_post_and_origin_checked(client, helped):
    web, publish, remote = helped
    (web / 'docs/help/list.md').write_text('x\n')
    assert client.get('/api/update/send-edits', headers=LOCAL).status_code in (404, 405)
    r = client.post('/api/update/send-edits', headers={**LOCAL, 'Origin': 'http://evil.example'})
    assert r.status_code == 403 and git(web, 'diff', '--name-only', 'HEAD').split() == ['docs/help/list.md']


def test_no_send_over_unpushed_commits(client, helped):
    """A push would carry them along: those are someone's work in progress, not help edits."""
    web, publish, remote = helped
    (web / 'app.py').write_text('local commit\n')
    git(web, 'commit', '-qam', 'work in progress')
    (web / 'docs/help/list.md').write_text('sorted\n')
    assert client.get('/api/version', headers=LOCAL).get_json()['can_send'] is False
    assert client.post('/api/update/send-edits', headers=TRUSTED).status_code == 409
