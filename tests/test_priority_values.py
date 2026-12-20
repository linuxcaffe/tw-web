"""GET /api/config carries task's uda.priority.values: TW.sort orders priorities by it, with no list of its own."""
import os
from pathlib import Path


def test_config_has_tasks_priority_order(client):
    rc = Path(os.environ['TASKRC'])
    before = rc.read_text()
    get = lambda: client.get('/api/config').get_json()['priority_values']
    try:
        assert get() == 'H,M,L,'            # 2.6.2's default
        rc.write_text(before + '\nuda.priority.values=1,2,H,3,4,M,,5,6,L\n')
        assert get() == '1,2,H,3,4,M,,5,6,L'
    finally:
        rc.write_text(before)
