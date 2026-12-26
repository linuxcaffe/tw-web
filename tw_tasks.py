"""Reading Taskwarrior's data files, now or as git recorded them. Nothing here writes.

A line is JSON (data.format=json, Taskwarrior 2.7) or FF4 ([name:"value" ...]); both come out in the shape
`task export` has. The dicts are shared between callers: don't change them.
"""
import functools
import json
import os
import re
import subprocess
import time
from pathlib import Path

FILES = ('pending.data', 'completed.data')
DATES = ('entry', 'modified', 'start', 'end', 'due', 'scheduled', 'until', 'wait')
FF4_RE = re.compile(r'([^\s:"\[\]]+):"((?:[^"\\]|\\.)*)"')


def find_data_dir():
    if os.environ.get('TASKDATA'):
        return Path(os.environ['TASKDATA']).expanduser()
    try:
        r = subprocess.run(['task', 'rc.hooks=off', 'rc.gc=off', '_get', 'rc.data.location'],
                           capture_output=True, text=True, timeout=5, stdin=subprocess.DEVNULL)
        if r.returncode == 0 and r.stdout.strip():
            return Path(r.stdout.strip()).expanduser()
    except (OSError, subprocess.SubprocessError):
        pass
    return Path.home() / '.task'


def iso(epoch):
    return time.strftime('%Y%m%dT%H%M%SZ', time.gmtime(int(epoch)))


def _ff4(line):
    task, notes = {}, []
    for name, raw in FF4_RE.findall(line):
        value = json.loads(f'"{raw}"', strict=False).replace('&open;', '[').replace('&close;', ']')
        if name.startswith('annotation_'):
            notes.append({'entry': iso(name[11:]), 'description': value})
        elif name in ('tags', 'depends'):
            task[name] = [x for x in value.split(',') if x]
        elif name in DATES and value.isdigit():
            task[name] = iso(value)
        elif not name.startswith(('tags_', 'dep_')):
            task[name] = value
    if notes:
        task['annotations'] = sorted(notes, key=lambda n: n['entry'])
    return task


@functools.lru_cache(maxsize=50000)                    # most lines are the same from one day to the next
def parse_line(line):
    """The task on a line, or None: half written, or not a task."""
    try:
        if line.startswith('['):
            task = _ff4(line) if line.endswith(']') else None
        else:
            task = json.loads(line, strict=False)
        return task if isinstance(task, dict) and isinstance(task.get('uuid'), str) else None
    except (ValueError, OverflowError, OSError):
        return None


def parse(texts):
    """(tasks, how many lines couldn't be read) from the text of pending.data and of completed.data."""
    tasks, unread = {}, 0
    for text in texts:
        for line in text.split('\n'):
            if not line.strip():
                continue
            t = parse_line(line)
            if t is None:
                unread += 1
            # In both files while task moves it: the later one, and completed.data if they're the same
            elif t['uuid'] not in tasks or t.get('modified', '') >= tasks[t['uuid']].get('modified', ''):
                tasks[t['uuid']] = t
    return list(tasks.values()), unread


def read_tasks(data_dir):
    texts = []
    for name in FILES:
        try:
            texts.append((Path(data_dir) / name).read_text(encoding='utf-8', errors='replace'))
        except FileNotFoundError:
            pass
    return parse(texts)


def is_open(task, now):
    """Pending and not hidden until later, at `now` (as in iso())."""
    return task.get('status') in ('pending', 'waiting') and not task.get('wait', '') > now


# ── as git recorded them (gittw commits the data files at every sync) ─────────

def _git(data_dir, *args):
    try:
        r = subprocess.run(['git', '-C', str(data_dir), *args], capture_output=True, text=True, errors='replace',
                           encoding='utf-8', timeout=20, stdin=subprocess.DEVNULL,
                           env={**os.environ, 'GIT_OPTIONAL_LOCKS': '0'})
    except (OSError, subprocess.SubprocessError):
        return ''
    return r.stdout if r.returncode == 0 else ''


def recorded_days(data_dir):
    """[(day, commit, epoch)], oldest first: the last commit of each day that changed the data files."""
    days = {}
    for line in _git(data_dir, 'log', '--first-parent', '--format=%H %ct', '--', *FILES).splitlines():
        commit, at = line.split()
        days.setdefault(time.strftime('%Y-%m-%d', time.localtime(int(at))), (commit, int(at)))
    return [(day, *days[day]) for day in sorted(days)]


def tasks_at(data_dir, commit):
    return parse(_git(data_dir, 'show', f'{commit}:./{name}') for name in FILES)
