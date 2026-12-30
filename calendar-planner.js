'use strict';

// ── Globals ───────────────────────────────────────────────────────────────────
let calendar;
let taskEditor;
let taskCardManager;
let unplannedTasks   = [];
let allTasks         = [];
let datedTasks       = [];   // /api/tasks/dated: each becomes one event, at TW.edate
let _calEventSource  = null;  // managed FC event source — remove before re-adding
let _loadId          = 0;     // increment each loadTasks() call; cancelled calls are ignored
let _calSettings     = {};    // loaded from /api/config before calendar init

// ── Task cache ────────────────────────────────────────────────────────────────
// Two TW.store entries, emptied by every write (TW.api.write):
//   'tasks' — shared with main.js: {params, tasks}
//   'dated' — shared with agenda.js: {cacheKey, tasks}
function _readCache(params, cacheKey) {
    const s = TW.store.read('tasks', s => s.params === params);
    const x = TW.store.read('dated', x => x.cacheKey === cacheKey);
    return s && x ? { allFetched: s.tasks, dated: x.tasks } : null;
}

function _writeCache(params, cacheKey, allFetched, dated) {
    TW.store.save('tasks', { params, tasks: allFetched });
    TW.store.save('dated', { cacheKey, tasks: dated });
}

// Unscheduled: neither scheduled nor due, so a wait-only or until-only task is in the column and
// on the grid (djp 2026-11-23: drag it to give it a time)
function _applyLoaded(myId, allFetched, dated) {
    if (myId !== _loadId) return;
    document.getElementById('cal-loading')?.remove();
    datedTasks     = dated;
    unplannedTasks = allFetched.filter(t => !t.scheduled && !t.due);
    allTasks       = [...unplannedTasks, ...dated];
    applyFiltersAndDisplay();
    processTasksForCalendar(dated);
}

// ── Priority helper ───────────────────────────────────────────────────────────
function calPriClass(pri) {
    if (!pri) return '';
    const n = parseInt(pri);
    if (!isNaN(n)) return n <= 2 ? 'high' : n <= 4 ? 'med' : 'low';
    if (pri === 'H') return 'high';
    if (pri === 'M') return 'med';
    if (pri === 'L') return 'low';
    return '';
}

// A reload opens Week and Day at their start hour (scrollToHour), not where the browser would put
// the page back (user 2026-10-24)
if ('scrollRestoration' in history) history.scrollRestoration = 'manual';

// ── DOMContentLoaded ──────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', async () => {
    const _step = (name, fn) => { try { fn(); } catch(e) { console.error(`Calendar: ${name} failed`, e); throw e; } };

    // Load calendar settings before initialising the calendar
    try {
        const r = await fetch('api/config');
        _calSettings = await r.json();
    } catch (_) { /* use defaults */ }

    _step('TaskCardManager', () => {
        taskCardManager = new TaskCardManager(new CalendarTaskActionHandler());
    });

    _step('TaskEditor', () => {
        taskEditor = new TaskEditor({
            showAllFields:  true,
            modalId:        'unified-task-editor',
            onSaveSuccess:  () => loadTasks(),
            onLogSuccess:   () => showCalNotification('Task logged', 'success'),
            onSaveError:    (err) => showCalNotification(err, 'error'),
            onCancel:       () => {}
        });
    });

    _step('initializeCalendar', () => {
        initializeCalendar();
        showView({ timeGridDay: 'day', dayGridMonth: 'month' }[calendar.view.type] || 'week');
    });
    _step('setupEventListeners', () => setupEventListeners());
    _step('initSidebarControls', () => initSidebarControls());
    _step('loadTasks', () => loadTasks());
    _step('setupCalTooltip', () => setupCalTooltip());
    _step('setupOffscreenMarkers', () => setupOffscreenMarkers());
    _step('setupMoreLinkTitles',   () => setupMoreLinkTitles());
    _step('setupAllDayFold',       () => setupAllDayFold());
    _step('gridCursor',            () => TW.cursor.addGrid(gridCursor()));

    document.addEventListener('tw-open-add',      () => { if (taskEditor) taskEditor.show(null); });
    document.addEventListener('tw-filter-change', () => loadTasks());
    document.addEventListener('tw-sync-complete', () => loadTasks());

    // Navigate to date/view from URL params (e.g. Agenda page date-header click)
    const params    = new URLSearchParams(location.search);
    const paramView = params.get('view');
    const paramDate = params.get('date');
    if (paramView && calendar.view.type !== { week: 'timeGridWeek', day: 'timeGridDay', month: 'dayGridMonth' }[paramView]) changeView(paramView);   // again would zoom
    if (paramDate && /^\d{8}$/.test(paramDate)) {
        const y = +paramDate.slice(0, 4), mo = +paramDate.slice(4, 6) - 1, d = +paramDate.slice(6, 8);
        calendar.gotoDate(new Date(y, mo, d));
    }
});

// ── Calendar initialisation ───────────────────────────────────────────────────
function initializeCalendar() {
    const el = document.getElementById('calendar');

    calendar = new FullCalendar.Calendar(el, {
        initialView:          _calSettings.cal_default_view  || 'timeGridWeek',
        headerToolbar:        false,     // we render our own toolbar
        slotMinTime:          '00:00:00',   // always all 24 hours: nothing lands in hours you can't see;
        slotMaxTime:          '24:00:00',   // the day range shades (businessHours), scrollTime places the view
        firstDay:             1,         // Monday
        nowIndicator:         true,
        allDaySlot:           true,      // date-only (midnight) tasks; the grid starts at cal_day_start
        editable:             true,      // drag + resize on scheduled events
        // Touch: a drag starts after this long a press (setupTouch keeps the page still meanwhile).
        // FullCalendar's 1 s turned most grab-and-move attempts into a scroll (user 2026-10-24).
        eventLongPressDelay:  LONG_PRESS,
        selectLongPressDelay: LONG_PRESS,
        droppable:            true,      // accept external drags from sidebar
        eventMinHeight:       18,
        stickyHeaderDates:       true,      // day names stay visible while scrolling time grid
        eventResizableFromStart: true,      // resize from leading edge too
        dayMaxEvents:            true,      // month view: "+N more" instead of overflowing
        weekNumbers:             true,      // ISO week numbers in gutter (TW users love these)
        weekNumberFormat:        { week: 'narrow' },  // "W16" compact style
        views: { timeGridWeek: { dayHeaderFormat: { weekday: 'short' } },    // the title has the dates
                 dayGridMonth: { weekNumbers: false } },                     // Week shows its W number; Month needs the width
        // row size, drag snap and start hour come from the view's zoom step (applyZoom)
        ...zoomOptions(_zoomStep(_fcToZoomView(_calSettings.cal_default_view || 'timeGridWeek'))),
        scrollTimeReset:         false,      // don't jump back on week/day navigation
        selectable:              true,       // drag to select a time range
        selectMirror:            true,       // ghost event preview while selecting
        businessHours: {                     // hours outside the day range (settings) are shaded
            daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
            startTime:  _calSettings.cal_day_start || '06:00:00',
            endTime:    _calSettings.cal_day_end   || '23:00:00',
        },
        moreLinkClick: (info) => {           // "+N more" → day view with correct button state
            goToDay(info.date);
            return 'stop';
        },
        navLinks:         true,              // day names (Week), day numbers (Month) open that day
        navLinkDayClick:  (date) => goToDay(date),
        navLinkWeekClick: (date) => { changeView('week'); calendar.gotoDate(date); },

        eventTimeFormat: {
            hour:           'numeric',
            minute:         '2-digit',
            omitZeroMinute: true,
            meridiem:       'short'
        },

        // Custom event content: priority dot + description + project label
        eventContent: renderEventContent,

        // Callbacks
        eventClick:   (info) => { if (!info.event.extendedProps?.layer) showEventModal(info.event); },
        eventDidMount: (info) => {           // a layer item (holiday) says what it is on hover
            const p = info.event.extendedProps;
            if (p?.layer) info.el.title = info.event.title + (p.detail ? ` (${p.detail})` : '');
            else if (p?.raw?.uuid && !info.isMirror) info.el.dataset.taskId = p.raw.uuid;   // TW.cursor finds it by this
        },
        eventDragStart:   () => { _fcDragging = true; },    // a drag is never a swipe (setupTouch)
        eventDragStop:    () => { _fcDragging = false; },
        eventResizeStart: () => { _fcDragging = true; },
        eventResizeStop:  () => { _fcDragging = false; },
        eventDrop:    handleEventDrop,
        eventResize:  handleEventResize,
        eventReceive: handleEventReceive,
        select:       handleSelect,          // drag/click to create — replaces dateClick

        datesSet:  () => { updateCalendarTitle(); scheduleMarkers(); scheduleDaylight(); layersFollowView(); },
        slotLabelDidMount: () => { scheduleDaylight(); scheduleLayerMarks(); },   // a rebuilt grid needs them again
        eventsSet: () => { scheduleMarkers(); scheduleLayerMarks(); },
    });

    calendar.addEventSource(layerEventSource());
    calendar.render();
    setupExternalDrag();
    setupTouch();
    zoomTitle('week');
    zoomTitle('day');

    // Set explicit pixel height after flex layout settles, and on every resize.
    // Observe the COLUMN (parent), not #calendar itself — observing the mount point
    // creates a feedback loop: FC renders → #calendar size changes → observer fires
    // → setOption('height') → FC re-renders → interrupts event rendering.
    // After fitCalHeight triggers a re-render via setOption, scrollToTime ensures
    // the scroll position lands on the configured time (re-render can reset it).
    const col = document.querySelector('.calendar-column');
    requestAnimationFrame(() => {
        fitCalHeight();
        // Double RAF: let FC finish its setOption re-render before scrolling
        requestAnimationFrame(() => {
            scrollToHour(zoomOptions(_zoomStep(_fcToZoomView(calendar.view.type))).scrollTime);
        });
    });
    window.addEventListener('resize', fitCalHeight);
    if (col) new ResizeObserver(fitCalHeight).observe(col);
}

