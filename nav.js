/**
 * tw-web shared chrome — two-bar responsive layout.
 * Inject with: <script src="/nav.js"></script> in <head> (synchronous).
 *
 * Bar 1 (nav-bar): [logo→menu] [Task(warrior)→Dashboard] List Kanban Agenda Calendar
 *                  | [filter..][×] [pri..][×] [project..][×] [tags..][×] [count/total][+]
 * Bar 2 (btn-bar): [ctx buttons]  |  [Pending] [Recurring] [Waiting] [Completed] [Deleted]
 * Bar 3 (filter-bar): active filter summary — hidden when nothing active
 *
 * Side menu (logo click): About · Projects · Tags · Stats · History · Apps · Settings · Sync
 *
 * Public API:  window.twNav.getState()
 *              window.twNav.setState(patch, {clientOnly})
 *              window.twNav.stateToParams(state?)
 *              window.twNav.setCount(filtered, total)
 */
(function () {
    'use strict';

    // ── Config ────────────────────────────────────────────────────────────────
    // Layout breakpoints (max-width, CSS px): the one table (tw:docs/tw-web-layout-plan.md). @media can't read a
    // variable, so the stylesheets repeat the numbers, each query tagged /* bp: <name> */, and
    // .tools/check-breakpoints.py holds every width to this table. JS tests twNav.narrow / twNav.phone.
    // The phone layout is width alone, never pointer type (b088013); 358 CSS px is the working minimum.
    const BP = {
        calTasks: 1024,   // Calendar: the Unscheduled column hides
        bars:      860,   // nav and button bars wrap, the brand reads "Task", short month names (twNav.narrow); List/Agenda tags sidebar hides
        projects:  800,   // List/Agenda projects sidebar hides
        phone:     768,   // the phone layout: the Calendar's page scroll and sticky rows (twNav.phone); smaller fonts, stacked forms
        compact:   600,   // Calendar card chrome flattened, day icons shrink
        tiny:      480,   // smallest event font, full-width buttons
    };
    const DEBOUNCE = 400;            // ms — filter input debounce

    const STATE_KEY    = 'tw-nav-state';
    const RAW_FILTER_KEY = 'tw-raw-filter';
    const RAW_STATUS_KEY = 'tw-raw-filter-status';
    const CTX_KEY      = 'tw-contexts';
    const CTX_FILT_KEY = 'tw-ctx-filters';
    const COUNT_KEY    = 'tw-count-text';

    // ── Back where you were (djp 2026-11-05) ──────────────────────────────────
    // Opened at the bare address from outside (a launcher, nb-web's W key, any referrer that
    // isn't tw-web itself), the List goes on to the page open last time. tw-web's own List link
    // still lands on the List, and an address with a query or hash (?rawfilter=…) is left alone.
    // Settings → Appearance → Start page names one view to open instead; each browser has its own.
    const LAST_PAGE_KEY = 'tw-last-page';
    const START_PAGE_KEY = 'tw-start-page';     // '' (where you were) or one of START_PAGES
    const START_PAGES = [['', 'Where you left off'], ['index.html', 'List'], ['kanban.html', 'Kanban'], ['agenda.html', 'Agenda'],
                         ['calendar-planner.html', 'Calendar'], ['dashboard.html', 'Dashboard']];
    const RESUMABLE = ['', 'index.html', 'kanban.html', 'agenda.html', 'calendar-planner.html', 'dashboard.html'];
    {
        const cut = location.pathname.lastIndexOf('/');
        const base = location.origin + location.pathname.slice(0, cut + 1);
        const page = location.pathname.slice(cut + 1);
        if (RESUMABLE.includes(page)) {
            let last = '';
            try {
                last = localStorage.getItem(LAST_PAGE_KEY) || '';
                // a reload stays on the page it reloads
                if (performance.getEntriesByType('navigation')[0]?.type !== 'reload') last = localStorage.getItem(START_PAGE_KEY) || last;
            } catch {}
            const list = page === '' || page === 'index.html';
            const fromHere = document.referrer.startsWith(base);
            if (list && !location.search && !location.hash && !fromHere
                    && RESUMABLE.includes(last) && last !== '' && last !== 'index.html') {
                location.replace(last);
                return;     // this page is going; nothing else of it should run
            }
            try { localStorage.setItem(LAST_PAGE_KEY, page); } catch {}
        }
    }

    // ── Help is a layer over the view you came from (djp 2026-11-23) ──────────
    // Help never becomes the last page. Escape or ? goes back to that view, and anything done in
    // the nav bar (a view link, a filter, context, status, the add button) goes there and does it.
    // History (Menu → History) is the same kind of layer.
    const ON_HELP = /\/help\.html$/.test(location.pathname);
    const ON_LAYER = ON_HELP || /\/history\.html$/.test(location.pathname);
    function _helpReturn() {
        let last = '';
        try { last = localStorage.getItem(LAST_PAGE_KEY) || ''; } catch {}
        return RESUMABLE.includes(last) && last !== '' && last !== 'index.html' ? last : './';
    }
    function leaveHelp(query = '') { location.href = _helpReturn() + query; }
    function openHelp() { if (ON_HELP) return; location.href = 'help.html'; }
    function openHistory() { location.href = 'history.html'; }
    function openDashboard() { location.href = 'dashboard.html'; }
    // A nav-bar text input with the focus: typing there doesn't leave Help until Enter or blur
    const _typingInNav = () => !!document.activeElement?.closest?.('#tw-nav-bar input, #tw-btn-bar input');

    const PAGES = [
        { id: 'tasks',    href: './',                     label: 'List'       },
        { id: 'kanban',   href: 'kanban.html',           label: 'Kanban'     },
        { id: 'agenda',   href: 'agenda.html',            label: 'Agenda'     },
        { id: 'calendar', href: 'calendar-planner.html', label: 'Calendar'   },
    ];

    const STATUS_BTNS = [
        { id: 'pending',   label: 'Pending'   },
        { id: 'recurring', label: 'Recur' },
        { id: 'waiting',   label: 'Wait'  },
        { id: 'completed', label: 'Completed' },
        { id: 'deleted',   label: 'Deleted'   },
    ];

    const MENU_ITEMS = ['About', 'Apps', 'Help', 'History', 'Projects', 'Settings', 'Stats', 'Sync', 'Tags', 'Terminal'];   // alphabetical

    // ── State ─────────────────────────────────────────────────────────────────
    function defaultState() {
        return { statuses: ['pending'], filter: '', context: '', priority: '', project: '', tags: '' };
    }
    function getState() {
        try { return Object.assign(defaultState(), JSON.parse(localStorage.getItem(STATE_KEY))); }
        catch { return defaultState(); }
    }
    function setState(patch, { clientOnly = false } = {}) {
        const next = Object.assign({}, getState(), patch);
        localStorage.setItem(STATE_KEY, JSON.stringify(next));
        _applyState(next);
        _updateFilterBar(next);
        document.dispatchEvent(new CustomEvent('tw-filter-change', { detail: { ...next, clientOnly } }));
        if (ON_LAYER && !_typingInNav()) leaveHelp();
    }
    // Raw filter: complete TW expression override — survives page navigation via sessionStorage.
    // It takes the statuses active when it ran, unless it names one itself (the server's _names_status);
    // status buttons pressed later don't change it (dev task 145, djp 2026-12-20).
    let _rawFilter = '', _rawStatuses = null;
    try {
        _rawFilter = sessionStorage.getItem(RAW_FILTER_KEY) || '';
        _rawStatuses = JSON.parse(sessionStorage.getItem(RAW_STATUS_KEY) || 'null');
    } catch {}
    const _RAW_NAMES_STATUS = /(^|[\s(])(status[.:]|uuid[.:]|[+-](PENDING|COMPLETED|DELETED|WAITING)\b)/;
    const _rawOwnStatus = () => _RAW_NAMES_STATUS.test(_rawFilter);
    function _keepRawStatuses() {
        _rawStatuses = getState().statuses;
        try { sessionStorage.setItem(RAW_STATUS_KEY, JSON.stringify(_rawStatuses)); } catch {}
    }
    // A link can open on given tasks (djp 2026-11-04: nb-web's task header, ?rawfilter=uuid:…):
    // as if typed in the raw filter; the session keeps it, the address bar drops it.
    try {
        const params = new URLSearchParams(location.search);
        const fromUrl = (params.get('rawfilter') || '').trim();
        if (fromUrl) {
            _rawFilter = fromUrl;
            try { sessionStorage.setItem(RAW_FILTER_KEY, _rawFilter); } catch {}
            _keepRawStatuses();
            params.delete('rawfilter');
            history.replaceState(null, '', location.pathname + (params.toString() ? '?' + params : '') + location.hash);
        }
    } catch {}

    function setRawFilter(expr) {
        _rawFilter = expr.trim();
        try { sessionStorage.setItem(RAW_FILTER_KEY, _rawFilter); } catch {}
        _keepRawStatuses();
        _updateFilterBar(getState());
        document.dispatchEvent(new CustomEvent('tw-filter-change', { detail: getState() }));
        if (ON_LAYER) leaveHelp();
    }
    function clearRawFilter() {
        if (!_rawFilter) return;
        _rawFilter = '';
        try { sessionStorage.removeItem(RAW_FILTER_KEY); sessionStorage.removeItem(RAW_STATUS_KEY); } catch {}
        _updateFilterBar(getState());
        document.dispatchEvent(new CustomEvent('tw-filter-change', { detail: getState() }));
    }

    // The command bar's filter goes with the status buttons: the server leaves them out when it names a status
    function stateToParams(state) {
        state = state || getState();
        const p = new URLSearchParams();
        const statuses = _rawFilter ? (_rawStatuses || state.statuses) : state.statuses;
        if (statuses && statuses.length) p.set('status', statuses.join(','));
        if (_rawFilter) { p.set('rawfilter', _rawFilter); return p.toString(); }
        if (state.context) p.set('context', state.context);
        // filter / priority / project / tags — applied client-side, not sent to server
        return p.toString();
    }
    function setCount(filtered, total) {
        const text = filtered === total ? String(total) : `${filtered}/${total}`;
        const el = document.getElementById('tw-count');
        if (el) el.textContent = text;
        try { sessionStorage.setItem(COUNT_KEY, text); } catch {}
    }
    function setGrandTotal(n, params) {
        TW.store.save('total', { n, params });
    }
    // Returns the unfiltered total for the given params (status+context), or null if not cached.
    function getGrandTotal(params) {
        const x = TW.store.read('total', x => x.params === params, 60_000);
        if (x) return x.n;
        // Fall back to shared task cache (written by main.js with serverTotal, or calendar with tasks array)
        const s = TW.store.read('tasks', s => s.params === params, Infinity);
        return s ? (s.serverTotal ?? s.tasks?.length ?? null) : null;
    }

    function showOutput(text) {
        const out = document.getElementById('tw-cmd-output');
        if (!out) return;
        out.innerHTML = `<button id="tw-cmd-output-close" title="Close">×</button><span>${esc(String(text))}</span>`;
        out.classList.add('active');
        document.getElementById('tw-cmd-output-close')?.addEventListener('click', _hideCmdOutput);
    }

    let _ptyTerm = null;

    // kind 'task' runs `task <cmd>`, 'shell' runs a shell command line; an empty cmd opens a shell;
    // 'tw' runs `tw <cmd>`, only -I, -u or -r APP (Menu → Apps)
    // 'fzf' runs the picker (tw-fzf) in `context`; it fills the terminal, so it gets a taller one and its size
    // reason: a hook's reason for the terminal (tw_needs_pty), shown before the command
    async function openPty(cmd, { autoClose = true, kind = 'task', reason = '', context = '' } = {}) {
        const picker = kind === 'fzf';
        const wide   = picker || !cmd;      // the picker and a terminal have the page's width, a command 80 columns
        const out = document.getElementById('tw-cmd-output');
        if (!out) return;

        // Lazy-load xterm if not already loaded
        if (!window.Terminal) {
            await Promise.all([
                new Promise(r => { const s = document.createElement('script'); s.src = 'xterm.js'; s.onload = r; document.head.appendChild(s); }),
                new Promise(r => { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'xterm.css'; l.onload = r; document.head.appendChild(l); }),
            ]);
        }

        // Build output bar container
        const _ptyLabel = cmd || picker ? (kind === 'shell' ? cmd : (kind + ' ' + cmd).trim()) : 'terminal';
        out.innerHTML = `<div id="tw-pty-titlebar"><span>${esc(reason ? reason + ' · ' + _ptyLabel : _ptyLabel)}</span><button id="tw-cmd-output-close" title="Close">×</button></div><div id="tw-pty-container"></div><div id="tw-pty-resize-handle"></div>`;
        out.classList.add('active', 'pty-mode');
        out.querySelector('#tw-cmd-output-close')?.addEventListener('click', () => {
            out.classList.remove('pty-mode');
            _hideCmdOutput();
            if (picker) ws?.close();
            // A command goes on, but nobody is left to press q in a pager
            else if (ws?.readyState === WebSocket.OPEN) ws.send(new TextEncoder().encode('{"left": true}'));
            if (_ptyTerm) { _ptyTerm.dispose(); _ptyTerm = null; }
        });

        let ws = null;
        // Load terminal settings (height default, cwd, init script)
        let _ptyCfg = {};
        try { const r = await fetch('api/config'); _ptyCfg = await r.json(); } catch {}
        const _cfgHeight = Math.max(60, parseInt(_ptyCfg.pty_height || 240));

        const term = new window.Terminal({ rows: 10, cols: 80, fontSize: 12, fontFamily: 'monospace', theme: { background: '#0a0a0a', foreground: '#d4d4d8' }, convertEol: true, scrollback: 200 });
        _ptyTerm = term;
        const container = document.getElementById('tw-pty-container');
        term.open(container);
        term.focus();

        // Apply height: saved drag height takes priority, then settings default
        const _PTY_H_KEY = 'tw-pty-height';
        const savedH = parseInt(localStorage.getItem(_PTY_H_KEY) || '0');
        const initH = Math.max(savedH >= 60 ? savedH : _cfgHeight, picker ? Math.round(window.innerHeight * 0.6) : 0);
        container.style.height = initH + 'px';
        const fit = h => {
            const cell = term._core?._renderService?.dimensions?.css?.cell;
            const cols = wide && cell?.width ? Math.max(20, Math.min(picker ? 160 : 500, Math.floor((container.clientWidth - 28) / cell.width))) : 80;
            term.resize(cols, Math.max(3, Math.floor((h - (picker ? 8 : 0)) / (cell?.height || 17))));
        };
        // Defer resize so xterm has a rendered DOM to measure cell dimensions from
        const fitted = new Promise(r => setTimeout(() => { if (_ptyTerm === term) fit(initH); r(); }, 50));

        // A terminal follows the window's width
        if (!cmd && !picker) fitted.then(() => {
            let was = container.clientWidth;
            new ResizeObserver(() => {
                if (_ptyTerm !== term || !container.clientWidth || container.clientWidth === was) return;
                was = container.clientWidth;
                fit(container.offsetHeight);
            }).observe(container);
        });

        // Mouse-wheel: scroll xterm, don't propagate to page
        container.addEventListener('wheel', e => { e.preventDefault(); }, { passive: false });

        // A finger's drag, up or down, scrolls the terminal (its touch-action keeps the page still). In a program
        // that fills the screen (less, vit) xterm has kept nothing to scroll, so there each row dragged is a wheel
        // step, which xterm sends as an arrow key, or as the mouse's if the program asked for that.
        // Listened to on the touched element itself: xterm replaces its rows as it draws, and the moves
        // of a finger go on arriving at the row it first touched, in the page or not
        container.addEventListener('touchstart', e => {
            if (e.touches.length !== 1) return;
            const el = e.target;
            let at = e.touches[0].clientY;
            const move = ev => {
                if (_ptyTerm !== term) return;
                ev.stopPropagation();       // xterm's own scrolling stops when its row goes
                const t = ev.touches[0];
                const row = term._core?._renderService?.dimensions?.css?.cell?.height || 17;
                const rows = Math.trunc((at - t.clientY) / row);
                if (!rows) return;
                at -= rows * row;
                if (term.buffer.active.type !== 'alternate' && term.modes.mouseTrackingMode === 'none') { term.scrollLines(rows); return; }
                for (let i = Math.abs(rows); i > 0; i--) {
                    container.querySelector('.xterm-screen')?.dispatchEvent(new WheelEvent('wheel', {
                        deltaY: Math.sign(rows), deltaMode: WheelEvent.DOM_DELTA_LINE,
                        clientX: t.clientX, clientY: t.clientY, bubbles: true, cancelable: true }));
                }
            };
            const end = () => {
                el.removeEventListener('touchmove', move);
                for (const type of ['touchend', 'touchcancel']) el.removeEventListener(type, end);
            };
            el.addEventListener('touchmove', move, { passive: true });
            for (const type of ['touchend', 'touchcancel']) el.addEventListener(type, end);
        }, { capture: true, passive: true });

        // Drag-to-resize handle
        const handle = document.getElementById('tw-pty-resize-handle');
        handle?.addEventListener('mousedown', e => {
            e.preventDefault();
            const startY = e.clientY;
            const startH = container.offsetHeight;
            handle.classList.add('dragging');
            const onMove = ev => {
                const newH = Math.max(60, startH + (ev.clientY - startY));
                container.style.height = newH + 'px';
                fit(newH);
            };
            const onUp = () => {
                handle.classList.remove('dragging');
                localStorage.setItem(_PTY_H_KEY, container.offsetHeight);
                document.removeEventListener('mousemove', onMove);
                document.removeEventListener('mouseup', onUp);
            };
            document.addEventListener('mousemove', onMove);
            document.addEventListener('mouseup', onUp);
        });

        const proto = location.protocol === 'https:' ? 'wss' : 'ws';
        ws = new WebSocket(`${proto}://${location.host}${location.pathname.replace(/[^/]*$/, '')}ws/pty`);

        const _isBlank = t => {
            const b = t.buffer.active;
            for (let i = 0; i < b.length; i++) if (b.getLine(i)?.translateToString(true).trim()) return false;
            return true;
        };
        let _sessionEnded = false;
        function _closePty() {
            if (_ptyTerm !== term) return;      // closed already, and perhaps the next command's by now
            out.classList.remove('pty-mode');
            _hideCmdOutput();
            term.dispose(); _ptyTerm = null;
        }

        ws.onopen = async () => {
            await fitted;
            ws.send(JSON.stringify({
                kind,
                cmd,
                cwd:  _ptyCfg.pty_cwd  || '',
                init: _ptyCfg.pty_init || '',
                rows: term.rows, cols: term.cols,
                ...(picker ? { context } : {}),
            }));
            // A binary frame is the new size; what's typed goes as text
            term.onResize(({ rows, cols }) => {
                if (ws.readyState === WebSocket.OPEN) ws.send(new TextEncoder().encode(JSON.stringify({ rows, cols })));
            });
        };
        ws.onmessage = e => {
            // [read]: shown in a pager, and left with q, so there's nothing to wait for
            if (e.data === '\r\n[read]\r\n') { autoClose = true; return; }
            if (e.data === '\r\n[done]\r\n') {
                term.write('', () => {                      // once the output before it is drawn
                    // The picker left with Esc ran nothing, so there's nothing to read: close at once
                    if (picker && _isBlank(term)) autoClose = true;
                    else term.writeln('\r\n\x1b[32m[done]\x1b[0m');
                });
                TW.store.invalidate();   // the command may have changed any task
                document.dispatchEvent(new CustomEvent('tw-filter-change', { detail: window.twNav.getState() }));
                if (autoClose) {
                    setTimeout(_closePty, 1200);
                }
                return;
            }
            term.write(e.data);
        };
        ws.onclose = async () => {
            TW.store.invalidate();
            document.dispatchEvent(new CustomEvent('tw-filter-change', { detail: window.twNav.getState() }));
            if (_ptyTerm !== term) return;                      // closed with ×
            await new Promise(r => term.write('', r));          // [done] is drawn, or autoClose set
            if (autoClose) {
                _closePty();
            } else {
                _sessionEnded = true;
                term.writeln('\x1b[2m[any key to close]\x1b[0m');
            }
        };
        ws.onerror = () => {};

        term.onData(data => {
            if (_sessionEnded) { _closePty(); return; }
            if (ws.readyState === WebSocket.OPEN) ws.send(data);
        });
    }

    // ── Spinner: the helmet, for a wait on the server ─────────────────────────
    // Drawn inline in the text colour, so it shows on light pages, dark ones and the dark menus
    // (an <img> can't take currentColor: the old one was white on the light theme's white page).
    // It fades in after a moment (styles.css), so an answer that comes quickly never flashes one.
    // A static placeholder gets one with data-tw-spinner="<label>" (filled by init).
    const _HELMET = 'M21.75,27.1V43.5c-3.37-.87-8.12-4.58-11-7.63,1.91-4.75,2.72-8.76,1.83-15.54-5.79-21.11,' +
                    '28.77-21.11,23,0-.88,6.77-.08,10.79,1.77,15.54-2.86,3.05-7.64,6.76-11,7.63l0-16.4,6.82-5,' +
                    '.18-2.74L24,21.13l-9.18-1.79L15,22.08Z';
    function spinnerHTML(label = 'Loading', { small = false } = {}) {
        return `<span class="tw-spinner${small ? ' tw-spinner-sm' : ''}" role="status" aria-label="${esc(label).replace(/"/g, '&quot;')}">` +
               `<svg viewBox="0 0 48 48" aria-hidden="true"><path d="${_HELMET}"/></svg></span>`;
    }
    function spinner(label, opts) {
        const t = document.createElement('template');
        t.innerHTML = spinnerHTML(label, opts);
        return t.content.firstChild;
    }

    window.twNav = { getState, setState, stateToParams, setCount, setGrandTotal, getGrandTotal,
                     openSyncDialog, initProjectsSidebar, initTagsSidebar, showNotification, showOutput,
                     spinner, spinnerHTML, keysTaken,
                     setRawFilter, clearRawFilter, openPty, leaveHelp, nbWebHere, goNbWeb, nbWebCandidates,
                     // BP.bars, where the bars stack and the brand reads "Task"; BP.phone, the phone layout
                     narrow: window.matchMedia(`(max-width: ${BP.bars}px)`),
                     phone:  window.matchMedia(`(max-width: ${BP.phone}px)`), bp: BP };

    // ── Helpers ───────────────────────────────────────────────────────────────
    function activePage() {
        const p = ON_LAYER ? _helpReturn() : window.location.pathname;
        if (p.endsWith('kanban.html'))           return 'kanban';
        if (p.endsWith('agenda.html'))           return 'agenda';
        if (p.endsWith('calendar-planner.html')) return 'calendar';
        if (p.endsWith('dashboard.html'))        return 'dashboard';   // its link is the name beside the logo (#tw-brand)
        return 'tasks';
    }
    // The List is the folder's index: / alone, /tw/ behind a proxy, or …/index.html
    function onList() { return /\/(index\.html)?$/.test(window.location.pathname); }
    function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
    function esc(s) {
        return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
    }
    function ss(key, val) {
        try {
            if (val !== undefined) sessionStorage.setItem(key, JSON.stringify(val));
            else return JSON.parse(sessionStorage.getItem(key));
        } catch { return null; }
    }

    // ── CSS ───────────────────────────────────────────────────────────────────
    const CSS = `
#tw-nav-bar {
    display: flex; justify-content: space-between; align-items: center;
    height: 50px; padding: 0 14px 0 0; background: #1a1a1a;
    position: sticky; top: 0; z-index: 9999;
    will-change: transform;   /* its own layer: WebKitGTK (Epiphany) flickered the sticky bar on scroll */
    box-shadow: 0 2px 6px rgba(0,0,0,0.4); gap: 8px; box-sizing: border-box;
}
#tw-btn-bar {
    display: flex; justify-content: space-between; align-items: center;
    height: 50px; padding: 0 14px; background: #2c3e50;
    gap: 12px; box-sizing: border-box;
}
.tw-bar-left  { display: flex; align-items: center; gap: 4px; flex: 1; min-width: 0; }
.tw-bar-right { display: flex; align-items: center; gap: 4px; flex-shrink: 1; }

/* logo button → opens side menu */
.tw-logo-btn {
    background: none; border: none; cursor: pointer; padding: 0;
    flex-shrink: 0; display: flex; align-items: center;
}
.tw-logo-btn:hover { opacity: 0.8; }
.tw-logo-btn:focus-visible { opacity: 0.8; outline: 2px solid #3498db; outline-offset: 3px; border-radius: 4px; }
.tw-logo { height: 40px; width: 40px; display: block; }
.tw-logo.sync-pending { filter: sepia(1) saturate(6) hue-rotate(5deg) brightness(1.15); }
.tw-menu-item.sync-pending { color: #f0b429 !important; }

/* brand name button → Dashboard; there, refresh */
#tw-brand {
    background: none; border: none; color: #fff; font-weight: 600; font-size: 18px;
    white-space: nowrap; opacity: 0.9; flex-shrink: 0; margin-right: 4px; cursor: pointer; padding: 0;
}
#tw-brand:hover { opacity: 1; }
@keyframes tw-blink { 0%,100%{opacity:1} 35%{opacity:0.1} 65%{opacity:0.1} }
#tw-brand.blinking { animation: tw-blink 0.45s ease; }
.tw-name-short { display: none; }

/* nav links */
.tw-nav-link {
    padding: 3px 8px; border-radius: 4px; text-decoration: none;
    color: rgba(255,255,255,0.75); font-size: 14px; white-space: nowrap;
}
.tw-nav-link:hover  { background: rgba(255,255,255,0.12); color: #fff; }
.tw-nav-link.active { background: #3498db; color: #fff; }

/* filter inputs */
.tw-filter-wrap {
    display: flex; align-items: center;
    background: rgba(255,255,255,0.1); border-radius: 4px; padding: 0 6px; gap: 3px;
}
.tw-filter-wrap:focus-within { background: rgba(255,255,255,0.18); }
.tw-filter-wrap input {
    background: transparent; border: none; outline: none;
    color: #fff; font-size: 13px; padding: 5px 0;
}
.tw-filter-wrap input::placeholder { color: rgba(255,255,255,0.35); }
#tw-filter-input  { width: 110px; min-width: 30px; }
#tw-pri-input     { width: 26px;  min-width: 14px; }
#tw-project-input { width: 80px;  min-width: 28px; }
#tw-tags-input    { width: 70px;  min-width: 28px; }

/* mode-toggle icon button */
#tw-mode-toggle {
    background: none; border: none; color: rgba(255,255,255,0.5);
    cursor: pointer; font-size: 16px; padding: 2px 4px; border-radius: 4px;
    flex-shrink: 0; line-height: 1;
}
#tw-mode-toggle:hover { color: #fff; background: rgba(255,255,255,0.12); }
#tw-mode-toggle.cmd-active { color: #3498db; }

/* filter inputs group */
#tw-filter-inputs { display: flex; align-items: center; gap: 4px; }

/* command section */
#tw-cmd-section { display: none; flex: 1; align-items: center; gap: 4px; min-width: 0; }
#tw-cmd-section.active { display: flex; }
.tw-cmd-wrap { flex: 1; min-width: 0; }
.tw-cmd-wrap input { width: 100%; min-width: 80px; font-family: monospace; }
#tw-cmd-run {
    background: rgba(255,255,255,0.12); border: none; color: rgba(255,255,255,0.8);
    cursor: pointer; font-size: 15px; padding: 3px 8px; border-radius: 4px; flex-shrink: 0;
}
#tw-cmd-run:hover { background: #3498db; color: #fff; }

/* command output bar */
#tw-cmd-output {
    display: none; background: #111827; color: #d4d4d8;
    font-family: monospace; font-size: 12px; line-height: 1.5;
    padding: 6px 14px; white-space: pre-wrap;
    max-height: 180px; overflow-y: auto;
    border-bottom: 1px solid rgba(255,255,255,0.08);
    position: relative;
}
#tw-cmd-output.active { display: block; }
#tw-cmd-output.pty-mode {
    padding: 0; max-height: none; overflow: visible;
    position: sticky; top: var(--tw-nav-h, 50px); z-index: 9998;    /* in sight however far the page has scrolled */
}
#tw-pty-resize-handle {
    height: 12px; cursor: ns-resize; background: rgba(255,255,255,0.06);
    display: flex; align-items: center; justify-content: center;
}
#tw-pty-resize-handle::before {
    content: '⋯'; color: rgba(255,255,255,0.25); font-size: 14px; letter-spacing: 3px;
    pointer-events: none;
    border-top: 1px solid rgba(255,255,255,0.1);
}
#tw-pty-resize-handle:hover, #tw-pty-resize-handle.dragging { background: rgba(100,160,255,0.18); }
#tw-cmd-output-close {
    position: absolute; top: 4px; right: 8px; z-index: 20;
    background: rgba(0,0,0,0.6); border: none; color: rgba(255,255,255,0.5);
    cursor: pointer; font-size: 14px; padding: 0 4px; line-height: 1.4;
    border-radius: 3px;
}
#tw-cmd-output-close:hover { color: #fff; background: rgba(255,255,255,0.15); }
#tw-pty-titlebar {
    display: flex; align-items: center; justify-content: space-between;
    background: #1a1a2e; padding: 2px 8px; font-size: 11px;
    color: rgba(255,255,255,0.45); font-family: monospace;
    border-bottom: 1px solid rgba(255,255,255,0.08);
}
#tw-pty-titlebar span { opacity: 0.6; }
#tw-pty-container { padding: 2px 0; background: #0a0a0a; touch-action: pan-x; }   /* a drag up or down is the terminal's */
#tw-pty-container .xterm { padding: 2px 6px; }
#tw-pty-container .xterm-viewport { overflow-y: auto !important; }
.tw-inp-clear {
    background: none; border: none; color: rgba(255,255,255,0.4);
    cursor: pointer; font-size: 14px; padding: 0 1px; line-height: 1; display: none;
}
.tw-inp-clear.vis { display: block; }
.tw-inp-clear:hover { color: #fff; }

/* count + add — single clickable unit */
#tw-add-area {
    display: flex; align-items: center; gap: 5px; cursor: pointer; flex-shrink: 0;
}
.tw-count {
    color: rgba(255,255,255,0.7); font-size: 18px; white-space: nowrap;
    min-width: 32px; text-align: right; font-weight: 500;
}
#tw-add-area:hover .tw-count { color: #fff; }
#tw-add-btn {
    width: 28px; height: 28px; border-radius: 50%;
    background: #555; border: none; color: #fff; font-size: 22px; line-height: 1;
    display: flex; align-items: center; justify-content: center;
    flex-shrink: 0; padding: 0 0 1px 0; pointer-events: none;
}
#tw-add-area:hover #tw-add-btn { background: #3498db; }

/* btn-bar buttons */
.tw-ctx-btn, .tw-status-btn {
    padding: 3px 9px; border-radius: 4px; border: none; font-size: 14px;
    cursor: pointer; white-space: nowrap;
    color: rgba(255,255,255,0.75); background: rgba(255,255,255,0.08);
}
.tw-ctx-btn:hover, .tw-status-btn:hover { background: rgba(255,255,255,0.18); color: #fff; }
.tw-ctx-btn.active   { background: #27ae60; color: #fff; }
.tw-status-btn.active { background: #3498db; color: #fff; }

/* active filter summary bar */
#tw-filter-bar {
    background: #0d1117; color: rgba(255,255,255,0.5);
    font-size: 11.5px; padding: 3px 14px;
    display: none; flex-wrap: wrap; gap: 10px; align-items: center;
    border-bottom: 1px solid rgba(255,255,255,0.06);
}
#tw-filter-bar.active { display: flex; }
.tw-fbar-item strong { color: rgba(255,255,255,0.65); font-weight: 500; }
.tw-fbar-sep { color: rgba(255,255,255,0.2); }
.tw-fbar-raw { color: rgba(255,255,255,0.75); font-family: monospace; }
.tw-fbar-raw strong { color: #3498db; }
.tw-fbar-raw-status { color: rgba(255,255,255,0.5); font-family: inherit; }
.tw-fbar-raw-clear {
    background: none; border: none; color: rgba(255,255,255,0.35);
    cursor: pointer; font-size: 15px; padding: 0 2px; line-height: 1; margin-left: 4px;
}
.tw-fbar-raw-clear:hover { color: #fff; }

/* terminal offer banner */
#tw-terminal-offer {
    position: fixed; bottom: 16px; left: 50%; transform: translateX(-50%);
    background: #1a1a2e; border: 1px solid rgba(255,255,255,0.18);
    border-radius: 8px; padding: 12px 16px;
    display: flex; align-items: flex-start; gap: 12px;
    box-shadow: 0 4px 20px rgba(0,0,0,0.5); z-index: 20002;
    max-width: min(600px, 94vw); box-sizing: border-box;
    animation: tw-offer-in 0.2s ease;
}
@keyframes tw-offer-in { from { opacity:0; transform: translateX(-50%) translateY(10px); } }
#tw-terminal-offer-body { flex: 1; min-width: 0; }
#tw-terminal-offer-title { font-size: 13px; color: rgba(255,255,255,0.55); margin-bottom: 4px; }
#tw-terminal-offer-cmd {
    font-family: monospace; font-size: 12px; color: #e2e8f0;
    word-break: break-all; background: rgba(0,0,0,0.3);
    border-radius: 4px; padding: 4px 6px; margin-bottom: 10px;
}
#tw-terminal-offer-actions { display: flex; gap: 8px; }
.tw-offer-btn {
    padding: 5px 14px; border: none; border-radius: 5px;
    font-size: 12px; font-weight: 600; cursor: pointer;
}
.tw-offer-btn-run  { background: #3498db; color: #fff; }
.tw-offer-btn-run:hover  { background: #2980b9; }
.tw-offer-btn-dismiss { background: rgba(255,255,255,0.1); color: #ecf0f1; }
.tw-offer-btn-dismiss:hover { background: rgba(255,255,255,0.18); }

/* hook prompt dialog */
#tw-prompt-backdrop {
    display:none; position:fixed; inset:0;
    background:rgba(0,0,0,0.5); z-index:20001;
    align-items:center; justify-content:center;
}
#tw-prompt-backdrop.open { display:flex; }
#tw-prompt-dialog {
    background:#2c3e50; color:#ecf0f1;
    border-radius:8px; width:min(360px,92vw);
    box-shadow:0 8px 32px rgba(0,0,0,0.4);
    overflow:hidden;
}
#tw-prompt-header {
    padding:14px 16px 10px;
    border-bottom:1px solid rgba(255,255,255,0.1);
    font-size:1rem; font-weight:600;
    display:flex; align-items:center; gap:8px;
}
#tw-prompt-header .tw-prompt-icon { font-size:1.2rem; }
#tw-prompt-body { padding:14px 16px; }
#tw-prompt-question { font-size:0.95rem; margin-bottom:6px; }
#tw-prompt-context  { font-size:0.78rem; color:rgba(255,255,255,0.45); margin-bottom:14px; min-height:0; }
#tw-prompt-timer {
    height:3px; background:rgba(255,255,255,0.12); border-radius:2px; margin-bottom:14px;
}
#tw-prompt-timer-bar {
    height:100%; background:#3498db; border-radius:2px;
    transition:width 1s linear;
}
#tw-prompt-actions { display:flex; gap:8px; justify-content:flex-end; }
.tw-prompt-btn {
    padding:7px 20px; border:none; border-radius:5px;
    font-size:0.88rem; font-weight:600; cursor:pointer;
}
.tw-prompt-btn-yes  { background:#3498db; color:#fff; }
.tw-prompt-btn-yes:hover  { background:#2980b9; }
.tw-prompt-btn-no   { background:rgba(255,255,255,0.1); color:#ecf0f1; }
.tw-prompt-btn-no:hover   { background:rgba(255,255,255,0.18); }

/* side menu */
#tw-side-menu {
    position: fixed; top: 0; left: -270px; width: 260px; height: 100vh;
    height: 100dvh;   /* a phone's visible height: 100vh runs under its browser bars, footer and all */
    background: #111; z-index: 20000; transition: left 0.22s ease, visibility 0s 0.22s;
    visibility: hidden;   /* closed, Tab doesn't go through it */
    display: flex; flex-direction: column;
    box-sizing: border-box;
}
#tw-side-menu.open { left: 0; visibility: visible; transition: left 0.22s ease; box-shadow: 4px 0 24px rgba(0,0,0,0.6); }   /* closed, it would shade the page's left edge */
.tw-menu-header {
    display: flex; flex-direction: column; align-items: center; gap: 6px;
    padding: 18px 14px 14px;
    border-bottom: 1px solid rgba(255,255,255,0.1); background: #1a1a1a; flex-shrink: 0;
    cursor: pointer;
}
.tw-menu-header:hover { background: #222; }
.tw-menu-header img  { height: 58px; width: 58px; }
.tw-menu-header span { color: #fff; font-size: 15px; font-weight: 600; letter-spacing: 0.03em; }
#tw-cache-ver { font-size: 10px; color: rgba(255,255,255,0.3); letter-spacing: 0.04em; margin-top: -2px; }
#tw-update-pill {
    font-size: 11px; font-weight: 600; color: #1a1a1a; background: #f0b429; border: none;
    border-radius: 10px; padding: 2px 10px; margin-top: -2px; cursor: pointer;
}
#tw-update-pill:hover { background: #f7c948; }
#tw-update-pill:disabled, #tw-update-pill.tw-cant-update { opacity: 0.6; cursor: default; }
.tw-menu-items { flex: 1; padding: 8px 0; overflow-y: auto; }
#tw-menu-footer {
    display: flex; align-items: center; gap: 12px; padding: 10px 20px;
    border-top: 1px solid rgba(255,255,255,0.08);
}
#tw-menu-station {
    font-size: 13px; color: rgba(255,255,255,0.45); margin-right: auto;
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
#tw-menu-nb { font-size: 12px; color: #3498db; text-decoration: none; white-space: nowrap; }
#tw-menu-nb:hover { text-decoration: underline; }
#tw-menu-stop {
    font-size: 12px; color: rgba(255,255,255,0.35); background: none; border: none; padding: 0;
    cursor: pointer; white-space: nowrap;
}
#tw-menu-stop:hover { color: #ff8080; }
.tw-sibling-ask-back {
    position: fixed; inset: 0; z-index: 10050; display: flex; align-items: center; justify-content: center;
    background: rgba(0,0,0,0.45); padding: 16px;
}
.tw-sibling-ask {
    background: var(--bg2, #22272e); color: var(--text, #cdd9e5); border: 1px solid var(--border, #444);
    border-radius: 8px; padding: 16px; width: 100%; max-width: 380px; box-shadow: 0 8px 28px rgba(0,0,0,0.4);
}
.tw-sibling-ask h4 { margin: 0 0 8px; font-size: 1.05em; }
.tw-sibling-ask p { margin: 0 0 8px; font-size: 14px; }
.tw-sibling-ask-more { color: var(--text-muted, #888); }
.tw-sibling-ask input {
    width: 100%; box-sizing: border-box; padding: 6px 8px; font: inherit; font-size: 14px;
    background: var(--bg, #1a1e24); color: var(--text, #cdd9e5); border: 1px solid var(--border, #444); border-radius: 4px;
}
.tw-sibling-ask input:focus { outline: none; border-color: var(--accent, #3498db); }
.tw-sibling-ask-row { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 12px; justify-content: flex-end; }
.tw-sibling-ask-row button {
    padding: 6px 12px; font-size: 14px; cursor: pointer; border-radius: 4px;
    background: var(--bg3, #2b3038); color: var(--text, #cdd9e5); border: 1px solid var(--border, #444);
}
.tw-sibling-ask-row .tw-sibling-ask-primary { border-color: var(--accent, #3498db); }
.tw-menu-item {
    display: block; width: 100%; text-align: left; padding: 11px 20px;
    background: none; border: none; border-left: 3px solid transparent;
    color: rgba(255,255,255,0.7); font-size: 15px; cursor: pointer;
}
.tw-menu-item:hover,
.tw-menu-item:focus-visible { background: rgba(255,255,255,0.07); color: #fff; border-left-color: #3498db; }
.tw-menu-item:focus { outline: none; }
#tw-menu-backdrop {
    display: none; position: fixed; inset: 0;
    background: rgba(0,0,0,0.4); z-index: 19999;
}
#tw-menu-backdrop.open { display: block; }

/* ── side menu panels ── */
.tw-menu-panel {
    display: none; flex: 1; flex-direction: column; overflow: hidden; min-height: 0;
}
.tw-menu-panel.open { display: flex; }
.tw-panel-header {
    display: flex; align-items: center; gap: 10px; padding: 10px 14px;
    border-bottom: 1px solid rgba(255,255,255,0.1); flex-shrink: 0; background: #1a1a1a;
}
.tw-panel-back {
    background: none; border: none; color: rgba(255,255,255,0.55);
    cursor: pointer; font-size: 13px; padding: 3px 8px; border-radius: 4px; flex-shrink: 0;
}
/* The keyboard's place in the menu's panels */
#tw-side-menu :is(button, a, input[type="checkbox"]):focus-visible { outline: 2px solid #3498db; outline-offset: -2px; }
#tw-side-menu .tw-pick-item:focus-visible { background: rgba(255,255,255,0.07); color: #fff; }
.tw-panel-back:hover { color: #fff; background: rgba(255,255,255,0.1); }
.tw-panel-title { color: #fff; font-size: 15px; font-weight: 600; }
.tw-panel-body  { flex: 1; overflow-y: auto; padding: 6px 0; }
.tw-pick-item {
    display: flex; align-items: center; width: 100%; text-align: left; padding: 5px 16px;
    background: none; border: none; border-left: 3px solid transparent;
    color: rgba(255,255,255,0.7); font-size: 14px; cursor: pointer; box-sizing: border-box;
}
.tw-proj-arrow {
    width: 14px; font-size: 9px; flex-shrink: 0;
    color: rgba(255,255,255,0.3); line-height: 1; padding-right: 2px; pointer-events: none;
}
.tw-proj-label { flex: 1; }
.tw-proj-count { font-size: 11px; color: rgba(255,255,255,0.3); margin-left: 6px; flex-shrink: 0; pointer-events: none; }
.tw-proj-total { font-size: 11px; color: rgba(255,255,255,0.3); margin-left: auto; align-self: center; }
.tw-toggle-bar {
    display: flex; gap: 5px; padding: 6px 16px 4px;
}
.tw-toggle-btn {
    padding: 2px 10px; font-size: 11px; border-radius: 10px; cursor: pointer;
    background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.15);
    color: rgba(255,255,255,0.5);
}
.tw-toggle-btn.active { background: #3498db; border-color: #3498db; color: #fff; }
.tw-pick-item:hover  { background: rgba(255,255,255,0.07); color: #fff; border-left-color: #3498db; }
.tw-pick-item.active { color: #fff; border-left-color: #3498db; background: rgba(52,152,219,0.15); }
.tw-pick-section-label {
    padding: 10px 16px 3px; font-size: 10.5px; color: rgba(255,255,255,0.35);
    text-transform: uppercase; letter-spacing: 0.06em; user-select: none;
}
.tw-about-section { padding: 12px 16px; border-bottom: 1px solid rgba(255,255,255,0.07); }
.tw-about-section h3 { font-size: 11px; color: rgba(255,255,255,0.4); text-transform: uppercase; letter-spacing: 0.06em; margin-bottom: 6px; font-weight: 500; }
.tw-about-section p  { font-size: 13px; color: rgba(255,255,255,0.75); margin-bottom: 6px; line-height: 1.5; }
.tw-about-section a  { display: block; font-size: 13px; color: #3498db; text-decoration: none; margin-top: 5px; }
.tw-about-section a:hover { text-decoration: underline; }
.tw-stats-table { width: 100%; border-collapse: collapse; font-size: 13px; }
.tw-stats-table tr { border-bottom: 1px solid rgba(255,255,255,0.05); }
.tw-stats-table td { padding: 6px 16px; color: rgba(255,255,255,0.75); }
.tw-stats-table td:last-child { text-align: right; color: #fff; font-weight: 500; font-variant-numeric: tabular-nums; }
.tw-panel-loading { padding: 16px; color: rgba(255,255,255,0.4); font-size: 13px; }
.tw-panel-error   { padding: 16px; color: #e74c3c; font-size: 13px; }
.tw-app-mark { width: 16px; flex-shrink: 0; margin-right: 6px; text-align: center; font-size: 12px; color: rgba(255,255,255,0.3); }
.tw-app-mark.installed { color: #2ecc71; }
.tw-app-mark.update, .tw-app-mark.not-here, .tw-app-mark.unlisted { color: #f0b429; }
.tw-app-box { padding: 6px 14px 12px 19px; background: rgba(255,255,255,0.04); font-size: 13px; line-height: 1.45; color: rgba(255,255,255,0.75); overflow-wrap: anywhere; }
.tw-app-box p { margin: 0 0 6px; }
.tw-app-box .tw-app-dim { font-size: 11px; color: rgba(255,255,255,0.5); }
.tw-app-box { cursor: pointer; }   /* a click closes it */
.tw-app-box .tw-app-files { margin-bottom: 6px; font-family: monospace; }
.tw-app-box .tw-app-note { color: #f0b429; }
.tw-app-box a { color: #3498db; text-decoration: none; margin-right: 14px; }
.tw-app-box a:hover { text-decoration: underline; }
.tw-app-act {
    display: block; width: 100%; margin-top: 6px; padding: 6px 10px; text-align: left; cursor: pointer;
    background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.15); border-radius: 4px; color: #fff; font-size: 13px;
}
.tw-app-act:hover { background: rgba(52,152,219,0.3); }
.tw-app-act code { font-size: 11px; color: rgba(255,255,255,0.55); }
.tw-app-none { padding: 10px 16px; font-size: 13px; line-height: 1.5; color: rgba(255,255,255,0.75); }
.tw-app-none pre { white-space: pre-wrap; overflow-wrap: anywhere; font-size: 11px; background: #000; padding: 8px; border-radius: 4px; user-select: all; }
.tw-app-none a { color: #3498db; }
.tw-settings-row {
    display: flex; align-items: center; justify-content: space-between;
    padding: 10px 16px; border-bottom: 1px solid rgba(255,255,255,0.06);
}
.tw-settings-label { font-size: 13px; color: rgba(255,255,255,0.75); }
.tw-settings-note  { font-size: 11px; color: rgba(255,255,255,0.35); margin-top: 2px; }
.tw-settings-row.stack { flex-direction: column; align-items: stretch; gap: 4px; }
.tw-settings-row.stack .tw-settings-note { margin-top: 0; }
.tw-settings-row.stack .tw-settings-input { width: 100% !important; box-sizing: border-box; }
.tw-settings-section-label {
    padding: 10px 16px 4px; font-size: 10px; font-weight: 600; letter-spacing: 0.08em;
    text-transform: uppercase; color: rgba(255,255,255,0.3);
}
.tw-settings-input {
    background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.15);
    border-radius: 4px; color: #ecf0f1; font-size: 12px; padding: 4px 6px;
}
textarea.tw-settings-input { display: block; width: 100%; box-sizing: border-box; }
select.tw-settings-input { background: #2a3a4a; color: #ecf0f1; color-scheme: dark; }
select.tw-settings-input option { background: #1a2a3a; color: #ecf0f1; }
.tw-settings-input:focus { outline: none; border-color: #3498db; background: rgba(255,255,255,0.12); }
.tws-section { border-bottom: 1px solid rgba(255,255,255,0.06); }
.tws-section-hdr {
    display: flex; align-items: center; gap: 8px; width: 100%; padding: 10px 16px;
    background: none; border: none; color: rgba(255,255,255,0.6);
    font-size: 11px; font-weight: 600; letter-spacing: 0.07em; text-transform: uppercase;
    cursor: pointer; text-align: left;
}
.tws-section-hdr:hover { background: rgba(255,255,255,0.05); color: rgba(255,255,255,0.85); }
.tws-section-status { margin-left: auto; font-weight: 400; letter-spacing: 0; text-transform: none; color: rgba(255,255,255,0.45); }
.tws-section-status.error { color: #e74c3c; }
.tws-section-arrow { font-size: 9px; transition: transform 0.15s ease; display: inline-block; color: rgba(255,255,255,0.35); }

/* notification toast */
.notification {
    position: fixed; bottom: 20px; right: 20px;
    max-width: min(420px, calc(100vw - 40px));
    padding: 10px 14px; border-radius: 6px; color: white;
    font-weight: 500; font-size: 14px; line-height: 1.4;
    word-break: break-word; z-index: 10000;
    display: flex; align-items: flex-start; gap: 6px;
    transform: translateX(calc(100% + 40px));
    transition: transform 0.3s ease;
    cursor: default; user-select: text;
}
.notification.show    { transform: translateX(0); }
.notification.success { background: #27ae60; }
.notification.error   { background: #e74c3c; }
.notification.warning { background: #e67e22; }
.notification.info    { background: #2980b9; }
.notif-close {
    background: none; border: none; color: rgba(255,255,255,0.7);
    cursor: pointer; font-size: 18px; padding: 0 0 0 4px; line-height: 1;
    flex-shrink: 0; align-self: flex-start;
}
.notif-close:hover { color: #fff; }

/* server banner: the server stopped answering (_initServerWatch) */
#tw-server-banner {
    position: fixed; top: 0; left: 0; right: 0; z-index: 10001;
    display: none; align-items: center; flex-wrap: wrap; gap: 8px 12px;
    padding: 8px 16px; background: #b03a2e; color: #fff; font-size: 14px; line-height: 1.4;
    box-shadow: 0 2px 8px rgba(0,0,0,0.4);
}
#tw-server-banner.show { display: flex; }
#tw-server-banner.restarting { background: #2980b9; }
#tw-server-banner .tw-sb-text { flex: 1 1 220px; }
#tw-server-banner .tw-sb-hint { opacity: 0.85; font-size: 12px; }
#tw-server-banner button, #tw-server-banner a {
    background: rgba(255,255,255,0.15); color: #fff; border: 1px solid rgba(255,255,255,0.5);
    border-radius: 4px; padding: 4px 10px; font-size: 13px; cursor: pointer; text-decoration: none;
}
#tw-server-banner button:hover, #tw-server-banner a:hover { background: rgba(255,255,255,0.28); }

/* responsive — stack both bars at BP.bars */
@media (max-width: ${BP.bars}px) {
    #tw-nav-bar {
        height: auto; flex-wrap: wrap; padding: 5px 10px; gap: 4px;
    }
    #tw-btn-bar {
        height: auto; flex-wrap: wrap; padding: 5px 10px; gap: 4px;
    }
    .tw-bar-left  { flex-wrap: wrap; width: 100%; justify-content: flex-start; }
    .tw-bar-right { flex-wrap: wrap; width: 100%; justify-content: flex-end; }
    #tw-filter-input, #tw-project-input { width: 55px; min-width: 22px; }
    #tw-tags-input    { width: 44px; min-width: 16px; }
    #tw-pri-input     { width: 18px; min-width: 12px; }
    .tw-count         { font-size: 14px; min-width: 24px; }
    .tw-name-full  { display: none; }
    .tw-name-short { display: inline; }
}
`;

    // ── The way to nb-web (tw-nb-interop M7) ───────────────────────────────────
    // The N key goes to nb-web, at the address in tw-web's own `nb` annotation launcher, and only
    // when that's a web address (http://host/#{value} → http://host/). Same tab, so Back returns;
    // in the bundle (nb-web at /, tw-web at /tw/) both stay in one window. The nav link it also
    // had opened a second nb-web instead of switching, so it's gone (djp 2026-11-04). Nothing
    // else here knows about nb-web.
    let _siblingHref = '';
    function _siblingUrl(tmpl) {
        const base = String(tmpl || '').split('{value}')[0].replace(/[#?]+$/, '');
        return /^https?:\/\/[^\s"'<>`]+$/.test(base) ? base : '';
    }

    // This device's own address for nb-web, when the server's doesn't work from here (djp
    // 2026-11-05: a phone). Kept in this browser only; it wins over the `nb` launcher for N, the
    // menu entry and nb: annotation links (task-card.js) and the health probe (tw-api.js).
    // N and the menu entry check nb-web answers before going, and ask when it doesn't.
    const NB_WEB_HERE_KEY = 'tw-nb-web-here';
    const _WEB_ADDR_RE = /^https?:\/\/[^\s"'<>`]+$/;
    function nbWebHere() {
        try { const v = localStorage.getItem(NB_WEB_HERE_KEY) || ''; return _WEB_ADDR_RE.test(v) ? v : ''; }
        catch { return ''; }
    }
    function _setNbWebHere(url) {
        try { url ? localStorage.setItem(NB_WEB_HERE_KEY, url) : localStorage.removeItem(NB_WEB_HERE_KEY); } catch {}
        _addSiblingItem();
    }
    const _nbWebBase = () => nbWebHere() || _siblingHref;
    // As TW.nbHealth's: any answer means up, a login page too. 2.5 s: over Tailscale nb-web's
    // redirect to its login page and the page took 0.6-0.7 s from s5, past the 0.8 s this was.
    async function _probeNbWeb(url) {
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), 2500);
        try {
            const u = new URL(url, location.href);
            const same = u.origin === location.origin;
            await fetch(u, { mode: same ? 'same-origin' : 'no-cors', redirect: same ? 'manual' : 'follow',
                             cache: 'no-store', credentials: 'omit', signal: ctl.signal });
            return true;
        } catch { return false; }
        finally { clearTimeout(timer); }
    }
    function _addSiblingItem() {       // the footer's nb-web link, once there's an address
        const a = document.getElementById('tw-menu-nb');
        if (!a) return;
        a.hidden = !_nbWebBase();
        if (!a.hidden) a.href = _nbWebBase();
    }
    // The question: this device's address. Resolves {action: 'save', url} | {action: 'server'} | null.
    function _askNbAddress(why, value) {
        return new Promise(resolve => {
            const back = document.createElement('div');
            back.className = 'tw-sibling-ask-back';
            const box = document.createElement('div');
            box.className = 'tw-sibling-ask';
            box.setAttribute('role', 'dialog');
            box.setAttribute('aria-modal', 'true');
            const h = document.createElement('h4');
            h.textContent = 'nb-web';
            const msg = document.createElement('p');
            msg.textContent = why;
            const more = document.createElement('p');
            more.className = 'tw-sibling-ask-more';
            more.textContent = "If it's at another address from here, give that address. It is kept in this browser only.";
            const input = document.createElement('input');
            input.type = 'text';
            input.value = value;
            input.placeholder = 'http://100.x.y.z:5001/';
            input.spellcheck = false;
            input.autocapitalize = 'off';
            input.setAttribute('aria-label', "nb-web's address on this device");
            const row = document.createElement('div');
            row.className = 'tw-sibling-ask-row';
            const btn = (label, cls, fn) => {
                const b = document.createElement('button');
                b.type = 'button'; b.className = cls; b.textContent = label;
                b.addEventListener('click', fn);
                row.appendChild(b);
                return b;
            };
            const done = v => { back.remove(); resolve(v); };
            const save = () => {
                const url = input.value.trim();
                if (!_WEB_ADDR_RE.test(url)) { msg.textContent = 'An address starts with http:// or https://.'; input.focus(); return; }
                done({ action: 'save', url });
            };
            btn('Save and go', 'tw-sibling-ask-primary', save);
            if (nbWebHere()) btn("Use the server's address", '', () => done({ action: 'server' }));
            btn('Cancel', '', () => done(null));
            box.append(h, msg, more, input, row);
            back.appendChild(box);
            back.addEventListener('click', e => { if (e.target === back) done(null); });
            back.addEventListener('keydown', e => {
                e.stopPropagation();          // no page shortcut under the question
                if (e.key === 'Escape') { e.preventDefault(); done(null); }
                else if (e.key === 'Enter' && e.target === input) { e.preventDefault(); save(); }
            });
            document.body.appendChild(back);
            input.focus();
            input.select();
        });
    }
    // Before asking, in order (djp 2026-11-05): this device's address, the server's (the nb
    // launcher's), and nb-web's usual port where this page is (yoga without the bundle, or over
    // Tailscale). All probed at once, the first that answers wins; a fallback isn't saved.
    // Shared with nb: annotation links (TW.nbHealth, task-card.js), so they find nb-web the same way.
    function nbWebCandidates(serverUrl = _siblingHref) {
        const own = `${location.protocol}//${location.hostname}:5001/`;
        const all = [nbWebHere(), serverUrl, own].filter(u => u && _WEB_ADDR_RE.test(u));
        // a bare origin gets its slash, so two spellings are one; a path stays as written
        return [...new Set(all.map(u => /^https?:\/\/[^/]+$/.test(u) ? u + '/' : u))];
    }
    async function goNbWeb() {
        const url = _nbWebBase();
        const tries = nbWebCandidates().map(u => ({ u, up: _probeNbWeb(u) }));
        for (const t of tries) if (await t.up) { location.href = t.u; return; }
        const ans = await _askNbAddress(url ? `nb-web doesn't answer at ${url} from this device, nor at its usual port.`
                                            : "nb-web's address isn't set, and it doesn't answer at its usual port.", url);
        if (!ans) return;
        if (ans.action === 'server') { _setNbWebHere(''); return; }
        _setNbWebHere(ans.url);
        location.href = ans.url;
    }

    // ── HTML builders ─────────────────────────────────────────────────────────
    function buildNavBar(active) {
        const links = PAGES.map(p =>
            `<a href="${p.href}" class="tw-nav-link${p.id === active ? ' active' : ''}">${p.label}</a>`
        ).join('');
        return (
            `<div class="tw-bar-left">` +
                `<button id="tw-logo-btn" class="tw-logo-btn" title="Menu">` +
                    `<img src="tw-logo.png" alt="Menu" class="tw-logo">` +
                `</button>` +
                `<button id="tw-brand" ${active === 'dashboard' && !ON_LAYER ? 'title="Refresh" aria-current="page"' : 'title="Dashboard"'}>` +
                    `<span class="tw-name-full">Taskwarrior</span>` +
                    `<span class="tw-name-short">Task</span>` +
                `</button>` +
                links +
            `</div>` +
            `<div class="tw-bar-right">` +
                `<button id="tw-mode-toggle" title="Toggle: filters / command mode (f)">⇅</button>` +
                `<div id="tw-filter-inputs">` +
                    `<div class="tw-filter-wrap">` +
                        `<input id="tw-filter-input"  type="text" placeholder="filter.."  autocomplete="off">` +
                        `<button class="tw-inp-clear" id="tw-filter-clear"  title="Clear">×</button>` +
                    `</div>` +
                    `<div class="tw-filter-wrap">` +
                        `<input id="tw-pri-input"     type="text" placeholder="p.."       autocomplete="off">` +
                        `<button class="tw-inp-clear" id="tw-pri-clear"    title="Clear">×</button>` +
                    `</div>` +
                    `<div class="tw-filter-wrap">` +
                        `<input id="tw-project-input" type="text" placeholder="project.." autocomplete="off">` +
                        `<button class="tw-inp-clear" id="tw-project-clear" title="Clear">×</button>` +
                    `</div>` +
                    `<div class="tw-filter-wrap">` +
                        `<input id="tw-tags-input"    type="text" placeholder="tags.."    autocomplete="off">` +
                        `<button class="tw-inp-clear" id="tw-tags-clear"   title="Clear">×</button>` +
                    `</div>` +
                `</div>` +
                `<div id="tw-cmd-section">` +
                    `<div class="tw-filter-wrap tw-cmd-wrap">` +
                        `<input id="tw-cmd-input" type="text" placeholder="command or filter expression…" autocomplete="off" spellcheck="false">` +
                    `</div>` +
                    `<button id="tw-cmd-run" title="Run (Enter)">↵</button>` +
                `</div>` +
                `<div id="tw-add-area" title="Add task">` +
                    `<span id="tw-count" class="tw-count"></span>` +
                    `<button id="tw-add-btn" tabindex="-1">+</button>` +
                `</div>` +
            `</div>`
        );
    }

    function buildCtxBtns(state, contexts) {
        return [
            `<button class="tw-ctx-btn${!state.context ? ' active' : ''}" data-ctx="">All</button>`,
            ...contexts.map(c =>
                `<button class="tw-ctx-btn${state.context === c ? ' active' : ''}" data-ctx="${c}">${cap(c)}</button>`)
        ].join('');
    }

    function buildBtnBar(state, contexts, active) {
        const statusBtns = active === 'kanban' || active === 'dashboard' ? '' : STATUS_BTNS.map(s =>
            `<button class="tw-status-btn${state.statuses.includes(s.id) ? ' active' : ''}" data-status="${s.id}">${s.label}</button>`
        ).join('');
        return (
            `<div class="tw-bar-left"  id="tw-ctx-btns">${buildCtxBtns(state, contexts)}</div>` +
            `<div class="tw-bar-right" id="tw-status-btns">${statusBtns}</div>`
        );
    }

    // ── Filter bar ────────────────────────────────────────────────────────────
    // ['pending','waiting'] → 'Pending, Wait': the status buttons' own words
    function _statusLabels(ids) {
        return (ids || []).map(id => (STATUS_BTNS.find(b => b.id === id) || { label: id }).label).join(', ');
    }

    function _updateFilterBar(state) {
        const bar = document.getElementById('tw-filter-bar');
        if (!bar) return;
        if (_rawFilter) {
            bar.innerHTML =
                `<span class="tw-fbar-item tw-fbar-raw"><strong>⊞</strong> ${esc(_rawFilter)}` +
                (_rawOwnStatus() || activePage() === 'dashboard' ? '' : ` <span class="tw-fbar-raw-status">· ${esc(_statusLabels(_rawStatuses || state.statuses))}</span>`) +
                `</span>` +
                `<button class="tw-fbar-raw-clear" title="Clear (Esc)">×</button>`;
            bar.classList.add('active');
            bar.querySelector('.tw-fbar-raw-clear')?.addEventListener('click', clearRawFilter);
            return;
        }
        const parts = [];
        if (state.context) {
            const ctxFilters = ss(CTX_FILT_KEY) || {};
            const expr = ctxFilters[state.context];
            parts.push(`<span class="tw-fbar-item"><strong>ctx:</strong> ${esc(expr || state.context)}</span>`);
        }
        if (state.filter)   parts.push(`<span class="tw-fbar-item"><strong>filter:</strong> "${esc(state.filter)}"</span>`);
        if (state.priority) parts.push(`<span class="tw-fbar-item"><strong>pri:</strong> ${esc(state.priority)}</span>`);
        if (state.project)  parts.push(`<span class="tw-fbar-item"><strong>project:</strong> ${esc(state.project)}</span>`);
        if (state.tags)     parts.push(`<span class="tw-fbar-item"><strong>tags:</strong> ${esc(state.tags)}</span>`);
        bar.innerHTML = parts.join('<span class="tw-fbar-sep"> | </span>');
        bar.classList.toggle('active', parts.length > 0);
    }

    // ── Notification toast ────────────────────────────────────────────────────
    function showNotification(message, type = 'success') {
        const el  = document.getElementById('tw-notification');
        const txt = document.getElementById('tw-notif-text');
        if (!el) return;
        if (txt) txt.textContent = message; else el.textContent = message;
        el.className = `notification ${type} show`;
        const timeout = (window.twNotifTimeout != null) ? window.twNotifTimeout : 3000;
        clearTimeout(showNotification._t);
        if (timeout > 0) {
            showNotification._t = setTimeout(() => el.classList.remove('show'), timeout);
        }
    }

    // ── Apply state to live DOM ───────────────────────────────────────────────
    function _applyState(state) {
        [
            ['tw-filter-input',  'tw-filter-clear',  state.filter   || ''],
            ['tw-pri-input',     'tw-pri-clear',     state.priority || ''],
            ['tw-project-input', 'tw-project-clear', state.project  || ''],
            ['tw-tags-input',    'tw-tags-clear',    state.tags     || ''],
        ].forEach(([inpId, clrId, val]) => {
            const inp = document.getElementById(inpId);
            const clr = document.getElementById(clrId);
            if (inp && inp.value !== val) inp.value = val;
            if (clr) clr.classList.toggle('vis', !!val);
        });
        document.querySelectorAll('.tw-ctx-btn').forEach(b =>
            b.classList.toggle('active', b.dataset.ctx === state.context));
        document.querySelectorAll('.tw-status-btn').forEach(b =>
            b.classList.toggle('active', state.statuses.includes(b.dataset.status)));
    }

    // ── Command mode ─────────────────────────────────────────────────────────
    const _HIST_KEY = 'tw-cmd-history';
    const _HIST_MAX = 50;
    let _cmdHistory = [];
    let _cmdHistPos = -1;    // -1 = not navigating; counts back from end
    let _cmdHistDraft = '';  // preserves current input while navigating
    try { _cmdHistory = JSON.parse(localStorage.getItem(_HIST_KEY)) || []; } catch {}

    function _cmdHistPush(cmd) {
        if (_cmdHistory[_cmdHistory.length - 1] === cmd) return; // no consecutive dupes
        _cmdHistory.push(cmd);
        if (_cmdHistory.length > _HIST_MAX) _cmdHistory.shift();
        try { localStorage.setItem(_HIST_KEY, JSON.stringify(_cmdHistory)); } catch {}
    }

    let _cmdMode = false;

    function _toggleCmdMode() {
        _cmdMode = !_cmdMode;
        document.getElementById('tw-mode-toggle')?.classList.toggle('cmd-active', _cmdMode);
        const fi = document.getElementById('tw-filter-inputs');
        const cs = document.getElementById('tw-cmd-section');
        if (_cmdMode) {
            // Pin cmd-section width to match filter-inputs so the mode icon stays put
            if (fi && cs) cs.style.width = fi.offsetWidth + 'px';
            if (fi) fi.style.display = 'none';
            cs?.classList.add('active');
            // Clear filter inputs and state when entering cmd mode
            ['tw-filter-input', 'tw-pri-input', 'tw-project-input', 'tw-tags-input'].forEach(id => {
                const el = document.getElementById(id);
                if (el) el.value = '';
            });
            setState({ filter: '', priority: '', project: '', tags: '' }, { clientOnly: true });
            const inp = document.getElementById('tw-cmd-input');
            if (inp) { inp.value = ''; inp.focus(); }
            _cmdHistPos = -1; _cmdHistDraft = '';
        } else {
            cs?.classList.remove('active');
            if (cs) cs.style.width = '';
            if (fi) fi.style.display = '';
            // Clear cmd input when returning to filter mode
            const inp = document.getElementById('tw-cmd-input');
            if (inp) { inp.value = ''; _hideCmdOutput(); }
            document.getElementById('tw-filter-input')?.focus();
        }
    }

    function _hideCmdOutput() {
        const out = document.getElementById('tw-cmd-output');
        if (out) { out.classList.remove('active'); out.textContent = ''; }
    }

    async function _runCmd() {
        const inp = document.getElementById('tw-cmd-input');
        const cmd = (inp?.value || '').trim();
        if (!cmd) return;

        _cmdHistPush(cmd);
        _cmdHistPos = -1;
        _cmdHistDraft = '';

        const vocab = await TW.commands.vocab();
        const pick = TW.commands.pickerArgs(cmd, vocab);
        if (pick !== null) {
            inp.value = '';
            openPty(pick, { kind: 'fzf', context: getState().context, autoClose: false });
            return;
        }

        // Filter-only expression (no command word, by task's own list) → raw filter on the List.
        // An alias for a filter goes as what it stands for: _RAW_NAMES_STATUS and the server read the text
        const filter = TW.commands.expandAliases(cmd, vocab);
        if (TW.commands.isFilterOnly(filter, vocab)) {
            inp.value = '';
            setRawFilter(filter);
            if (!onList()) {
                window.location.href = './';
            }
            return;
        }

        // Command verb detected → run in PTY console so hooks/prompts work naturally
        inp.value = '';
        openPty(cmd, { autoClose: false });
    }

    // ── Side menu ─────────────────────────────────────────────────────────────
    let _kbNav = false;  // true when last interaction was keyboard-driven
    document.addEventListener('keydown',   () => { _kbNav = true;  }, { capture: true });
    document.addEventListener('mousedown', () => { _kbNav = false; }, { capture: true });

    function openMenu() {
        document.getElementById('tw-side-menu').classList.add('open');
        _checkVersion();      // the server may have fetched since (a sync, the phone's m-sync)
        document.getElementById('tw-menu-backdrop').classList.add('open');
        _checkVersion();
        if (_kbNav) {
            // Focus the first item (or an open panel's Back) so the arrow keys work immediately
            requestAnimationFrame(() => _menuStops().find(el => el.matches('.tw-menu-item, .tw-panel-back'))?.focus());
        }
    }
    function _menuIsOpen() { return !!document.getElementById('tw-side-menu')?.classList.contains('open'); }

    // ── The menu by keyboard: ↑ ↓ through all it shows, → ← unfold and fold, Escape one step back ──
    // Where the arrows stop: the menu's items and footer, or an open panel's Back and all in it
    function _menuStops() {
        const panel = document.getElementById('tw-menu-panel');
        const all = panel.classList.contains('open')
            ? panel.querySelectorAll('button, a[href], input, select, textarea')
            : document.querySelectorAll('#tw-update-pill, #tw-menu-list .tw-menu-item, #tw-menu-nb, #tw-menu-stop');
        return [...all].filter(el => el.getClientRects().length && !el.disabled);
    }
    // What the focus was on, by what it is: a panel that redraws itself (a project folded, "all") loses it
    let _menuAt = null;
    const _menuId = el => JSON.stringify([{ ...el.dataset }, el.id, el.textContent.replace(/[▶▼]/g, '')]);
    function _menuKeepPlace() {
        if (!_kbNav || !_menuAt || !_menuIsOpen() || document.activeElement !== document.body) return;
        _menuStops().find(el => _menuId(el) === _menuAt)?.focus();
    }
    // Boxes the arrows mean something in; Tab goes on from them
    const _ownArrows = el => el.matches('select, textarea, input:is([type="number"], [type="radio"], [type="range"], [type="time"], [type="date"])');

    function _menuKey(e) {
        if (!_menuIsOpen() || e.metaKey || e.ctrlKey || e.altKey) return;
        const at = document.activeElement;
        const inMenu = !!at?.closest('#tw-side-menu');
        if (at !== document.body && !inMenu && at.id !== 'tw-logo-btn') return;
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            if (inMenu && _ownArrows(at)) return;
            e.preventDefault();
            const stops = _menuStops(), i = stops.indexOf(at);
            const next = i < 0 ? stops.find(el => el.matches('.tw-menu-item, .tw-panel-back'))
                               : stops[Math.max(0, Math.min(stops.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
            next?.focus();
            return;
        }
        if (!inMenu) return;
        if (e.key === 'Enter' && at.matches('[data-fold]')) {       // a parent project: its name picks, as a click on it
            e.preventDefault();
            at.querySelector('[data-pick]')?.click();
        } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
            const row = at.closest('.tw-app-box')?.previousElementSibling || at;
            const open = row.getAttribute('aria-expanded');
            if (open === null || (open === 'true') === (e.key === 'ArrowRight')) return;
            e.preventDefault();
            row.focus();
            row.click();
        }
    }
    function closeMenu() {
        document.getElementById('tw-side-menu').classList.remove('open');
        document.getElementById('tw-menu-backdrop').classList.remove('open');
        document.getElementById('tw-logo-btn')?.focus();
    }

    // ── Event wiring ──────────────────────────────────────────────────────────
    function bindEvents() {
        function wireInput(inpId, clrId, stateKey) {
            const inp = document.getElementById(inpId);
            const clr = document.getElementById(clrId);
            if (!inp) return;
            let timer;
            inp.addEventListener('input', () => {
                clr.classList.toggle('vis', !!inp.value);
                clearTimeout(timer);
                timer = setTimeout(() => setState({ [stateKey]: inp.value }, { clientOnly: true }), DEBOUNCE);
            });
            // On Help, a typed filter takes you to the view on Enter or blur (change), not mid-word
            if (ON_LAYER) inp.addEventListener('change', () => {
                clearTimeout(timer);
                setState({ [stateKey]: inp.value }, { clientOnly: true });
                leaveHelp();
            });
            clr.addEventListener('click', () => {
                inp.value = '';
                clr.classList.remove('vis');
                setState({ [stateKey]: '' }, { clientOnly: true });
            });
        }

        wireInput('tw-filter-input',  'tw-filter-clear',  'filter');
        wireInput('tw-pri-input',     'tw-pri-clear',     'priority');
        wireInput('tw-project-input', 'tw-project-clear', 'project');
        wireInput('tw-tags-input',    'tw-tags-clear',    'tags');

        // Mode toggle + command mode
        document.getElementById('tw-mode-toggle')?.addEventListener('click', _toggleCmdMode);
        document.getElementById('tw-cmd-run')?.addEventListener('click', _runCmd);
        document.getElementById('tw-cmd-input')?.addEventListener('keydown', e => {
            if (e.key === 'Enter') { e.preventDefault(); _runCmd(); return; }
            if (e.key === 'Escape') { e.target.value = ''; _cmdHistPos = -1; _cmdHistDraft = ''; _hideCmdOutput(); return; }
            if (e.key === 'ArrowUp') {
                e.preventDefault();
                if (!_cmdHistory.length) return;
                if (_cmdHistPos === -1) { _cmdHistDraft = e.target.value; _cmdHistPos = _cmdHistory.length; }
                if (_cmdHistPos > 0) e.target.value = _cmdHistory[--_cmdHistPos];
                return;
            }
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                if (_cmdHistPos === -1) return;
                _cmdHistPos++;
                e.target.value = _cmdHistPos < _cmdHistory.length ? _cmdHistory[_cmdHistPos] : (_cmdHistDraft || '');
                if (_cmdHistPos >= _cmdHistory.length) _cmdHistPos = -1;
                return;
            }
        });

        // Logo → side menu
        document.getElementById('tw-logo-btn').addEventListener('click', openMenu);
        document.getElementById('tw-menu-backdrop').addEventListener('click', closeMenu);
        document.querySelector('.tw-menu-header').addEventListener('click', closeMenu);
        document.getElementById('tw-side-menu').addEventListener('click', e => {
            if (e.target.closest('#tw-panel-back')) { closePanel(); return; }
            const item = e.target.closest('.tw-menu-item');
            if (!item) return;
            const action = item.dataset.menu;
            if (action === 'sync') {
                closeMenu();
                openSyncDialog();
            } else if (action === 'about')    { openAboutPanel();    }
            else if (action === 'projects')   { openProjectsPanel(); }
            else if (action === 'tags')       { openTagsPanel();     }
            else if (action === 'stats')      { openStatsPanel();    }
            else if (action === 'history')    { closeMenu(); openHistory(); }
            else if (action === 'apps')       { openAppsPanel();     }
            else if (action === 'settings')   { openSettingsPanel(); }
            else if (action === 'terminal')   { closeMenu(); openTerminal(); }
            else if (action === 'help')       { closeMenu(); openHelp(); }
            else closeMenu();
        });
        document.getElementById('tw-menu-nb').addEventListener('click', e => {
            e.preventDefault(); e.stopPropagation(); closeMenu(); goNbWeb();
        });
        document.getElementById('tw-menu-stop').addEventListener('click', e => {
            e.stopPropagation(); _serverControl('stop');
        });
        _addSiblingItem();
        fetch('api/station').then(r => r.json()).then(d => {
            const el = document.getElementById('tw-menu-station');
            if (el) el.textContent = d.station || '';
            document.documentElement.classList.toggle('tw-station', !!d.station);   // cards' history link
        }).catch(() => {});

        document.addEventListener('keydown', _menuKey);
        document.getElementById('tw-side-menu').addEventListener('focusin', e => { _menuAt = _menuId(e.target); });
        new MutationObserver(_menuKeepPlace).observe(document.getElementById('tw-panel-body'), { childList: true, subtree: true });

        // Brand text → the Dashboard; on it, a forced refresh (bypass cache) with a blink
        document.getElementById('tw-brand').addEventListener('click', () => {
            if (ON_LAYER || activePage() !== 'dashboard') { openDashboard(); return; }
            const btn = document.getElementById('tw-brand');
            btn.classList.add('blinking');
            btn.addEventListener('animationend', () => btn.classList.remove('blinking'), { once: true });
            // Empty the task cache so the view always hits the server
            TW.store.invalidate();
            document.dispatchEvent(new CustomEvent('tw-filter-change', { detail: getState() }));
            document.dispatchEvent(new CustomEvent('tw-show-notification',
                { detail: { message: 'Refreshed', type: 'success' } }));
        });

        // On Help, Add (the button or a) opens the dialog on the view you came from
        if (ON_LAYER) document.addEventListener('tw-open-add', () => leaveHelp('?add=1'));
        // ?add=1 (Help's Add, the Firefox extension's shortcut): open the Add dialog once the
        // page's editor is built (every view builds it on DOMContentLoaded)
        else if (new URLSearchParams(location.search).get('add') === '1') {
            const q = new URLSearchParams(location.search);
            q.delete('add');
            history.replaceState(null, '', location.pathname + (q.toString() ? '?' + q : '') + location.hash);
            window.addEventListener('load', () =>
                setTimeout(() => document.dispatchEvent(new CustomEvent('tw-open-add')), 300));
        }

        // ?apps=<name> (Back from an app's README): Menu → Apps again, open at that app
        const appsAt = ON_LAYER ? null : new URLSearchParams(location.search).get('apps');
        if (appsAt !== null) {
            const q = new URLSearchParams(location.search);
            q.delete('apps');
            history.replaceState(null, '', location.pathname + (q.toString() ? '?' + q : '') + location.hash);
            window.addEventListener('load', () => { openMenu(); openAppsPanel(appsAt); });
        }

        // Count + add area → open add dialog; a double tap is one tap (the editor also
        // ignores an Add while one is open or opening)
        let _addTapAt = 0;
        document.getElementById('tw-add-area').addEventListener('click', () => {
            const now = Date.now();
            if (now - _addTapAt < 700) return;
            _addTapAt = now;
            document.dispatchEvent(new CustomEvent('tw-open-add'));
        });

        // Context buttons
        document.getElementById('tw-ctx-btns').addEventListener('click', e => {
            const b = e.target.closest('.tw-ctx-btn');
            if (b) setState({ context: b.dataset.ctx });
        });

        // Status buttons
        document.getElementById('tw-status-btns').addEventListener('click', e => {
            const b = e.target.closest('.tw-status-btn');
            if (b) setState({ statuses: [b.dataset.status] });
        });
    }

    // ── Init ──────────────────────────────────────────────────────────────────
    function init() {
        const style = document.createElement('style');
        style.textContent = CSS;
        document.head.appendChild(style);
        document.querySelectorAll('[data-tw-spinner]').forEach(el => el.prepend(spinner(el.dataset.twSpinner)));

        const state    = getState();
        const active   = activePage();
        const contexts = ss(CTX_KEY) || [];

        // Nav bar
        const navBar = document.createElement('div');
        navBar.id = 'tw-nav-bar';
        navBar.innerHTML = buildNavBar(active);

        // Button bar
        const btnBar = document.createElement('div');
        btnBar.id = 'tw-btn-bar';
        btnBar.innerHTML = buildBtnBar(state, contexts, active);

        // Filter summary bar (hidden until a filter is active)
        const filterBar = document.createElement('div');
        filterBar.id = 'tw-filter-bar';

        // Side menu + backdrop
        const sideMenu = document.createElement('div');
        sideMenu.id = 'tw-side-menu';
        sideMenu.innerHTML =
            `<div class="tw-menu-header">` +
                `<img src="logo-192.png" alt="tw-web">` +
                `<span>tw-web</span>` +
                `<span id="tw-cache-ver"></span>` +
                `<button type="button" id="tw-update-pill" style="display:none"></button>` +
            `</div>` +
            `<nav class="tw-menu-items" id="tw-menu-list">` +
                MENU_ITEMS.map(item =>
                    `<button class="tw-menu-item" data-menu="${item.toLowerCase()}">${item}</button>`
                ).join('') +
            `</nav>` +
            // as nb-web's footer (djp 2026-11-05): this station, the way to nb-web, Stop
            `<footer id="tw-menu-footer">` +
                `<span id="tw-menu-station" title="This station (gittw.device)"></span>` +
                `<a id="tw-menu-nb" href="#" title="nb-web (N)" hidden>nb-web</a>` +
                `<button type="button" id="tw-menu-stop" title="Stop this tw-web server">Stop</button>` +
            `</footer>` +
            `<div id="tw-menu-panel" class="tw-menu-panel">` +
                `<div class="tw-panel-header">` +
                    `<button id="tw-panel-back" class="tw-panel-back">← Back</button>` +
                    `<span id="tw-panel-title" class="tw-panel-title"></span>` +
                `</div>` +
                `<div id="tw-panel-body" class="tw-panel-body"></div>` +
            `</div>`;

        // Under the menu logo: tw-web's version (the app cache's number as its tooltip), and the
        // update pill when the server has fetched newer commits (_checkVersion)
        if ('caches' in window) {
            caches.keys().then(keys => {
                const v = keys.find(k => k.startsWith('tw-web-v'));
                const el = document.getElementById('tw-cache-ver');
                if (el) el.title = v ? 'app cache ' + v.replace('tw-web-', '') : '';
            }).catch(() => {});
        }
        sideMenu.querySelector('#tw-update-pill').addEventListener('click', e => {   // not in the page yet
            e.stopPropagation();          // the header itself is a button
            _applyUpdate();
        });
        _checkVersion();

        const backdrop = document.createElement('div');
        backdrop.id = 'tw-menu-backdrop';

        const cmdOutput = document.createElement('div');
        cmdOutput.id = 'tw-cmd-output';

        // Insert order: navBar first → btnBar → filterBar → cmdOutput → sideMenu → backdrop
        [backdrop, sideMenu, cmdOutput, filterBar, btnBar, navBar].forEach(el =>
            document.body.insertBefore(el, document.body.firstChild));

        // The sticky nav bar's height, for what sticks below it (.list-sidebar, the Calendar's sticky rows):
        // measured here on every page, not guessed; the pages' CSS falls back to the 50px it is above BP.bars
        // The button bar's too: it sticks on the Dashboard, with the bar about the past under it.
        for (const [bar, name] of [[navBar, '--tw-nav-h'], [btnBar, '--tw-btn-h']])
            new ResizeObserver(() => document.documentElement.style.setProperty(name, bar.offsetHeight + 'px')).observe(bar);

        // Sync dialog — appended to body, managed entirely by nav.js
        const syncDlg = document.createElement('div');
        syncDlg.id = 'tw-sync-dialog';
        syncDlg.className = 'sync-dialog-backdrop';
        syncDlg.style.display = 'none';
        syncDlg.innerHTML =
            `<div class="sync-dialog">` +
                `<div class="sync-dialog-header">` +
                    `<span>Sync</span>` +
                    `<button id="tw-sync-close" class="sync-dialog-close">×</button>` +
                `</div>` +
                `<div class="sync-dialog-body">` +
                    `<input type="text" id="tw-sync-comment" class="sync-comment-input" placeholder="Comment (optional)">` +
                    `<div id="tw-sync-method" class="sync-method"></div>` +
                    `<div id="tw-sync-changes" class="sync-changes"></div>` +
                    `<div class="sync-btn-row">` +
                        `<button id="tw-sync-now" class="sync-now-btn">Sync Now</button>` +
                        `<button id="tw-sync-log" class="sync-secondary-btn">Show Log</button>` +
                        `<button id="tw-sync-undo" class="sync-secondary-btn sync-undo-btn">Undo</button>` +
                    `</div>` +
                    `<pre id="tw-sync-output" class="sync-output" style="display:none"></pre>` +
                `</div>` +
            `</div>`;
        document.body.appendChild(syncDlg);

        // Notification toast — single shared element for all pages
        const notifEl = document.createElement('div');
        notifEl.id = 'tw-notification';
        notifEl.className = 'notification';
        notifEl.innerHTML =
            `<span id="tw-notif-text" style="flex:1;white-space:pre-line"></span>` +
            `<button class="notif-close" id="tw-notif-close">×</button>`;
        document.body.appendChild(notifEl);
        notifEl.querySelector('#tw-notif-close').addEventListener('click', () =>
            notifEl.classList.remove('show'));
        document.addEventListener('tw-show-notification', e =>
            showNotification(e.detail.message, e.detail.type));

        // Restore count from last visit immediately (before API returns)
        const savedCount = sessionStorage.getItem(COUNT_KEY);
        if (savedCount) {
            const el = document.getElementById('tw-count');
            if (el) el.textContent = savedCount;
        }

        _applyState(state);
        _updateFilterBar(state);
        bindEvents();

        // Virtual tags: fetch when the tags input names one; refresh as views render
        document.addEventListener('tw-filter-change', _syncVtags);
        document.addEventListener('tw-tasks-loaded', _syncVtags);
        _syncVtags();

        // Sync status indicator
        pollSyncStatus();
        setInterval(pollSyncStatus, 60_000);
        window.twPollSyncStatus = pollSyncStatus;

        // Background: refresh context list, update buttons if changed
        fetchContexts().catch(() => ({ names: [], filters: {} })).then(({ names, filters }) => {
            ss(CTX_KEY, names);
            ss(CTX_FILT_KEY, filters);
            if (JSON.stringify(names) !== JSON.stringify(contexts)) {
                const ctxDiv = document.getElementById('tw-ctx-btns');
                if (ctxDiv) ctxDiv.innerHTML = buildCtxBtns(getState(), names);
                _applyState(getState());
            }
            _updateFilterBar(getState());   // refresh with real context expressions
        });

        // Background: fetch notification timeout, nb-web's address for the N key, task's priority order and indicators
        fetch('api/config').then(r => r.json()).then(d => {
            window.twNotifTimeout = (d.notification_timeout != null) ? d.notification_timeout : 3000;
            _siblingHref = _siblingUrl((d.annotation_launchers || {}).nb);
            _addSiblingItem();
            if (typeof TW === 'undefined' || !TW.sort) return;
            const changed = [TW.sort.setPriorities(d.priority_values), TW.indicators.set(d.indicators),
                             TW.indicators.setTags(d.tag_indicators)];
            if (changed.some(Boolean)) {
                document.dispatchEvent(new CustomEvent('tw-filter-change',
                    { detail: { ...getState(), clientOnly: true } }));
            }
        }).catch(() => { window.twNotifTimeout = 3000; });
    }

    function updateSyncIndicator(changes) {
        const logo    = document.querySelector('.tw-logo');
        const logoBtn = document.getElementById('tw-logo-btn');
        const syncBtn = document.querySelector('.tw-menu-item[data-menu="sync"]');
        if (changes > 0) {
            logo?.classList.add('sync-pending');
            logoBtn?.setAttribute('title', `${changes} file${changes !== 1 ? 's' : ''} changed — Menu`);
            syncBtn?.classList.add('sync-pending');
            if (syncBtn) syncBtn.textContent = `Sync (${changes} file${changes !== 1 ? 's' : ''} changed)`;
        } else {
            logo?.classList.remove('sync-pending');
            logoBtn?.setAttribute('title', 'Menu');
            syncBtn?.classList.remove('sync-pending');
            if (syncBtn) syncBtn.textContent = 'Sync';
        }
    }

    async function pollSyncStatus() {
        try {
            const r = await fetch('api/sync/status');
            const d = await r.json();
            updateSyncIndicator(d.changes || 0);
        } catch {}
    }

    async function fetchContexts() {
        try {
            const r = await fetch('api/contexts');
            const d = await r.json();
            if (d.success) return { names: d.contexts || [], filters: d.filters || {} };
        } catch {}
        return { names: [], filters: {} };
    }

    // ── Panel system ─────────────────────────────────────────────────────────
    let _panelOf = '';
    function openPanel(title) {
        const again = _panelOf === title.toLowerCase() && document.getElementById('tw-menu-panel').classList.contains('open');
        _panelOf = title.toLowerCase();
        document.getElementById('tw-menu-list').style.display  = 'none';
        document.getElementById('tw-panel-title').textContent  = title;
        document.getElementById('tw-panel-body').innerHTML     =
            `<div class="tw-panel-loading">${spinnerHTML('Loading', { small: true })}Loading…</div>`;
        document.getElementById('tw-menu-panel').classList.add('open');
        if (_kbNav && !again) document.getElementById('tw-panel-back').focus();     // again: _menuKeepPlace
    }
    function closePanel() {
        document.getElementById('tw-menu-list').style.display  = '';
        document.getElementById('tw-menu-panel').classList.remove('open');
        // Clear panel body so unsubmitted forms don't trigger browser reload warnings
        const pb = document.getElementById('tw-panel-body');
        if (pb) pb.textContent = '';
        // The keyboard is back on the heading it came from
        if (_kbNav && _menuIsOpen()) document.querySelector(`.tw-menu-item[data-menu="${_panelOf}"]`)?.focus();
    }
    function panelBody() { return document.getElementById('tw-panel-body'); }

    // ── About panel ───────────────────────────────────────────────────────────
    function openAboutPanel() {
        openPanel('About');
        panelBody().innerHTML =
            `<div class="tw-about-section">` +
                `<h3>Taskwarrior</h3>` +
                `<p>A powerful, free, open-source command-line task manager for Linux, macOS, and Windows.</p>` +
                `<a href="https://taskwarrior.org" target="_blank">taskwarrior.org →</a>` +
                `<a href="https://taskwarrior.org/docs/" target="_blank">Documentation →</a>` +
                `<a href="https://taskwarrior.org/support/" target="_blank">Support & community →</a>` +
            `</div>` +
            `<div class="tw-about-section">` +
                `<h3>tw-web</h3>` +
                `<p>A lightweight PWA web interface for Taskwarrior 2.6.x — List, Kanban, Agenda, Calendar and Dashboard views, with drag-and-drop scheduling and full CRUD.</p>` +
                `<p>Part of the <strong style="color:rgba(255,255,255,0.9)">awesome-taskwarrior</strong> fleet.</p>` +
                `<a href="https://github.com/linuxcaffe/tw-web" target="_blank">GitHub: linuxcaffe/tw-web →</a>` +
            `</div>` +
            `<div class="tw-about-section">` +
                `<h3>Required UDAs</h3>` +
                `<p style="font-family:monospace;font-size:12px;color:rgba(255,255,255,0.6);line-height:1.9">` +
                    `uda.state.type=string<br>` +
                    `uda.priority.values=1,2,H,3,4,M,,5,6,L` +
                `</p>` +
            `</div>`;
    }

    // ── Apps panel: the awesome-taskwarrior fleet, as `tw -l --json` tells it (/api/apps) ──
    // Install, Update and Remove run the real tw in the console; tw-web installs nothing itself.
    const TW_INSTALL = 'curl -fsSL https://raw.githubusercontent.com/linuxcaffe/awesome-taskwarrior/main/install.sh | bash';
    const APP_STATUS = {
        installed:  ['●', 'Installed'],
        update:     ['↑', 'Update available'],
        'not-here': ['◐', 'Installed, not at work on this station'],
        unlisted:   ['?', 'Installed, not in the registry'],
        available:  ['○', 'Not installed'],
    };

    function _noTwHTML(d) {
        const why = d.tw
            ? `<p>This list needs <b>tw ${esc(d.need)}</b> or later; tw ${esc(d.tw)} is installed. The same line updates it:</p>`
            : `<p><b>tw</b> is the package manager for awesome-taskwarrior: hooks, reports, scripts and apps ` +
              `made for Taskwarrior. With it installed, they're listed here, to install, update and remove.</p>` +
              `<p>To install it, run this in a terminal:</p>`;
        return `<div class="tw-app-none">${why}<pre>${esc(TW_INSTALL)}</pre>` +
            `<button type="button" class="tw-app-act" data-app-copy>Copy</button>` +
            `<p style="margin-top:10px"><a href="https://github.com/linuxcaffe/awesome-taskwarrior" target="_blank" rel="noopener noreferrer">awesome-taskwarrior on GitHub →</a></p></div>`;
    }

    function _appBoxHTML(a) {
        const versions = a.status === 'update' ? `${a.installed} → ${a.version}` : (a.installed || a.version || '');
        const act = (flag, label) => `<button type="button" class="tw-app-act" data-app-act="${flag}">` +
            `${label} <code>tw ${flag} ${esc(a.name)}</code></button>`;
        const self = a.name === 'tw-web';      // removing it would take this page away; its update is the pill
        let links = '';
        if (a.readme) links += `<a href="help.html#apps/${encodeURIComponent(a.name)}">README</a>`;
        else if (a.repo) links += `<a href="${esc(a.repo)}#readme" target="_blank" rel="noopener noreferrer">README</a>`;
        if (a.repo) links += `<a href="${esc(a.repo)}" target="_blank" rel="noopener noreferrer">GitHub</a>`;
        return (a.description ? `<p>${esc(a.description)}</p>` : '') +
            `<p class="tw-app-dim">${[a.type, versions, APP_STATUS[a.status]?.[1]].filter(Boolean).map(esc).join(' · ')}</p>` +
            (a.notes || []).map(n => `<p class="tw-app-dim tw-app-note">${esc(n)}</p>`).join('') +
            (a.tags?.length ? `<p class="tw-app-dim">${a.tags.map(esc).join(', ')}</p>` : '') +
            (a.files?.length ? `<div class="tw-app-dim tw-app-files">${a.files.map(([f, type]) => `<div>${esc(f)} (${esc(type)})</div>`).join('')}</div>` : '') +
            (links ? `<p>${links}</p>` : '') +
            (self ? '<p class="tw-app-dim">tw-web updates itself: the pill under the logo.</p>' :
                (a.installed ? '' : act('-I', 'Install')) +
                (a.status === 'update' ? act('-u', 'Update') : '') +
                (a.installed ? act('-r', 'Remove') : ''));
    }

    // name: the app whose box to open (a README's Back)
    async function openAppsPanel(name) {
        openPanel('Apps');
        const body = panelBody();
        const view = body.appendChild(document.createElement('div'));   // gone when another panel opens
        let d;
        try { d = await (await fetch('api/apps', { cache: 'no-store' })).json(); }
        catch (e) { d = { success: false, error: TW.api.networkError(e) }; }
        if (!view.isConnected) return;
        body.replaceChildren(view);
        if (!d.success) { view.innerHTML = `<div class="tw-panel-error">${esc(d.error || 'Failed to load apps')}</div>`; return; }
        if (!d.usable) {
            view.innerHTML = _noTwHTML(d);
            view.querySelector('[data-app-copy]').addEventListener('click', async () => {
                try { await navigator.clipboard.writeText(TW_INSTALL); showNotification('Copied', 'success'); }
                catch { showNotification("Couldn't copy: select the line instead", 'error'); }   // no clipboard over plain http
            });
            return;
        }
        view.innerHTML =
            (d.registry ? '' : `<div class="tw-app-none">Can't reach the registry: only what's installed is listed.</div>`) +
            d.apps.map((a, i) => {
                const [mark, says] = APP_STATUS[a.status] || ['', a.status];
                return `<button type="button" class="tw-pick-item tw-app-row" data-app="${i}" aria-expanded="false" title="${esc(says)}">` +
                    `<span class="tw-app-mark ${esc(a.status)}" aria-label="${esc(says)}">${mark}</span>${esc(a.name)}</button>`;
            }).join('');
        view.addEventListener('click', e => {
            // A click in the open box, not on a link or button nor selecting text, closes it like its row
            const inBox = !e.target.closest('a, button') && e.target.closest('.tw-app-box');
            if (inBox && String(getSelection())) return;
            const row = inBox ? inBox.previousElementSibling : e.target.closest('.tw-app-row');
            if (row) {
                const wasOpen = row.getAttribute('aria-expanded') === 'true';
                view.querySelector('.tw-app-box')?.remove();
                view.querySelectorAll('.tw-app-row').forEach(r => r.setAttribute('aria-expanded', 'false'));
                if (wasOpen) return;
                row.setAttribute('aria-expanded', 'true');
                const box = document.createElement('div');
                box.className = 'tw-app-box';
                box.dataset.app = row.dataset.app;
                box.innerHTML = _appBoxHTML(d.apps[+row.dataset.app]);
                row.after(box);
                box.scrollIntoView({ block: 'nearest' });
                return;
            }
            const link = e.target.closest('a');
            if (link) { closeMenu(); return; }
            const btn = e.target.closest('[data-app-act]');
            if (!btn) return;
            const a = d.apps[+btn.closest('.tw-app-box').dataset.app], flag = btn.dataset.appAct;
            // tw -r asks nothing before it removes
            if (flag === '-r' && !confirm(`Remove ${a.name}?\n\ntw -r ${a.name}`)) return;
            closeMenu();
            closePanel();       // the list is read again when it's next opened
            openPty(`${flag} ${a.name}`, { kind: 'tw', autoClose: false });
        });
        const at = name ? d.apps.findIndex(a => a.name === name) : -1;
        if (at >= 0) view.querySelector(`.tw-app-row[data-app="${at}"]`).click();
    }

    // ── Terminal launch ───────────────────────────────────────────────────────
    async function openTerminal(cmd) {
        openPty(cmd || '');
    }
    // kind: 'shell' for a hook's spooled command line (CONVENTIONS §3), 'task' for a task command.
    // The pane stays open after it runs, so the result can be read.
    function offerTerminal(cmd, { kind = 'shell', title = 'Action queued — run in terminal?' } = {}) {
        // Remove any existing offer first
        document.getElementById('tw-terminal-offer')?.remove();

        const el = document.createElement('div');
        el.id = 'tw-terminal-offer';
        el.innerHTML =
            `<div id="tw-terminal-offer-body">` +
                `<div id="tw-terminal-offer-title">${esc(title)}</div>` +
                `<div id="tw-terminal-offer-cmd">${esc(kind === 'task' ? 'task ' + cmd : cmd)}</div>` +
                `<div id="tw-terminal-offer-actions">` +
                    `<button class="tw-offer-btn tw-offer-btn-run">▶ Open in terminal</button>` +
                    `<button class="tw-offer-btn tw-offer-btn-dismiss">Dismiss</button>` +
                `</div>` +
            `</div>`;

        el.querySelector('.tw-offer-btn-run').addEventListener('click', () => {
            el.remove();
            openPty(cmd, { kind, autoClose: false });
        });
        el.querySelector('.tw-offer-btn-dismiss').addEventListener('click', () => el.remove());
        document.body.appendChild(el);
    }

    // Expose for page scripts (e.g. to retry a timed-out command in terminal)
    window.twTerminal = { open: openTerminal, offerTerminal };

    // ── Project tree (the Projects panel and the inline sidebar) ──────────────
    // Rows for each project, indented by depth; a parent folds from its arrow area and picks
    // from its label. Returns '' when there are no projects.
    function _projectTreeHtml(allProjects, collapsed, current) {
        if (!allProjects.length) return '';
        const names = allProjects.map(p => p.name);
        let html = `<div class="tw-pick-section-label">Projects</div>`;
        allProjects.forEach(({ name, count }) => {
            const parts    = name.split('.');
            const depth    = parts.length - 1;
            const label    = parts[parts.length - 1];
            const pad      = 16 + depth * 12;
            const isParent = names.some(n => n.startsWith(name + '.'));
            const isColl   = collapsed.has(name);
            const hidden   = parts.some((_, i) => i > 0 && collapsed.has(parts.slice(0, i).join('.')));
            if (hidden) return;
            const arrow = isParent
                ? `<span class="tw-proj-arrow">${isColl ? '▶' : '▼'}</span>`
                : `<span class="tw-proj-arrow"></span>`;
            const badge = count ? `<span class="tw-proj-count">${count}</span>` : '';
            // Parent: data-fold on button, data-pick on label only (so left area folds, text picks)
            // Non-parent: data-pick on button as usual
            if (isParent) {
                html += `<button class="tw-pick-item${current === name ? ' active' : ''}" ` +
                        `data-fold="${esc(name)}" aria-expanded="${!isColl}" style="padding-left:${pad}px" title="${esc(name)}">` +
                        `${arrow}<span class="tw-proj-label" data-pick="${esc(name)}">${esc(label)}</span>${badge}</button>`;
            } else {
                html += `<button class="tw-pick-item${current === name ? ' active' : ''}" ` +
                        `data-pick="${esc(name)}" style="padding-left:${pad}px" title="${esc(name)}">` +
                        `${arrow}<span class="tw-proj-label">${esc(label)}</span>${badge}</button>`;
            }
        });
        return html;
    }

    // ── Projects panel ────────────────────────────────────────────────────────
    async function openProjectsPanel(mode) {
        if (!mode || mode === 'count') mode = localStorage.getItem('tw-proj-mode') || 'active';
        localStorage.setItem('tw-proj-mode', mode);
        openPanel('Projects');
        const body = panelBody();

        let collapsed;
        try { collapsed = new Set(JSON.parse(localStorage.getItem('tw-proj-collapsed') || '[]')); }
        catch { collapsed = new Set(); }
        function saveCollapsed() {
            localStorage.setItem('tw-proj-collapsed', JSON.stringify([...collapsed]));
        }

        function render(allProjects) {
            const state = getState();

            let html =
                `<div class="tw-toggle-bar">` +
                    `<button class="tw-toggle-btn${mode === 'active' ? ' active' : ''}" data-mode="active">active</button>` +
                    `<button class="tw-toggle-btn${mode === 'all'    ? ' active' : ''}" data-mode="all">all</button>` +
                    `<span class="tw-proj-total">${allProjects.length}</span>` +
                `</div>` +
                `<button class="tw-pick-item${!state.project ? ' active' : ''}" data-pick="">` +
                    `<span class="tw-proj-label">All projects</span></button>` +
                `<button class="tw-pick-item${state.project === '.none:' ? ' active' : ''}" data-pick=".none:">` +
                    `<span class="tw-proj-label">No project</span></button>`;

            html += _projectTreeHtml(allProjects, collapsed, state.project) ||
                    `<div class="tw-panel-loading">No projects found</div>`;
            body.innerHTML = html;
        }

        try {
            const r = await fetch('api/projects' + (mode === 'all' ? '' : '?active=1'));
            const d = await r.json();
            const projects = (d.projects || []).filter(p => p && p.name);
            render(projects);

            body.onclick = e => {
                const tog = e.target.closest('[data-mode]');
                if (tog) { openProjectsPanel(tog.dataset.mode); return; }
                // Label click on a parent row → pick, not fold
                const lbl = e.target.closest('.tw-proj-label[data-pick]');
                if (lbl) {
                    setState({ project: lbl.dataset.pick }, { clientOnly: true });
                    closeMenu();
                    return;
                }
                // Click anywhere else on a foldable row → fold
                const foldBtn = e.target.closest('[data-fold]');
                if (foldBtn) {
                    const name = foldBtn.dataset.fold;
                    if (collapsed.has(name)) collapsed.delete(name); else collapsed.add(name);
                    saveCollapsed();
                    render(projects);
                    return;
                }
                // Non-parent button → pick
                const btn = e.target.closest('[data-pick]');
                if (!btn) return;
                setState({ project: btn.dataset.pick }, { clientOnly: true });
                closeMenu();
            };
        } catch { body.innerHTML = '<div class="tw-panel-error">Failed to load projects</div>'; }
    }

    // ── Virtual tags (+DUE, -BLOCKED…) ────────────────────────────────────────
    // Not in the export, so task says which tasks have them (/api/vtags). The answer is cached
    // in TW.store ('vtags', 30 s; every write empties it) and handed to TW.filter. Runs whenever
    // the filter changes or a view renders; it fetches only when the tags input uses a virtual
    // tag whose answer is missing or stale, then re-renders. Pages without TW.filter skip it.
    let _vtLast = null;     // the last answer, any age: names and descriptions for the sidebar
    let _vtBusy = false;
    async function _syncVtags() {
        if (_vtBusy || typeof TW === 'undefined' || !TW.filter) return;
        if (!_vtLast) {
            _vtLast = TW.store.read('vtags', () => true, Infinity);
            if (_vtLast) TW.filter.setVirtual(_vtLast);
        }
        const fresh  = TW.store.read('vtags', () => true);
        const tagsIn = getState().tags || '';
        // Before the names are known, any upper-case word may be one (the server ignores the rest)
        const needed = _vtLast ? TW.filter.virtualTerms(tagsIn, _vtLast)
                               : tagsIn.split(/[\s,:+\-.]+/).filter(w => /^[A-Z]+$/.test(w));
        if (_vtLast && needed.every(n => fresh && n in fresh.sets)) return;
        _vtBusy = true;
        try {
            const d = await TW.api.get('api/vtags?match=' + encodeURIComponent(needed.join(',')));
            if (!d.success) { console.warn('virtual tags:', d.error); return; }
            const first = !_vtLast;
            _vtLast = { names: d.names, tags: d.tags, sets: d.uuids || {} };
            TW.store.save('vtags', _vtLast);
            TW.filter.setVirtual(_vtLast);
            document.dispatchEvent(new CustomEvent('tw-vtags-loaded'));
            if (needed.length || (first && TW.filter.virtualTerms(tagsIn, _vtLast).length)) {
                document.dispatchEvent(new CustomEvent('tw-filter-change',
                    { detail: { ...getState(), clientOnly: true } }));
            }
        } catch (e) {
            console.warn('virtual tags:', e);
        } finally {
            _vtBusy = false;
        }
    }

    // ── Tags panel ────────────────────────────────────────────────────────────
    // The virtual tags' names and descriptions, for the virtual mode on any page
    async function _vtEnsureNames() {
        if (_vtLast) return;
        if (typeof TW !== 'undefined' && TW.filter) return _syncVtags();
        try {
            const d = await fetch('api/vtags').then(r => r.json());
            if (d.success && !_vtLast) _vtLast = { names: d.names, tags: d.tags, sets: {} };
        } catch {}
    }

    // The tags the input asks for (TW.filter's reading where the page has it)
    function _tagTerms(input) {
        if (typeof TW !== 'undefined' && TW.filter) return TW.filter.tagTerms(input);
        return (input || '').split(',').map(t => t.trim()).filter(Boolean);
    }
    function _countTagsFromTasks(tasks) {
        const c = {};
        (tasks || []).forEach(t => {
            (t.tags || []).forEach(tag => {
                if (tag) c[tag] = (c[tag] || 0) + 1;
            });
        });
        return c;
    }

    // Shared tag-render helper (used by both panel and sidebar). Modes: active and all list real
    // tags; virtual lists task's virtual tags (man task's list, less the deprecated CHILD/PARENT)
    // with their descriptions as tooltips, no counts.
    function _renderTagList(container, tagCounts, mode, selTags, curState, onMode, onPick) {
        const tags = Object.keys(tagCounts).sort((a, b) => {
            const d = (tagCounts[b]||0) - (tagCounts[a]||0);
            return d !== 0 ? d : a.localeCompare(b);
        });
        const vtags = (_vtLast?.tags || []).filter(t => !t.deprecated);
        const btn = m => `<button class="tw-toggle-btn${mode===m?' active':''}" data-mode="${m}">${m}</button>`;
        let html =
            `<div class="tw-toggle-bar">` + btn('active') + btn('all') + btn('virtual') +
                `<span class="tw-proj-total">${mode === 'virtual' ? vtags.length : tags.length}</span>` +
            `</div>` +
            `<button class="tw-pick-item${!curState.tags?' active':''}" data-pick=""><span class="tw-proj-label">All tags</span></button>` +
            `<button class="tw-pick-item${curState.tags==='.none:'?' active':''}" data-pick=".none:"><span class="tw-proj-label">No tags</span></button>`;
        if (mode === 'virtual') {
            vtags.forEach(t => {
                html += `<button class="tw-pick-item${selTags.includes(t.name)?' active':''}" data-pick="${esc(t.name)}" title="${esc(t.description)}">` +
                        `<span class="tw-proj-label">+${esc(t.name)}</span></button>`;
            });
        } else if (tags.length) {
            html += `<div class="tw-pick-section-label">Tags</div>`;
            tags.forEach(t => {
                const count = tagCounts[t] || 0;
                const badge = count ? `<span class="tw-proj-count">${count}</span>` : '';
                html += `<button class="tw-pick-item${selTags.includes(t)?' active':''}" data-pick="${esc(t)}">` +
                        `<span class="tw-proj-label">+${esc(t)}</span>${badge}</button>`;
            });
        }
        container.innerHTML = html;
        container.onclick = e => {
            const tog = e.target.closest('[data-mode]'); if (tog) { onMode(tog.dataset.mode); return; }
            const btn = e.target.closest('[data-pick]'); if (btn) onPick(btn.dataset.pick);
        };
    }

    async function openTagsPanel(mode) {
        if (mode === undefined) mode = localStorage.getItem('tw-tags-mode') || 'active';
        localStorage.setItem('tw-tags-mode', mode);
        openPanel('Tags');
        const body = panelBody();
        let panelTagCounts = {};

        function renderPanel() {
            const state = getState();
            const sel   = _tagTerms(state.tags);
            _renderTagList(body, panelTagCounts, mode, sel, state,
                m => openTagsPanel(m),
                pick => { setState({ tags: pick }, { clientOnly: true }); closeMenu(); }
            );
        }

        async function loadPanel(m) {
            mode = m; localStorage.setItem('tw-tags-mode', mode);
            if (mode === 'all') {
                try {
                    const d = await fetch('api/tags?all=1').then(r => r.json());
                    panelTagCounts = d.counts || {};
                } catch { body.innerHTML = '<div class="tw-panel-error">Failed to load tags</div>'; return; }
            } else if (mode === 'virtual') {
                await _vtEnsureNames();
            } else {
                if (window._twLastTasks) panelTagCounts = _countTagsFromTasks(window._twLastTasks);
            }
            // active mode: use latest tw-tasks-loaded payload
            renderPanel();
        }

        // Active mode: refresh when tasks change while panel is open
        const onTasksLoaded = e => { if (mode === 'active') { panelTagCounts = _countTagsFromTasks(e.detail.tasks); renderPanel(); } };
        document.addEventListener('tw-tasks-loaded', onTasksLoaded);
        document.addEventListener('tw-vtags-loaded', renderPanel);
        // Clean up listener when panel closes (next openPanel call replaces body)
        const obs = new MutationObserver(() => {
            if (!document.contains(body)) {
                document.removeEventListener('tw-tasks-loaded', onTasksLoaded);
                document.removeEventListener('tw-vtags-loaded', renderPanel);
                obs.disconnect();
            }
        });
        obs.observe(document.body, { childList: true, subtree: true });

        // Seed active mode from last known tasks if available
        if (mode === 'active' && window._twLastTasks) panelTagCounts = _countTagsFromTasks(window._twLastTasks);
        await loadPanel(mode);
    }

    // ── Inline sidebars (List / Agenda pages) ────────────────────────────────
    async function initProjectsSidebar(container) {
        if (!container) return;
        let mode = localStorage.getItem('tw-proj-mode') || 'active';
        let allProjects = [];
        let sbCollapsed;
        try { sbCollapsed = new Set(JSON.parse(localStorage.getItem('tw-proj-collapsed') || '[]')); }
        catch { sbCollapsed = new Set(); }
        function saveSbCollapsed() {
            localStorage.setItem('tw-proj-collapsed', JSON.stringify([...sbCollapsed]));
        }

        function render() {
            const state = getState();
            let html =
                `<div class="tw-sb-label">Projects<span class="tw-proj-total">${allProjects.length}</span></div>` +
                `<div class="tw-toggle-bar">` +
                    `<button class="tw-toggle-btn${mode==='active'?' active':''}" data-mode="active">active</button>` +
                    `<button class="tw-toggle-btn${mode==='all'?' active':''}" data-mode="all">all</button>` +
                `</div>` +
                `<button class="tw-pick-item${!state.project?' active':''}" data-pick=""><span class="tw-proj-label">All projects</span></button>` +
                `<button class="tw-pick-item${state.project==='.none:'?' active':''}" data-pick=".none:"><span class="tw-proj-label">No project</span></button>`;
            html += _projectTreeHtml(allProjects, sbCollapsed, state.project);
            container.innerHTML = html;
        }

        async function load(m) {
            mode = m; localStorage.setItem('tw-proj-mode', mode);
            try {
                const d = await fetch('api/projects' + (mode==='all'?'':'?active=1')).then(r=>r.json());
                allProjects = (d.projects||[]).filter(p=>p&&p.name);
                render();
            } catch { container.innerHTML = '<div class="tw-panel-error">Failed to load</div>'; }
        }

        container.addEventListener('click', e => {
            const tog = e.target.closest('[data-mode]'); if (tog) { load(tog.dataset.mode); return; }
            const lbl = e.target.closest('.tw-proj-label[data-pick]');
            if (lbl) { setState({ project: lbl.dataset.pick }, { clientOnly: true }); return; }
            const fold = e.target.closest('[data-fold]');
            if (fold) {
                const n = fold.dataset.fold;
                if (sbCollapsed.has(n)) sbCollapsed.delete(n); else sbCollapsed.add(n);
                saveSbCollapsed(); render(); return;
            }
            const btn = e.target.closest('[data-pick]');
            if (btn) setState({ project: btn.dataset.pick }, { clientOnly: true });
        });
        document.addEventListener('tw-filter-change', render);
        await load(mode);
    }

    async function initTagsSidebar(container) {
        if (!container) return;
        let mode = localStorage.getItem('tw-tags-mode') || 'active';
        let tagCounts = {};  // tag → count

        function render() {
            const state = getState();
            const sel   = _tagTerms(state.tags);
            _renderTagList(container, tagCounts, mode, sel, state,
                m => load(m),
                pick => setState({ tags: pick }, { clientOnly: true })
            );
            // Prepend sidebar section label (panel version doesn't need it); the count moves up into it
            container.insertAdjacentHTML('afterbegin', `<div class="tw-sb-label">Tags</div>`);
            const total = container.querySelector('.tw-toggle-bar .tw-proj-total');
            if (total) container.firstElementChild.appendChild(total);
        }

        async function load(m) {
            mode = m; localStorage.setItem('tw-tags-mode', mode);
            if (mode === 'all') {
                try {
                    const d = await fetch('api/tags?all=1').then(r => r.json());
                    tagCounts = d.counts || {};
                    render();
                } catch { container.innerHTML = '<div class="tw-panel-error">Failed to load</div>'; }
            } else if (mode === 'virtual') {
                await _vtEnsureNames();
                render();
            } else {
                // active mode: seed from last known filtered tasks
                if (window._twLastTasks) tagCounts = _countTagsFromTasks(window._twLastTasks);
                render();
            }
        }

        // Active mode: re-derive counts from the current filtered task list
        document.addEventListener('tw-tasks-loaded', e => {
            window._twLastTasks = e.detail.tasks;
            if (mode === 'active') {
                tagCounts = _countTagsFromTasks(e.detail.tasks);
                render();
            }
        });

        document.addEventListener('tw-filter-change', render);
        document.addEventListener('tw-vtags-loaded', render);
        await load(mode);
    }

    // ── Stats panel ───────────────────────────────────────────────────────────
    async function openStatsPanel() {
        openPanel('Stats');
        const body = panelBody();
        try {
            const r = await fetch('api/stats');
            const d = await r.json();
            if (!d.success) throw new Error(d.error || 'failed');
            // Parse "Category    Value" lines, skip header + separator
            const rows = d.output.split('\n').reduce((acc, line) => {
                if (!line.trim() || /^─+$/.test(line.trim()) || /^Category/i.test(line.trim())) return acc;
                const m = line.match(/^(.+?)\s{2,}(.+)$/);
                if (m) acc.push([m[1].trim(), m[2].trim()]);
                return acc;
            }, []);
            if (!rows.length) { body.innerHTML = `<pre style="padding:12px;font-size:12px;color:rgba(255,255,255,0.7)">${esc(d.output)}</pre>`; return; }
            body.innerHTML =
                `<table class="tw-stats-table">` +
                rows.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('') +
                `</table>`;
        } catch (e) { body.innerHTML = `<div class="tw-panel-error">Failed to load stats: ${esc(String(e))}</div>`; }
    }

    // ── Settings panel ────────────────────────────────────────────────────────
    async function openSettingsPanel() {
        openPanel('Settings');
        const body = panelBody();
        let cfg;
        try {
            const r = await fetch('api/config');
            cfg = await r.json();
        } catch { body.innerHTML = '<div class="tw-panel-error">Failed to load settings</div>'; return; }

        // Which sections are expanded (persisted in localStorage)
        const OPEN_KEY = 'tw-settings-open';
        const openSections = new Set(JSON.parse(localStorage.getItem(OPEN_KEY) || '["general","terminal"]'));

        // ── DOM helpers ───────────────────────────────────────────────────────
        function _mk(tag, props = {}) {
            const el = document.createElement(tag);
            Object.entries(props).forEach(([k, v]) => {
                if (k === 'cls')   el.className  = v;
                else if (k === 'css')   el.style.cssText = v;
                else if (k === 'text')  el.textContent   = v;
                else                    el[k]            = v;
            });
            return el;
        }
        function _note(text) { return _mk('div', { cls: 'tw-settings-note', text }); }
        function _row(label, ...children) {
            const row = _mk('div', { cls: 'tw-settings-row stack' });
            row.appendChild(_mk('div', { cls: 'tw-settings-label', text: label }));
            children.forEach(c => row.appendChild(c));
            return row;
        }
        function _inp(id, type, props = {}) {
            const el = _mk('input', { ...props, id, type, cls: 'tw-settings-input' + (props.cls ? ' ' + props.cls : '') });
            return el;
        }
        function _sel(id, options, selected) {
            const el = _mk('select', { id, cls: 'tw-settings-input' });
            options.forEach(([val, label]) => {
                const opt = _mk('option', { value: val, text: label });
                if (val === selected) opt.selected = true;
                el.appendChild(opt);
            });
            return el;
        }

        // ── Collapsible section builder ───────────────────────────────────────
        function _section(key, title, buildFn) {
            const wrap  = _mk('div', { cls: 'tws-section' });
            const hdr   = _mk('button', { type: 'button', cls: 'tws-section-hdr' });
            const arrow = _mk('span',   { cls: 'tws-section-arrow', text: '▶' });
            const bd    = _mk('div');
            const isOpen = openSections.has(key);
            arrow.style.transform = isOpen ? 'rotate(90deg)' : '';
            bd.style.display      = isOpen ? '' : 'none';
            hdr.appendChild(arrow);
            hdr.appendChild(_mk('span', { text: title }));
            hdr.appendChild(_mk('span', { cls: 'tws-section-status' }));   // "Saved", or why not
            hdr.addEventListener('click', () => {
                const nowOpen = bd.style.display !== 'none';
                bd.style.display      = nowOpen ? 'none' : '';
                arrow.style.transform = nowOpen ? '' : 'rotate(90deg)';
                nowOpen ? openSections.delete(key) : openSections.add(key);
                try { localStorage.setItem(OPEN_KEY, JSON.stringify([...openSections])); } catch {}
            });
            buildFn(bd);
            wrap.appendChild(hdr);
            wrap.appendChild(bd);
            return wrap;
        }

        // ── Launcher row (fully DOM-built) ────────────────────────────────────
        function _launcherRow(label, cmd) {
            const row    = _mk('div', { cls: 'tw-settings-row', css: 'gap:6px;align-items:center;margin-bottom:6px;border:none' });
            const lInp   = _inp('', 'text', { cls: 'tws-launch-label', placeholder: 'label', value: label, css: 'width:80px;flex-shrink:0' });
            const cInp   = _inp('', 'text', { cls: 'tws-launch-cmd',   placeholder: 'command {value}', value: cmd, css: 'flex:1' });
            const delBtn = _mk('button', { type: 'button', cls: 'tws-launch-del', title: 'Remove',
                css: 'background:none;border:none;color:rgba(255,255,255,0.35);cursor:pointer;font-size:16px;padding:0 4px', text: '✕' });
            delBtn.addEventListener('click', () => { const sec = row.closest('.tws-section'); row.remove(); _saveSoon(sec, 0); });
            row.appendChild(lInp); row.appendChild(cInp); row.appendChild(delBtn);
            return row;
        }

        // ── Build form ────────────────────────────────────────────────────────
        body.textContent = '';
        const form = _mk('form', { id: 'tw-settings-form', autocomplete: 'off' });

        // Appearance
        form.appendChild(_section('appearance', 'Appearance', bd => {
            const cur = document.documentElement.getAttribute('data-theme') || '';
            const btn = _mk('button', { type: 'button', cls: 'tw-settings-input',
                text: cur === 'dark' ? '☀ Switch to light mode' : '☾ Switch to dark mode',
                css: 'cursor:pointer;text-align:left;width:auto' });
            btn.addEventListener('click', () => {
                const next = document.documentElement.getAttribute('data-theme') === 'dark' ? '' : 'dark';
                if (next) document.documentElement.setAttribute('data-theme', 'dark');
                else document.documentElement.removeAttribute('data-theme');
                localStorage.setItem('tw-theme', next);
                btn.textContent = next === 'dark' ? '☀ Switch to light mode' : '☾ Switch to dark mode';
            });
            bd.appendChild(_row('Page theme', btn));
            let at = '';
            try { at = localStorage.getItem(START_PAGE_KEY) || ''; } catch {}
            const start = _sel('tws-start-page', START_PAGES, at);
            start.addEventListener('change', e => {
                e.stopPropagation();    // this browser's own, like the theme: nothing for the server to save
                try { localStorage.setItem(START_PAGE_KEY, start.value); } catch {}
            });
            bd.appendChild(_row('Start page', start, _note('What tw-web opens on, in this browser')));
        }));

        // General
        form.appendChild(_section('general', 'General', bd => {
            const notif = _inp('tws-notif', 'number', { min: 0, step: 500, value: cfg.notification_timeout ?? 3000, css: 'width:90px' });
            bd.appendChild(_row('Notification timeout', notif, _note('ms — 0 = manual dismiss only')));
            const kanban = _inp('tws-kanban', 'text', { value: (cfg.kanban_columns || []).join(', ') });
            bd.appendChild(_row('Kanban columns', kanban, _note('Comma-separated, in order')));
            const auto = _mk('input', { type: 'checkbox', id: 'tws-sync-auto', checked: cfg.sync_auto !== false });
            bd.appendChild(_row('Sync automatically', auto,
                _note('With gittw: soon after the server starts, a minute after your last change, and every ' +
                      '15 minutes (5 after a failed try, as when offline). Changes from other stations show up by themselves.')));
        }));

        // Calendar
        form.appendChild(_section('calendar', 'Calendar', bd => {
            const calStart = _inp('tws-cal-start', 'time', { value: (cfg.cal_day_start || '06:00').slice(0,5), css: 'width:90px' });
            const calEnd   = _inp('tws-cal-end',   'time', { value: (cfg.cal_day_end   || '23:00').slice(0,5), css: 'width:90px' });
            const pair = _mk('div', { css: 'display:flex;gap:6px;align-items:center' });
            pair.appendChild(calStart);
            pair.appendChild(_mk('span', { css: 'color:rgba(255,255,255,0.3)', text: '–' }));
            pair.appendChild(calEnd);
            const dayRow = _mk('div', { cls: 'tw-settings-row stack' });
            dayRow.appendChild(_mk('div', { cls: 'tw-settings-label', text: 'Day start / end' }));
            dayRow.appendChild(pair);
            dayRow.appendChild(_note('Hours outside this range are shaded (the grid always shows all 24)'));
            bd.appendChild(dayRow);

            bd.appendChild(_row('Default view',
                _sel('tws-cal-view', [['timeGridWeek','Week'],['timeGridDay','Day'],['dayGridMonth','Month']], cfg.cal_default_view || 'timeGridWeek'),
                _note('Opening view for Calendar page')));

            // Zoom steps: three [row size, start hour] per view; the radio marks the one it opens at
            const ROWS = [['00:05:00','5 min'],['00:10:00','10 min'],['00:15:00','15 min'],
                          ['00:20:00','20 min'],['00:30:00','30 min'],['01:00:00','60 min']];
            ['week', 'day'].forEach(view => {
                const z = cfg.cal_zoom?.[view];
                if (!z) return;
                const row = _mk('div', { cls: 'tw-settings-row stack' });
                row.appendChild(_mk('div', { cls: 'tw-settings-label', text: `${view === 'week' ? 'Week' : 'Day'} zoom steps` }));
                z.steps.forEach(([slot, start], i) => {
                    const line = _mk('div', { cls: 'tws-zoom-step', css: 'display:flex;gap:6px;align-items:center' });
                    line.dataset.view = view;
                    const radio = _mk('input', { type: 'radio', name: `tws-zoom-${view}`, value: String(i), checked: i === z.default,
                                                 title: 'Opens at this step' });
                    const sel = _sel('', ROWS, slot);
                    sel.removeAttribute('id');
                    sel.classList.add('tws-zoom-slot');
                    sel.style.width = '90px';
                    const time = _mk('input', { type: 'time', value: start.slice(0, 5), cls: 'tw-settings-input tws-zoom-start', css: 'width:90px' });
                    line.append(radio, sel, _mk('span', { css: 'color:rgba(255,255,255,0.5);font-size:0.8rem;white-space:nowrap', text: 'from' }), time);
                    row.appendChild(line);
                });
                row.appendChild(_note(`Click ${view === 'week' ? 'Week' : 'Day'} again to step through these; ◉ is where it opens. All 24 hours scroll.`));
                bd.appendChild(row);
            });

            // Daylight: a cyan stripe in the time column from sunrise to sunset
            const dl = _mk('div', { cls: 'tw-settings-row stack' });
            dl.appendChild(_mk('div', { cls: 'tw-settings-label', text: 'Daylight' }));
            const dlLine = _mk('div', { css: 'display:flex;gap:6px;align-items:center;flex-wrap:wrap' });
            const dlOn = _mk('input', { type: 'checkbox', id: 'tws-cal-daylight', checked: cfg.cal_daylight !== false,
                                        title: 'Mark daylight hours in the time column' });
            const lat = _inp('tws-cal-lat', 'number', { min: -90,  max: 90,  step: 0.01, value: cfg.cal_latitude  ?? 43.65,  css: 'width:90px', title: 'Latitude (north +)' });
            const lon = _inp('tws-cal-lon', 'number', { min: -180, max: 180, step: 0.01, value: cfg.cal_longitude ?? -79.38, css: 'width:90px', title: 'Longitude (east +, west −)' });
            const dim = t => _mk('span', { css: 'color:rgba(255,255,255,0.5);font-size:0.8rem', text: t });
            dlLine.append(dlOn, dim('at'), lat, dim('°N'), lon, dim('°E'));
            dl.appendChild(dlLine);
            dl.appendChild(_note('A cyan stripe in the time column from sunrise to sunset; hover the column for the times. A place in this browser\'s time zone; west and south are negative (Toronto 43.65, −79.38).'));
            bd.appendChild(dl);

            // Holidays: the taskrc's holiday.* entries (tw-events writes them), Calendar and Agenda
            const hd = _mk('div', { cls: 'tw-settings-row stack' });
            hd.appendChild(_mk('div', { cls: 'tw-settings-label', text: 'Holidays' }));
            const hdLine = _mk('div', { css: 'display:flex;gap:6px;align-items:center;flex-wrap:wrap' });
            const hdOn = _mk('input', { type: 'checkbox', id: 'tws-cal-holidays', checked: cfg.cal_holidays !== false,
                                        title: 'Show holidays in the Calendar and the Agenda' });
            const hdDays = _inp('tws-agenda-holiday-days', 'number', { min: 0, max: 366, step: 1,
                                value: cfg.agenda_holiday_days ?? 30, css: 'width:70px',
                                title: 'Agenda: a holiday with no tasks gets its own line this many days ahead' });
            hdLine.append(hdOn, dim('Agenda lines for'), hdDays, dim('days ahead'));
            hd.appendChild(hdLine);
            hd.appendChild(_note('From the taskrc\'s holiday.* entries (tw-events: events init). The Agenda also shows them on the date lines of days with tasks, however far ahead.'));
            bd.appendChild(hd);

            // Your own events: tw-events' my-events.txt and the ghosts of tasks (events add), in mine.rc
            const me = _mk('div', { cls: 'tw-settings-row stack' });
            me.appendChild(_mk('div', { cls: 'tw-settings-label', text: 'My events' }));
            const meLine = _mk('div', { css: 'display:flex;gap:6px;align-items:center;flex-wrap:wrap' });
            const meOn = _mk('input', { type: 'checkbox', id: 'tws-cal-mine', checked: cfg.cal_mine !== false,
                                        title: 'Show your own events in the Calendar and the Agenda' });
            meLine.append(meOn, dim('your events and the ghosts of tasks'));
            me.appendChild(meLine);
            me.appendChild(_note('From tw-events: ~/.task/config/my-events.txt, and events add <id> for a ghost of a task that stays after the task is done. Never edited here.'));
            bd.appendChild(me);

            // The moon's phases, the seasons, the clock changes: tw-events' sky.rc (events.moon, .seasons, .clock)
            const sk = _mk('div', { cls: 'tw-settings-row stack' });
            sk.appendChild(_mk('div', { cls: 'tw-settings-label', text: 'Moon & seasons' }));
            const skLine = _mk('div', { css: 'display:flex;gap:6px;align-items:center;flex-wrap:wrap' });
            const moonOn = _mk('input', { type: 'checkbox', id: 'tws-cal-moon', checked: cfg.cal_moon !== false,
                                          title: "Show the moon's phases" });
            const seasOn = _mk('input', { type: 'checkbox', id: 'tws-cal-seasons', checked: cfg.cal_seasons !== false,
                                          title: 'Show the solstices and equinoxes' });
            const clockOn = _mk('input', { type: 'checkbox', id: 'tws-cal-clock', checked: cfg.cal_clock !== false,
                                           title: 'Show the moments the clocks go forward and back' });
            skLine.append(moonOn, dim('moon phases'), seasOn, dim('solstices & equinoxes'), clockOn, dim('clock changes'));
            sk.appendChild(skLine);
            sk.appendChild(_note('A mark at their time in Week and Day, an icon in Month, on the Agenda\'s date lines. tw-events computes them: events init --moon yes --seasons yes --clock yes.'));
            bd.appendChild(sk);
        }));

        // Terminal
        form.appendChild(_section('terminal', 'Terminal', bd => {
            bd.appendChild(_row('Default height',
                _inp('tws-pty-height', 'number', { min: 60, max: 1200, step: 20, value: cfg.pty_height ?? 240, css: 'width:90px' }),
                _note('px — overridden by drag; reset by clearing browser storage')));

            const ptyCwd = _inp('tws-pty-cwd', 'text', { value: cfg.pty_cwd || '', placeholder: '~/dev/tw-web' });
            bd.appendChild(_row('Starting directory', ptyCwd, _note("Leave blank to use Flask's working directory")));

            const ptyInit = _mk('textarea', { id: 'tws-pty-init', cls: 'tw-settings-input',
                rows: 3, placeholder: 'echo hello\ntimer status',
                css: 'font-family:monospace;font-size:12px;resize:vertical' });
            ptyInit.value = cfg.pty_init || '';
            bd.appendChild(_row('Init script', ptyInit, _note('Commands run on every shell open (one per line)')));
        }));

        // Server: restart or stop it (stop was only in the Firefox popup)
        form.appendChild(_section('server', 'Server', bd => {
            const since = _note('');
            fetch('api/ping', { cache: 'no-store' }).then(r => r.json()).then(d => {
                const t = new Date(d.started * 1000);
                since.textContent = 'Running since ' + t.toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' });
            }).catch(() => {});
            const restart = _mk('button', { type: 'button', cls: 'tw-pick-item', text: 'Restart server' });
            const stop    = _mk('button', { type: 'button', cls: 'tw-pick-item', text: 'Stop server' });
            restart.addEventListener('click', () => _serverControl('restart'));
            stop.addEventListener('click', () => _serverControl('stop'));
            const btns = _mk('div', { css: 'display:flex;gap:8px;flex-wrap:wrap' });
            btns.append(restart, stop);
            bd.appendChild(_row('tw-web server', since, btns,
                _note('Restart: a fresh server with the current code; the page reconnects by itself. ' +
                      'Stop: it stays stopped until you start it again.')));
        }));

        // Annotation launchers
        let launchersEl;
        form.appendChild(_section('launchers', 'Annotation launchers', bd => {
            const note = _mk('div', { cls: 'tw-settings-note', css: 'margin-bottom:8px' });
            note.innerHTML = 'Label: value in annotations becomes a clickable link. Use <code>{value}</code> in the command.';
            bd.appendChild(note);
            launchersEl = _mk('div', { id: 'tws-launchers' });
            bd.appendChild(launchersEl);
            const addBtn = _mk('button', { type: 'button', id: 'tws-add-launcher', cls: 'tw-pick-item',
                css: 'width:auto;padding:4px 12px;font-size:12px;margin-bottom:12px', text: '+ Add launcher' });
            addBtn.addEventListener('click', () => {
                launchersEl.appendChild(_launcherRow('', ''));
                launchersEl.lastElementChild.querySelector('.tws-launch-label').focus();
            });
            bd.appendChild(addBtn);
            for (const [k, v] of Object.entries(cfg.annotation_launchers || {}))
                launchersEl.appendChild(_launcherRow(k, v));
        }));

        // Developer note (static, not a section)
        const devNote = _mk('div', { cls: 'tw-about-section', css: 'margin-top:4px' });
        devNote.innerHTML = '<h3>Developer settings</h3><p>Edit <code style="font-size:11px;color:rgba(255,255,255,0.55)">config.py</code> for DEVELOPER_MODE and DEBUG_FILE.</p>';
        form.appendChild(devNote);

        body.appendChild(form);

        // ── Save on change ────────────────────────────────────────────────────
        // No Save button (it sat below every section, out of sight): a change saves the whole form
        // half a second after the last keystroke or pick, and says so on that section's header.
        // A pending save still runs after the panel closes: the detached form keeps its values.
        let _saveTimer = null, _saveSec = null, _saving = Promise.resolve();
        function _saveSoon(sec, ms = 500) {
            if (sec) _saveSec = sec;
            clearTimeout(_saveTimer);
            _saveTimer = setTimeout(() => { const s = _saveSec; _saving = _saving.then(() => _save(s)); }, ms);
        }
        function _status(sec, text, error = false) {
            const el = sec?.querySelector('.tws-section-status');
            if (!el) return;
            el.textContent = text;
            el.classList.toggle('error', error);
            clearTimeout(el._t);
            if (text && !error) el._t = setTimeout(() => { el.textContent = ''; }, 2000);
        }
        const _onEdit = e => _saveSoon(e.target.closest('.tws-section'), e.type === 'change' ? 0 : 500);
        form.addEventListener('input', _onEdit);
        form.addEventListener('change', _onEdit);
        form.addEventListener('submit', e => { e.preventDefault(); _saveSoon(null, 0); });   // Enter in a field

        async function _save(sec) {
            const notifVal  = parseInt(form.querySelector('#tws-notif').value, 10);
            const kanbanVal = form.querySelector('#tws-kanban').value;
            const calStart  = form.querySelector('#tws-cal-start').value;
            const calEnd    = form.querySelector('#tws-cal-end').value;
            const calView   = form.querySelector('#tws-cal-view').value;
            const calLat    = parseFloat(form.querySelector('#tws-cal-lat').value);
            const calLon    = parseFloat(form.querySelector('#tws-cal-lon').value);
            const calDaylight = form.querySelector('#tws-cal-daylight').checked;
            const calHolidays = form.querySelector('#tws-cal-holidays').checked;
            const calMoon     = form.querySelector('#tws-cal-moon').checked;
            const calSeasons  = form.querySelector('#tws-cal-seasons').checked;
            const calMine     = form.querySelector('#tws-cal-mine').checked;
            const calClock    = form.querySelector('#tws-cal-clock').checked;
            const hdDaysVal   = parseInt(form.querySelector('#tws-agenda-holiday-days').value, 10);
            const calZoom   = {};
            ['week', 'day'].forEach(view => {
                const lines = [...form.querySelectorAll(`.tws-zoom-step[data-view="${view}"]`)];
                if (!lines.length) return;
                calZoom[view] = {
                    steps:   lines.map(l => [l.querySelector('.tws-zoom-slot').value, l.querySelector('.tws-zoom-start').value]),
                    default: lines.findIndex(l => l.querySelector('input[type=radio]').checked),
                };
            });
            const ptyHeight = parseInt(form.querySelector('#tws-pty-height').value, 10);
            const ptyCwd    = form.querySelector('#tws-pty-cwd').value.trim();
            const ptyInit   = form.querySelector('#tws-pty-init').value.trim();
            const launchers = {};
            launchersEl.querySelectorAll('.tw-settings-row').forEach(row => {
                const lbl = row.querySelector('.tws-launch-label')?.value.trim().toLowerCase();
                const cmd = row.querySelector('.tws-launch-cmd')?.value.trim();
                if (lbl && cmd) launchers[lbl] = cmd;
            });
            if (isNaN(notifVal) || notifVal < 0) { _status(sec, 'Invalid timeout', true); return; }
            _status(sec, 'Saving…');
            try {
                const r = await fetch('api/config', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        notification_timeout: notifVal,
                        sync_auto:            form.querySelector('#tws-sync-auto').checked,
                        kanban_columns:       kanbanVal,
                        cal_day_start:        calStart,
                        cal_day_end:          calEnd,
                        cal_default_view:     calView,
                        ...(calZoom.week && calZoom.day ? { cal_zoom: calZoom } : {}),
                        cal_daylight:         calDaylight,
                        cal_holidays:         calHolidays,
                        cal_moon:             calMoon,
                        cal_seasons:          calSeasons,
                        cal_mine:             calMine,
                        cal_clock:            calClock,
                        ...(isNaN(hdDaysVal) ? {} : { agenda_holiday_days: hdDaysVal }),
                        ...(isNaN(calLat) ? {} : { cal_latitude: calLat }),
                        ...(isNaN(calLon) ? {} : { cal_longitude: calLon }),
                        pty_height:           isNaN(ptyHeight) ? 240 : ptyHeight,
                        pty_cwd:              ptyCwd,
                        pty_init:             ptyInit,
                        annotation_launchers: launchers,
                    }),
                });
                const d = await r.json();
                if (d.success) {
                    window.twNotifTimeout = notifVal;
                    if (typeof resetLaunchersCache === 'function') resetLaunchersCache();
                    _status(sec, 'Saved');
                } else { _status(sec, d.error || 'Error', true); }
            } catch (e) { _status(sec, TW.api.networkError(e), true); }
        }
    }

    // ── Sync dialog ───────────────────────────────────────────────────────────
    // "3 min ago" from an ISO time or epoch seconds
    function _ago(when) {
        const t = typeof when === 'number' ? when * 1000 : Date.parse(when);
        if (isNaN(t)) return String(when);
        const s = Math.max(0, (Date.now() - t) / 1000);
        for (const [unit, n] of [['d', 86400], ['h', 3600], ['min', 60]]) {
            if (s >= n) return `${Math.floor(s / n)} ${unit} ago`;
        }
        return 'just now';
    }

    // The advisory (step 7, item 4): what's coming in, by station; what's here and not pushed;
    // when each station last synced; how automatic sync is doing. d null: still checking.
    function _renderSyncStatus(el, d) {
        if (!d) {
            el.innerHTML = `<span class="sync-checking">${spinnerHTML('Checking', { small: true })}Checking the other stations…</span>`;
            return;
        }
        if (!d.git) { el.textContent = ''; return; }
        const STATUS_LABEL = { M: 'modified', A: 'added', D: 'deleted', '?': 'untracked' };
        const plural = (n, w) => `${n} ${w}${n !== 1 ? 's' : ''}`;
        const parts = [];
        if (d.rebase_stopped) {
            parts.push(`<div class="sync-stuck">The task folder is stopped in the middle of a rebase (an earlier ` +
                `pull conflicted), so no sync can run. In a terminal: <code>git -C ~/.task status</code>, then ` +
                `fix the files it names and <code>git rebase --continue</code>, or undo with ` +
                `<code>git -C ~/.task rebase --abort</code> (local commits stay).</div>`);
        }
        const inc = Object.entries(d.incoming || {});
        if (inc.length) {
            parts.push(`<div class="sync-incoming">Incoming: ` +
                inc.map(([st, n]) => `${plural(n, 'change')} from <b>${esc(st)}</b>`).join(', ') + `</div>`);
        } else if (d.station) {
            parts.push(`<div class="sync-incoming none">Nothing new from the other stations</div>`);
        }
        if (d.files?.length) {
            const rows = d.files.map(f => {
                const label = STATUS_LABEL[f.status] || f.status;
                return `<span class="sync-file-row">` +
                    `<span class="sync-file-status sync-fs-${esc(f.status.toLowerCase())}">${esc(label)}</span>` +
                    `<span class="sync-file-name">${esc(f.path)}</span></span>`;
            }).join('');
            parts.push(`<div class="sync-files-section">` +
                `<div class="sync-files-label">${plural(d.files.length, 'file')} changed here</div>${rows}</div>`);
        }
        if (d.unpushed) parts.push(`<div class="sync-unpushed">${plural(d.unpushed, 'commit')} here, not pushed yet</div>`);
        if (!inc.length && !d.files?.length && !d.unpushed) parts.push('<span class="sync-uptodate">Up to date</span>');
        const seen = Object.entries(d.last_seen || {});
        if (seen.length) {
            parts.push(`<div class="sync-stations">Stations: ` + seen.map(([st, when]) =>
                `<span class="sync-station">${esc(st)}${st === d.station ? ' (this one)' : ''} ` +
                `synced ${esc(_ago(when))}</span>`).join(' · ') + `</div>`);
        }
        const a = d.auto;
        if (a) {
            parts.push(`<div class="sync-auto">` + (!a.enabled ? 'Automatic sync: off (Settings → General)'
                : a.last == null ? 'Automatic sync: on'
                : a.last_ok ? `Automatic sync: on, last ${esc(_ago(a.last))}`
                : `<span class="sync-auto-failed">Automatic sync: last try failed ${esc(_ago(a.last))}` +
                  (a.last_note ? `: ${esc(a.last_note)}` : '') + ` (offline?)</span>`) + `</div>`);
        }
        el.innerHTML = parts.join('');
    }

    function _pulledText(pulled) {
        return Object.entries(pulled || {}).map(([st, n]) => `${n} change${n !== 1 ? 's' : ''} from ${st}`).join(', ');
    }

    function openSyncDialog() {
        const dialog    = document.getElementById('tw-sync-dialog');
        const btn       = document.getElementById('tw-sync-now');
        const logBtn    = document.getElementById('tw-sync-log');
        const undoBtn   = document.getElementById('tw-sync-undo');
        const output    = document.getElementById('tw-sync-output');
        const method    = document.getElementById('tw-sync-method');
        const changesEl = document.getElementById('tw-sync-changes');
        const comment   = document.getElementById('tw-sync-comment');
        const closeBtn  = document.getElementById('tw-sync-close');
        if (!dialog) return;

        output.style.display  = 'none';
        output.textContent    = '';
        comment.value         = '';
        btn.disabled          = false;
        btn.textContent       = 'Sync Now';
        changesEl.textContent = 'Loading…';

        fetch('api/sync/info').then(r => r.json())
            .then(d => { method.textContent = `Method: ${d.method}`; })
            .catch(() => { method.textContent = ''; });

        _renderSyncStatus(changesEl, null);
        fetch('api/sync/status?fetch=1').then(r => r.json())
            .then(d => _renderSyncStatus(changesEl, d))
            .catch(e => { changesEl.textContent = TW.api.networkError(e); });

        dialog.style.display = 'flex';
        const close = () => { dialog.style.display = 'none'; };
        closeBtn.onclick = close;
        dialog.onclick   = (e) => { if (e.target === dialog) close(); };

        btn.onclick = () => {
            const msg = comment.value.trim();
            btn.disabled    = true;
            btn.innerHTML   = spinnerHTML('Syncing', { small: true }) + 'Syncing…';
            output.style.display = 'none';
            TW.api.write('POST', 'api/sync', { message: msg }).then(data => {
                const came = _pulledText(data.pulled);
                output.textContent   = (came ? `Pulled ${came}.\n\n` : '') +
                                       (data.output || (data.success ? 'Sync complete.' : 'Sync failed.'));
                output.style.display = 'block';
                btn.textContent      = data.success ? 'Sync Now' : 'Retry';
                btn.disabled         = false;
                if (data.success) {
                    comment.value = '';
                    pollSyncStatus();
                    fetch('api/sync/status').then(r => r.json()).then(d => _renderSyncStatus(changesEl, d)).catch(() => {});
                    document.dispatchEvent(new CustomEvent('tw-sync-complete'));
                }
            }).catch(err => {
                output.textContent   = TW.api.networkError(err);
                output.style.display = 'block';
                btn.textContent      = 'Retry';
                btn.disabled         = false;
            });
        };

        logBtn.onclick = () => {
            logBtn.disabled = true;
            fetch('api/sync/log').then(r => r.json()).then(d => {
                output.textContent   = d.log || '(no log)';
                output.style.display = 'block';
            }).catch(err => {
                output.textContent   = 'Error: ' + err;
                output.style.display = 'block';
            }).finally(() => { logBtn.disabled = false; });
        };

        undoBtn.onclick = () => {
            if (!confirm('Undo the last task modification?')) return;
            undoBtn.disabled    = true;
            undoBtn.innerHTML   = spinnerHTML('Undoing', { small: true }) + 'Undoing…';
            TW.api.write('POST', 'api/sync/undo').then(d => {
                output.textContent   = d.output || (d.success ? 'Undone.' : 'Undo failed.');
                output.style.display = 'block';
                if (d.success) document.dispatchEvent(new CustomEvent('tw-sync-complete'));
            }).catch(err => {
                output.textContent   = 'Error: ' + err;
                output.style.display = 'block';
            }).finally(() => {
                undoBtn.disabled    = false;
                undoBtn.textContent = 'Undo';
            });
        };
    }

    // ── Hook prompt system ────────────────────────────────────────────────────
    const _promptQueue = [];
    let   _promptActive = false;

    function _buildPromptUI() {
        if (document.getElementById('tw-prompt-backdrop')) return;
        const el = document.createElement('div');
        el.innerHTML =
            `<div id="tw-prompt-backdrop">` +
              `<div id="tw-prompt-dialog">` +
                `<div id="tw-prompt-header"><span class="tw-prompt-icon">❓</span><span id="tw-prompt-title">Hook Prompt</span></div>` +
                `<div id="tw-prompt-body">` +
                  `<div id="tw-prompt-question"></div>` +
                  `<div id="tw-prompt-context"></div>` +
                  `<div id="tw-prompt-timer"><div id="tw-prompt-timer-bar" style="width:100%"></div></div>` +
                  `<div id="tw-prompt-actions">` +
                    `<button class="tw-prompt-btn tw-prompt-btn-no"  id="tw-prompt-no">No</button>` +
                    `<button class="tw-prompt-btn tw-prompt-btn-yes" id="tw-prompt-yes">Yes</button>` +
                  `</div>` +
                `</div>` +
              `</div>` +
            `</div>`;
        document.body.appendChild(el.firstChild);
    }

    function _showNextPrompt() {
        if (_promptActive || _promptQueue.length === 0) return;
        const prompt = _promptQueue.shift();
        _promptActive = true;
        _buildPromptUI();

        document.getElementById('tw-prompt-question').textContent = prompt.question || '';
        const ctx = document.getElementById('tw-prompt-context');
        ctx.textContent = prompt.context || '';
        ctx.style.display = prompt.context ? '' : 'none';

        const isDefaultYes = (prompt.default || 'no') === 'yes';
        const yesBtn = document.getElementById('tw-prompt-yes');
        const noBtn  = document.getElementById('tw-prompt-no');
        yesBtn.style.order = isDefaultYes ? '2' : '1';
        noBtn.style.order  = isDefaultYes ? '1' : '2';

        document.getElementById('tw-prompt-backdrop').classList.add('open');

        // Countdown timer
        const timeout = (prompt.timeout || 30);
        const bar = document.getElementById('tw-prompt-timer-bar');
        bar.style.transition = 'none';
        bar.style.width = '100%';
        requestAnimationFrame(() => {
            bar.style.transition = `width ${timeout}s linear`;
            bar.style.width = '0%';
        });

        let answered = false;
        const timer = setTimeout(() => answer(prompt.default || 'no'), timeout * 1000);

        function answer(val) {
            if (answered) return;
            answered = true;
            clearTimeout(timer);
            document.getElementById('tw-prompt-backdrop').classList.remove('open');
            fetch('api/hook-answer', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id: prompt.id, answer: val })
            }).catch(() => {});
            _promptActive = false;
            _showNextPrompt();
        }

        yesBtn.onclick = () => answer('yes');
        noBtn.onclick  = () => answer('no');
    }

    // Only while the page is shown: a browser allows 6 connections to a site, and each open stream holds
    // one, so five or six tabs left open made the next page wait for ever, as if the server were down (s5,
    // 2026-12-20). What a hidden page misses, the ping brings when it's shown again (_serverCheck: the
    // stamp); a hook's question still waiting is sent again with the new stream.
    let _es = null;
    const _promptsSeen = new Set();
    function _initSSE() {
        const follow = () => {
            if (document.visibilityState === 'visible') { if (!_es) _openStream(); }
            else if (_es) { _es.close(); _es = null; }
        };
        document.addEventListener('visibilitychange', follow);
        // With no stream open, Back may bring the page back as it was left, filters and all: load it afresh
        window.addEventListener('pageshow', e => { if (e.persisted) location.reload(); });
        follow();
    }
    function _openStream() {
        const es = _es = new EventSource('api/events');
        es.onmessage = (e) => {
            try {
                const msg = JSON.parse(e.data);
                if (msg.type === 'confirm') {
                    if (_promptsSeen.has(msg.id)) return;
                    _promptsSeen.add(msg.id);
                    _promptQueue.push(msg);
                    _showNextPrompt();
                } else if (msg.type === 'synced') {
                    // An automatic sync brought changes from another station
                    // (every view reloads on tw-filter-change, as for the Dashboard's refresh)
                    TW.store.invalidate();
                    pollSyncStatus();
                    document.dispatchEvent(new CustomEvent('tw-filter-change', { detail: getState() }));
                    showNotification(`Synced: ${_pulledText(msg.pulled)}`, 'info');
                } else if (msg.type === 'tasks-changed') {
                    _tasksChanged(msg.stamp);
                } else if (msg.type === 'info') {
                    document.dispatchEvent(new CustomEvent('tw-show-notification',
                        { detail: { message: msg.question, type: 'info' } }));
                }
            } catch (_) {}
        };
        // The stream drops when the server stops: check at once (the browser reconnects by itself)
        es.onerror = () => _serverCheck();
    }

    // ── Tasks changed elsewhere (bug 19) ──────────────────────────────────────
    // The CLI, vit, another tab, the phone's sync or a later hook changed the data: reload the
    // view as a sync does. The stamp comes from the event stream, or from the ping when the page
    // comes back (the stream sleeps on a phone). This page's own writes set the stamp first
    // (TW.api.write), so they're skipped; a burst reloads once; never under an open dialog.
    let _tcTimer = null;
    function _tasksChanged(stamp) {
        if (!TW.stamp.seen()) { TW.stamp.set(stamp); return; }   // the page's first look
        if (stamp === TW.stamp.seen()) return;
        clearTimeout(_tcTimer);
        _tcTimer = setTimeout(() => _applyTasksChanged(stamp), 400);
    }
    function _applyTasksChanged(stamp) {
        if (stamp === TW.stamp.seen()) return;
        const dialogOpen = [...document.querySelectorAll('.modal')].some(m => m.style.display === 'block');
        if (dialogOpen) { _tcTimer = setTimeout(() => _applyTasksChanged(stamp), 1000); return; }
        TW.stamp.set(stamp);
        TW.store.invalidate();
        document.dispatchEvent(new CustomEvent('tw-filter-change', { detail: getState() }));
    }

    // ── Server watch ──────────────────────────────────────────────────────────
    // A server that stopped answering gets a banner instead of "Failed to fetch" in a corner: on
    // a phone, Android stops Termux when it likes. Checked on load, every 30 s while the page is
    // visible, when it becomes visible again, when the event stream drops and when a fetch finds no
    // one (TW.api.networkError). While it's down, every 5 s; when it's back, the view reloads.
    const _PING_EVERY = 30_000, _PING_DOWN = 5_000;
    const _LAST_KEY = 'tw-server-last', _TERMUX_KEY = 'tw-server-termux';
    // Opens Termux, whose ~/.bashrc starts tw-web (mobilize's autostart block)
    const _TERMUX_INTENT = 'intent:#Intent;action=android.intent.action.MAIN;' +
                           'category=android.intent.category.LAUNCHER;package=com.termux;end';
    let _serverDown = false, _restarting = false, _pinging = false, _pingTimer = null;

    function _lsGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
    function _lsSet(k, v) { try { localStorage.setItem(k, v); } catch {} }

    async function _serverCheck() {
        if (_pinging) return;
        _pinging = true;
        let ok = false;
        try {
            const r = await fetch('api/ping', { cache: 'no-store', signal: AbortSignal.timeout(4000) });
            const d = await r.json();
            ok = !!d.ok;
            if (ok && d.stamp) _tasksChanged(d.stamp);   // the stream may have slept (a phone)
            if (ok) {
                _lsSet(_LAST_KEY, String(Date.now()));
                _lsSet(_TERMUX_KEY, d.termux ? '1' : '0');
            }
        } catch {}
        _pinging = false;
        if (ok && _serverDown) _serverBack();
        else if (!ok) _serverLost();
        _schedulePing();
    }

    function _schedulePing() {
        clearTimeout(_pingTimer);
        if (document.visibilityState !== 'visible') return;
        _pingTimer = setTimeout(_serverCheck, _serverDown ? _PING_DOWN : _PING_EVERY);
    }

    function _serverLost() {
        _serverDown = true;
        const b = document.getElementById('tw-server-banner');
        if (!b) return;
        const last = parseInt(_lsGet(_LAST_KEY) || '0');
        const when = last ? new Date(last).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
        const termux = _lsGet(_TERMUX_KEY) === '1';
        b.classList.toggle('restarting', _restarting);
        b.querySelector('.tw-sb-text').textContent = _restarting ? 'Restarting the tw-web server…'
            : "tw-web server isn't answering" + (when ? ` (last reached ${when})` : '') + '.';
        b.querySelector('.tw-sb-hint').textContent = _restarting ? ''
            : termux ? 'Android may have stopped it. Open Termux to start it again.'
                     : 'It may have stopped: start it again (tw-web-launch.sh).';
        b.querySelector('.tw-sb-start').style.display = (termux && !_restarting) ? '' : 'none';
        b.classList.add('show');
    }

    function _serverBack() {
        const wasRestart = _restarting;
        _serverDown = false;
        _restarting = false;
        document.getElementById('tw-server-banner')?.classList.remove('show');
        TW.store.invalidate();
        document.dispatchEvent(new CustomEvent('tw-filter-change', { detail: getState() }));
        showNotification(wasRestart ? 'Server restarted' : 'Server is back', 'success');
    }

    function _initServerWatch() {
        const b = document.createElement('div');
        b.id = 'tw-server-banner';
        b.setAttribute('role', 'alert');
        b.innerHTML =
            `<span class="tw-sb-text"></span>` +
            `<span class="tw-sb-hint"></span>` +
            `<a class="tw-sb-start" href="${_TERMUX_INTENT}">Open Termux</a>` +
            `<button type="button" class="tw-sb-retry">Retry</button>`;
        document.body.appendChild(b);
        b.querySelector('.tw-sb-retry').addEventListener('click', _serverCheck);
        document.addEventListener('tw-server-check', _serverCheck);
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') _serverCheck(); else clearTimeout(_pingTimer);
        });
        _serverCheck();
    }

    // ── Updates: the pill under the menu logo ─────────────────────────────────
    let _versionInfo = null;
    async function _checkVersion() {
        try {
            _versionInfo = await (await fetch('api/version', { cache: 'no-store' })).json();
        } catch { return; }
        const v = _versionInfo, ver = document.getElementById('tw-cache-ver');
        const pill = document.getElementById('tw-update-pill');
        // Checks that keep failing (offline, or the host is down) would otherwise look like "nothing new"
        const h = v.stale_since ? Math.floor((Date.now() / 1000 - v.stale_since) / 3600) : 0;
        if (ver && v.version) ver.textContent = v.version + (h > 0 ? ` · last update check ${h < 48 ? h + ' h' : Math.floor(h / 24) + ' d'} ago` : '');
        if (!pill) return;
        const show = v.behind > 0;
        pill.style.display = show ? '' : 'none';
        if (!show) return;
        pill.textContent = `Update (${v.behind} new)`;
        pill.title = v.subjects.join('\n') + (v.can_update ? '' : v.can_send
            ? `\n\nYour help edits here go home first:\n${v.edits.join('\n')}`
            : `\n\nCan't update here: ${v.reason}`);
        // Not disabled when it can't update: a tap says why (a phone has no tooltip)
        pill.disabled = false;
        pill.classList.toggle('tw-cant-update', !v.can_update && !v.can_send);
    }

    async function _applyUpdate() {
        const v = _versionInfo;
        if (!v) return;
        const send = !v.can_update && v.can_send;   // help edits made here: commit, push, then update
        if (!v.can_update && !send) { showNotification(`Can't update here: ${v.reason}`, 'error'); return; }
        const list = xs => xs.slice(0, 12).map(s => '• ' + s).join('\n');
        if (!confirm(send
            ? `Send your help edits on this station to tw-web, then update (${v.behind} new)?\n\n${list(v.edits)}`
            : `Update tw-web (${v.behind} new)?\n\n` + list(v.subjects))) return;
        const pill = document.getElementById('tw-update-pill');
        pill.disabled = true;
        pill.innerHTML = spinnerHTML('Updating', { small: true }) + 'Updating…';
        let d;
        try {
            d = await (await fetch(send ? 'api/update/send-edits' : 'api/update', { method: 'POST' })).json();
        } catch (e) { showNotification(TW.api.networkError(e), 'error'); pill.disabled = false; return; }
        if (!d.success) { showNotification(d.error || 'Update failed', 'error'); _checkVersion(); return; }
        // The server restarts by itself when Python files changed; then the service worker fetches
        // the new shell (it takes over open pages at once) and the page reloads onto it.
        _restarting = true;
        _serverLost();
        const sleep = ms => new Promise(r => setTimeout(r, ms));
        await sleep(2000);
        for (let i = 0; i < 40; i++) {
            try { if ((await (await fetch('api/ping', { cache: 'no-store' })).json()).ok) break; } catch {}
            await sleep(500);
        }
        try {
            const reg = await navigator.serviceWorker?.getRegistration();
            if (reg) {
                await reg.update();
                for (let i = 0; i < 40 && (reg.installing || reg.waiting); i++) await sleep(200);
            }
        } catch {}
        location.reload();
    }

    // Settings → Server: restart (the reloader starts a fresh server) or stop it
    async function _serverControl(action) {
        if (action === 'stop' && !confirm('Stop the tw-web server?\n\nThis page stops working until it is ' +
                (_lsGet(_TERMUX_KEY) === '1' ? 'started again (open Termux, or tap the widget).'
                                              : 'started again (tw-web-launch.sh).'))) return;
        let d;
        try {
            const r = await fetch(`api/server/${action}`, { method: 'POST' });
            d = await r.json();
        } catch (e) { showNotification(TW.api.networkError(e), 'error'); return; }
        if (!d.success) { showNotification(d.error || `Could not ${action} the server`, 'error'); return; }
        if (action === 'restart') {
            _restarting = true;
            _serverLost();
        }
        setTimeout(_serverCheck, 1500);
    }

    // ── Keyboard shortcuts ────────────────────────────────────────────────────
    const _PAGE_KEYS = {
        'L': './',
        'K': 'kanban.html',
        'A': 'agenda.html',
        'C': 'calendar-planner.html',
        '!': 'dashboard.html',
    };
    const _CAL_KEYS = { 'D': 'day', 'W': 'week', 'M': 'month', 'T': 'today' };

    // A dialog, prompt or the console is up: Escape belongs to it, not to Help
    function _overlayOpen() {
        const shown = id => { const n = document.getElementById(id); return !!n && getComputedStyle(n).display !== 'none'; };
        return shown('tw-sync-dialog') || shown('tw-cmd-output')
            || !!document.querySelector('#tw-prompt-backdrop.open, #tw-menu-panel.open, .modal[style*="block"]');
    }

    // The keys belong to something over the page (menu, dialog, prompt, console), not to its tasks
    function keysTaken() {
        return _menuIsOpen() || !!document.querySelector('#tw-prompt-backdrop.open, .modal[style*="block"], .modal.show, ' +
            '.tw-sibling-ask, #tw-cmd-output.pty-mode, #tw-sync-dialog:not([style*="none"])');
    }

    function _initKeys() {
        document.addEventListener('keydown', (e) => {
            if (e.metaKey || e.ctrlKey || e.altKey) return;
            const k   = e.key;
            const tag = (e.target.tagName || '').toLowerCase();
            const inInput = tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable;

            // Escape: close menu if open, else clear raw filter / blur input → focus logo
            if (k === 'Escape') {
                if (_menuIsOpen()) {
                    e.preventDefault();
                    if (inInput) e.target.blur();       // a setting being typed is saved
                    // From a panel back to the menu, from the menu back to the page
                    if (document.getElementById('tw-menu-panel').classList.contains('open')) closePanel();
                    else closeMenu();
                    return;
                }
                // A dialog closes itself, and the keys are then the tasks' again, not the menu button's
                if (document.querySelector('.modal[style*="block"], .modal.show')) {
                    if (e.target !== document.body) e.target.blur?.();
                    const detail = document.getElementById('task-detail-modal');    // the Calendar's
                    if (detail?.classList.contains('show')) document.getElementById('modal-close-btn')?.click();
                    return;
                }
                // On Help (nothing focused, no dialog or console open): back to the view
                if (ON_LAYER && !inInput && !_overlayOpen()) { e.preventDefault(); leaveHelp(); return; }
                if (inInput) e.target.blur();
                if (_rawFilter && !ON_LAYER) clearRawFilter();
                document.getElementById('tw-logo-btn')?.focus();
                e.preventDefault();
                return;
            }

            if (inInput) return;
            // Also suppress when focus is inside any open modal/dialog (e.g. CodeMirror annotation field)
            if (e.target.closest('.modal, .task-editor-backdrop, [role="dialog"]')) return;

            if (k === '?') {
                e.preventDefault();
                if (ON_HELP) leaveHelp(); else openHelp();
            } else if (k === 'N' && _nbWebBase()) {
                e.preventDefault();
                goNbWeb();
            } else if (_PAGE_KEYS[k]) {
                e.preventDefault();
                window.location.href = _PAGE_KEYS[k];
            } else if (_CAL_KEYS[k] && typeof changeView === 'function') {
                e.preventDefault();
                changeView(_CAL_KEYS[k]);
            } else if (k === 'a') {
                e.preventDefault();
                document.dispatchEvent(new CustomEvent('tw-open-add'));
            } else if (k === 'f') {
                e.preventDefault();
                document.getElementById('tw-mode-toggle')?.focus();
            } else if (k === 'c') {
                e.preventDefault();
                document.querySelector('.tw-ctx-btn')?.focus();
            } else if (k === 's') {
                e.preventDefault();
                document.querySelector('.tw-status-btn')?.focus();
            } else if (k === 't') {
                e.preventDefault();
                openPty('');
            }
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => { init(); _initSSE(); _initKeys(); _initServerWatch(); });
    } else {
        init();
        _initSSE();
        _initKeys();
        _initServerWatch();
    }
}());
