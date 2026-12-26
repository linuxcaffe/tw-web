"""Menu → Dashboard: the numbers behind it. app.py has the routes; tw_tasks.py reads the files, ff4 or JSON.

It reads the data files and gittw's commits of them directly, not through `task`: every task, finished ones too,
on 90 past days is seconds here and minutes there. Read-only.

A *version* is a task as one line of the files had it; most days share most of them (90 days, 1,300 tasks: 4,300
versions). So a filter is judged for every past day at once: `task` runs it over a throwaway folder that holds each
version, marked with its number (matching()).
"""
import json
import tempfile
import threading
from pathlib import Path

import tw_tasks

FIELDS = ('uuid', 'description', 'status', 'project', 'priority', 'tags', 'entry', 'modified', 'end', 'due', 'wait', 'start')
MARK = 'dashversion'


def shown(task):
    """Only what the page shows or filters by: never annotations."""
    return {k: task[k] for k in FIELDS if k in task}


def now(data_dir):
    tasks, unread = tw_tasks.read_tasks(data_dir)
    return {'tasks': [shown(t) for t in tasks], 'unread': unread}


class History:
    """The recorded days. Each commit is read once."""
    def __init__(self):
        self.versions, self.number, self.at, self.lock, self.answers = [], {}, {}, threading.Lock(), {}

    def _read(self, data_dir, commit):
        if commit not in self.at:
            ids = []
            for t in tw_tasks.tasks_at(data_dir, commit)[0]:
                # tw_tasks gives a line it has seen the same dict; self.versions keeps it, so its id() stays its own
                if id(t) not in self.number:
                    self.number[id(t)] = len(self.versions)
                    self.versions.append(t)
                ids.append(self.number[id(t)])
            self.at[commit] = ids
        return self.at[commit]

    def days(self, data_dir):
        """The days, each with the versions open then, and those versions."""
        with self.lock:
            days, used = [], set()
            for day, commit, at in tw_tasks.recorded_days(data_dir):
                stamp = tw_tasks.iso(at)
                is_open = [v for v in self._read(data_dir, commit) if tw_tasks.is_open(self.versions[v], stamp)]
                used.update(is_open)
                days.append({'day': day, 'commit': commit, 'at': at * 1000, 'open': is_open})
            return {'days': days, 'versions': {v: shown(self.versions[v]) for v in used}}

    def tasks(self, commit):
        """The tasks at a commit days() has listed, each with its version v; None for any other."""
        with self.lock:
            ids = self.at.get(commit)
            return None if ids is None else [{**shown(self.versions[v]), 'v': v} for v in ids]

    def matching(self, terms, run):
        """The versions that match a filter. run(terms, folder): `task <terms> export` on that data folder, its
        parsed answer. Dates in a filter (due:today) mean today's, whichever day is on show."""
        with self.lock:
            versions, key = list(self.versions), (tuple(terms), len(self.versions))
            if key in self.answers:
                return self.answers[key]
        with tempfile.TemporaryDirectory(prefix='tw-dash-') as d:         # 0700, and gone again at once
            with open(Path(d) / 'pending.data', 'w', encoding='utf-8') as f:
                for v, t in enumerate(versions):
                    # No templates, which 2.7 would make instances of; no until, which would delete a task
                    if t.get('status') != 'recurring':
                        f.write(json.dumps({**{k: x for k, x in t.items() if k != 'until'}, MARK: f'v{v}'},
                                           ensure_ascii=False, separators=(',', ':')) + '\n')
            for name in ('completed.data', 'undo.data', 'backlog.data'):
                (Path(d) / name).touch()
            out = sorted({int(t[MARK][1:]) for t in run(terms, d) if MARK in t})
        with self.lock:
            if len(self.answers) > 30:
                self.answers.clear()
            self.answers[key] = out
        return out
