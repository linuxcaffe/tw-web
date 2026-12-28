"""Menu → Dashboard: /api/dash and /api/dash/days read the data files and git's record of them (tw_dash.py,
tw_tasks.py), in ff4, JSON lines or both. A throwaway folder; `task` runs only for a filter, on throwaway folders."""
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
    known = get(client, '/api/dash/days')[1]['versions']
    assert [sorted(known[str(v)]['uuid'] for v in d['open']) for d in days] == [['a', 'b'], ['a']], 'hidden until later is not open'
    then = get(client, '/api/dash?at=' + days[0]['commit'])[1]
    assert {t['uuid'] for t in then['tasks']} == {'a', 'b', 'later', 'c'}


@pytest.mark.parametrize('at', ['HEAD', '0' * 40, '--output=x', 'master:local.rc'])
def test_only_commits_it_has_listed(client, data, at):
    commit(data, '2026-01-10T12:00:00Z')
    get(client, '/api/dash/days')
    assert get(client, '/api/dash?at=' + at)[0] == 404


def test_without_git_there_are_no_days(client, data):
    assert get(client, '/api/dash/days') == (200, {'success': True, 'days': [], 'versions': {}})


def test_the_modules_are_not_served(client):
    for name in ('tw_dash.py', 'tw_tasks.py'):
        assert client.get('/' + name, headers=LOCAL).status_code == 404


@pytest.fixture
def two_days(client, data, monkeypatch):
    """a: project p, then q. b: next to it, tagged. A template and one past its until: neither may upset a filter."""
    monkeypatch.setenv('TASKDATA', str(data))
    monkeypatch.setitem(__import__('app')._TW_ENV, 'TASKDATA', str(data))
    U = '00000000-0000-4000-8000-00000000000'
    rest = (ff4(U + '2', tags='x', tags_x='x') + js(U + '3', status='recurring', recur='daily', due='20260101T000000Z') +
            js(U + '4', project='p', until='20260111T000000Z'))
    (data / 'completed.data').write_text('')
    (data / 'pending.data').write_text(js(U + '1', project='p') + rest)
    commit(data, '2026-01-10T12:00:00Z')
    (data / 'pending.data').write_text(js(U + '1', project='q') + rest)
    commit(data, '2026-01-12T12:00:00Z')
    days = get(client, '/api/dash/days')[1]

    def match(query):
        status, d = get(client, '/api/dash/match?' + query)
        assert status == 200, d
        return [sorted(days['versions'][str(v)]['uuid'][-1] for v in day['open'] if v in d['versions']) for day in days['days']]
    return match


def test_a_filter_is_judged_by_task_on_each_day_as_it_was(two_days):
    assert two_days('rawfilter=project:p') == [['1', '4'], ['4']]
    assert two_days('rawfilter=%2Bx or project:q') == [['2'], ['1', '2']]


def test_a_context_counts_and_a_raw_filter_replaces_it(two_days, app_module, monkeypatch):
    monkeypatch.setattr(app_module, '_get_context_filters', lambda: {'c': 'project:q'})
    assert two_days('context=c') == [[], ['1']]
    assert two_days('context=c&rawfilter=%2Bx') == [['2'], ['2']]


def test_no_filter_matches_everything(client, data):
    d = get(client, '/api/dash/match')[1]
    assert d['uuids'] is None and d['versions'] is None


@pytest.mark.parametrize('raw', ['"open', '( project:p'])
def test_a_bad_filter_says_so(client, data, raw):
    r = client.get('/api/dash/match', query_string={'rawfilter': raw}, headers=LOCAL)
    assert r.status_code == 400 and r.get_json()['error']


def test_the_throwaway_folder_is_gone_afterwards(two_days, tmp_path_factory, monkeypatch):
    tmp = tmp_path_factory.mktemp('t')
    monkeypatch.setattr('tempfile.tempdir', str(tmp))
    assert two_days('rawfilter=project:p') and list(tmp.iterdir()) == []


