"""One task whose text isn't UTF-8 mustn't take the page down.

Until 2.6.5, task stored an emoji that a hook handed back escaped as six bytes that aren't UTF-8, and exports them as
they are: the whole read failed, so List had no tasks at all (2026-12-28, found with tw-locker's messy scene).
"""
import pytest

import app

BROKEN = b'party \xed\xa0\xbc\xed\xbe\x89 time \xf0\x9f\x8e\x89'


@pytest.fixture
def task(tmp_path, monkeypatch):
    """A `task` that prints BROKEN, first on the PATH."""
    (tmp_path / 'out').write_bytes(BROKEN)
    (tmp_path / 'task').write_text(f'#!/bin/sh\ncat "{tmp_path}/out"\n')
    (tmp_path / 'task').chmod(0o755)
    monkeypatch.setenv('PATH', f'{tmp_path}:/usr/bin:/bin')
    monkeypatch.setattr(app, '_TW_ENV', {**app._TW_ENV, 'PATH': f'{tmp_path}:/usr/bin:/bin'})


@pytest.mark.parametrize('run', [lambda: app.run_task_command(['task', 'export'], readonly=True), lambda: app.run_command(['task', 'export'])],
                         ids=['run_task_command', 'run_command'])
def test_the_rest_is_still_read(task, run):
    r = run()
    assert r['success'], r['stderr']
    assert r['stdout'].startswith('party \ufffd') and r['stdout'].endswith(' time 🎉')
    r['stdout'].encode('utf-8')         # and it can be sent to a browser
