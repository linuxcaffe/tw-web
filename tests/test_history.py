"""Menu → History: /api/history reads `gittw history --json` (gittw 0.6.0+) and never writes. run_command is
stubbed: nothing here runs gittw or touches ~/.task."""
import json

import pytest

LOCAL = {'Host': 'localhost:5000'}
U = 'ce3d578d-0000-4000-8000-000000000001'
EVENT = {'date': '2026-12-19T18:02:00-05:00', 'user': 'sam', 'station': 's5', 'commit': 'abc1234', 'uuid': U,
         'description': 'buy shingles', 'changes': ['completed']}


@pytest.fixture
def gittw(app_module, monkeypatch, tmp_path):
    calls, answer = [], {'success': True, 'stdout': json.dumps({'changes': [EVENT]}), 'stderr': '', 'returncode': 0}
    (tmp_path / '.git').mkdir()
    monkeypatch.setattr(app_module, '_gittw', lambda: '/x/gittw')
    monkeypatch.setattr(app_module, '_task_dir', lambda: tmp_path)

    def fake(args, timeout=None, env=None, **_):
        calls.append(list(args))
        return dict(answer)
    monkeypatch.setattr(app_module, 'run_command', fake)
    fake.calls, fake.answer = calls, answer
    return fake


def get(client, query=''):
    r = client.get('/api/history' + query, headers=LOCAL)
    return r.status_code, r.get_json()


def test_recent_changes(client, gittw):
    status, d = get(client)
    assert status == 200 and d['success'] and d['changes'] == [EVENT]
    assert gittw.calls == [['/x/gittw', 'history', '--json', '-n', '50']]


def test_filter_who_and_length_go_as_separate_arguments(client, gittw):
    get(client, '?filter=project:home%20-roof%20%22two%20words%22&by=sam&n=100')
    assert gittw.calls == [['/x/gittw', 'history', '--json', '-n', '100', '--by=sam', '--',
                            'project:home', '-roof', 'two words']]


@pytest.mark.parametrize('n, sent', [('0', '1'), ('99999', '500'), ('x', '50'), ('-3', '1')])
def test_the_length_is_bounded(client, gittw, n, sent):
    get(client, f'?n={n}')
    assert gittw.calls[0][4] == sent


def test_one_task_is_shaped_like_the_list(client, gittw):
    e = {k: v for k, v in EVENT.items() if k not in ('uuid', 'description')}
    gittw.answer['stdout'] = json.dumps({'uuid': U, 'description': 'buy shingles', 'changes': [e]})
    _, d = get(client, '?filter=12')
    assert d['changes'] == [EVENT] and d['uuid'] == U


def test_no_match_is_an_empty_list_not_an_error(client, gittw):
    gittw.answer.update(success=False, stdout='', stderr="gittw: no task matches 'zzz' (give an ID…)", returncode=1)
    assert get(client, '?filter=zzz') == (200, {'success': True, 'changes': []})


def test_a_bad_filter_says_what_task_said(client, gittw):
    gittw.answer.update(success=False, stdout='', returncode=1,
                        stderr="gittw: task can't use that filter: Mismatched parentheses in expression")
    status, d = get(client, '?filter=(')
    assert status == 400 and 'Mismatched parentheses' in d['error'] and not d['error'].startswith('gittw:')


def test_unbalanced_quotes_never_reach_gittw(client, gittw):
    status, d = get(client, "?filter=don't")
    assert status == 400 and 'quot' in d['error'].lower() and gittw.calls == []


@pytest.mark.parametrize('stderr', [
    'usage: gittw history [-h] [--json] TASK\ngittw history: error: the following arguments are required: TASK',
    "usage: gittw [-h]\ngittw: error: argument command: invalid choice: 'history'"])
def test_an_older_gittw_is_named(client, gittw, stderr):
    gittw.answer.update(success=False, stdout='', stderr=stderr, returncode=2)
    status, d = get(client)
    assert status == 503 and '0.6.0' in d['error']


def test_output_that_is_not_json_is_an_error(client, gittw):
    gittw.answer['stdout'] = 'usage: gittw history …'        # a filter of -h
    status, d = get(client, '?filter=-h')
    assert status == 500 and not d['success']


def test_without_gittw_or_a_repo_it_says_what_is_needed(client, gittw, app_module, monkeypatch, tmp_path):
    monkeypatch.setattr(app_module, '_gittw', lambda: None)
    status, d = get(client)
    assert status == 503 and 'gittw' in d['error'] and gittw.calls == []
    monkeypatch.setattr(app_module, '_gittw', lambda: '/x/gittw')
    (tmp_path / '.git').rmdir()
    assert get(client)[0] == 503 and gittw.calls == []


def test_it_only_reads(client, gittw):
    assert client.post('/api/history', headers={**LOCAL, 'Origin': 'http://localhost:5000'}).status_code == 405