# ── dashboard.rc ──
def rc(app_module, monkeypatch, d, text, local=''):
    monkeypatch.setattr(app_module, '_task_dir', lambda: d)
    (d / 'config').mkdir(exist_ok=True)
    (d / 'config/dashboard.rc').write_text(text)
    (d / 'local.rc').write_text(local)


def test_without_a_file_every_panel_in_the_usual_order(client, app_module, monkeypatch, tmp_path):
    monkeypatch.setattr(app_module, '_task_dir', lambda: tmp_path)
    d = get(client, '/api/dash/settings')[1]
    assert d['panels'] == ['nag', 'tiles', 'events', 'due', 'recent', 'time', 'done', 'projects', 'ages']
    assert d['own'] == {} and d['problems'] == [] and d['range'] == '90'


def test_the_page_has_the_panels_the_reader_knows(app_module):
    import re
    from pathlib import Path
    html = (Path(app_module.__file__).parent / 'dashboard.html').read_text()
    assert tuple(re.findall(r'data-part="(\w+)"', html)) == app_module.tw_dash.PANELS


def test_own_panels_order_and_this_station(client, app_module, monkeypatch, tmp_path):
    rc(app_module, monkeypatch, tmp_path, """# mine
dashboard.panels = tiles, bills,due , done7
dashboard.range=30     # days
dashboard.panel.bills.title  = Bills = money
dashboard.panel.bills.filter = project:exp or +bill
dashboard.panel.done7.filter = status:completed end.after:now-7d
dashboard.panel.done7.limit  = 5
""", local='dashboard.range = all\nother.setting = 1\n')
    d = get(client, '/api/dash/settings')[1]
    assert d['problems'] == [] and d['panels'] == ['tiles', 'bills', 'due', 'done7'] and d['range'] == 'all'
    assert d['own'] == {'bills': {'title': 'Bills = money', 'filter': 'project:exp or +bill', 'limit': 10, 'open': True},
                        'done7': {'title': 'done7', 'filter': 'status:completed end.after:now-7d', 'limit': 5, 'open': False}}


def test_own_panels_come_after_the_changes_unless_placed(client, app_module, monkeypatch, tmp_path):
    rc(app_module, monkeypatch, tmp_path, 'dashboard.panel.a.filter = +x\n')
    assert get(client, '/api/dash/settings')[1]['panels'][:7] == ['nag', 'tiles', 'events', 'due', 'recent', 'a', 'time']


@pytest.mark.parametrize('line,said', [
    ('dashboard.panels = tiles, nope', 'no panel called nope'),
    ('dashboard.panel.due.filter = +x', 'due is a built-in panel'),
    ('dashboard.panel.a.title = A', 'dashboard.panel.a.filter is missing'),
    ('dashboard.panel.ok.limit = lots', 'a number from 1 to 999'),
    ('dashboard.range = 7', 'one of 30, 90, 365, all'),
    ('dashboard.panel.a b.filter = +x', 'not a setting'),
    ('dashboard.panel.ok.command = date', 'not a setting'),
])
def test_a_mistake_is_named_and_the_rest_works(client, app_module, monkeypatch, tmp_path, line, said):
    rc(app_module, monkeypatch, tmp_path, 'dashboard.panel.ok.filter = +ok\n' + line + '\n')
    d = get(client, '/api/dash/settings')[1]
    assert len(d['problems']) == 1 and said in d['problems'][0], d['problems']
    assert 'ok' in d['own'] and d['own']['ok']['limit'] == 10 and 'tiles' in d['panels']


def test_a_panels_filter_cant_run_or_set_anything(client, app_module, monkeypatch, tmp_path):
    rc(app_module, monkeypatch, tmp_path, 'dashboard.panel.a.filter = rc.hooks=on\ndashboard.panel.b.filter = "open\n')
    assert set(get(client, '/api/dash/settings')[1]['own']) == {'a', 'b'}
    for f in ('rc.hooks=on', '"open'):
        assert client.get('/api/dash/match', query_string={'rawfilter': f}, headers=LOCAL).status_code == 400


