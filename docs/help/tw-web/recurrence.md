---
title: "Recurrence"
category: "Working with tasks"
summary: "Recurring tasks, by Taskwarrior 2.7 or the recurrence-overhaul hook: the Recur line, templates and instances, the ring round the dot"
---
# Recurrence

Some tasks come back: the rent, the recycling, a weekly review.
Taskwarrior 2.7 brings them back by rules that know about real months and weekdays: see [How Recurrence Works](../taskwarrior/recurrence.md).
On Taskwarrior 2.6, the [recurrence-overhaul hook](https://github.com/linuxcaffe/tw-recurrence_overhaul-hook) does the same, on the same tasks.
Whichever does it decides everything; tw-web shows you what it did, and passes on what it says.
On this page, "the hook" is either of them. (`task diag` says which one you have.)

On 2.6, install the hook with:

```
$ tw -I recurrence-overhaul
```

## Templates and instances

A recurring task is two kinds of task.

The **template** holds the rule, and stays out of sight, like Taskwarrior's own recurring parents.
The **instances** are the real tasks the hook makes from it, one at a time: the one you see on the List, complete, and see the next one appear.

On a card, a ring round the priority dot tells them apart:

- a **violet** ring is a template
- a **green** ring is an instance

The ring is there even when the task has no priority.
To see your templates, pick **Recur** in the status buttons.

[image: two cards, one with a violet ring (the template), one with a green ring (its instance)]

## The Recur line

The Add and Edit dialog has a **Recur** line at the bottom, with three parts.

**The rule**, the hook's `r` attribute.
Anything the hook understands goes:

```
1w          every week
2d          every other day
1mo         monthly, on the same day of the month
m:2tue      the second Tuesday of every month
```

**period** or **chain**: a period task comes back on the calendar whatever happens (the rent is due on the 1st whether you paid last month's late or not), while a chain comes back a set time after you complete the last one (water the plants a week after you last did).

**End** (`rend`) is the date the recurrence stops.

So adding "Pay the rent", due on the 1st, with `1mo` and **period**, is the same as:

```
$ task add Pay the rent due:1st r:1mo type:period
```

and the hook takes it from there: the task becomes the template, and the first instance appears.
Putting a rule on a task you already have turns that task into a template in the same way.

## Hints, and the hook's word

As you fill the line in, tw-web gives hints: a rule needs a due or scheduled date to count from, and a chain takes no Until (End is how a chain stops).
They're only hints.
The hook is the one that decides, and if it refuses, its own words come back to you after the save.

## A station without the hook

This is about Taskwarrior 2.6. On 2.7, every station can make recurring tasks.

With gittw keeping two stations in step, a phone may run only a few hooks of its own (its `hooks.location`), and recurrence-overhaul needn't be one of them.
There, a rule is saved as a plain `r` attribute: no template, no instances, and a later edit doesn't fix it, because the hook only acts when a rule is new.
So when you type a rule on a station without the hook, the Recur line says so, and the save says it again.
It's a reminder, not a block: make the recurring task on the station that runs the hook.
To mend one made on the wrong station, run `task <id> modify r:` and then `task <id> modify r:<rule>` on the station that has the hook.

## Editing a template

A template keeps its Wait, Scheduled and Until as offsets from its anchor date, the due date or else the scheduled one, so every later instance gets them at the same distance.
The dialog shows them that way, `due-1w`, with the date the offset gives beside the label (`Wait → 2030-01-24 09:00`).
Type an offset (`due-2d`, `due-1mo`) and it's kept as you typed it, so `due-1mo` is a calendar month before each instance.
Type anything else (`monday`, `2030-01-24`) and the hook turns it into an offset in seconds; on 2.6 the same goes for an offset typed on the command line as `wait:due-1mo`, which Taskwarrior has already made 30 days.
Change the template, and the instances from then on follow.

## Editing an instance

An instance is a task like any other: edit anything, and the change is to that instance only.
Its Recur line shows its template's rule instead of an input, with a link to edit the template.
If you'd like a change to carry forward, the hook says what to run after the save.

## See also

- [Adding and editing](add-edit.md)
- [Settings](settings.md#tw-web-rc), for `recurrence=no` and `recurrence.field=r`
- [How Recurrence Works](../taskwarrior/recurrence.md), in Taskwarrior itself
- [recurrence-overhaul](https://github.com/linuxcaffe/tw-recurrence_overhaul-hook), for every rule it reads
