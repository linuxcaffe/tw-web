# tw-web

[![tests](https://raw.githubusercontent.com/linuxcaffe/tw-web/badges/tests-main.svg)](https://github.com/linuxcaffe/tw-web/actions/workflows/tests.yml?query=branch%3Amain)

**Taskwarrior in your browser, and on your phone. All of it: your filters, your reports, your hooks.**

![tw-web's List, Kanban, Agenda, Calendar and Dashboard views, light and dark, and three of them on a phone](images/hero-five-views.webp)

Most web front ends hide Taskwarrior behind something simpler, and the moment you need a real filter or a hook, you're
back at the terminal. tw-web lets Taskwarrior show through. Every change it makes is a `task` command, so you can go back
and forth between tw-web and the command line all day.

**See it move:** a tour on a phone, then the Kanban board on a desktop.

https://github.com/user-attachments/assets/b1ee0ff8-95bd-4476-b287-7e4d948e7510

https://github.com/user-attachments/assets/5cc016df-a4b2-453a-82b4-2a513202ec90

More: [Calendar](https://github.com/user-attachments/assets/fbef8a5c-875c-4ee0-ab14-6dd13556e955) · [Calendar on a phone](https://github.com/user-attachments/assets/1169bf19-1bb8-4ad8-9df1-739c10e2be88) · [List on a phone](https://github.com/user-attachments/assets/079a0c04-4dac-48fc-8aa5-befa90718ee3) · [command bar](https://github.com/user-attachments/assets/779554b7-d4f8-48bb-967e-f5c882132f63) · [sync](https://github.com/user-attachments/assets/c035a874-0c16-477a-8c51-52f76cff63c7)

- **Five views** of the same tasks: List, Kanban, Agenda, Calendar and Dashboard. Click, drag, or press a key.
- **The big picture:** what needs you most, what's coming, what got done. Now, or on any past day.
- **Hands on the keyboard:** one task is always outlined. The arrows move, and single keys start, edit, finish or delete
  it, or show all of its info, in every task view ([all the keys](docs/help/keys.md)).
- **Real filters:** Taskwarrior's own modifiers and virtual tags, as you type.
- **Any `task` command,** your own reports and aliases included, typed right in the page.
- **Your hooks just work.** When one has a question, a real terminal opens in the page so it can ask.
- **At home on a phone:** installs like an app, and can run on the phone itself, offline.

**Contents:** [Install](#install) · [On your phone](#on-your-phone) · [Finding your way](#finding-your-way) ·
[Sync](#sync) · [Good company](#good-company) · [Good to know](#good-to-know) · [Help](#help)

## Install

You need Linux (or Android), Python 3, git, and **Taskwarrior 2.6**. Taskwarrior 3 won't do. With
[awesome-taskwarrior](https://github.com/linuxcaffe/awesome-taskwarrior#install)'s `tw`:

```bash
tw -I taskwarrior                          # only if you don't have Taskwarrior 2.6 yet
tw -I tw-web
~/.local/share/tw-web/tw-web-launch.sh     # start it, and open it in your browser
```

From then on it's in your app menu, as **tw-web**. In a browser, it's at `http://localhost:5000`.

For its own window and icon, choose **Install** in Chrome's address bar, or **Install This Site as an App** in GNOME Web
(Epiphany), which does it best.

| To | |
|---|---|
| Stop it | Menu → Settings → Server, or `~/.local/share/tw-web/tw-web-launch.sh --stop` |
| Update it | tap the yellow **Update** pill in the menu when it shows, or `tw -u tw-web` |
| Install it without `tw` | [by hand](DEVELOPERS.md#installing-by-hand) |

**Two lines worth adding.** The Kanban board keeps a task's column in a field named `state`. tw-web gets along by itself;
these let `task` use it in a terminal too, as in `task state:review list`:

```bash
task config uda.state.type string
task config uda.state.label State
```

## On your phone

**Through your computer.** Put [Tailscale](https://tailscale.com) on both, a private network between your own devices, and
open `http://your-computer:5000` in the phone's browser. Nothing else to set up, but the computer has to be on.

**On the phone itself.** On Android, Taskwarrior, your tasks and tw-web can all live on the phone, work offline, and sync
with your computer. [mobilize](https://github.com/linuxcaffe/tw-mobilize) sets it up, in three lines.

![the List, Kanban, Calendar and Dashboard on a phone, light and dark](images/phones.webp)

Either way, choose **Add to Home Screen** in the phone's browser and it opens like any other app. More:
[On a phone](docs/help/tw-web/phone.md).

## Finding your way

| View | Key | |
|---|---|---|
| [List](docs/help/tw-web/list.md) | `L` | your tasks as cards or rows, most urgent first |
| [Kanban](docs/help/tw-web/kanban.md) | `K` | a board to drag cards across. Into **started** starts a task, into **done** completes it |
| [Agenda](docs/help/tw-web/agenda.md) | `A` | what's scheduled and due, day by day |
| [Calendar](docs/help/tw-web/calendar.md) | `C` | drag tasks onto a day or an hour to plan them |
| [Dashboard](docs/help/tw-web/dashboard.md) | `!` | your tasks as numbers and charts: click **Taskwarrior**, beside the logo (**Task** on a phone) |

tw-web opens where you left off, or always on the view you choose in **Settings → Appearance → Start page**.
**Menu → History** lists [every change](docs/help/tw-web/history.md), when, and by whom (with gittw).

`a` adds a task, `t` opens a terminal, and `?` opens the help.

**Filter** with the four boxes at the top: description, priority, project and tags.

```
home             in project: home, and home.garden
next,work        in tags: has both
OVERDUE          in tags: one of Taskwarrior's virtual tags
> M              in priority: higher than Medium
.none:           in any of them: has none
```

A new task starts from the filter, so with `home` in project, every task you add is a `home` task.
[All about filtering](docs/help/tw-web/filter-bar.md).

**Or type it.** The **⇅** button turns the four boxes into one command line:

```
due.before:eow +work            a filter: the List shows what matches
add Clean the kitchen due:tom   a command: it runs in the terminal, in the page
253 mod project:home
ghistory
```

![the Dashboard with made-up tasks: the most pressing one, totals, coming holidays and moon phases, what's due, the latest changes, and open tasks over time](images/dashboard.png)

The Dashboard, with made-up tasks. Drag the slider at the bottom to see any past day as it was.

## Sync

With [gittw](https://github.com/linuxcaffe/gittw) set up, tw-web keeps your devices in step by itself: a minute after a
change, and every 15 minutes. **Menu → Sync** shows what's waiting and from where.
[More about syncing](docs/help/tw-web/sync.md).

## Good company

tw-web needs none of these, and each adds something. Install them with `tw -I`, or from **Menu → Apps**.

| | Adds |
|---|---|
| [gittw](https://github.com/linuxcaffe/gittw) | sync between devices, history, tasks shared with other people |
| [recurrence-overhaul](https://github.com/linuxcaffe/tw-recurrence_overhaul-hook) | [recurring tasks](docs/help/tw-web/recurrence.md) that know about months and weekdays |
| [events](https://github.com/linuxcaffe/tw-events) | [holidays, your own events, the moon and the seasons](docs/help/tw-web/layers.md) on the Calendar |
| [smart-nag](https://github.com/linuxcaffe/tw-smart-nag-hook) | the Dashboard's top line: the task that most needs you |
| [dash](https://github.com/linuxcaffe/tw-dash) | the Dashboard in a terminal: `tw dash` |
| [nbnotes](https://github.com/linuxcaffe/tw-nbnotes-hook) | [a note for any task](docs/help/tw-web/nb.md) |
| the [Firefox extension](docs/help/tw-web/firefox.md) | **Alt+W** anywhere: add a task, or save the page as one. It comes with tw-web |

## Good to know

- **There is no login, and there is a real terminal in it.** So tw-web answers only your own computer, and your own devices
  over Tailscale. Don't open it to other networks.
- **No reception? No problem!** Everything works locally, on the phone too, and the pages load nothing from outside. Sync
  when you have a signal. tw-web was developed and tested on limited mobile data, often in places with no reception at all.
- **Your tasks stay Taskwarrior's.** tw-web has no data of its own but its settings.
- **It has its own context.** Choosing one in tw-web doesn't change `task context` in a terminal, or the other way round.
- **Is it tested?** After every push: more than 900 tests of the server, and more than 100 checks that use the pages in a
  real browser, dragging, editing and swiping, all with the released Taskwarrior 2.6.

## Help

Press `?` in tw-web. It's all there, with Taskwarrior's own documentation beside it; the same pages are
[here on GitHub](docs/help/tw-web/introduction.md). If something isn't working, start with
[Troubleshooting](docs/help/tw-web/troubleshooting.md), or [open an issue](https://github.com/linuxcaffe/tw-web/issues).

How it works inside, network settings, installing by hand and running the tests: [DEVELOPERS.md](DEVELOPERS.md).

## About

- License: MIT ([LICENSE](LICENSE))
- Requires: Taskwarrior 2.6, Python 3.8+
- Runs on: Linux, Android (Termux)
- Part of [awesome-taskwarrior](https://github.com/linuxcaffe/awesome-taskwarrior)
