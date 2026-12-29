---
title: "Dashboard"
category: "Views"
summary: "What's open, overdue and done at a glance, now or on any past day"
---
# Dashboard

The Dashboard is the fifth view. Click **Taskwarrior** beside the logo in the nav bar (**Task** on a narrow screen): it shows your tasks as numbers and charts: what's open, overdue, due in the next 7 days and completed, by week, by project and by age, with the latest changes.
It only shows; nothing on this page changes a task.
It follows along: a change made anywhere, in a terminal or by a sync, appears within a few seconds. Click **Taskwarrior** again to refresh it yourself.
To have tw-web open on it, choose it in **Settings → Appearance → Start page**.

![the Dashboard with made-up tasks: the most pressing one, totals, coming holidays and moon phases, what's due, the latest changes, and open tasks over time](../../../images/dashboard.png)

The nav bar works as in the other views: a context, a project, tags, or a filter in the command bar narrows everything on the page.
The contexts stay in sight as you scroll.
There are no status buttons, since the page shows every status.
**Completed in** sets how far back the completions go.

## The date

The heading is today's date, or the past day you're looking at.
Each part opens the Calendar there: the weekday its day, the month its month, and the number its week.

## The nag

With [smart-nag](https://github.com/linuxcaffe/tw-smart-nag-hook) installed (Menu → Apps), one line under the date names the task that most needs you, by the rules, order and wording in `~/.task/config/smart-nag.rc`.
Tasks with a tag listed there in `nag.tags-exclude` (`nonag,daily`) are left out.
It picks from what the nav bar's filters leave, so each context has its own.
Click the name to open the task in the List, or `›` for the next most pressing; that changes nothing, and a new filter starts from the top again.
It's always about today, so it isn't shown on a past day.

## Coming up

The next 30 days of the Calendar's other entries: holidays, your own events, the moon's phases, the seasons and clock changes.
[tw-events](https://github.com/linuxcaffe/tw-events) writes them (Menu → Apps); without any, the line isn't shown.
**Settings → Calendar** chooses which kinds you see, here as in the Calendar.
Click a name for that day in the Calendar.
They aren't tasks, so the filters leave them alone; on a past day you see what was coming then.

## To the List

Click a task's name to go to it in the List.
Click a total or a bar, such as **Overdue**, a project or a week, and the List shows the tasks it counts; `Esc` there clears that filter.

## Your own order

**Arrange** lets you drag the panels by their title, or move them with `↑` and `↓`; **Done** when it suits you.
**Usual order** puts them back.
Each device keeps its own order, so a phone and a laptop can differ.

## Your own panels

`~/.task/config/dashboard.rc` chooses the panels, and adds yours: each is a title and a Taskwarrior filter.
Without the file you get every built-in panel.

```
dashboard.panels = nag, tiles, events, due, bills, recent, time, done
dashboard.range  = 30

dashboard.panel.bills.title  = Bills
dashboard.panel.bills.filter = project:exp or +bill
dashboard.panel.bills.limit  = 5
```

- `dashboard.panels` is the usual order, and leaves out any panel it doesn't name. Built in: `nag`, `tiles`, `events`, `due`, `recent`, `time`, `done`, `projects`, `ages`. Without this line, yours come after the latest changes.
- A filter means open tasks, soonest due first, unless it names a status, such as `status:completed end.after:now-7d`: then the latest finished come first.
- `limit` is how many tasks to list, 10 if you don't say. The number beside the title counts them all, and the title opens the List.
- `dashboard.range` is what **Completed in** starts with: `30`, `90`, `365` or `all`.

The nav bar's filters and the past days apply to your panels too.
A line in `~/.task/local.rc` wins over the same one in `dashboard.rc`, for one machine only.
The page follows the file within a few seconds of your next change to a task, or when you reload it; if something in it is wrong, the page says what.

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
- [Settings](settings.md#appearance)
- [tw-dash](https://github.com/linuxcaffe/tw-dash), the same in a terminal; this page doesn't need it
