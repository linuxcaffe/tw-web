"""Menu → Dashboard: the numbers behind it. app.py has the routes; tw_tasks.py reads the files, ff4 or JSON.

It reads the data files and gittw's commits of them directly, not through `task`: every task, finished ones too,
on 90 past days is seconds here and minutes there. Read-only.

A *version* is a task as one line of the files had it; most days share most of them (90 days, 1,300 tasks: 4,300
versions). So a filter is judged for every past day at once: `task` runs it over a throwaway folder that holds each
version, marked with its number (matching()).
"""
import importlib.util
import json
import re
import tempfile
import threading
from pathlib import Path

import tw_tasks

FIELDS = ('uuid', 'description', 'status', 'project', 'priority', 'tags', 'entry', 'modified', 'end', 'due', 'wait', 'start')
MARK = 'dashversion'
PANELS = ('nag', 'tiles', 'events', 'due', 'recent', 'time', 'done', 'projects', 'ages')     # dashboard.html's own, in the usual order
RANGES = ('30', '90', '365', 'all')


def shown(task):
    """Only what the page shows or filters by: never annotations."""
    return {k: task[k] for k in FIELDS if k in task}


def now(data_dir):
    tasks, unread = tw_tasks.read_tasks(data_dir)
    return {'tasks': [shown(t) for t in tasks], 'unread': unread}


def _rc(path):
    """name = value lines; `#` starts a comment, as task reads them. {} without the file."""
    try:
        lines = Path(path).read_text(encoding='utf-8', errors='replace').splitlines()
    except OSError:
        return {}
    pairs = (line.split('#', 1)[0].partition('=') for line in lines)
    return {k.strip(): v.strip() for k, eq, v in pairs if eq}


def settings(task_dir):
    """config/dashboard.rc, with this station's local.rc on top (CONVENTIONS): which panels, in what order, and
    your own, each a title and a filter. A mistake is a line in `problems`, and leaves the rest working.
    Nothing here can run a program: the file is synced, so it would on every station."""
    rc = {k: v for f in ('config/dashboard.rc', 'local.rc') for k, v in _rc(Path(task_dir) / f).items()
          if k.startswith('dashboard.')}
    own, problems = {}, []
    out = {'range': '90', 'own': own, 'problems': problems}
    for key, value in rc.items():
        m = re.fullmatch(r'dashboard\.panel\.([A-Za-z0-9_-]+)\.(title|filter|limit)', key)
        if m and m[1] in PANELS:
            problems.append(f'{key}: {m[1]} is a built-in panel; give yours another name')
        elif m and m[2] == 'limit' and not re.fullmatch(r'[1-9]\d{0,2}', value):
            problems.append(f'{key}: a number from 1 to 999')
        elif m:
            own.setdefault(m[1], {'title': m[1], 'filter': '', 'limit': 10})[m[2]] = int(value) if m[2] == 'limit' else value or m[1]
        elif key == 'dashboard.range':
            if value in RANGES:
                out['range'] = value
            else:
                problems.append(f'{key}: one of {", ".join(RANGES)}')
        elif key != 'dashboard.panels':
            problems.append(f'{key}: not a setting the Dashboard knows')
    for name in [n for n in own if not rc.get(f'dashboard.panel.{n}.filter')]:
        problems.append(f'dashboard.panel.{name}.filter is missing')
        del own[name]
    asked = [n.strip() for n in rc.get('dashboard.panels', '').split(',') if n.strip()]
    problems += [f'dashboard.panels: no panel called {n}' for n in asked if n not in PANELS and n not in own
                 and f'dashboard.panel.{n}.filter is missing' not in problems]
    asked = list(dict.fromkeys(n for n in asked if n in PANELS or n in own))
    after = PANELS.index('recent') + 1
    out['panels'] = asked or [*PANELS[:after], *own, *PANELS[after:]]
    return out


def nag_rules(task_dir):
    """(smart-nag's own library, its conditions in order, the tags that never nag), or None without
    smart-nag: the rules, order and wording are smart-nag.rc's, and tw_condition_lib.py is what smart-nag itself reads them with."""
    lib, rc = Path(task_dir) / 'scripts/tw_condition_lib.py', Path(task_dir) / 'config/smart-nag.rc'
    if not (lib.is_file() and rc.is_file()):
        return None
    spec = importlib.util.spec_from_file_location('tw_condition_lib', lib)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    cfg, conditions = module.load_rc(rc, app_prefix='nag')
    return (module, [c for c in conditions if c.get('type', 'nag') == 'nag' and c.get('filter', '').strip()],
            set(cfg.get('tags-exclude', '').replace(',', ' ').split()))


def nags(lib, conditions, exclude, tasks, matching):
    """Every nag there could be, the most pressing first, each task once: the page shows the first that its
    filters pass. matching(filter): the UUIDs, or ValueError. The message comes in two halves, around the
    description, which the page puts in as a link; {count} is left for it too, as it depends on the filters."""
    out, seen, problems = [], set(), []
    tasks = [t for t in tasks if not exclude.intersection(t.get('tags', []))]
    for c in conditions:
        try:
            uuids = matching(c['filter'])
        except ValueError as e:
            problems.append(f"{c['name']}: {e}")
            continue
        # The line is about one task, by name: no need for "task <id>" and quotes there
        msg = re.sub(r'^task <id> ', '', c.get('msg', '')).replace('"<description>"', '<description>')
        before, _, after = msg.partition('<description>')
        for t in lib.sort_tasks([t for t in tasks if t['uuid'] in uuids], c.get('sort', '')):
            if t['uuid'] not in seen:
                seen.add(t['uuid'])
                out.append({'uuid': t['uuid'], 'rule': c['name'], **{k: lib.compute_action(half, t, count='{count}')
                                                                    for k, half in (('before', before), ('after', after))}})
    return {'nags': out, 'problems': problems}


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
        """The versions that match a filter. run(terms, folder): the marks of the tasks
        in that data folder that match. Dates in a filter (due:today) mean today's, whichever day is on show."""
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
            out = sorted({int(mark[1:]) for mark in run(terms, d)})
        with self.lock:
            if len(self.answers) > 30:
                self.answers.clear()
            self.answers[key] = out
        return out
