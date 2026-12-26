"""The three task-list reads build their filter one way (_task_filter_args).

Known bugs 5, 6 and 13 (tw:docs/tw-web-known-bugs.md): /api/tasks/planned and /api/tasks/due
dropped the raw filter (both replaced by /api/tasks/dated, 2026-11-23: test_dated.py); and reads that use a report (`count`, `projects`) silently applied the
CLI's active context, which tw-web never shows. In 2.6.2 `export` ignores the active context,
but `count` and the `projects` report apply it, so every read says rc.context=none and takes
its context only from the nav bar's `context=` parameter.
"""
import pytest

CTX = 'project:work'
BASE = ['task', 'rc.context=none']
MATCH = BASE + ['rc.verbose=nothing', '_uuids']         # the filter's words come after a command, always


@pytest.fixture
def work_context(app_module, monkeypatch):
    monkeypatch.setattr(app_module, '_get_context_filters', lambda: {'work': CTX})


@pytest.mark.parametrize('url,tail', [
    ('/api/tasks',         ['export']),
])
def test_status_and_context(client, captured, work_context, url, tail):
    client.get(url + '?status=pending&context=work')
    assert captured == [MATCH + ['(', CTX, ')'], BASE + ['status:pending'] + tail]


@pytest.mark.parametrize('url,tail', [
    ('/api/tasks',         ['export']),
])
def test_raw_filter_is_one_parenthesised_term(client, captured, url, tail):
    client.get(url + '?status=completed&context=work&rawfilter=project:work%20or%20%2Bx')
    assert captured == [MATCH + ['(', 'project:work', 'or', '+x', ')'], BASE + ['status:completed'] + tail]


# dev task 145: the command bar's filter goes with the status buttons (it replaced them, so every filter had
# to name a status, and one that didn't mixed them all), unless it names a status or the tasks themselves
@pytest.mark.parametrize('raw,status_kept', [
    ('project:work', True),
    ('description.has:status', True),
    ('+pendingreview', True),
    ('status:completed project:work', False),
    ('status.not:deleted', False),
    ('+COMPLETED', False),
    ('-PENDING +work', False),
    ('( +DELETED or +WAITING )', False),
    ('uuid:0123abcd-0000-4000-8000-000000000000', False),
])
def test_raw_filter_takes_the_status_buttons_unless_it_names_one(client, captured, raw, status_kept):
    from urllib.parse import quote
    client.get('/api/tasks?status=completed,deleted&rawfilter=' + quote(raw))
    status = ['(', 'status:completed', 'or', 'status:deleted', ')']
    import shlex
    assert captured == [MATCH + ['('] + shlex.split(raw) + [')'], BASE + (status if status_kept else []) + ['export']]


@pytest.mark.parametrize('url', ['/api/tasks', '/api/tasks/dated'])
def test_unparseable_raw_filter_is_refused(client, captured, url):
    r = client.get(url + '?rawfilter=%22unclosed')
    assert r.status_code == 400 and not captured


@pytest.mark.parametrize('url', [
    '/api/tasks', '/api/tasks/dated', '/api/projects', '/api/projects?active=1',
    '/api/tags', '/api/tags?all=1', '/api/health', '/api/stats', '/api/vtags?match=DUE',
])
def test_reads_never_use_the_cli_context(client, captured, url):
    client.get(url)
    reads = [c for c in captured if c[1] not in ('_show', '_get', '_version')]
    assert reads, url
    for c in reads:
        assert 'rc.context=none' in c, (url, c)


def test_context_expression_is_split_like_task_splits_it(client, captured, app_module, monkeypatch):
    # One argument holding `a or b` matched nothing for contexts with quotes (live, 2026-10-15:
    # 'personal' gave 0 tasks, task's own context 9). Split, it matches task's own count.
    expr = "description.has:'(djp|lena)' or project:friend"
    monkeypatch.setattr(app_module, '_get_context_filters', lambda: {'personal': expr})
    client.get('/api/tasks?status=pending&context=personal')
    assert captured == [MATCH + ['(', 'description.has:(djp|lena)', 'or', 'project:friend', ')'],
                        BASE + ['status:pending', 'export']]


# A filter ran a shell command: `execute 'x )⏎#'` before `export` made execute the command, from any web page
# that could send the browser to a tw-web address (2026-12-26). The words now only follow a command.
READS = ['/api/tasks', '/api/tasks/dated', '/api/dash/match']


@pytest.mark.parametrize('url', READS)
@pytest.mark.parametrize('word', ['execute', 'exec', 'runit', "'execute'", '"execute"', '(execute', r'\u0065xecute', 'or execute', '-- execute'])
def test_a_filter_never_runs_a_command(client, app_module, tmp_path, monkeypatch, url, word):
    import shlex
    ran = tmp_path / 'ran'
    monkeypatch.setitem(app_module._TW_ENV, 'TASKRC', str(tmp_path / 'rc'))
    monkeypatch.setitem(app_module._TW_ENV, 'TASKDATA', str(tmp_path))
    (tmp_path / 'rc').write_text(f'data.location={tmp_path}\nalias.runit=execute\n')
    for cmd in (f'touch {ran}', f'touch {ran} )\n#', f'touch {ran} #', f'x ); touch {ran}; ( x'):
        for quoted in (shlex.quote(word), word if word[0] not in '"\'(\\' else shlex.quote(word)):
            client.get(url, query_string={'rawfilter': f'{quoted} {shlex.quote(cmd)}'})
            client.get(url, query_string={'rawfilter': f'project:x or {quoted} {shlex.quote(cmd)}'})
    assert not ran.exists()


@pytest.mark.parametrize('url', READS)
@pytest.mark.parametrize('raw', ['rc.hooks=on', 'rc:/tmp/x', 'rc=/tmp/x', '+x rc.data.location:/tmp'])
def test_a_filter_cant_change_settings(client, captured, url, raw):
    r = client.get(url, query_string={'rawfilter': raw})
    assert r.status_code == 400 and "can't change settings" in r.get_json()['error'] and not captured


@pytest.mark.parametrize('raw,n', [('limit:2', 2), ('lim:1', 1), ('project:p limit:2', 2), ('project:q limit:2', 1), ('limit:9', 4)])
def test_a_limit_counts_what_the_status_buttons_leave(client, app_module, tmp_path, monkeypatch, raw, n):
    import json
    (tmp_path / 'rc').write_text(f'data.location={tmp_path}\n')
    monkeypatch.setitem(app_module._TW_ENV, 'TASKRC', str(tmp_path / 'rc'))
    monkeypatch.setitem(app_module._TW_ENV, 'TASKDATA', str(tmp_path))
    task = lambda i, status, project: json.dumps({'uuid': f'{i:08d}-0000-4000-8000-000000000000', 'description': 'x', 'status': status,
                                                  'project': project, 'entry': '20261226T100000Z', 'end': '20261226T100000Z'}) + '\n'
    (tmp_path / 'pending.data').write_text(''.join(task(i, 'pending', 'p') for i in range(6)))
    (tmp_path / 'completed.data').write_text(''.join(task(i, 'completed', 'q' if i == 9 else 'p') for i in range(6, 10)))
    got = client.get('/api/tasks', query_string={'status': 'completed', 'rawfilter': raw}).get_json()['tasks']
    assert len(got) == n and {t['status'] for t in got} == {'completed'}