function fitCalHeight() {
    if (!calendar) return;
    // narrow screens: the sticky date row sits below the nav bar (--tw-nav-h, from nav.js), the day names
    // below both (calendar-planner.css)
    const bar = document.querySelector('.cal-topbar');   // the date row, sticky on narrow screens too
    if (bar) document.documentElement.style.setProperty('--cal-bar-h', bar.offsetHeight + 'px');
    if (window.twNav?.phone?.matches) {
        calendar.setOption('height', 'auto');
        return;
    }
    const col = document.querySelector('.calendar-column');
    const h   = col ? col.clientHeight : 0;
    if (h > 0) calendar.setOption('height', h);
}

// ── External drag: sidebar task cards → calendar ──────────────────────────────
function setupExternalDrag() {
    const container = document.getElementById('unplanned-tasks');
    if (!container || typeof FullCalendar?.Draggable === 'undefined') return;

    new FullCalendar.Draggable(container, {
        itemSelector: '.task-card',
        eventData(cardEl) {
            const task = JSON.parse(cardEl.dataset.taskData || '{}');
            const kind = EVENT_KINDS.scheduled;
            return {
                id:              task.uuid,
                title:           task.description || '',
                duration:        { minutes: parseDuration(task[kind.duration]) || kind.defaultMins },
                backgroundColor: kind.bg,
                borderColor:     kind.border,
                textColor:       '#fff',
                extendedProps:   { raw: task, kind: 'scheduled' },
            };
        }
    });
}

// ── Click or drag empty slots → create new task ──────────────────────────────
// Replaces dateClick: handles both single-slot clicks and dragged ranges.
// When the user drags a time range, sched_duration is pre-filled from the selection length.
// An all-day selection (the all-day strip) gives a date only: midnight, no duration.
// In Month a click or drag opens Day view instead.
function handleSelect(info) {
    calendar.unselect();   // clear selection highlight before editor opens
    if (calendar.view.type === 'dayGridMonth') {   // Month navigates; adding happens in Day view
        goToDay(info.start);
        return;
    }
    if (!taskEditor) return;

    // As the editor shows dates: 2030-01-20T09:00, or the date alone at midnight (all-day)
    const localDT = toLocalISOString(info.start).slice(0, 16).replace(/T00:00$/, '');
    const mins    = info.allDay ? 0 : Math.round((info.end - info.start) / 60000);

    taskEditor.show(null);   // open as new task (clears form)

    requestAnimationFrame(() => {
        const modal = document.getElementById('unified-task-editor');
        if (!modal) return;
        const schedField = modal.querySelector('#task-editor-scheduled');
        if (schedField) {
            schedField.value = localDT;
            schedField.dispatchEvent(new Event('change'));  // sync dim/bright state
        }
        // Pre-fill duration only when user dragged (> one 15-min slot)
        if (mins > 15) {
            const durField = modal.querySelector('#task-editor-sched-duration');
            if (durField) durField.value = minsToISO(mins);
        }
    });
}

// ── Event content renderer ────────────────────────────────────────────────────
function renderEventContent(arg) {
    const task = arg.event.extendedProps?.raw || {};
    const desc = arg.event.title;
    const pc   = calPriClass(task.priority);
    const view = calendar.view.type;

    const wrap = document.createElement('div');
    wrap.className  = 'fc-ev-wrap';
    wrap.dataset.desc = desc;

    const body = document.createElement('div');
    body.className = 'fc-ev-body';

    const title = document.createElement('span');
    title.className = 'fc-ev-title';

    // Priority dot inside the title, floated left — only indents the first line;
    // subsequent lines are clear of the float and flow edge-to-edge.
    // A ring round it marks a recurring template or instance (TW.recur); without a priority, the ring alone
    const recur = TW.recur.kind(task);
    if (pc || recur) {
        const dot = document.createElement('span');
        dot.className = 'fc-pri-dot' + (pc ? ` fc-pri-${pc}` : '') + (recur ? ` recur-${recur}` : '');
        title.appendChild(dot);
    }
    title.appendChild(document.createTextNode(desc));
    body.appendChild(title);

    // Project: only in day view where there's more room
    if (task.project && view === 'timeGridDay') {
        const proj = document.createElement('span');
        proj.className   = 'fc-ev-project';
        proj.textContent = task.project;
        body.appendChild(proj);
    }

    wrap.appendChild(body);

    return { domNodes: [wrap] };
}

// ── Optimistic event drop/resize ──────────────────────────────────────────────

// A move writes the new start only: an event without a duration is drawn at its kind's default
// length, which is not the task's. A resize writes the start and the duration. An all-day event
// writes local midnight (a date with no time), and the page reloads, since a hook may set the time
// (time-defaults).
async function writeEventTimes(info, withDuration, failText) {
    const ev   = info.event;
    const task = ev.extendedProps?.raw;
    if (!task?.uuid) return;
    const kind    = EVENT_KINDS[ev.extendedProps.kind];
    const modData = { [kind.field]: toLocalISOString(ev.start) };
    if (withDuration && ev.end && kind.duration) modData[kind.duration] = minsToISO(Math.round((ev.end - ev.start) / 60000));

    const result = await modifyTaskInBackend(task.uuid, modData);
    if (!result.success) {
        info.revert();
        showCalNotification(failText + ': ' + (result.error || ''), 'error');
        return;
    }
    if (ev.allDay) { loadTasks(); return; }
    const updated = { ...task, [kind.field]: toTWDate(ev.start) };
    if (modData[kind.duration]) updated[kind.duration] = modData[kind.duration];
    ev.setExtendedProp('raw', updated);
    const idx = allTasks.findIndex(t => t.uuid === task.uuid);
    if (idx !== -1) allTasks[idx] = updated;
    showCalNotification('Task updated', 'info');
}

function handleEventDrop(info)   { return writeEventTimes(info, false, 'Failed to move task'); }
function handleEventResize(info) { return writeEventTimes(info, true,  'Failed to resize'); }

// External drag received from sidebar
async function handleEventReceive(info) {
    const task = info.event.extendedProps?.raw;
    if (!task?.uuid) { info.event.remove(); return; }

    const result = await modifyTaskInBackend(task.uuid, {
        scheduled: toLocalISOString(info.event.start)
    });
    if (!result.success) {
        info.event.remove();
        showCalNotification('Failed to schedule task: ' + (result.error || ''), 'error');
        return;
    }
    loadTasks();  // reload sidebar + calendar
}

function minsToISO(mins) {
    const h = Math.floor(mins / 60), m = mins % 60;
    if (h > 0 && m > 0) return `PT${h}H${m}M`;
    if (h > 0)           return `PT${h}H`;
    return `PT${m}M`;
}

// ── Navigation ────────────────────────────────────────────────────────────────
function setupEventListeners() {
    window.twNav?.narrow?.addEventListener('change', updateCalendarTitle);   // the year comes and goes
    document.getElementById('prev-btn').addEventListener('click',  () => { calendar.prev();  updateCalendarTitle(); });
    document.getElementById('next-btn').addEventListener('click',  () => { calendar.next();  updateCalendarTitle(); });
    document.getElementById('today-btn').addEventListener('click', () => { calendar.today(); updateCalendarTitle(); });

    document.querySelectorAll('.view-btn[data-view]').forEach(btn =>
        btn.addEventListener('click', (e) => changeView(e.currentTarget.dataset.view))
    );

    document.addEventListener('keydown', e => {
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        const tag = (e.target.tagName || '').toLowerCase();
        if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable) return;
        if (e.target.closest('.modal, .task-editor-backdrop, [role="dialog"]')) return;
        if (e.key === 'T') { e.preventDefault(); calendar.today(); updateCalendarTitle(); }
        else if (e.key === 'ArrowLeft')  { e.preventDefault(); calendar.prev();  updateCalendarTitle(); }
        else if (e.key === 'ArrowRight') { e.preventDefault(); calendar.next();  updateCalendarTitle(); }
    });
}

