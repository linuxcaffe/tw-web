---
title: "Dashboard"
category: "Views"
summary: "What's open, overdue and done at a glance, now or on any past day"
---
# Dashboard

**Menu → Dashboard** shows your tasks as numbers and charts: what's open, overdue, due in the next 7 days and completed, by week, by project and by age, with the latest changes.
It only shows; nothing on this page changes a task.
It follows along: a change made anywhere, in a terminal or by a sync, appears within a few seconds.

The nav bar works as in the other views: a context, a project, tags, or a filter in the command bar narrows everything on the page.
There are no status buttons, since the page shows every status.
**Completed in** sets how far back the completions go.

## To the List

Click a task's name to go to it in the List.
Click a total or a bar, such as **Overdue**, a project or a week, and the List shows the tasks it counts; `Esc` there clears that filter.

## Your own order

**Arrange** lets you drag the panels by their title, or move them with `↑` and `↓`; **Done** when it suits you.
**Usual order** puts them back.
Each device keeps its own order, so a phone and a laptop can differ.

## What counts as open

**Open** leaves out tasks that are hidden until their wait date.
Overdue and due counts include them.

## On a past day

If [gittw](https://github.com/linuxcaffe/gittw) syncs your tasks (see [Syncing](sync.md)), a chart at the top shows how many were open over time.
Drag the slider under it, click a day, or press **Play**, and the whole page shows your tasks as they were then, and what has become of them since.
A bar at the top says so for as long as you're in the past; **Back to now** returns.

A day shows its last recorded state.
If nothing was recorded that day, you see the last state before it, and the page says which day that was.

Filters apply to the tasks as they were: a task that was in `project:home` then counts, wherever it is now.
Dates in a filter, such as `due:today`, always mean the real today.
Totals and bars don't open the List from a past day, as it only knows the present; completions still do.

## See also

- [History](history.md): each change, and who made it
- [The menu](menu.md)
