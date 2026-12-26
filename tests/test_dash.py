"""Menu → Dashboard: /api/dash and /api/dash/days read the data files and git's record of them (tw_dash.py,
tw_tasks.py), in ff4, JSON lines or both. A throwaway folder; `task` is never run."""
import json
import os
import subprocess

import pytest

LOCAL = {'Host': 'localhost:5000'}


def js(uuid, modified='20261226T100000Z', **kw):
    return json.dumps({'uuid': uuid, 'description': uuid, 'status': 'pending', 'modified': modified, **kw}) + '\n'


def ff4(uuid, **kw):
    a = {'uuid': uuid, 'description': uuid, 'status': 'pending', 'modified': '1700000000', **kw}
    return '[' + ' '.join(f'{k}:"{a[k]}"' for k in sorted(a)) + ']\n'


@pytest.fixture
def data(app_module, monkeypatch, tmp_path):
    monkeypatch.setattr(app_module, '_data_dir', lambda: tmp_path)
    monkeypatch.setattr(app_module, '_dash_history', app_module.tw_dash.History())
    (tmp_path / 'pending.data').write_text(js('a'))
    (tmp_path / 'completed.data').write_text(js('c', status='completed'))
    return tmp_path


def get(client, path):
    r = client.get(path, headers=LOCAL)
    return r.status_code, r.get_json()


def commit(d, when):
    env = {**os.environ, 'GIT_COMMITTER_DATE': when, 'GIT_AUTHOR_DATE': when, 'GIT_CONFIG_GLOBAL': '/dev/null'}
    for a in (['init', '-q'], ['add', '-A'], ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'x']):
        subprocess.run(['git', '-C', str(d), *a], env=env, check=True)


@pytest.mark.parametrize('pending', [js('a') + js('b', due='20231114T221323Z'), ff4('a') + ff4('b', due='1700000003'),
                                     js('a') + ff4('b', due='1700000003')], ids=['json', 'ff4', 'both'])
def test_every_task_in_either_format(client, data, pending):
    (data / 'pending.data').write_text(pending)
    status, d = get(client, '/api/dash')
    assert status == 200 and d['success'] and d['unread'] == 0
    t = {t['uuid']: t for t in d['tasks']}
    assert set(t) == {'a', 'b', 'c'} and t['b']['due'] == '20231114T221323Z'


def test_ff4_text_reads_as_task_shows_it(client, data):
    (data / 'pending.data').write_text(ff4('a', description=r'a \"q\" \\ &open;x&close; http:\/\/é'))
    assert [t['description'] for t in get(client, '/api/dash')[1]['tasks'] if t['uuid'] == 'a'] == ['a "q" \\ [x] http://é']


def test_annotations_stay_home(client, data):
    (data / 'pending.data').write_text(js('a', annotations=[{'entry': '', 'description': 'private'}]) +
                                       ff4('b', annotation_1700000009='private'))
    assert 'private' not in json.dumps(get(client, '/api/dash')[1])


def test_lines_it_cannot_read_are_counted(client, data):
    with open(data / 'pending.data', 'a') as f:
        f.write('{"uuid":"e","descr\n[uuid:"f" status:"pen\n')
    d = get(client, '/api/dash')[1]
    assert len(d['tasks']) == 2 and d['unread'] == 2


def test_each_recorded_day_as_it_was(client, data):
    (data / 'pending.data').write_text(ff4('a', project='p.q') + ff4('b') + ff4('later', wait='1769904000'))
    commit(data, '2026-01-10T12:00:00Z')
    (data / 'pending.data').write_text(js('a', project='p.q'))
    commit(data, '2026-01-12T12:00:00Z')
    days = get(client, '/api/dash/days')[1]['days']
    assert [d['open'] for d in days] == [{'p': 1, 'no project': 1}, {'p': 1}], 'hidden until later is not open'
    then = get(client, '/api/dash?at=' + days[0]['commit'])[1]
    assert {t['uuid'] for t in then['tasks']} == {'a', 'b', 'later', 'c'}


@pytest.mark.parametrize('at', ['HEAD', '0' * 40, '--output=x', 'master:local.rc'])
def test_only_commits_it_has_listed(client, data, at):
    commit(data, '2026-01-10T12:00:00Z')
    get(client, '/api/dash/days')
    assert get(client, '/api/dash?at=' + at)[0] == 404


def test_without_git_there_are_no_days(client, data):
    assert get(client, '/api/dash/days') == (200, {'success': True, 'days': []})


def test_the_modules_are_not_served(client):
    for name in ('tw_dash.py', 'tw_tasks.py'):
        assert client.get('/' + name, headers=LOCAL).status_code == 404