// ── The task cursor on the grid (TW.cursor.addGrid) ────────────────────────────
// Its tasks are those drawn, in time order, on screen or scrolled away: not the holidays and other layers,
// nor what a folded all-day row or Month's "+N more" hides.
function gridCursor() {
    const el      = document.getElementById('calendar');
    const eventOf = uuid => calendar.getEvents().find(e => e.extendedProps?.raw?.uuid === uuid);
    return {
        el,
        key: () => `${calendar.view.type} ${+calendar.view.currentStart}`,
        tasks() {
            const at = new Map();
            for (const e of calendar.getEvents()) {
                const uuid = e.extendedProps?.raw?.uuid;
                if (uuid) at.set(uuid, +e.start);
            }
            const blocks = new Map();       // one a task, though one past midnight is drawn twice
            for (const b of el.querySelectorAll('[data-task-id]')) {
                const uuid = b.dataset.taskId;
                if (at.has(uuid) && !blocks.has(uuid) && b.getClientRects().length && getComputedStyle(b).visibility !== 'hidden')
                    blocks.set(uuid, b);
            }
            return [...blocks.values()].sort((a, b) => at.get(a.dataset.taskId) - at.get(b.dataset.taskId));
        },
        // What's on now or next; the first, in another week or when it's all behind us
        first(list) {
            const now = new Date(), v = calendar.view;
            if (now < v.currentStart || now >= v.currentEnd) return list[0];
            return list.find(b => { const e = eventOf(b.dataset.taskId); return (e.end || new Date(+e.start + (e.allDay ? 864e5 : 0))) > now; }) || list[0];
        },
        // Where a block can be seen: its scroller, if it scrolls, cut to the window and the sticky bars
        band(block) {
            const sc = block.closest('.fc-scroller');
            const scroller = sc && sc.scrollHeight > sc.clientHeight + 1 ? sc : null;
            const r = scroller?.getBoundingClientRect() || { top: 0, bottom: innerHeight };
            const bars = ['#calendar .fc-col-header', '#tw-nav-bar'].map(s => document.querySelector(s)?.getBoundingClientRect().bottom || 0);
            return { scroller, top: Math.max(r.top, ...bars), bottom: Math.min(r.bottom, innerHeight) };
        },
        act(key, block) {
            const ev = eventOf(block.dataset.taskId);
            if (!ev) return;
            if (key === 'Enter') { showEventModal(ev); return; }
            const task = ev.extendedProps.raw, does = taskCardManager.actionHandler;
            if (key === 'e') { taskEditor.showForTask(task); return; }
            if (task.status === 'completed' || task.status === 'deleted') return;   // as on its card: edit only
            if (key === 'S')      does.performTaskAction(task.uuid, task.start ? 'stop' : 'start');
            else if (key === 'd') does.performTaskAction(task.uuid, 'done');
            else if (key === 'x') does.confirmDelete(task.uuid);
        },
    };
}

// ── Touch: hold to grab, swipe sideways for next/prev ─────────────────────────
// A drag starts after LONG_PRESS ms. A finger wobbles a few px while it waits, and the first wobble
// used to start the page's own scroll, which FullCalendar can't stop once it runs: the timescale
// moved with the task (user 2026-10-24, Brave on the phone). So during the hold a move under
// GRAB_SLOP px is cancelled and the page never starts; a longer one before the hold ends is a swipe
// or a scroll, as always. While FullCalendar's drag runs, the page is held still here too (see move).
// A decided sideways swipe goes to the next or previous range: the grid follows the finger, slides
// out, and the new range slides in from the other side. A drag, a resize or a selection never swipes.
// A pinch in Week or Day steps through the view's zoom steps, by row size: one step for every
// PINCH_STEP the fingers spread or close, the time between them staying put (user 2026-10-24).
// The grid's touch-action (calendar-planner.css) keeps the browser's page zoom off it.
const LONG_PRESS = 350, GRAB_SLOP = 10;
const SWIPE_MIN = 60, SWIPE_WIDTH = 0.25, SWIPE_MS = 600;   // px, of the width, ms (any time past half the width)
const PINCH_STEP = 1.4;   // the fingers' distance grows or shrinks by this much for a step
let _fcDragging = false;   // eventDragStart/Stop, eventResizeStart/Stop
let _sliding    = false;   // a slide is running: touches wait for it

function setupTouch() {
    const el = document.getElementById('calendar');
    const harness = () => el.querySelector('.fc-view-harness');
    const still = matchMedia('(prefers-reduced-motion: reduce)');
    let t = null;   // this touch: where and when it started, free (past the hold rule), axis 'x' | 'y'
    let pinch = null;   // two fingers in Week or Day: their distance at the last step
    const apart = e => Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
    const midY  = e => (e.touches[0].clientY + e.touches[1].clientY) / 2;

    function slide(h, to, ms, then) {
        h.style.transition = still.matches || !ms ? 'none' : `transform ${ms}ms ease-out`;
        h.style.transform  = to ? `translateX(${to}px)` : '';
        if (then) setTimeout(then, still.matches ? 0 : ms);
    }
    function back() {
        const h = harness();
        if (h?.style.transform) slide(h, 0, 150, () => { h.style.transition = ''; });
    }
    function go(dir) {   // 1 next, -1 previous
        const h = harness(), w = h.offsetWidth;
        _sliding = true;
        slide(h, -dir * w, 120, () => {
            dir > 0 ? calendar.next() : calendar.prev();
            updateCalendarTitle();
            const n = harness();
            slide(n, dir * w, 0);
            n.offsetWidth;   // start the slide in from there
            slide(n, 0, 160, () => { n.style.transition = ''; _sliding = false; });
        });
    }

    // The moves go to the element the finger landed on, even after a refresh redraws it and takes it
    // out of the page; then they never bubble up, and FullCalendar's page-wide scroll blocker (on
    // window) misses them while its drag goes on: the page scrolled with the task. So listen there,
    // as FullCalendar does, and hold the page still while one of its drags runs.
    function pinchMove(e) {
        if (e.cancelable) e.preventDefault();
        const d = apart(e), r = d / pinch.d;
        if (r < PINCH_STEP && r > 1 / PINCH_STEP) return;
        if (zoomStepBy(r > 1 ? -1 : 1, midY(e))) pinch.d = d;
    }
    function move(e) {
        if (_fcDragging) { if (e.cancelable) e.preventDefault(); return; }
        if (pinch) { if (e.touches.length === 2) pinchMove(e); return; }
        if (!t) return;
        if (e.touches.length !== 1) { t = null; back(); return; }
        const p = e.touches[0], dx = p.clientX - t.x, dy = p.clientY - t.y;
        if (!t.free) {
            if (e.timeStamp - t.at >= LONG_PRESS + 50) { t.free = true; return; }   // held: FullCalendar's
            if (Math.hypot(dx, dy) < GRAB_SLOP) { if (e.cancelable) e.preventDefault(); return; }
            t.free = true;
            t.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
            // A swipe: FullCalendar would still start a selection or a drag when its press timer runs
            // out. It never starts one once the page scrolled during the press, so say it did.
            if (t.axis === 'x') window.dispatchEvent(new Event('scroll'));
        }
        if (t.axis !== 'x') return;
        if (el.querySelector('.fc-event-mirror')) { t.axis = null; back(); return; }
        if (e.cancelable) e.preventDefault();
        slide(harness(), dx, 0);
    }
    function end(e) {
        for (const [type, fn] of [['touchmove', move], ['touchend', end], ['touchcancel', end]])
            e.target.removeEventListener(type, fn);
        if (pinch) { if (e.touches.length < 2) pinch = null; return; }
        if (!t || t.axis !== 'x') { t = null; if (e.type === 'touchcancel') back(); return; }
        const p = e.changedTouches[0], dx = p.clientX - t.x, dy = p.clientY - t.y, w = el.clientWidth;
        const far = Math.abs(dx) >= Math.max(SWIPE_MIN, w * SWIPE_WIDTH) && Math.abs(dx) > 2 * Math.abs(dy);
        const decided = e.type === 'touchend' && far && (e.timeStamp - t.at <= SWIPE_MS || Math.abs(dx) >= w / 2);
        t = null;
        decided ? go(dx < 0 ? 1 : -1) : back();
    }
    el.addEventListener('touchstart', e => {
        const p = e.touches[0];
        t = e.touches.length === 1 && !_sliding ? { x: p.clientX, y: p.clientY, at: e.timeStamp, free: false, axis: null } : null;
        if (e.touches.length === 2 && !_fcDragging && calendar.view.type.startsWith('timeGrid')) {
            pinch = { d: apart(e) };
            back();
            window.dispatchEvent(new Event('scroll'));   // FullCalendar's press timer then starts no drag (see move)
        }
        e.target.addEventListener('touchmove', move, { passive: false });
        e.target.addEventListener('touchend', end);
        e.target.addEventListener('touchcancel', end);
    }, { passive: true });
    el.addEventListener('touchmove', () => {}, { passive: false });   // the calendar can always hold the page
}

// ── Zoom ──────────────────────────────────────────────────────────────────────
// Week and Day each have three zoom steps from settings (cal_zoom): a row size and the hour the
// view starts at. Clicking the active view's button moves to the next step; changing view or
// reloading goes back to that view's default. All 24 hours stay reachable by scrolling.
const _ZOOM_FALLBACK = { steps: [['00:15:00', '08:00:00'], ['00:30:00', '08:00:00'], ['01:00:00', '00:00:00']],
                         default: 1 };
