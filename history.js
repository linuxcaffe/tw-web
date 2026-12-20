// history.js — Menu → History: what changed, when, and by which user and station (gittw's record).
// Read-only. Data: GET api/history?filter=&by=&n= (app.py, `gittw history --json`), oldest first; shown
// newest first, by day. The address holds the filter and who (?filter=…&by=…), so Back, a reload and a
// card's "history" link work. Task text is only ever set as textContent (S6).
(function () {
    'use strict';

    const STEP = 50, MAX = 500;       // app.py HISTORY_N, HISTORY_MAX
    const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
    const $ = id => document.getElementById(id);
    const who = { users: new Set(), stations: new Set() };
    let n = STEP, asked = 0;

    function make(tag, cls, text) {
        const node = document.createElement(tag);
        if (cls) node.className = cls;
        if (text != null) node.textContent = text;
        return node;
    }
    function route() {
        const p = new URLSearchParams(location.search);
        return { filter: p.get('filter') || '', by: p.get('by') || '' };
    }
    function go(patch) {
        const next = { ...route(), ...patch }, p = new URLSearchParams();
        if (next.filter) p.set('filter', next.filter);
        if (next.by) p.set('by', next.by);
        const query = p.toString() ? '?' + p : '';
        if (query !== location.search) history.pushState(null, '', location.pathname + query);
        n = STEP;
        load();
    }

    function dayName(d) {
        const at = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
        const back = Math.round((at(new Date()) - at(d)) / 86400000);
        const date = d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
        return back === 0 ? `Today, ${date}` : back === 1 ? `Yesterday, ${date}` : date;
    }

    function row(e) {
        // The station's own clock, as `gittw history` prints it
        const li = make('li', 'hist-row');
        const by = e.user && e.station ? `${e.user} (${e.station})` : e.user || e.station;
        li.appendChild(make('div', 'hist-when', [e.date.slice(11, 16), by].filter(Boolean).join(' ')));
        const what = make('div', 'hist-what');
        // A purge comes as one line for many tasks, with no uuid: nothing to open (gittw 0.7.0)
        const name = make(e.uuid ? 'button' : 'span', e.uuid ? 'hist-desc' : 'hist-many', e.description || e.uuid.slice(0, 8));
        if (e.uuid) {
            name.type = 'button';
            name.title = "This task's history";
            name.addEventListener('click', () => { go({ filter: e.uuid, by: '' }); scrollTo(0, 0); });
        }
        what.append(name, make('div', 'hist-change', e.changes.join(', ') + (e.commit ? '' : ' (not committed yet)')));
        li.appendChild(what);
        return li;
    }

    function show(changes) {
        const list = $('hist-list');
        list.textContent = '';
        let day = '', rows = null;
        for (const e of [...changes].reverse()) {
            const key = e.date.slice(0, 10);
            if (key !== day) {
                day = key;
                list.appendChild(make('h2', 'hist-day', dayName(new Date(key + 'T00:00'))));
                rows = list.appendChild(make('ul', 'hist-rows'));
            }
            rows.appendChild(row(e));
        }
    }

    function showWho(changes, by) {
        for (const e of changes) {
            if (e.user) who.users.add(e.user);
            if (e.station) who.stations.add(e.station);
        }
        const names = [...new Set([...[...who.users].sort(), ...[...who.stations].sort(), ...(by ? [by] : [])])];
        const sel = $('hist-by');
        sel.textContent = '';
        sel.append(new Option('Anyone', ''), ...names.map(x => new Option(x, x)));
        sel.value = by;
    }

    function note(text, error) {
        $('hist-note').textContent = text;
        $('hist-note').classList.toggle('error', !!error);
    }

    async function load() {
        const { filter, by } = route(), mine = ++asked;
        $('hist-filter').value = filter;
        $('hist-clear').hidden = !filter && !by;
        $('hist-note').classList.remove('error');
        $('hist-note').innerHTML = twNav.spinnerHTML('Loading', { small: true }) + ' Reading the history…';
        let d;
        try {
            d = await TW.api.get('api/history?' + new URLSearchParams({ filter, by, n }));
        } catch (e) {
            d = { success: false, error: TW.api.networkError(e) };
        }
        if (mine !== asked) return;         // a newer question is out
        const changes = d.success ? d.changes : [];
        show(changes);
        showWho(changes, by);
        const one = d.success && (d.uuid || (UUID.test(filter) && changes.length ? filter : ''));
        $('hist-open').hidden = !one;
        if (one) $('hist-open').href = './?rawfilter=' + encodeURIComponent('uuid:' + one);
        $('hist-more').hidden = changes.length < n || n >= MAX;
        if (!d.success) note(d.error || 'No answer', true);
        else if (!changes.length) note(filter || by ? 'No changes match.' : 'No changes yet.');
        else note(`${changes.length} change${changes.length === 1 ? '' : 's'}, newest first`
                  + (changes.length >= MAX ? `. ${MAX} is the most shown here; a filter narrows it.` : ''));
    }

    document.addEventListener('DOMContentLoaded', () => {
        $('hist-form').addEventListener('submit', e => { e.preventDefault(); go({ filter: $('hist-filter').value.trim() }); });
        $('hist-by').addEventListener('change', () => go({ by: $('hist-by').value }));
        $('hist-clear').addEventListener('click', () => go({ filter: '', by: '' }));
        $('hist-refresh').addEventListener('click', load);
        $('hist-more').addEventListener('click', () => { n = Math.min(n + STEP, MAX); load(); });
        window.addEventListener('popstate', () => { n = STEP; load(); });
        // A sync, or a change made elsewhere: nav.js tells every view this way
        document.addEventListener('tw-filter-change', load);
        load();
    });
})();
