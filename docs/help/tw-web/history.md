---
title: "History"
category: "Sync & devices"
summary: "What changed in your tasks, when, and by which user and station"
---
# History

**Menu → History** lists the latest changes to your tasks, newest first: the time, who made the change and on which station, the task, and what changed.
It only shows; nothing on this page changes a task.

It reads the record [gittw](https://github.com/linuxcaffe/gittw) keeps, so it needs gittw 0.6.0 or later, set up as in [Syncing](sync.md).
Changes made on another station appear once they've synced.

## Finding a change

The box takes a task's ID, its UUID, or any Taskwarrior filter, such as `project:home +roof`; press `Enter`.
A filter matches tasks **as they are now**, finished ones included: `project:home` shows every change to the tasks now in that project.
The nav bar's context and filters don't apply here.

The list beside it picks who: a user or a station, from the names seen so far.
**Show more** goes further back, up to 500 changes.

Purging more than three tasks at once shows as one line, such as **726 tasks**, removed from the data files (gittw 0.7.0).

## One task

Click a task's name for that task's own history, and **Show this task in the List** to go to it.
An open card in any view has a **history** link that does the same.

## Names

The user is `gittw.user` and the station `gittw.device`, both set on each station in `~/.task/local.rc`.
Changes made before a station had a user name show the station alone.

`Esc` takes you back to the view you came from.
The same list in a terminal is `gittw history`.

## See also

- [Syncing](sync.md)
- [The menu](menu.md)
