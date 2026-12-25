"""Menu → Apps (tw:docs/tw-web-extensions-plan.md): /api/apps is what `tw -l --json` says, a README is
served by app name only, and Install/Update/Remove run the real tw in the console, never through a shell.
Every test has a fake tw on PATH: the real one is never run."""
import json
import os

import pytest

SH = '/bin/zsh'


def app_entry(name, **k):
    return {'name': name, 'status': 'installed', 'installed': '1.0', 'version': '1.0', 'type': 'hook',
            'description': 'd', 'repo': 'https://github.com/x/' + name, 'tags': [], 'files': [],
            'notes': [], 'readme': None, **k}


def listing(*apps, **k):
    return {'format': 1, 'tw': '2.25.0', 'registry': True, 'station': 'yoga', 'platform': '',
            'update_station': '', 'apps': list(apps), **k}


@pytest.fixture
def fake_tw(app_module, tmp_path, monkeypatch):
    """fake_tw(list_output, version=…, code=…) puts a tw on PATH; without a call there is none."""
    home, bin_ = tmp_path / 'home', tmp_path / 'bin'
    (home / '.task' / 'docs').mkdir(parents=True)
    bin_.mkdir()
    monkeypatch.setenv('HOME', str(home))
    monkeypatch.setenv('PATH', f'{bin_}:/usr/bin:/bin')
    monkeypatch.setitem(app_module._TW_ENV, 'PATH', f'{bin_}:/usr/bin:/bin')
    app_module._apps_forget()

    def make(output, version='tw v2.25.0', code=0):
        out = output if isinstance(output, str) else json.dumps(output)
        (tmp_path / 'out').write_text(out)
        (tmp_path / 'version').write_text(version + '\n')
        tw = bin_ / 'tw'
        tw.write_text(f'#!/bin/sh\necho "$@" >> {tmp_path}/calls\n'
                      f'case "$1" in --version) cat {tmp_path}/version;; *) cat {tmp_path}/out; exit {code};; esac\n')
        tw.chmod(0o755)
        return tmp_path / 'calls'
    make.home = home
    yield make
    app_module._apps_forget()


def test_no_tw_is_an_answer_not_an_error(client, fake_tw):
    d = client.get('/api/apps').get_json()
    assert (d['success'], d['tw'], d['usable'], d['apps']) == (True, None, False, [])
    assert d['need'] == '2.25.0'


def test_another_program_called_tw_is_not_tw(client, fake_tw):
    fake_tw('Usage: tailwind', version='tailwindcss 4.1')
    assert client.get('/api/apps').get_json()['tw'] is None


def test_an_old_tw_says_its_version(client, fake_tw):
    fake_tw('[tw] [*] alpha (v1.0) [hook]\n', version='taskwarrior 2.6.2\ntw v2.24.0')     # it ignores --json
    d = client.get('/api/apps').get_json()
    assert (d['success'], d['tw'], d['usable'], d['apps']) == (True, '2.24.0', False, [])


def test_the_list_is_what_tw_says_and_is_cached(client, fake_tw, app_module):
    calls = fake_tw(listing(app_entry('alpha'), app_entry('beta', status='available')))
    d = client.get('/api/apps').get_json()
    assert d['success'] and d['usable'] and d['registry']
    assert [(a['name'], a['status']) for a in d['apps']] == [('alpha', 'installed'), ('beta', 'available')]
    client.get('/api/apps')
    assert calls.read_text() == '-l --json\n'
    app_module._apps_forget()                       # as after a tw command in the console
    client.get('/api/apps')
    assert calls.read_text() == '-l --json\n' * 2


def test_an_offline_answer_is_not_cached(client, fake_tw):
    calls = fake_tw(listing(app_entry('alpha'), registry=False))
    assert client.get('/api/apps').get_json()['registry'] is False
    client.get('/api/apps')
    assert calls.read_text().count('--json') == 2


def test_a_name_that_is_no_app_name_is_dropped(client, fake_tw):
    """The registry comes from the network and its names go into a tw command."""
    fake_tw(listing(*(app_entry(n) for n in ('ok', 'taskwarrior.vim', '-rf', 'a b', 'a;ls', '../x', ''))))
    assert [a['name'] for a in client.get('/api/apps').get_json()['apps']] == ['ok', 'taskwarrior.vim']


def test_a_repo_that_is_no_web_address_is_dropped(client, fake_tw):
    fake_tw(listing(app_entry('ok', repo='javascript:alert(1)')))
    assert client.get('/api/apps').get_json()['apps'][0]['repo'] is None


def test_a_broken_tw_is_an_error(client, fake_tw):
    fake_tw('', code=1)
    r = client.get('/api/apps')
    assert r.status_code == 502 and not r.get_json()['success']


# ── READMEs: by app name, only from ~/.task/docs ──────────────────────────────

def test_readme_by_name(client, fake_tw):
    docs = fake_tw.home / '.task' / 'docs'
    (docs / 'alpha_README.md').write_text('# Alpha')
    (fake_tw.home / 'secret.md').write_text('secret')
    (docs / 'link.md').symlink_to(fake_tw.home / 'secret.md')
    (docs / 'x.txt').write_text('no')
    fake_tw(listing(app_entry('alpha', readme='~/.task/docs/alpha_README.md'), app_entry('none'),
                    app_entry('out', readme='~/.task/docs/../../secret.md'),
                    app_entry('link', readme='~/.task/docs/link.md'),
                    app_entry('txt', readme='~/.task/docs/x.txt'),
                    app_entry('missing', readme='~/.task/docs/missing.md')))
    d = client.get('/api/apps/readme/alpha').get_json()
    assert d['success'] and d['markdown'] == '# Alpha' and d['repo'] == 'https://github.com/x/alpha'
    for name in ('none', 'out', 'link', 'txt', 'missing', 'nope', '..%2Fsecret'):
        assert client.get('/api/apps/readme/' + name).status_code == 404, name


# ── the console: tw's own argv, no shell ──────────────────────────────────────

@pytest.mark.parametrize('cmd', ['-I vit', '-u taskwarrior.vim', '-r tw-tui'])
def test_console_runs_tw_itself(app_module, fake_tw, cmd):
    fake_tw('')
    argv, interactive = app_module._pty_argv({'kind': 'tw', 'cmd': cmd}, SH)
    assert os.path.basename(argv[0]) == 'tw' and argv[1:] == cmd.split() and not interactive


@pytest.mark.parametrize('cmd', ['-I', '-s', '-I a b', '-I a;ls', '-I -rf', '--debug=3 -I a', 'next', ''])
def test_console_refuses_any_other_tw_command(app_module, fake_tw, cmd):
    fake_tw('')
    with pytest.raises(ValueError):
        app_module._pty_argv({'kind': 'tw', 'cmd': cmd}, SH)


def test_console_without_tw_says_so(app_module, fake_tw):
    with pytest.raises(ValueError, match='not installed'):
        app_module._pty_argv({'kind': 'tw', 'cmd': '-I vit'}, SH)


def test_a_tw_command_waits_for_a_running_sync(app_module, monkeypatch):
    said = []
    monkeypatch.setattr(app_module, 'SYNC_TIMEOUT', 0.05)
    with app_module._git_net_lock:
        assert app_module._wait_for_sync(said.append) is False
    assert 'sync' in said[0]
    said.clear()
    assert app_module._wait_for_sync(said.append) is True and not said
    assert not app_module._git_net_lock.locked()        # it only waits; a prompt left open must not hold up syncs
