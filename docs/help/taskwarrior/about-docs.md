---
title: "About these docs"
category: "About"
summary: "Where the Taskwarrior pages come from, which version they describe, and what's changed"
---
# About these docs

The Taskwarrior pages here are the [taskwarrior.org](https://taskwarrior.org) documentation as it stood
on 2024-03-17, the last version before Taskwarrior 3.0. Much of it was written in the 2.4 and 2.5 days
and kept up through 2.6. Taskwarrior and its documentation are MIT licensed ([License](license.md)):
credit to the Taskwarrior authors and the tw.org contributors.

## Which Taskwarrior

tw-web, like every [awesome-taskwarrior](https://github.com/linuxcaffe/awesome-taskwarrior) app, is
built and tested against **Taskwarrior 2.6.2**, and these pages describe 2.6.2. Taskwarrior 3.x is a
different design: it keeps tasks in a database (TaskChampion) instead of plain-text data files, and
syncs differently. Most of what's here about filters, dates, reports and configuration still reads
true there, but tw-web doesn't run on 3.x.

A page where the difference matters says so at the top.

## What was left out

- The 3.x-only pages (upgrading to 3, TaskChampion sync).
- Taskserver (taskd) setup and sync: Taskserver is no longer maintained. tw-web stations sync with
  [gittw](https://github.com/linuxcaffe/gittw).
- Building from source: upstream's development branch builds 3.x.
- Pages for the website itself (its index, a call for volunteers). The man pages ship with `task`.

## What's changed since

The pages are kept here now, checked against `task` 2.6.2 where they'd gone stale:

- [Context](context.md): 2.6's read and write contexts.
- [Date & Time](dates.md) and [Named Dates](named_dates.md): period dates as 2.6.2 resolves them
  (`task calc`): `sow` is this Monday, `eom` the last second of the month, `someday` is 9999-12-30.
- [DOM](dom.md): `tags.<tag>`, annotation ordinals, the `tw.*` references, references in filters.
- [How Recurrence Works](recurrence.md): a first section on recurrence by rules, new in Taskwarrior 2.7.
- [Usage Examples](examples.md): `tw.width`/`tw.height` (the `context.*` names were deprecated in 2.6.0).
- [Tags & Virtual Tags](tags.md): `due:today` matches the whole day in 2.6.2, and a last section on symbols for tags, new in Taskwarrior 2.7.
