"""Menu → Dashboard: the numbers behind it. app.py has the routes; tw_tasks.py reads the files, ff4 or JSON.

It reads the data files and gittw's commits of them directly, not through `task`: every task, finished ones too,
on 90 past days is seconds here and minutes there. Read-only.
"""
import threading

import tw_tasks

FIELDS = ('uuid', 'description', 'status', 'project', 'entry', 'modified', 'end', 'due', 'wait', 'start')


def _shown(tasks, unread):
    """Only the fields the page shows: never annotations."""
    return {'tasks': [{k: t[k] for k in FIELDS if k in t} for t in tasks], 'unread': unread}


def now(data_dir):
    return _shown(*tw_tasks.read_tasks(data_dir))


class History:
    """The open tasks of each day git recorded, by top-level project. Each commit is read once."""
    def __init__(self):
        self.counts, self.lock = {}, threading.Lock()

    def days(self, data_dir):
        with self.lock:
            out = []
            for day, commit, at in tw_tasks.recorded_days(data_dir):
                if commit not in self.counts:
                    n = {}
                    for t in tw_tasks.tasks_at(data_dir, commit)[0]:
                        if tw_tasks.is_open(t, tw_tasks.iso(at)):
                            top = str(t.get('project', '')).split('.')[0] or 'no project'
                            n[top] = n.get(top, 0) + 1
                    self.counts[commit] = n
                out.append({'day': day, 'commit': commit, 'at': at * 1000, 'open': self.counts[commit]})
            return out

    def at(self, data_dir, commit):
        """The tasks at a commit days() has listed; None for any other."""
        return _shown(*tw_tasks.tasks_at(data_dir, commit)) if commit in self.counts else None