const _zoomAt = {};   // view → current step index (this page load only)

function _fcToZoomView(fcType) {
    return { timeGridWeek: 'week', timeGridDay: 'day' }[fcType] || null;
}

function _zoomConf(view) {
    return _calSettings.cal_zoom?.[view] || _ZOOM_FALLBACK;
}

// The view's current step, starting at its default
function _zoomStep(view) {
    if (!view) return _ZOOM_FALLBACK.steps[_ZOOM_FALLBACK.default];
    const conf = _zoomConf(view);
    if (!(view in _zoomAt)) _zoomAt[view] = conf.default;
    return conf.steps[_zoomAt[view]];
}

// FullCalendar options for a step. Drags snap to 15 minutes, or to the row when rows are smaller.
function zoomOptions([slot, start]) {
    return { slotDuration: slot, snapDuration: slot < '00:15:00' ? slot : '00:15:00', scrollTime: start };
}

// anchorY: a pinch's centre (a window y). The time there stays there; otherwise the step's start
// hour goes to the top.
function applyZoom(view, anchorY) {
    const opts = zoomOptions(_zoomStep(view));
    const at   = anchorY == null ? null : _timeAtY(anchorY);
    calendar.setOption('slotDuration', opts.slotDuration);
    calendar.setOption('snapDuration', opts.snapDuration);
    // FullCalendar keeps the label cells a new row size shares (07:00 at 30 and at 60 min), so no
    // mount event fires: check the daylight stripe once it has redrawn
    requestAnimationFrame(() => {
        if (at == null) scrollToHour(opts.scrollTime);
        else _scrollGridBy(_yOfTime(at) - anchorY);
        paintDaylight();
    });
    zoomTitle(view);
}

// A pinch: the next finer (dir -1) or coarser (1) step of the current view by row size, whatever
// their order in Settings. False at the end of the range.
function zoomStepBy(dir, anchorY) {
    const view = _fcToZoomView(calendar.view.type);
    if (!view) return false;
    _zoomStep(view);   // makes sure _zoomAt has the view
    const steps = _zoomConf(view).steps;
    const order = steps.map((_, i) => i).sort((a, b) => steps[a][0].localeCompare(steps[b][0]) || a - b);
    const next  = order[order.indexOf(_zoomAt[view]) + dir];
    if (next === undefined) return false;
    _zoomAt[view] = next;
    applyZoom(view, anchorY);
    return true;
}

// The grid's slot rows as spans of minutes, for a time at a window y and back
function _slotSpans() {
    const lanes = [...document.querySelectorAll('#calendar .fc-timegrid-slot-lane')];
    const mins  = l => { const [h, m] = l.dataset.time.split(':').map(Number); return h * 60 + m; };
    return lanes.map((l, i) => ({ r: l.getBoundingClientRect(), from: mins(l), to: i + 1 < lanes.length ? mins(lanes[i + 1]) : 1440 }));
}
function _timeAtY(y) {
    for (const s of _slotSpans()) if (y < s.r.bottom) return s.from + Math.max(0, y - s.r.top) / s.r.height * (s.to - s.from);
    return 1440;
}
function _yOfTime(m) {
    const spans = _slotSpans();
    for (const s of spans) if (m < s.to) return s.r.top + (m - s.from) / (s.to - s.from) * s.r.height;
    return spans.length ? spans[spans.length - 1].r.bottom : 0;
}
// The grid scrolls inside FullCalendar's scroller, or with the page on a narrow screen
function _scrollGridBy(dy) {
    const sc = document.querySelector('#calendar .fc-timegrid-body')?.closest('.fc-scroller');
    if (sc && sc.scrollHeight > sc.clientHeight) sc.scrollTop += dy;
    else window.scrollBy(0, dy);
}

// Put a time at the top of the grid. FullCalendar's scrollToTime scrolls its own scroller; on a
// narrow screen the height is auto and the page scrolls instead, so there it did nothing and Week
// and Day always opened at midnight (user 2026-10-24). Then the page scrolls that row to just
// under the sticky day names. Prev, Next and a swipe don't come here: they keep where you were.
function scrollToHour(time) {
    calendar.scrollToTime(time);
    const scroller = document.querySelector('#calendar .fc-timegrid-body')?.closest('.fc-scroller');
    if (!scroller || scroller.scrollHeight > scroller.clientHeight) return;
    const lanes = [...document.querySelectorAll('#calendar .fc-timegrid-slot-lane')];
    const lane  = lanes.filter(l => l.dataset.time <= time).pop() || lanes[0];
    const head  = document.querySelector('#calendar .fc-col-header');
    if (!lane || !head) return;
    for (let i = 0; i < 3; i++) {   // the day names stick only once the page has scrolled: measure again
        const off = lane.getBoundingClientRect().top - head.getBoundingClientRect().bottom;
        if (Math.abs(off) < 1) break;
        window.scrollBy(0, off);
    }
}

// The view button's tooltip names its current step
function zoomTitle(view) {
    const btn = document.querySelector(`.view-btn[data-view="${view}"]`);
    if (!btn) return;
    const [slot, start] = _zoomStep(view);
    const mins = parseInt(slot.slice(0, 2)) * 60 + parseInt(slot.slice(3, 5));
    btn.title = `${mins} min rows from ${start.slice(0, 5)}; click again to zoom`;
}

// Open one day in Day view, with the view buttons in step (Month click, Week day name, "+N more").
function goToDay(date) {
    changeView('day');
    calendar.gotoDate(date);
}

function changeView(view) {
    if (view === 'today') {
        calendar.today();
        return;
    }
    const fcViews   = { week: 'timeGridWeek', day: 'timeGridDay', month: 'dayGridMonth' };
    const currentFC = calendar.view.type;
    const isTimegrid = view === 'week' || view === 'day';

    // Repeated click on the active Week/Day → its next zoom step; another view → its default step
    if (isTimegrid && currentFC === fcViews[view]) {
        _zoomAt[view] = (_zoomAt[view] + 1) % 3;
        applyZoom(view);
    } else if (fcViews[view]) {
        if (isTimegrid) delete _zoomAt[view];
        calendar.changeView(fcViews[view]);
        if (isTimegrid) applyZoom(view);
    }

    showView(view);
    scheduleMarkers();
    updateCalendarTitle();
}

// The view buttons and #calendar's data-view follow the view shown (the page's markup says Week)
function showView(view) {
    document.getElementById('calendar').dataset.view = view;
    document.querySelectorAll('.view-btn[data-view]').forEach(btn =>
        btn.classList.toggle('active', btn.dataset.view === view)
    );
}

// The title above the calendar: month names in full, short where the brand reads "Task" (twNav.narrow,
// user 2026-10-25), and there Day and Week drop the year so both arrows fit:
// "October 17, 2026" → "Oct 17", "October 12 – 18, 2026" → "Oct 12 – 18", "October 2026" → "Oct 2026".
function updateCalendarTitle() {
    const titleEl = document.getElementById('calendar-title');
    if (titleEl) {
        const v      = calendar.view;
        const narrow = !!window.twNav?.narrow?.matches;
        const month  = narrow ? 'short' : 'long';
        const year   = narrow ? {} : { year: 'numeric' };
        let text = v.title;
        if (v.type === 'timeGridDay') {
            text = calendar.formatDate(v.currentStart, { month, day: 'numeric', ...year });
        } else if (v.type === 'timeGridWeek') {
            const last = new Date(v.currentEnd.getTime() - 86400000);
            text = calendar.formatRange(v.currentStart, last, { month, day: 'numeric', ...year, separator: ' \u2013 ' });
        } else if (v.type === 'dayGridMonth') {
            text = calendar.formatDate(v.currentStart, { month, year: 'numeric' });
        }
        titleEl.textContent = text;
    }

    const todayBtn = document.getElementById('today-btn');
    if (todayBtn) {
        const now = new Date();
        todayBtn.classList.toggle('active',
            calendar.view.currentStart <= now && now < calendar.view.currentEnd);
    }
}