# ── the nag: smart-nag's rules, read with its own library (tests/fixtures: a copy, from awesome-taskwarrior) ──
NAG_RC = """
nag.popup = on
condition.late.filter = +PENDING due.before:today -nonag
condition.late.msg    = task <id> "<description>" is <due.age> overdue, one of {count}!
condition.late.sort   = due+
condition.late.type   = nag
condition.other.filter = +PENDING
condition.other.msg    = Try <description>
condition.other.sort   = urgency-
condition.sane.filter = +PENDING
condition.sane.type   = check
"""


@pytest.fixture
def nag(client, app_module, monkeypatch, tmp_path):
    import shutil
    from pathlib import Path
    def setup(rc=NAG_RC, lib=True):
        for d in ('config', 'scripts'):
            (tmp_path / d).mkdir(exist_ok=True)
        (tmp_path / 'config/smart-nag.rc').write_text(rc)
        if lib:
            shutil.copy(Path(__file__).parent / 'fixtures/tw_condition_lib.py', tmp_path / 'scripts')
        (tmp_path / 'rc').write_text(f'data.location={tmp_path}\n')
        monkeypatch.setattr(app_module, '_task_dir', lambda: tmp_path)
        for k, v in (('TASKRC', tmp_path / 'rc'), ('TASKDATA', tmp_path)):
            monkeypatch.setitem(app_module._TW_ENV, k, str(v))
        u = lambda n: f'{n:08d}-0000-4000-8000-000000000000'
        task = lambda n, d, **kw: json.dumps({'uuid': u(n), 'description': d, 'status': 'pending', 'entry': '20260101T000000Z', **kw}) + '\n'
        (tmp_path / 'pending.data').write_text(
            task(1, 'plain') + task(2, 'late', due='20260201T000000Z') + task(3, 'later <due> "q"', due='20260101T000000Z')
            + task(4, 'quiet', due='20250101T000000Z', tags=['nonag']) + task(5, 'high', priority='H'))
        (tmp_path / 'completed.data').write_text('')
        return get(client, '/api/dash/nag')
    return setup


def test_nags_in_smart_nags_order_each_task_once(nag):
    status, d = nag()
    assert status == 200 and d['problems'] == []
    assert [(int(n['uuid'][:8]), n['rule']) for n in d['nags']][:2] == [(3, 'late'), (2, 'late')], 'the longest overdue first'
    assert sorted(int(n['uuid'][:8]) for n in d['nags']) == [1, 2, 3, 4, 5]
    first, other = d['nags'][0], next(n for n in d['nags'] if n['rule'] == 'other')
    assert first['before'] == '' and first['after'].startswith(' is ') and first['after'].endswith('overdue, one of {count}!') and '<' not in first['after']
    assert other['before'] == 'Try ' and other['after'] == ''


def test_smart_nags_excluded_tags_never_nag(nag):
    status, d = nag('nag.tags-exclude = daily, nonag\n' + NAG_RC)
    assert status == 200 and sorted(int(n['uuid'][:8]) for n in d['nags']) == [1, 2, 3, 5]


@pytest.mark.parametrize('lib,rc', [(False, NAG_RC), (True, None)])
def test_no_nag_without_smart_nag(nag, tmp_path, app_module, client, lib, rc):
    nag(lib=lib)
    if rc is None:
        (tmp_path / 'config/smart-nag.rc').unlink()
    assert get(client, '/api/dash/nag') == (200, {'success': True, 'nags': None, 'problems': []})


def test_a_rule_that_doesnt_work_is_named_and_the_others_go_on(nag):
    status, d = nag('condition.bad.filter = ( +PENDING\ncondition.set.filter = rc.hooks=on\n' + NAG_RC)
    assert status == 200 and len(d['nags']) == 5
    assert [p.split(':')[0] for p in d['problems']] == ['bad', 'set']


def test_todays_matches_without_the_past(client, app_module, nag, monkeypatch):
    nag()
    monkeypatch.setattr(app_module._dash_history, 'matching', lambda *a: pytest.fail('read the past'))
    d = client.get('/api/dash/match', query_string={'rawfilter': 'due.any:', 'now': '1'}, headers=LOCAL).get_json()
    assert len(d['uuids']) == 3 and 'versions' not in d
