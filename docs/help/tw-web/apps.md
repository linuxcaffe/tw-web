---
title: "Apps"
category: "Integrating"
summary: "The awesome-taskwarrior apps: what's installed, and installing, updating and removing them with tw"
---
# Apps

Menu → **Apps** lists the hooks, scripts and apps in [awesome-taskwarrior](https://github.com/linuxcaffe/awesome-taskwarrior), from its package manager, `tw`.
Without `tw`, or with one that's too old, it shows the line that installs it.

## The list

| Mark | The app is |
|---|---|
| ● | installed |
| ↑ | installed, with an update available |
| ◐ | installed, but not at work on this station |
| ○ | not installed |
| ? | installed, but not in the registry |

Click a name for its description, versions, files, links and buttons, and again, or anywhere in the box, to close it.
**README** opens here when the app is installed, and on GitHub when it isn't. **← Apps** above it comes back to this list.

Offline, only what's installed is listed.

## Install, Update, Remove

Each button shows the `tw` command it runs.
It runs in [the console](console.md), where `tw` asks anything it needs to, and the result stays on screen.
**Remove** asks you first.

If a sync is running, the command waits for it to finish.
With tasks shared between stations, an app you install on one arrives on the others with the next [sync](sync.md).

tw-web itself has no buttons here: see [Updating](update.md).
