# tw-web for developers

How tw-web works inside, and what you need to run it your own way, change it, or write a hook that talks to it. To use
it, read the [README](README.md), or press `?` in it: the help in [`docs/help/tw-web/`](docs/help/tw-web/introduction.md)
says what every part does.

**Contents:** [The parts](#the-parts) · [Installing by hand](#installing-by-hand) · [Network access](#network-access) ·
[Files and settings](#files-and-settings) · [Android by hand](#android-by-hand) ·
[Commands, hooks and the console](#commands-hooks-and-the-console) · [Filters and contexts](#filters-and-contexts) ·
[Sync](#sync) · [Updates](#updates) · [Holidays, events and the sky](#holidays-events-and-the-sky) ·
[Recurrence](#recurrence) · [Notes](#notes) · [Firefox extension](#firefox-extension) ·
[Changing tw-web](#changing-tw-web)

## The parts

A Flask server (`app.py`) runs beside your `~/.task` and runs `task` for everything. The pages are plain JavaScript, with no
framework and no build step but the vendored editor bundle.

| File | |
|---|---|
| `app.py` | the whole server: the request guard, settings, `run_task_command`, every `/api/*` route, the console's websocket |
| `nav.js` | what every page shares: nav bar, filter and command bars, sidebars, Settings, console, update pill |
| `tw-api.js` | the task cache (`TW.store`), and `TW.api.write`, which every change goes through |
| `tw-filter.js` | the filter rules for all views; pure, and tested in Node |
| `main.js`, `kanban.js`, `agenda.js`, `calendar-planner.js` | the List, Kanban, Agenda and Calendar views |
| `task-card.js`, `task-editor.js` | a task's card, and the add and edit dialog |
| `dashboard.js`, `tw_dash.py`, `tw_tasks.py` | the Dashboard view, which reads the data files and gittw's commits directly |
| `sun.js`, `tw-layers.js` | daylight, and everything on the Calendar that isn't a task |
| `help.js`, `docs/help/` | the help pages |
| `sw.js` | the service worker: the shell's files, network first, from the cache only when the server doesn't answer |
| `tw-web-launch.sh` | starts the server if needed and opens tw-web |
| `firefox/`, `tw-web-native-host.*` | the Firefox extension |

Each JavaScript file's header comment documents its API.

## Installing by hand

```bash
git clone https://github.com/linuxcaffe/tw-web.git
cd tw-web
pip install -r requirements.txt     # refused by the system's Python? python3 -m venv .venv, then .venv/bin/pip
./tw-web-launch.sh                  # or: python3 app.py
```

The launcher uses `.venv` when there is one. `--stop` stops the server, `--clean` clears a GNOME Web app's saved files and
restarts, `--no-open` starts the server and opens nothing. If [taskutil](https://github.com/linuxcaffe/tw-taskutil) is
installed, it takes a snapshot of `~/.task` first.

**What `tw -I tw-web` does:** clones from GitHub (Codeberg if GitHub doesn't answer) into `~/.local/share/tw-web`, installs
the Python packages (in `.venv` where the system's Python is managed by its package manager) and adds an app menu entry.
`tw -u tw-web` updates it, fast-forward and only on a clean `main`. `tw -r tw-web` leaves the folder and says how to delete
it. A checkout of your own, named in `~/.task/local.rc` (`tw-web.dir = ~/dev/tw-web`), is used as it is and never updated or
removed by `tw`.

## Network access

tw-web has no login, and its terminal pane is a real shell, so it only listens where you can trust everyone who can reach
it. These are environment variables:

| Setting | Effect |
|---|---|
| *(default)* | Listens on `127.0.0.1` only |
| `TW_WEB_TAILSCALE=1` | Also listens on this machine's [Tailscale](https://tailscale.com) addresses, and accepts its Tailscale names (`yoga`, `yoga.<tailnet>.ts.net`). `tw-web-launch.sh` sets this. |
| `TW_WEB_ALLOWED_HOSTS=a,b` | Extra hostnames to accept (e.g. behind a reverse proxy) |
| `TW_WEB_PORT=N` | Port (default 5000) |
| `TW_WEB_DEBUG=1` | Werkzeug debugger — refused unless listening on localhost only |
| `TW_WEB_HOST=0.0.0.0` | Every network, including café Wi-Fi. Prints a warning; not recommended. |
| `TW_WEB_BUNDLE=path` | For the launcher: the `bundle.sh` that serves tw-web and nb-web at one address; `off` for never |
| `TW_WEB_SETTINGS=path` | Settings file (default `settings.json` next to `app.py`). The test scratch server uses its own. |

Whatever the binding, the server refuses requests for unknown hostnames (DNS rebinding) and refuses writes and terminal connections from other websites.

Runtime files (log, PID, hook prompts, spool) live in a private folder: `$XDG_RUNTIME_DIR/tw-web/` (usually `/run/user/<uid>/tw-web/`), or `~/.cache/tw-web/` where that isn't set. The server log is `tw-web.log` there.

## Files and settings

Settings are in `settings.json` beside `app.py` (made when needed, not committed). Change them in the Settings panel, or by
hand:

```json
{
  "notification_timeout": 3000,
  "kanban_columns": ["backlog", "todo", "started", "review", "done"]
}
```

What tw-web can use from your taskrc (all optional) is explained in
[Settings](docs/help/tw-web/settings.md#tw-webrc):

```ini
uda.state.type=string
uda.state.label=State
uda.due_duration.type=duration
uda.sched_duration.type=duration
uda.priority.values=1,2,H,3,4,M,,5,6,L
```

**Attributes your task doesn't know.** To Taskwarrior, `state:todo` without a `uda.state.type` is plain text, and would
become the task's description. So when tw-web writes one of its own (`state`, the two durations, the recurrence fields) and
your configuration doesn't define it, it does so for that command (`_missing_udas`). A new attribute goes in `_OUR_UDAS`.

## Android by hand

[tw-mobilize](https://github.com/linuxcaffe/tw-mobilize) does all this: `mobilize init` installs Taskwarrior 2.6, clones
your gittw repo, sets up tw-web with a button that restarts it when it dies, and checks the result; `mobilize android` goes
through the phone's own settings. The steps, for doing it yourself:

Install Termux from [F-Droid](https://f-droid.org/packages/com.termux/) (recommended over the Play Store build), then:

```bash
pkg update && pkg upgrade -y
pkg install python git openssh
pip install flask flask-cors flask-sock tabulate
```

> **Taskwarrior version:** The Termux package manager provides TW3 (`pkg install taskwarrior`), which tw-web does not support. tw-web requires **Taskwarrior 2.6.x**: [taskwarrior-2.6](https://github.com/linuxcaffe/taskwarrior-2.6) installs it in one line (the `task2` deb for `aarch64`).

### Clone and start

```bash
git clone https://github.com/linuxcaffe/tw-web.git ~/dev/tw-web
cd ~/dev/tw-web
python3 app.py
# → Running on http://127.0.0.1:5000
```

Open `http://localhost:5000` in your phone's browser.

### Keep it running

Android stops background apps when it likes, and Termux with them. Two ways:

**tmux**:
```bash
pkg install tmux
tmux new -s tw-web
cd ~/dev/tw-web && python3 app.py
# Ctrl-B D to detach — server stays alive
```

**Termux:Boot** — auto-start on reboot. Requires the [Termux:Boot](https://f-droid.org/packages/com.termux.boot/) add-on:
```bash
mkdir -p ~/.termux/boot
cat > ~/.termux/boot/start-tw-web.sh << 'EOF'
#!/data/data/com.termux/files/usr/bin/bash
cd ~/dev/tw-web
python3 app.py &
EOF
chmod +x ~/.termux/boot/start-tw-web.sh
```

On Termux, tw-web sets `LD_PRELOAD` to Termux's termux-exec when it's missing (as when Termux:Widget
starts it), so hooks starting `#!/usr/bin/env python3` work however the server was started. File links (annotations, the `file` launcher) open with `termux-open` on Termux, which has no `xdg-open`.

The page asks the server every 30 seconds whether it's there while it's on screen (`/api/ping`), and says so in a banner
when it isn't.

## Commands, hooks and the console

**PTY console** — a real pseudo-terminal embedded in the page (via WebSocket + xterm.js). Commands run here have a genuine TTY, so Taskwarrior hooks that read from `/dev/tty` work exactly as they do in a real terminal.

**tw_needs_pty** — a signal hooks can emit when they need interactive input. tw-web detects it on any write (as it does the older `TW_INTERACTIVE_REQUIRED` marker) and opens the PTY console with the same command. A write that hits the 15 s limit, or a hook that queues a command for later, gets an "Open in terminal" offer instead. When the hook says why (`tw_needs_pty`'s `reason`, a spooled command's `.reason` file), that line titles the console or the offer. The contract is [awesome-taskwarrior's CONVENTIONS.md](https://github.com/linuxcaffe/awesome-taskwarrior/blob/main/CONVENTIONS.md).

**What counts as a command.** A command word is one Taskwarrior itself would take: a command or report (custom ones too), an alias with a command in it, or an unambiguous abbreviation of a command at least `abbreviation.minimum` letters long (default 2). So `mod` and `proj` are commands, while `co` is a filter, since it could be `columns`, `config`, `count` and more. An alias for a filter (`alias.shop=description.has:buy`) is applied as that filter. Bulk changes ask for confirmation in the console, as they do in a shell (`bulk`, `confirmation`).

Text from the command bar goes to `task` as arguments and never through a shell. In a write, free text (a description, an
annotation) goes after `--`.

## Filters and contexts

**One filter, every view.** The filter bar, its modifiers, No project/No tags and the nav bar's context apply the same way in the List and the Agenda. On the Kanban board and the Calendar the filter narrows only the list you pick from: Kanban's Unassigned column (its other columns and Done follow the context) and the Calendar's Unscheduled list (its events follow only the status buttons). The CLI's own context (`task context …`) never applies; tw-web takes context only from the nav bar. So every read passes `rc.context=none`, and `rc.hooks=off`.

Virtual tags are decided by Taskwarrior (`task +OVERDUE _uuids`).

## Sync

**What the Sync dialog tells you** (gittw 0.3+): what's coming in from each other station
("Incoming: 3 changes from s5"; it fetches when it opens), what's here and not pushed yet, when each
station last synced, and how automatic sync is doing. A note typed there becomes the sync's commit
message (`gittw sync -m`), with this station's `Station:` line like every other commit. A sync may
take up to 2 minutes (a phone's pull and push are slow); a task command takes at most 15 seconds.

**Automatic sync** (Settings → General → Sync automatically, on by default when gittw is there): soon
after the server starts, a minute after your last change, and every 15 minutes; after a failed try
(offline) every 5. Changes from another station reload the view, with a note saying where they came
from. A sync and `task` never run at the same time: a sync waits for running commands, and commands
wait for a sync (usually a few seconds), so a pull can't land between task reading and rewriting
its data files.

**Every sync is in the server log** (`tw-web.log`; on a phone started by tw-mobilize,
`~/.cache/tw-web/server.out`), manual or automatic: one line when it works (`sync (auto) ok: 2 from
s5`), and when it fails the reason plus everything gittw said, so a message that flashed past on screen
can be read later: `grep -A12 'sync (' tw-web.log`.

## Updates

The menu shows tw-web's version under the logo (`v2.0.0-27`: the last release and
the commits since; the app cache's number is its tooltip). The server checks for new commits about
once an hour (by the clock: a phone that slept checks within a minute of waking); when there are some, a pill appears there, **Update (3 new)**, listing them on hover.
Tapping it pulls them (fast-forward only, and only on `main` with no local edits) and reloads the
page onto the new version. Updating by hand still works: `git pull` in the tw-web folder.
When the only local edits are help pages (`docs/help/`, edited on a phone, say), a tap offers to
send them home first (`POST /api/update/send-edits`: commit, rebase onto the update, push, or put
everything back as it was); the station needs a working `remote.origin.pushurl`.

## Holidays, events and the sky

The Calendar and the Agenda show the holidays your taskrc defines (`holiday.<name>.name` with `.date`, or `.start`/`.end`), the same ones `task calendar` shows. tw-web reads them with `task _show` and never fetches them itself. [tw-events](https://github.com/linuxcaffe/tw-events) writes them from holidata.net for your locale and region (`tw -I events`, then `events init --locale en-CA --regions ON`). They can't be moved or opened, aren't counted, and ignore the nav filter. Settings → Calendar → Holidays turns them off and sets how far ahead the Agenda gives a holiday with no tasks its own line.

tw-events can also compute the moon's phases and the solstices and equinoxes (`events init --moon yes --seasons yes`), as holiday entries with their moment (`.kind`, `.at`). tw-web draws each as a dashed mark at its time in Week and Day views (its icon at the right; hover for the name and time; Day view writes them beside it), just the icon in Month (left of the day number: hover for the name and time, click or tap for that day), and on the date line of the day in the Agenda (never a line of its own). Settings → Calendar → Moon & seasons.

The days the clocks change (tw-events 0.4.0+, `events init --clock yes`: "Clocks forward (EDT)", "Clocks back (EST)", from the machine's own time zone) are drawn the same way, with 🕐. Settings → Calendar → Moon & seasons → clock changes.

Your own events come from tw-events too (0.3.0+): the lines of `~/.task/config/my-events.txt` (`2026-10-29 14:30  Dentist`, `--04-12  Anne's birthday`) and the ghosts of tasks made with `events add <id>`, which stay on the calendar after the task is done or deleted. An all-day one is a green bar; a timed one is a solid green mark at its time in Week and Day with 📌, and a 📌 by the day number in Month. In the Agenda they follow the date and, like holidays, give a day a line of its own. tw-web never edits them: change the file, or delete the ghost's lines. Settings → Calendar → My events.

## Recurrence

tw-web works with [recurrence-overhaul](https://github.com/linuxcaffe/tw-recurrence_overhaul-hook)'s templates and instances; the hook decides everything, tw-web shows and asks.

- **A ring round the priority dot** marks a recurring task: violet a template (shown with the Recur status button), green an instance. It's there without a priority too.
- **The editor's Recur line:** the rule (`1w`, `1mo`, `m:2tue`, anything the hook reads), period or chain, and an End date (`rend`). A rule on a new task makes it a template, and the hook its first instance; added to an existing task, it turns that task into a template. Hints only: a rule needs a due or scheduled date, and a chain takes no until (End stops it). What the hook refuses comes back in its own words.
- **Editing a template:** its wait, scheduled and until show as dates and save as offsets from its anchor (`rwait:due-604800s`), so later instances follow.
- **Editing an instance** changes that instance only. The line shows its template's rule, with a link to edit the template; the hook's note on what to run to carry a change forward appears after the save.

## Notes

A card's `nb:` link opens the note in [nb-web](https://github.com/linuxcaffe/nb-web), at the first address that answers: this
device's own (asked for, and kept in this browser, when none answers), the `nb` launcher in
Settings → Annotation launchers, then nb-web's usual port (5001) on this host. When none answers,
on a phone the note opens in [nb Docs](https://github.com/linuxcaffe/nb-Docs). `N` goes to
nb-web, and the menu's last line names this station and links there too.
How the pieces fit together across stations: [Task notes](https://github.com/linuxcaffe/tw-mobilize/blob/main/docs/task-notes.md).

## Firefox extension

The extension is in `firefox/`, and its use is in the [help](docs/help/tw-web/firefox.md). To start and stop the server
from it, Firefox calls a helper, `tw-web-native-host.py`. Its description has to name the file by its full path, so this
writes it for your folder. Run it in tw-web's:

```bash
mkdir -p ~/.mozilla/native-messaging-hosts
sed "s|\"path\": .*|\"path\": \"$PWD/tw-web-native-host.py\",|" tw-web-native-host.json \
    > ~/.mozilla/native-messaging-hosts/tw_web_launcher.json
```

The extension has a fixed ID (`tw-web@linuxcaffe`), so the helper always recognises it. It talks only to `localhost:5000`,
and the server lets it use only the routes in `_EXTENSION_ROUTES`.

## Changing tw-web

The server reloads itself on every save, so work in a worktree or a second clone, not in the folder you use every day.

```bash
python3 -m pytest -q tests                            # the server, against a throwaway task database
python3 tests/e2e/run.py [name…]                      # the pages, in a headless Chromium
.tools/scratch-server.sh up                           # a server with throwaway tasks, on a free port; then: down
ln -sf ../../.tools/pre-commit .git/hooks/pre-commit  # once per clone: the quick checks before each commit
```

Every push runs both suites on GitHub, on Python 3.10 and 3.14, against the released Taskwarrior 2.6. Found a bug? Write the
failing test first.

- **Every request passes `_guard_request`**, which checks the host name and, for anything but a GET, where it came from. So
  a route that changes something must not be a GET.
- **No shell, anywhere.** Commands are lists of arguments.
- **Escape task text** before it goes into a page.
- **`.guards`** lists names other files or hooks depend on; `.tools/check-guards.py` fails when one goes missing.
- **Screen widths** live in one table, `BP` in `nav.js`.
- `sw.js`'s cache number is bumped by the pre-commit hook, never by hand.
- Pictures for the docs come from `.tools/demo-shots.sh`, which uses made-up tasks.
- **The help is part of the change.** Its pages are in `docs/help/tw-web/`.