// ── Data loading ──────────────────────────────────────────────────────────────
function loadTasks() {
    const myId        = ++_loadId;   // mark this wave; older in-flight calls become stale
    const navState    = window.twNav ? window.twNav.getState() : {};
    const context     = (navState.context || '').trim();
    const ctxParam    = context ? '&context=' + encodeURIComponent(context) : '';
    // Drag-list: always pending (waiting ones too), in the context, blind to the status bar
    const params      = 'status=pending,waiting' + ctxParam;
    // Calendar events: follow the status bar only (completed, deleted, recurring all visible;
    // waiting ones under Pending: /dated), never the context or the nav filter
    const calParams   = 'status=' + encodeURIComponent((navState.statuses || ['pending']).join(','));

    // Serve from cache when clean and fresh — skips all three fetches
    const cached = _readCache(params, calParams);
    if (cached) {
        _applyLoaded(myId, cached.allFetched, cached.dated);
        return;
    }
    // The first load: the grid is empty until the tasks come (a reload keeps what it shows)
    if (!_calEventSource && !document.getElementById('cal-loading')) {
        const over = document.createElement('div');
        over.id = 'cal-loading';
        over.className = 'tw-loading-over';
        over.appendChild(window.twNav.spinner('Loading the calendar'));
        document.getElementById('calendar')?.before(over);
    }

    function _fetch(attempt) {
        Promise.all([
            fetch('api/tasks?'       + params   ).then(r => r.json()),
            fetch('api/tasks/dated?' + calParams).then(r => r.json()),
        ])
        .then(([data, datedData]) => {
            if (myId !== _loadId) return;   // superseded by a newer loadTasks() call
            if (!data.success) throw new Error(data.error || 'Failed to load tasks');

            const allFetched = data.tasks || [];
            const dated      = datedData.success ? (datedData.data || []) : [];

            _writeCache(params, calParams, allFetched, dated);
            _applyLoaded(myId, allFetched, dated);
        })
        .catch(err => {
            if (myId !== _loadId) return;   // stale — a newer call is handling things
            // Retry up to 2× on transient WebKit body-read errors (SW race, stream drop)
            if (attempt < 2 && /object|network|fetch/i.test(err.message || '')) {
                const delay = attempt === 0 ? 1200 : 2500;
                setTimeout(() => { if (myId === _loadId) _fetch(attempt + 1); }, delay);
            } else {
                document.getElementById('cal-loading')?.remove();
                const box = document.getElementById('unplanned-tasks');
                if (box?.querySelector('.tw-spinner')) box.replaceChildren();
                showCalNotification('Failed to load tasks: ' + err.message, 'error');
            }
        });
    }

    _fetch(0);
}

function processTasksForCalendar(tasks) {
    // Remove the previous event source cleanly (removeAllEvents() leaves stale
    // sources that FC may re-evaluate; tracking one source avoids this).
    if (_calEventSource) {
        try { _calEventSource.remove(); } catch (_) {}
        _calEventSource = null;
    }

    // One event per task, at its effective date: the earlier of scheduled and due, else wait,
    // else until (TW.edate; tw:docs/tw-web-edate-plan.md)
    const events = [];
    tasks.forEach(task => {
        const at = TW.edate(task);
        const e  = at && createCalendarEvent(task, at.field);
        if (e) events.push(e);
    });

    _calEventSource = calendar.addEventSource(events);
}

// ── Layers: things that aren't tasks (TW.layers: holidays, your events, the moon, the seasons, clocks) ──
// Their own event source, separate from the tasks' (_calEventSource): FullCalendar asks for the
// visible range. All-day, never editable, not counted, not narrowed by the nav filter; a click
// does nothing (eventClick), hover gives the title and detail (eventDidMount). A moment (a moon
// phase, a clock change, a timed event of yours) is a mark at its time in Week and Day, with its
// text beside it in Day; in Month one with an icon is just the icon, left of the day number
// (paintLayerMarks; user 2026-10-24: the chips ate the cells). Holidays stay all-day chips.
let _layerMoments = [];   // the moments in the visible range, for the marks
let _layerGrid    = null; // was the last fetch for a time grid? (Month ↔ Week/Day refetches)
// Drawn by paintLayerMarks instead of as a chip: a mark in Week/Day, an icon in Month
const _layerPainted = (it, grid) => it.at && (grid || it.icon);

function layerEventSource() {
    const key = TW.layers.dayKey;
    const iso = k => `${k.slice(0, 4)}-${k.slice(4, 6)}-${k.slice(6, 8)}`;
    return {
        id: 'tw-layers',
        events(info, success) {
            const last = new Date(info.end); last.setDate(last.getDate() - 1);   // FC's end is exclusive
            const grid = calendar.view.type.startsWith('timeGrid');
            _layerGrid = grid;
            TW.layers.fetch(key(info.start), key(last), _calSettings).then(items => {
                _layerMoments = items.filter(it => it.at);
                scheduleLayerMarks();
                success(items.filter(it => !_layerPainted(it, grid)).map(it => ({
                    id:            `layer-${it.layer}-${it.start}-${it.title}`,
                    title:         it.icon ? `${it.icon} ${it.title}` : it.title,
                    start:         iso(it.start),
                    end:           iso(TW.layers.addDays(it.end, 1)),
                    allDay:        true,
                    editable:      false,
                    classNames:    ['tw-layer', `tw-layer-${it.layer}`, ...(it.at ? ['tw-layer-moment'] : [])],
                    extendedProps: { layer: it.layer, detail: it.detail || '' },
                })));
            }).catch(() => success([]));
        },
    };
}

// A view change between Month and Week/Day that keeps the range (it rarely does) still needs the
// moments moved between chips and marks.
function layersFollowView() {
    const grid = calendar.view.type.startsWith('timeGrid');
    if (_layerGrid !== null && grid !== _layerGrid) calendar.getEventSourceById('tw-layers')?.refetch();
    scheduleLayerMarks();
}

let _layerMarkFrame = 0;
function scheduleLayerMarks() {
    cancelAnimationFrame(_layerMarkFrame);
    _layerMarkFrame = requestAnimationFrame(paintLayerMarks);
}
// Week/Day: a dashed line across the moment's day column at its time, with its icon at the right;
// hover the icon for the name and time; Day view, with the room, writes them beside it. Placed by
// percentage of the 24-hour grid, like the daylight stripe, so zoom steps don't move it.
// Month: each moment with an icon is the icon on its day's top row, left of the day number; hover
// for the name and time, a click or a tap opens that day (Month's own clicks need a long press on
// a phone, and a tap on an icon should just work).
function paintLayerMarks() {
    document.querySelectorAll('#calendar .tw-sky-mark, #calendar .tw-day-icons').forEach(el => el.remove());
    const pad = n => String(n).padStart(2, '0');
    if (calendar?.view.type === 'dayGridMonth') return paintMonthIcons();
    if (!calendar?.view.type.startsWith('timeGrid')) return;
    const day = calendar.view.type === 'timeGridDay';
    for (const it of _layerMoments) {
        const d = it.at;
        const frame = document.querySelector(`#calendar .fc-timegrid-col[data-date="${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}"] .fc-timegrid-col-frame`);
        if (!frame) continue;
        const mark = document.createElement('div');
        mark.className = `tw-sky-mark tw-sky-${it.layer}`;
        mark.style.top = `${((d.getHours() * 60 + d.getMinutes()) / 14.4).toFixed(3)}%`;
        const icon = document.createElement('span');
        icon.className   = 'tw-sky-icon';
        icon.textContent = it.icon || '•';
        icon.title       = `${it.title} ${it.time}`;
        if (day) {
            const label = document.createElement('span');
            label.className   = 'tw-sky-label';
            label.textContent = icon.title;
            mark.appendChild(label);
        }
        mark.appendChild(icon);
        frame.appendChild(mark);
    }
}

function paintMonthIcons() {
    const iso = k => `${k.slice(0, 4)}-${k.slice(4, 6)}-${k.slice(6, 8)}`;
    for (const it of _layerMoments.filter(it => _layerPainted(it, false))) {
        const top = document.querySelector(`#calendar .fc-daygrid-day[data-date="${iso(it.start)}"] .fc-daygrid-day-top`);
        if (!top) continue;
        let box = top.querySelector('.tw-day-icons');
        if (!box) {
            box = document.createElement('span');
            box.className = 'tw-day-icons';
            top.appendChild(box);                       // the top row is row-reverse: left of the number
        }
        const icon = document.createElement('span');
        icon.className   = `tw-day-icon tw-day-icon-${it.layer}`;
        icon.textContent = it.icon;
        icon.title       = `${it.title} ${it.time}`;
        // FullCalendar's own press (select → goToDay) mustn't start under it; the click is ours
        for (const type of ['mousedown', 'touchstart']) icon.addEventListener(type, e => e.stopPropagation(), { passive: true });
        icon.addEventListener('click', e => { e.stopPropagation(); goToDay(it.at); });
        box.appendChild(icon);
    }
}

// ── Event object factory ───────────────────────────────────────────────────────
// Four kinds of event, one per task, by the field its effective date came from (TW.edate):
// scheduled (blue), due (red ⚑), wait (muted: the task is hidden on the List until then) and
// until (⌛: Taskwarrior deletes it after then). defaultMins is the height an event is drawn at
// when the task has no duration; it is never written to the task. Wait and until have no
// duration UDA, so they can't be resized.
const EVENT_KINDS = {
    scheduled: { field: 'scheduled', duration: 'sched_duration', defaultMins: 60, idSuffix: '',
                 prefix: '',   bg: '#4a90e2', border: '#357abd' },
    due:       { field: 'due',       duration: 'due_duration',   defaultMins: 30, idSuffix: '_due',
                 prefix: '⚑ ', bg: '#e74c3c', border: '#c0392b' },
    wait:      { field: 'wait',      duration: null,             defaultMins: 30, idSuffix: '_wait',
                 prefix: '',   bg: '#9fa8da', border: '#7986cb' },
    until:     { field: 'until',     duration: null,             defaultMins: 30, idSuffix: '_until',
                 prefix: '⌛ ', bg: '#8d6e63', border: '#6d4c41' },
};
// A completed task's title is green, as on every page (darker grey to carry it); a deleted one's is
// struck through (styles.css .tw-ev-deleted)
const STATUS_COLOURS = {
    completed: { bg: '#4f626c', border: '#3d4d55', text: '#b6f2c8' },
    deleted:   { bg: '#ab47bc', border: '#8e24aa', text: '#fff', cls: 'tw-ev-deleted' },
};

