---
title: "Dashboard"
category: "Views"
summary: "What's open, overdue and done at a glance, now or on any past day"
---
# Dashboard

**Menu → Dashboard** shows your tasks as numbers and charts: what's open, overdue, due in the next 7 days and completed, by week, by project and by age, with the latest changes.
It only shows; nothing on this page changes a task.
It follows along: a change made anywhere, in a terminal or by a sync, appears within a few seconds.

**Completed in** sets how far back the completions go, and **Project** narrows everything to one project.
The nav bar's context and filters don't apply here.
Click a task's name to go to it in the List.

**Open** leaves out tasks that are hidden until their wait date.
Overdue and due counts include them.

## On a past day

If [gittw](https://github.com/linuxcaffe/gittw) syncs your tasks (see [Syncing](sync.md)), a chart at the top shows how many were open over time.
Drag the slider under it, click a day, or press **Play**, and the whole page shows your tasks as they were then, and what has become of them since.
A bar at the top says so for as long as you're in the past; **Back to now** returns.

A day shows its last recorded state.
If nothing was recorded that day, you see the last state before it, and the page says which day that was.

`Esc` takes you back to the view you came from.

## See also

- [History](history.md): each change, and who made it
- [The menu](menu.md)
