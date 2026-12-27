"""An invisible control character in one task (pasted terminal text) mustn't take the page down.

task writes such a character as it is, inside a JSON string, which strict JSON refuses: one task with
an ESC in it, and List, Kanban, Agenda and Calendar had no tasks at all (2026-12-26, found with tw-locker's messy scene).
"""
import re

import pytest

import app

RAW = '[{"id":1,"uuid":"00000001-0000-4000-8000-000000000000","description":"red \x1b[31mtext\x07","status":"pending","due":"20270101T000000Z","urgency":1}]'


@pytest.fixture
def client(monkeypatch):
    done = {'success': True, 'stdout': RAW, 'stderr': '', 'returncode': 0}
    monkeypatch.setattr(app, 'run_task_command', lambda *a, **k: done)
    monkeypatch.setattr(app, 'run_command', lambda *a, **k: done)
    return app.app.test_client()


@pytest.mark.parametrize('url,key', [('/api/tasks?status=pending', 'tasks'), ('/api/tasks/dated?status=pending', 'data')])
def test_the_task_is_read_as_it_is(client, url, key):
    r = client.get(url)
    assert r.status_code == 200, r.get_json()
    assert [t['description'] for t in r.get_json()[key]] == ['red \x1b[31mtext\x07']
    assert b'\x1b' not in r.data, 'escaped on the way to the browser, whose JSON is strict'


def test_every_read_of_a_program_uses_the_lenient_reader():
    source = open(app.__file__, encoding='utf-8').read()
    assert not re.findall(r"json\.loads\(\w+\['stdout'\].*", source)
