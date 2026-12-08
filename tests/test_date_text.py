"""The four date fields are text, passed to `task` as typed (eom, friday, due-2d, 2026-12-20).
2.6.2 works a reference like wait:due-2d out once, left to right, against the values set so far
in the same command: so the routes send a referenced date before the one that refers to it."""
from datetime import datetime

import pytest

H = {'Origin': 'http://localhost'}


def _dates(argv):
    return [a.split(':', 1)[0] for a in argv if a.split(':', 1)[0] in ('due', 'scheduled', 'wait', 'until')]


def _write(captured):
    return [c for c in captured if 'add' in c or 'modify' in c or 'log' in c][0]


@pytest.mark.parametrize('route,method', [('/api/task/add', 'post'),
                                          ('/api/task/1/modify', 'put')])
def test_a_referenced_date_goes_first(client, captured, route, method):
    getattr(client, method)(route, headers=H, json={
        'description': 'x', 'wait': 'due-2d', 'until': 'due+1wk', 'due': 'scheduled+1d',
        'scheduled': '2030-01-10'})
    assert _dates(_write(captured)) == ['scheduled', 'due', 'wait', 'until']


def test_unrelated_dates_keep_their_order_and_text(client, captured):
    client.post('/api/task/add', headers=H, json={
        'description': 'x', 'due': 'eom', 'scheduled': 'friday', 'wait': '2030-01-02T09:00'})
    argv = _write(captured)
    assert [a for a in argv if a.split(':', 1)[0] in ('due', 'scheduled', 'wait')] == \
        ['due:eom', 'scheduled:friday', 'wait:2030-01-02T09:00']


def test_sched_is_scheduled(client, captured):
    client.post('/api/task/add', headers=H, json={'description': 'x', 'wait': 'sched-90min',
                                                    'scheduled': 'tomorrow'})
    assert _dates(_write(captured)) == ['scheduled', 'wait']


def test_a_circle_goes_as_typed(client, captured):
    """due:wait+1d with wait:due-1d: task decides (it uses the stored value for the later one)"""
    client.put('/api/task/1/modify', headers=H, json={'wait': 'due-1d', 'due': 'wait+1d'})
    assert _dates(_write(captured)) == ['due', 'wait']   # the routes' own order: due, ..., wait


def test_a_clear_is_sent(client, captured):
    client.put('/api/task/1/modify', headers=H, json={'wait': '', 'due': 'eom'})
    argv = _write(captured)
    assert 'wait:' in argv and 'due:eom' in argv


def test_real_task_works_the_reference_out_against_the_new_due(client):
    """wait typed before due in the form: still two days before the due the form gave"""
    r = client.post('/api/task/add', headers=H, json={
        'description': 'date text real', 'wait': 'due-2d', 'due': '2030-01-20'}).get_json()
    assert r['success'], r
    t = r['task']
    due = datetime.strptime(t['due'], '%Y%m%dT%H%M%SZ')
    wait = datetime.strptime(t['wait'], '%Y%m%dT%H%M%SZ')
    assert (due - wait).days == 2

    # and on a modify: a new due and a wait that refers to it, in the form's order
    r = client.put(f"/api/task/{t['uuid']}/modify", headers=H,
                   json={'wait': 'due-3d', 'due': '2030-02-10'}).get_json()
    assert r['success'], r
    due = datetime.strptime(r['task']['due'], '%Y%m%dT%H%M%SZ')
    wait = datetime.strptime(r['task']['wait'], '%Y%m%dT%H%M%SZ')
    assert due.month == 2 and (due - wait).days == 3


def test_a_bad_date_is_tasks_error(client):
    r = client.post('/api/task/add', headers=H, json={'description': 'date text bad',
                                                        'due': 'garbage'}).get_json()
    assert not r['success']
    assert 'not a valid date' in (r.get('error') or '')