// A task at local midnight has a date and no time, so it is an all-day event: in the all-day
// strip on Week and Day, as a bar on Month. It can be moved but not resized.
function createCalendarEvent(task, kindName) {
    const kind  = EVENT_KINDS[kindName];
    const start = parseTWDate(task[kind.field]);
    if (!start) return null;

    const allDay = isLocalMidnight(start);
    const ev = {
        id:              task.uuid + kind.idSuffix,
        title:           kind.prefix + task.description,
        start,
        allDay,
        backgroundColor: kind.bg,
        borderColor:     kind.border,
        textColor:       '#fff',
        editable:        true,
        durationEditable: !allDay && !!kind.duration,
        extendedProps:   { raw: task, kind: kindName },
    };
    if (!allDay) {
        const mins = (kind.duration && parseDuration(task[kind.duration])) || kind.defaultMins;
        ev.end = new Date(start.getTime() + mins * 60000);
    }
    const done = STATUS_COLOURS[task.status];
    if (done) {
        ev.backgroundColor = done.bg; ev.borderColor = done.border; ev.textColor = done.text;
        ev.editable = false;
        if (done.cls) ev.classNames = [done.cls];
    }
    return ev;
}

// ── Task detail modal ─────────────────────────────────────────────────────────
function showEventModal(fcEvent) {
    const task  = fcEvent.extendedProps?.raw || {};
    const modal = document.getElementById('task-detail-modal');
    if (!modal) return;

    document.getElementById('modal-task-title').textContent =
        task.description || fcEvent.title || 'Task';

    // A TW date in local time: dd/mm/yyyy hh:mm, or the date alone at midnight
    const fmt = (twDate) => {
        const d = parseTWDate(twDate);
        if (!d) return twDate;
        const pad  = n => String(n).padStart(2, '0');
        const date = `${pad(d.getDate())}/${pad(d.getMonth()+1)}/${d.getFullYear()}`;
        return isLocalMidnight(d) ? date : `${date} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    };

    const rows = [];
    if (task.status && task.status !== 'pending')
        rows.push(`<tr><th>Status</th><td><em>${escHtml(task.status)}</em></td></tr>`);
    if (task.project)  rows.push(`<tr><th>Project</th><td>${escHtml(task.project)}</td></tr>`);
    if (task.priority) {
        const label = { H: 'High', M: 'Medium', L: 'Low' }[task.priority] || task.priority;
        rows.push(`<tr><th>Priority</th><td>${escHtml(label)}</td></tr>`);
    }
    if (task.due)            rows.push(`<tr><th>Due</th><td>${escHtml(fmt(task.due))}</td></tr>`);
    if (task.scheduled)      rows.push(`<tr><th>Scheduled</th><td>${escHtml(fmt(task.scheduled))}</td></tr>`);
    if (task.wait)           rows.push(`<tr><th>Wait</th><td>${escHtml(fmt(task.wait))}</td></tr>`);
    if (task.until)          rows.push(`<tr><th>Until</th><td>${escHtml(fmt(task.until))}</td></tr>`);
    const durField = EVENT_KINDS[fcEvent.extendedProps?.kind]?.duration;
    if (durField && task[durField])      rows.push(`<tr><th>Duration</th><td>${escHtml(task[durField])}</td></tr>`);
    if (task.tags?.length)
        rows.push(`<tr><th>Tags</th><td>${task.tags.map(t => `<span class="card-tag">${escHtml(t)}</span>`).join(' ')}</td></tr>`);
    if (task.urgency != null)
        rows.push(`<tr><th>Urgency</th><td>${Number(task.urgency).toFixed(1)}</td></tr>`);

    document.getElementById('modal-task-body').innerHTML = rows.length
        ? `<table class="task-detail-table">${rows.join('')}</table>`
        : '<em>No details available.</em>';

    const close = () => { modal.classList.remove('show'); document.activeElement?.blur?.(); };   // the keys are the page's again
    const isActive    = !!task.start;
    const isEditable  = fcEvent.editable !== false;

    // Start / Stop
    const startBtn = document.getElementById('modal-start-btn');
    const stopBtn  = document.getElementById('modal-stop-btn');
    startBtn.style.display = (isActive || !isEditable) ? 'none' : '';
    stopBtn.style.display  = (!isActive || !isEditable) ? 'none' : '';
    startBtn.onclick = async () => {
        await taskCardManager.actionHandler.performTaskAction(task.uuid, 'start');
        close(); loadTasks();
    };
    stopBtn.onclick = async () => {
        await taskCardManager.actionHandler.performTaskAction(task.uuid, 'stop');
        close(); loadTasks();
    };

    // Edit
    document.getElementById('modal-edit-btn').onclick = () => {
        close();
        if (taskEditor) taskEditor.showForTask(task);
    };

    // Unschedule (calendar-specific — hide for non-editable/due events: a due event's task
    // has no scheduled date to clear; bug 10)
    const unschedBtn = document.getElementById('modal-unschedule-btn');
    unschedBtn.style.display = (isEditable && fcEvent.extendedProps?.kind === 'scheduled') ? '' : 'none';
    unschedBtn.onclick = async () => {
        const r = await modifyTaskInBackend(task.uuid, { scheduled: null });
        if (r.success) { close(); loadTasks(); }
    };

    // Done
    document.getElementById('modal-done-btn').onclick = async () => {
        await taskCardManager.actionHandler.performTaskAction(task.uuid, 'done');
        close(); loadTasks();
    };

    // Delete
    document.getElementById('modal-delete-btn').onclick = () => {
        close();
        taskCardManager.actionHandler.confirmDelete(task.uuid);
    };

    document.getElementById('modal-close-btn').onclick = close;
    modal.onclick = (e) => { if (e.target === modal) close(); };
    modal.classList.add('show');
    // The keys are the dialog's: Enter closes it again, S e d x press its buttons
    document.getElementById('modal-close-btn').focus();
    modal.onkeydown = (e) => {
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        if (e.repeat) { if (e.key === 'Enter') e.preventDefault(); return; }
        const names = { S: ['start', 'stop'], e: ['edit'], d: ['done'], x: ['delete'] }[e.key];
        const btn   = names?.map(n => document.getElementById(`modal-${n}-btn`)).find(b => b.style.display !== 'none');
        if (btn) { e.preventDefault(); btn.click(); }
    };
}

// ── Action handler ────────────────────────────────────────────────────────────
class CalendarTaskActionHandler extends TaskActionHandler {
    constructor() {
        super({
            onTaskUpdate: () => loadTasks(),
            onTaskDelete: () => loadTasks(),
            showNotification: (msg, type) =>
                document.dispatchEvent(new CustomEvent('tw-show-notification', { detail: { message: msg, type } }))
        });
    }
}

// ── Sidebar: filter + display ─────────────────────────────────────────────────
function applyFiltersAndDisplay() {
    // Nav counter: dated tasks shown / the status-only total (both status-only)
    const navState      = window.twNav ? window.twNav.getState() : {};
    const calParams     = 'status=' + encodeURIComponent((navState.statuses || ['pending']).join(','));
    const calendarTasks = datedTasks.filter(t => TW.edate(t));
    let gt = window.twNav?.getGrandTotal(calParams) ?? null;
    window.twNav?.setCount(calendarTasks.length, gt ?? calendarTasks.length);
    if (gt === null && window.twNav) {
        fetch('api/tasks?' + calParams).then(r => r.json()).then(data => {
            if (data.success && Array.isArray(data.tasks)) {
                gt = data.tasks.length;
                window.twNav.setGrandTotal(gt, calParams);
                window.twNav.setCount(calendarTasks.length, gt);
            }
        }).catch(() => {});
    }

    // Drag-list: always pending + context + nav filter
    const filtered = TW.filter.navTasks(unplannedTasks);
    const title = document.getElementById('cal-unscheduled-title');
    if (title) title.textContent = `${filtered.length} Unscheduled`;
    displayUnplannedTasks(sortUnplanned(filtered));
}

function displayUnplannedTasks(tasks) {
    const container = document.getElementById('unplanned-tasks');
    if (tasks.length === 0) {
        container.innerHTML = unplannedTasks.length === 0
            ? `<div class="empty-message"><span class="icon">✅</span><p>No tasks to schedule</p></div>`
            : `<div class="empty-message"><p>No tasks match the current filter</p></div>`;
        return;
    }
    container.innerHTML = '';
    const allLookup = new Map((window._twAllTasks || unplannedTasks).map(t => [t.uuid, t]));
    tasks.forEach(task => taskCardManager.appendWithDeps(container, task, allLookup));
}

// ── Sidebar sort ──────────────────────────────────────────────────────────────
const SIDEBAR_SORT_FIELDS = [
    { value: 'urgency',     label: 'Urgency (default)' },
    { value: 'priority',    label: 'Priority' },
    { value: 'due',         label: 'Due date' },
    { value: 'description', label: 'Description' },
    { value: 'project',     label: 'Project' },
    { value: 'entry',       label: 'Created' },
    { value: 'modified',    label: 'Modified' },
    { value: 'start',       label: 'Started' },
    { value: 'scheduled',   label: 'Scheduled' },
    { value: 'wait',        label: 'Wait date' },
    { value: 'id',          label: 'ID' },
    { value: 'tags',        label: 'Tags' },
];

// Same sort (and the same saved choice) as the List
function sortUnplanned(tasks) {
    return TW.sort.tasks(tasks, localStorage.getItem('tw-sort-field') || 'urgency',
                         localStorage.getItem('tw-sort-reverse') === 'true');
}

function initSidebarControls() {
    const cardBtn   = document.getElementById('cal-view-card');
    const listBtn   = document.getElementById('cal-view-list');
    const container = document.getElementById('unplanned-tasks');

    const setView = (mode) => {
        localStorage.setItem('tw-view-mode', mode);
        cardBtn.classList.toggle('active', mode === 'card');
        listBtn.classList.toggle('active', mode === 'list');
        if (container) container.classList.toggle('list-view', mode === 'list');
    };
    setView(localStorage.getItem('tw-view-mode') || 'card');
    cardBtn?.addEventListener('click', () => setView('card'));
    listBtn?.addEventListener('click', () => setView('list'));

    if (container) {
        container.addEventListener('click', (e) => {
            if (e.target.closest('[data-task-action]')) return;
            const card = e.target.closest('.task-card');
            if (!card) return;
            const mode = localStorage.getItem('tw-view-mode') || 'card';
            if (mode === 'list') card.classList.toggle('expanded');
            else card.classList.toggle('collapsed');
        });
    }

    const sortBtn    = document.getElementById('cal-sort-btn');
    const sortPopup  = document.getElementById('cal-sort-popup');
    const sortFields = document.getElementById('cal-sort-fields');
    const revBox     = document.getElementById('cal-sort-reverse');
    if (!sortBtn || !sortPopup || !sortFields || !revBox) return;

    const curField = localStorage.getItem('tw-sort-field') || 'urgency';
    sortFields.innerHTML = SIDEBAR_SORT_FIELDS.map(f =>
        `<label><input type="radio" name="cal-sort" value="${f.value}"${f.value === curField ? ' checked' : ''}> ${f.label}</label>`
    ).join('');
    revBox.checked = localStorage.getItem('tw-sort-reverse') === 'true';

    const updateSortBtn = () => {
        const f   = localStorage.getItem('tw-sort-field') || 'urgency';
        const rev = localStorage.getItem('tw-sort-reverse') === 'true';
        const def = f === 'urgency' && !rev;
        sortBtn.classList.toggle('sort-active', !def);
        sortBtn.title = def ? 'Sort'
            : `Sort: ${SIDEBAR_SORT_FIELDS.find(x => x.value === f)?.label || f}${rev ? ' ↑' : ' ↓'}`;
    };
    updateSortBtn();

    sortBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        sortPopup.style.display = sortPopup.style.display === 'none' ? 'block' : 'none';
    });
    sortFields.addEventListener('change', (e) => {
        if (e.target.name === 'cal-sort') {
            localStorage.setItem('tw-sort-field', e.target.value);
            updateSortBtn();
            applyFiltersAndDisplay();
        }
    });
    revBox.addEventListener('change', () => {
        localStorage.setItem('tw-sort-reverse', revBox.checked);
        updateSortBtn();
        applyFiltersAndDisplay();
    });
    document.addEventListener('click', () => { sortPopup.style.display = 'none'; });
    sortPopup.addEventListener('click', (e) => e.stopPropagation());
}

// ── Off-screen markers ────────────────────────────────────────────────────────
// Week and Day draw 24 hours but open at a zoom step's start hour, so events can be scrolled out of view.
// "↑ N earlier" / "↓ N later" sit at the top and bottom edge of the visible grid; a click scrolls
// to the nearest hidden event. Each marker's tooltip names what it hides (user 2026-11-27). All-day
// events out of sight get a count in their day's header instead (paintAllDayCounts). The grid scrolls inside FullCalendar's scroller, or with the
// page when the height is auto (narrow screens), so the visible band is the scroller cut to the window.
let _markerFrame = 0;

function setupOffscreenMarkers() {
    for (const dir of ['up', 'down']) {
        const btn = document.createElement('button');
        btn.id        = `cal-marker-${dir}`;
        btn.className = `cal-marker cal-marker-${dir}`;
        btn.style.display = 'none';
        btn.addEventListener('click', () => scrollToHidden(dir));
        document.body.appendChild(btn);
    }
    // scroll doesn't bubble: capture it from the scroller inside #calendar, and the page's own
    document.getElementById('calendar').addEventListener('scroll', scheduleMarkers, true);
    window.addEventListener('scroll', scheduleMarkers, { passive: true });
    window.addEventListener('resize', scheduleMarkers);
}

// ── Daylight in the time column ───────────────────────────────────────────────
// A cyan stripe down the left edge of the time column, from sunrise to sunset (TW.sun, for the
// settings' place; default Toronto). Nothing goes behind the hour labels: a tint there made them
// hard to read. The grid always draws all 24 hours, so the stripe is placed by percentage and a
// zoom step, which only changes row heights, can't move it. Day view uses its day; Week the
// middle of the week (sunrise moves 2–3 minutes in a week). Hovering the column gives the times.
// FullCalendar rebuilds the grid on a view change, so paintDaylight finds or makes the stripe.
let _daylightFrame = 0;
function scheduleDaylight() {
    cancelAnimationFrame(_daylightFrame);
    _daylightFrame = requestAnimationFrame(paintDaylight);
}
function paintDaylight() {
    const slots = document.querySelector('#calendar .fc-timegrid-slots');
    const axis  = document.querySelector('#calendar .fc-timegrid-cols td.fc-timegrid-axis');
    let stripe  = slots?.querySelector(':scope > .tw-daylight');
    const v     = calendar.view;
    const day   = v.type === 'timeGridWeek' ? new Date(v.currentStart.getTime() + 3 * 864e5) : v.currentStart;
    const sun   = slots && _calSettings.cal_daylight !== false
        ? TW.sun.times(day, _calSettings.cal_latitude ?? 43.65, _calSettings.cal_longitude ?? -79.38) : null;
    if (!sun || sun.sunrise >= sun.sunset) {   // off, or polar night
        stripe?.remove();
        if (axis) axis.title = '';
        return;
    }
    if (!stripe) {
        stripe = document.createElement('div');
        stripe.className = 'tw-daylight';
        slots.prepend(stripe);
    }
    stripe.style.top    = `${(sun.sunrise / 14.4).toFixed(3)}%`;
    stripe.style.height = `${((sun.sunset - sun.sunrise) / 14.4).toFixed(3)}%`;

    const clock = m => { m = Math.round(m); const h = Math.floor(m / 60) % 12 || 12;
                         return `${h}:${String(m % 60).padStart(2, '0')}`; };
    if (axis) axis.title = `Sunrise ${clock(sun.sunrise)} · Sunset ${clock(sun.sunset)}` +
                           (v.type === 'timeGridWeek' ? ' (mid-week)' : '');
}

function scheduleMarkers() {
    cancelAnimationFrame(_markerFrame);
    _markerFrame = requestAnimationFrame(updateOffscreenMarkers);
}

// An event element's description (renderEventContent's data-desc), for a marker's tooltip
function _evDesc(el) {
    return el.querySelector('[data-desc]')?.dataset.desc || el.textContent.trim();
}

// A tooltip naming hidden events: one per line, at most 12
function _hiddenTitle(descs) {
    const list = [...new Set(descs.filter(Boolean))];
    const more = list.length > 12 ? [`… and ${list.length - 12} more`] : [];
    return list.slice(0, 12).map(d => `• ${d}`).concat(more).join('\n');
}

// The visible band of the time grid, and the timed events above and below it ({r: rect, desc})
function _offscreenEvents() {
    const body = document.querySelector('#calendar .fc-timegrid-body');
    if (!body || !calendar?.view.type.startsWith('timeGrid')) return null;
    const scroller = body.closest('.fc-scroller');
    const sr       = scroller.getBoundingClientRect();
    // below the day headers and the nav bar, both sticky when the page scrolls
    const edges    = ['#calendar .fc-col-header', '#tw-nav-bar']
        .map(sel => document.querySelector(sel)?.getBoundingClientRect().bottom || 0);
    const top      = Math.max(sr.top, 0, ...edges);
    const bottom   = Math.min(sr.bottom, window.innerHeight);
    const above = [], below = [];
    body.querySelectorAll('.fc-timegrid-event').forEach(el => {
        const r = el.getBoundingClientRect();
        if (r.height === 0) return;
        if (r.bottom <= top) above.push({ r, desc: _evDesc(el) });
        else if (r.top >= bottom) below.push({ r, desc: _evDesc(el) });
    });
    return { scroller, sr, top, bottom, above, below, headTop: Math.max(0, ...edges) };
}

function updateOffscreenMarkers() {
    const up   = document.getElementById('cal-marker-up');
    const down = document.getElementById('cal-marker-down');
    if (!up || !down) return;
    const o = _offscreenEvents();
    const place = (btn, list, text, y) => {
        if (!o || list.length === 0) { btn.style.display = 'none'; return; }
        btn.textContent   = text(list.length);
        btn.title         = _hiddenTitle(list.map(e => e.desc));
        btn.style.display = '';
        btn.style.left    = `${o.sr.left + o.sr.width / 2}px`;
        btn.style.top     = `${y}px`;
    };
    place(up,   o?.above || [], n => `↑ ${n} earlier`, o ? o.top + 6 : 0);
    place(down, o?.below || [], n => `↓ ${n} later`,   o ? o.bottom - 6 - (down.offsetHeight || 24) : 0);
    paintAllDayCounts(o);
}

// Bring the nearest hidden event above (or below) to the top of the visible band
function scrollToHidden(dir) {
    const o = _offscreenEvents();
    if (!o) return;
    const list = (dir === 'up' ? o.above : o.below).map(e => e.r);
    if (!list.length) return;
    const target = dir === 'up'
        ? list.reduce((a, b) => (b.bottom > a.bottom ? b : a))
        : list.reduce((a, b) => (b.top < a.top ? b : a));
    const delta = target.top - (o.top + 8);
    if (o.scroller.scrollHeight > o.scroller.clientHeight) o.scroller.scrollTop += delta;
    else window.scrollBy(0, delta);
    scheduleMarkers();
}

// ── All-day row: folded, and counts in the day headers ─────────────────────────
// Week and Day keep all-day events in a row above the hours. Tapping its "all-day" label folds it
// away (remembered on this device) to give the hours the room. A day whose all-day events are out of
// sight, folded or scrolled away under the sticky day names (phone), says "N all-day" in its header:
// the tooltip names them, a click unfolds the row and brings it into view (user 2026-11-27).
const ALLDAY_KEY = 'tw-cal-allday-folded';
function _allDayFolded() {
    try { return localStorage.getItem(ALLDAY_KEY) === '1'; } catch { return false; }
}
function setAllDayFolded(folded) {
    try { localStorage.setItem(ALLDAY_KEY, folded ? '1' : '0'); } catch { /* this visit only */ }
    document.getElementById('calendar').classList.toggle('cal-allday-folded', folded);
    calendar.updateSize();
    scheduleMarkers();
}

// The all-day events (tasks and layers, not background marks) on a local day "YYYY-MM-DD"
function _allDayOn(dateStr) {
    const [y, m, d] = dateStr.split('-').map(Number);
    const day0 = new Date(y, m - 1, d), day1 = new Date(y, m - 1, d + 1);
    return calendar.getEvents().filter(e => e.allDay && e.display !== 'background' && e.display !== 'none'
        && e.start < day1 && (e.end || new Date(e.start.getTime() + 864e5)) > day0);
}

function paintAllDayCounts(o) {
    const heads = document.querySelectorAll('#calendar .fc-timegrid .fc-col-header-cell[data-date]');
    const row   = document.querySelector('#calendar .fc-timegrid .fc-daygrid-body');
    const out   = _allDayFolded() || (o && row && row.getBoundingClientRect().bottom <= o.headTop + 2);
    heads.forEach(th => {
        const inner = th.querySelector('.fc-scrollgrid-sync-inner');
        if (!inner) return;
        let badge = inner.querySelector(':scope > .cal-allday-count');
        const evs = out ? _allDayOn(th.dataset.date) : [];
        if (!evs.length) { badge?.remove(); return; }
        if (!badge) {
            badge = document.createElement('button');
            badge.type = 'button';
            badge.className = 'cal-allday-count';
            badge.addEventListener('click', e => { e.stopPropagation(); showAllDay(); });
            inner.prepend(badge);
        }
        badge.textContent = `${evs.length} all-day`;
        badge.title = _hiddenTitle(evs.map(e => e.title));
    });
}

// Unfold the all-day row and bring it into view under the sticky headers
function showAllDay() {
    if (_allDayFolded()) setAllDayFolded(false);
    requestAnimationFrame(() => {
        const row = document.querySelector('#calendar .fc-timegrid .fc-daygrid-body');
        const o   = _offscreenEvents();
        if (!row || !o) return;
        const delta = row.getBoundingClientRect().top - (o.headTop + 2);
        if (delta < 0) window.scrollBy(0, delta);
        scheduleMarkers();
    });
}

function setupAllDayFold() {
    const cal = document.getElementById('calendar');
    cal.classList.toggle('cal-allday-folded', _allDayFolded());
    cal.addEventListener('click', e => {
        const axis = e.target.closest('.fc-timegrid .fc-daygrid-body .fc-timegrid-axis');
        if (!axis) return;
        e.stopPropagation();
        setAllDayFolded(!_allDayFolded());
    });
}

// Month's "+N more" (and the all-day row's): its tooltip names the events it hides, which are the
// day cell's hidden harnesses (FullCalendar 5 keeps them, visibility hidden). FullCalendar's own
// "Show N more events" is replaced as the pointer arrives, so a re-render can't put it back first.
function setupMoreLinkTitles() {
    document.getElementById('calendar').addEventListener('mouseover', e => {
        const link = e.target.closest('.fc-daygrid-more-link');
        const cell = link?.closest('.fc-daygrid-day');
        if (!cell) return;
        const descs = [...cell.querySelectorAll('.fc-daygrid-event-harness')]
            .filter(h => h.style.visibility === 'hidden')
            .map(h => _evDesc(h));
        if (descs.length) link.title = _hiddenTitle(descs);
    });
}

// ── Hover tooltip (shows full description when event block is small) ───────────
function setupCalTooltip() {
    const tip = document.createElement('div');
    tip.id = 'cal-tooltip';
    tip.className = 'cal-tooltip';
    tip.style.display = 'none';
    document.body.appendChild(tip);

    const calEl = document.getElementById('calendar');
    calEl.addEventListener('mouseover', e => {
        const evBlock = e.target.closest('.fc-timegrid-event, .fc-daygrid-event');
        if (!evBlock) { tip.style.display = 'none'; return; }
        const descEl = evBlock.querySelector('[data-desc]');
        if (!descEl)  { tip.style.display = 'none'; return; }
        tip.textContent = descEl.dataset.desc;
        tip.style.display = 'block';
        tip.style.left = (e.clientX + 14) + 'px';
        tip.style.top  = (e.clientY + 14) + 'px';
    });
    calEl.addEventListener('mousemove', e => {
        if (tip.style.display !== 'none') {
            tip.style.left = (e.clientX + 14) + 'px';
            tip.style.top  = (e.clientY + 14) + 'px';
        }
    });
    calEl.addEventListener('mouseleave', () => { tip.style.display = 'none'; });
}

// ── Notifications ─────────────────────────────────────────────────────────────
function showCalNotification(message, type = 'info') {
    document.dispatchEvent(new CustomEvent('tw-show-notification',
        { detail: { message, type } }));
}

// ── Backend API ───────────────────────────────────────────────────────────────
async function modifyTaskInBackend(taskId, taskData) {
    const d = await TW.api.write('PUT', `api/task/${taskId}/modify`, taskData);
    return { success: d.success, error: d.error || 'Unknown error' };
}

// ── Utilities ─────────────────────────────────────────────────────────────────

// Format a JS Date as local YYYY-MM-DDTHH:MM:SS for Taskwarrior (no Z, no UTC shift)
function toLocalISOString(date) {
    if (!date) return null;
    const pad = n => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth()+1)}-${pad(date.getDate())}` +
           `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

// Task text is user data (and can come from hooks, bookmarks, sync):
// escape it before it reaches innerHTML (security review S6).
function escHtml(s) {
    return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
        .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}


// TW exports dates as compact UTC ('20260418T140000Z'); null for anything else.
// A Date shows in local time, so a date-only task (local midnight) reads back as 00:00.
function parseTWDate(s) {
    const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(s || '');
    if (!m) return null;
    const d = new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z`);
    return isNaN(d) ? null : d;
}

// A Date as TW's compact UTC form, as export gives it
function toTWDate(date) {
    return date.toISOString().replace(/[-:]|\.\d{3}/g, '');
}

function isLocalMidnight(d) {
    return d.getHours() === 0 && d.getMinutes() === 0 && d.getSeconds() === 0;
}

// An ISO 8601 duration as TW exports a duration UDA (PT1H30M, P2D, P1DT2H) → minutes; null if not one
function parseDuration(s) {
    const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(s || '');
    if (!m) return null;
    const [, d, h, mi, sec] = m.map(x => parseInt(x || 0));
    return d * 1440 + h * 60 + mi + Math.round(sec / 60) || null;
}
