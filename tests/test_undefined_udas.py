"""An attribute task doesn't know is text to it: `task 1 modify state:todo` without uda.state.type makes
"state:todo" the description. A new user's Taskwarrior has none of the ones tw-web writes, so the first card
dragged on the Kanban board lost its description (2026-12-29). tw-web defines those for the command itself.
These run the real `task`, on a taskrc without any UDA.
"""
import pytest


@pytest.fixture
def bare(app_module, monkeypatch, tmp_path):
    (tmp_path / 'data').mkdir()
    (tmp_path / 'taskrc').write_text(f'data.location={tmp_path}/data\nhooks=off\nconfirmation=no\nverbose=nothing\n')
    env = {**app_module._TW_ENV, 'TASKRC': str(tmp_path / 'taskrc'), 'TASKDATA': str(tmp_path / 'data')}
    monkeypatch.setattr(app_module, '_TW_ENV', env)
    return tmp_path


def _add(client, **more):
    r = client.post('/api/task/add', json={'description': 'fix the gutter', **more}).get_json()
    assert r['success'], r
    return r['task']['uuid']


def test_a_kanban_move_keeps_the_description(client, bare):
    uuid = _add(client)
    assert client.post('/api/kanban/move', json={'uuid': uuid, 'to': 'todo'}).get_json()['success']
    task = client.get(f'/api/task/{uuid}').get_json()
    assert (task['description'], task['state']) == ('fix the gutter', 'todo')
    assert client.post('/api/kanban/move', json={'uuid': uuid, 'to': ''}).get_json()['success']
    task = client.get(f'/api/task/{uuid}').get_json()
    assert task['description'] == 'fix the gutter' and 'state' not in task


@pytest.mark.parametrize('key, value, kept', [('due_duration', '1h', 'PT1H'), ('sched_duration', '30min', 'PT30M'),
                                              ('state', 'todo', 'todo'), ('r', '1w', '1w')])
def test_an_edit_keeps_the_description(client, bare, key, value, kept):
    uuid = _add(client)
    assert client.put(f'/api/task/{uuid}/modify', json={key: value}).get_json()['success']
    task = client.get(f'/api/task/{uuid}').get_json()
    assert (task['description'], task[key]) == ('fix the gutter', kept)


@pytest.mark.parametrize('key, value', [('state', 'todo'), ('due_duration', '1h'), ('sched_duration', '30min')])
def test_a_new_task_keeps_the_description(client, bare, key, value):
    task = client.get(f'/api/task/{_add(client, **{key: value})}').get_json()
    assert task['description'] == 'fix the gutter' and key in task


def test_your_own_definition_is_left_alone(client, bare):
    with open(bare / 'taskrc', 'a') as f:
        f.write('uda.state.type=string\nuda.state.values=todo,review\n')
    uuid = _add(client)
    assert not client.put(f'/api/task/{uuid}/modify', json={'state': 'nonsense'}).get_json()['success']


def test_text_after_the_dashes_defines_nothing(client, bare, app_module):
    assert app_module._missing_udas(['task', 'add', '--', 'state:todo']) == []
    assert app_module._missing_udas(['task', '1', 'modify', 'project:home']) == []
