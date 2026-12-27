// dashboard.js — Menu → Dashboard: what's open, due and done, live, and the same page on any past day git recorded.
// Read-only. Data: GET api/dash (every task, now), api/dash/days (the recorded days, and the task versions open on
// each), api/dash?at=<commit> (every task then) and api/dash/match (what the nav bar's context or command-bar filter
// matches, now and among those versions), from tw_dash.py. The other nav inputs are TW.filter's, as in every view;
// status buttons aren't shown, since the page shows every status. nav.js fires tw-filter-change when a filter or the
// tasks change. `past` is the day on show, null for now; everything reads the time from clock(). Totals and bars link
// to the List with a filter that finds the same tasks (listUrl). The panels' order is this device's
// (localStorage). Task text is only ever set as text (S6). Charts are plain SVG, with a table behind each.
(function () {
    'use strict';

    const $ = id => document.getElementById('dash-' + id), DAY = 864e5, NS = 'http://www.w3.org/2000/svg';
    let all = [], live = [], seen = null, fresh = new Set();
    let days = [], versions = {}, past = null;                          // past: the recorded day on show, or null for now
    const clock = () => past ? past.clock : Date.now();
    let match = { expr: '', uuids: null };   // the context or command-bar filter; null: everything
    const isOpen = (t, now) => (t.status === 'pending' || t.status === 'waiting') && !(when(t.wait) > now);
    const passes = t => (t.v === undefined ? !match.uuids || match.uuids.has(t.uuid) : !versionsPass || versionsPass.has(t.v))
      && TW.filter.matchesNav(t, twNav.getState());

    // The List, showing what this page counts: the context or command-bar filter goes along in the link, the other
    // nav inputs apply there as they do here
    const listUrl = f => './?rawfilter=' + encodeURIComponent((match.expr ? `( ${match.expr} ) ` : '') + f);
    const OPEN = 'status:pending', WAITS = '( status:pending or status:waiting )';
    const ymd = t => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    const doneFrom = (from, to) => `status:completed end.after:${ymd(from)}` + (to ? ` end.before:${ymd(to)}` : '');
    const quoted = p => /^[\w.-]+$/.test(p) ? p : `'${p.replace(/'/g, `'\\''`)}'`;

    // Task text only ever goes in as text, never as HTML
    function el(tag, attrs = {}, ...kids) {
      const e = document.createElement(tag);
      for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
      e.append(...kids); return e;
    }
    function sv(tag, attrs = {}, text) {
      const e = document.createElementNS(NS, tag);
      for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
      if (text !== undefined) e.textContent = text;
      return e;
    }
    function when(s) {                                   // 20261226T161343Z
      const m = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/.exec(s || '');
      return m ? Date.UTC(m[1], m[2] - 1, m[3], m[4], m[5], m[6]) : null;
    }
    const plural = (n, w) => `${n.toLocaleString()} ${w}${n === 1 ? '' : 's'}`;
    const fmt = (t, o) => new Date(t).toLocaleDateString(undefined, o);
    const top1 = t => (t.project || 'no project').split('.')[0];
    const day0 = (t, add = 0) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + add).getTime(); };
    function ago(t) {
      const m = Math.max(0, Math.round((clock() - t) / 6e4));
      return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.floor(m / 60)} h ago` : plural(Math.floor(m / 1440), 'day') + ' ago';
    }

    function showTip(x, y, value, label) {
      $('tip').replaceChildren(el('strong', {}, value), ' ', label); $('tip').hidden = false;
      const r = $('tip').getBoundingClientRect();
      $('tip').style.left = Math.max(4, Math.min(x + 12, innerWidth - r.width - 4)) + 'px';
      $('tip').style.top = Math.max(4, y - r.height - 10) + 'px';
    }
    function tipFor(node, value, label) {
      const show = (x, y) => showTip(x, y, value, label);
      const hide = () => { $('tip').hidden = true; };
      node.addEventListener('pointermove', e => show(e.clientX, e.clientY));
      node.addEventListener('pointerleave', hide);
      node.addEventListener('focus', () => { const r = node.getBoundingClientRect(); show(r.x + r.width / 2, r.y); });
      node.addEventListener('blur', hide);
    }
    function asTable(rows, head) {
      return el('details', {}, el('summary', {}, 'Show as a table'), el('table', {},
        el('tr', {}, el('th', {}, head), el('th', { class: 'num' }, 'Tasks')),
        ...rows.map(r => el('tr', {}, el('td', {}, r.full || r.name), el('td', { class: 'num' }, r.n.toLocaleString())))));
    }
    function put(id, ...nodes) {                          // keeps an open table open across live updates
      const open = $(id).querySelector('details')?.open;
      $(id).replaceChildren(...nodes);
      if (open) $(id).querySelector('details').open = true;
    }
    function mark(hitBox, d, r) {
      const go = r.n && r.find, g = go ? sv('a', { href: listUrl(r.find) }) : sv('g');
      const hit = sv('rect', { ...hitBox, class: 'hit', 'aria-label': `${r.full || r.name}: ${r.n}`, ...(go ? {} : { tabindex: 0, role: 'img' }) });
      if (go) g.setAttribute('aria-label', `${r.full || r.name}: ${r.n}, show in the List`);
      g.append(hit); if (r.n) g.append(sv('path', { d, class: 'mark' }));
      if (g.lastChild !== hit) g.lastChild.style.pointerEvents = 'none';
      tipFor(hit, plural(r.n, 'task'), r.full || r.name); return g;
    }
    function columns(id, rows, head) {
      const W = Math.max(280, $(id).clientWidth), H = 220, L = 34, R = 12, B = 24, T = 18, plot = H - B - T;
      const max = Math.max(1, ...rows.map(r => r.n));
      const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500, 1000, 2000, 5000].find(s => max / s <= 4) || Math.ceil(max / 4);
      const ymax = Math.ceil(max / step) * step, y = n => T + plot * (1 - n / ymax), band = (W - L - R) / rows.length;
      const s = sv('svg', { viewBox: `0 0 ${W} ${H}`, height: H });
      for (let v = 0; v <= ymax; v += step) {
        s.append(sv('line', { x1: L, x2: W, y1: y(v), y2: y(v), class: 'gridline' }),
                 sv('text', { x: L - 8, y: y(v) + 4, 'text-anchor': 'end' }, v.toLocaleString()));
      }
      const w = Math.min(24, band - 2), every = Math.ceil(62 / band), best = rows.findIndex(r => r.n === max);
      rows.forEach((r, i) => {
        const x = L + band * i + (band - w) / 2, yy = y(r.n), c = Math.min(4, w / 2, y(0) - yy);
        s.append(mark({ x: L + band * i, y: T, width: band, height: plot },
          `M${x},${y(0)}V${yy + c}Q${x},${yy} ${x + c},${yy}H${x + w - c}Q${x + w},${yy} ${x + w},${yy + c}V${y(0)}Z`, r));
        if ((rows.length - 1 - i) % every === 0)
          s.append(sv('text', { x: x + w / 2, y: H - 6, 'text-anchor': 'middle' }, r.name));
        if (r.n && (i === best || i === rows.length - 1))
          s.append(sv('text', { x: x + w / 2, y: yy - 5, 'text-anchor': 'middle', class: 'val' }, r.n.toLocaleString()));
      });
      put(id, s, asTable(rows, head));
    }
    function bars(id, rows, head) {
      if (!rows.some(r => r.n)) return put(id, el('p', { class: 'dash-empty' }, 'No open tasks here.'));
      const W = Math.max(260, $(id).clientWidth), row = 28, L = 122, max = Math.max(...rows.map(r => r.n)), H = rows.length * row;
      const s = sv('svg', { viewBox: `0 0 ${W} ${H}`, height: H });
      rows.forEach((r, i) => {
        const y = i * row + 6, w = (W - L - 40) * r.n / max, c = Math.min(4, w);
        s.append(mark({ x: 0, y: i * row, width: W, height: row },
          `M${L},${y}H${L + w - c}Q${L + w},${y} ${L + w},${y + c}V${y + 16 - c}Q${L + w},${y + 16} ${L + w - c},${y + 16}H${L}Z`, r));
        const name = r.name.length > 17 ? r.name.slice(0, 16) + '…' : r.name;
        s.append(sv('text', { x: L - 8, y: y + 12, 'text-anchor': 'end', 'pointer-events': 'none' }, name),
                 sv('text', { x: L + w + 6, y: y + 12, class: 'val', 'pointer-events': 'none' }, r.n.toLocaleString()));
      });
      put(id, s, asTable(rows, head));
    }

    function buckets(range, ends) {
      const now = new Date(clock()), y = now.getFullYear(), m = now.getMonth(), d = now.getDate(), out = [];
      const add = (from, to, name, full) => out.push({ from: +from, to: +to, name, full, n: 0, find: doneFrom(+from, +to) });
      if (range === '30') for (let i = 29; i >= 0; i--) {
        const a = new Date(y, m, d - i);
        add(a, new Date(y, m, d - i + 1), fmt(a, { month: 'short', day: 'numeric' }), fmt(a, { weekday: 'long', month: 'long', day: 'numeric' }));
      } else if (range === '90') {
        const mon = d - (now.getDay() + 6) % 7;
        for (let i = 12; i >= 0; i--) {
          const a = new Date(y, m, mon - 7 * i), short = fmt(a, { month: 'short', day: 'numeric' });
          add(a, new Date(y, m, mon - 7 * i + 7), short, `Week of ${short}`);
        }
      } else {
        let n = 11;
        if (range === 'all') { const f = new Date(ends.length ? Math.min(...ends) : now); n = (y - f.getFullYear()) * 12 + m - f.getMonth(); }
        for (let i = n; i >= 0; i--) {
          const a = new Date(y, m - i, 1);
          add(a, new Date(y, m - i + 1, 1), fmt(a, { month: 'short', year: '2-digit' }), fmt(a, { month: 'long', year: 'numeric' }));
        }
      }
      for (const e of ends) { const b = out.find(b => e >= b.from && e < b.to); if (b) b.n++; }
      return out;
    }

    // The day on show: its name opens the Calendar's Day, the month Month, the number Week
    function dateTitle() {
      const d = new Date(clock()), day = ymd(d).replace(/-/g, ''), n = d.getDate();
      if ($('date').dataset.day === day) return;
      $('date').dataset.day = day;
      const go = (view, label, ...text) => el('a', { href: `calendar-planner.html?date=${day}&view=${view}`, title: `${label} in the Calendar` }, ...text);
      const nth = /^en/i.test(navigator.language) ? n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th' : '';
      $('date').replaceChildren(
        go('day', 'This day', el('span', { class: 'long' }, fmt(d, { weekday: 'long' })), el('span', { class: 'short' }, fmt(d, { weekday: 'short' }))), ' ',
        go('month', 'This month', fmt(d, { month: 'short' })), ' ', go('week', 'This week', n + nth), `, ${d.getFullYear()}`);
    }

    function render() {
      dateTitle();
      const day = past && fmt(dayAt(past.i), { day: 'numeric', month: 'long', year: 'numeric' });
      $('pastbar').hidden = !past; $('pastday').textContent = past ? `Showing the past: ${day}` : '';
      $('dueTitle').textContent = past ? `Overdue and due soon, as of ${day}` : 'Overdue and due in the next 7 days';
      $('recentTitle').textContent = past ? `Latest changes, as of ${day}` : 'Latest changes';
      const now = clock(), range = $('range').value;
      const mine = all.filter(passes);
      const pending = mine.filter(t => t.status === 'pending' || t.status === 'waiting');
      const waiting = pending.filter(t => when(t.wait) > now), open = pending.filter(t => !(when(t.wait) > now));
      const due = pending.filter(t => t.due).map(t => ({ t, at: when(t.due) })).sort((a, b) => a.at - b.at);
      const late = due.filter(d => d.at < now), soon = due.filter(d => d.at >= now && d.at < now + 7 * DAY);
      const ends = mine.filter(t => t.status === 'completed' && t.end).map(t => when(t.end));

      const cols = buckets(range, ends), total = cols.reduce((s, c) => s + c.n, 0), from = cols[0].from;
      const before = ends.filter(e => e < from && e >= from - (now - from)).length;
      const label = $('range').selectedOptions[0].text.toLowerCase();
      const tile = (name, value, sub, find, hero) => el(find && value ? 'a' : 'div', { class: 'dash-card' + (hero ? ' dash-hero' : ''), ...(find && value ? { href: listUrl(find), title: 'Show in the List' } : {}) }, el('div', { class: 'dash-sub' }, name),
        el('div', { class: 'dash-value' }, value.toLocaleString()), el('div', { class: 'dash-sub' }, sub));
      $('tiles').replaceChildren(
        tile('Open', open.length, waiting.length ? `and ${waiting.length} hidden until later` : 'none hidden until later', !past && OPEN, true),
        tile('Overdue', late.length, late.length ? `oldest: ${fmt(late[0].at, { month: 'short', day: 'numeric' })}` : 'all caught up', !past && `${WAITS} due.before:now`),
        tile('Due in the next 7 days', soon.length, soon.length ? `next: ${fmt(soon[0].at, { weekday: 'short', month: 'short', day: 'numeric' })}` : 'nothing coming up', !past && `${WAITS} due.after:now due.before:now+7d`),
        tile(past ? 'Completed that day' : 'Completed today', ends.filter(e => e >= day0(now)).length, `${ends.filter(e => e >= day0(now, -1) && e < day0(now)).length} the day before`, doneFrom(day0(now), day0(now, 1))),
        tile(`Completed, ${label}`, total, range === 'all' ? 'since your first one' : `${before} in the period before`, range === 'all' ? 'status:completed' : doneFrom(from, cols[cols.length - 1].to)));
      if (!past) twNav.setCount(open.length, live.filter(t => isOpen(t, now)).length);

      $('doneTitle').textContent = `Tasks completed per ${{ 30: 'day', 90: 'week' }[range] || 'month'}`;
      columns('done', cols, { 30: 'Day', 90: 'Week' }[range] || 'Month');

      const by = new Map(), one = new Set(open.map(top1)).size === 1;      // one project: its sub-projects
      const key = t => one ? (t.project || 'no project') : top1(t);
      for (const t of open) by.set(key(t), (by.get(key(t)) || 0) + 1);
      const inProject = name => name === 'no project' ? 'project.none:' : one ? `project.is:${quoted(name)}` : `( project.is:${quoted(name)} or project:${quoted(name + '.')} )`;
      let rows = [...by].map(([name, n]) => ({ name, n, find: !past && `${OPEN} ${inProject(name)}` })).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
      if (rows.length > 9) rows = [...rows.slice(0, 8), { name: `${rows.length - 8} others`, n: rows.slice(8).reduce((s, r) => s + r.n, 0) }];
      bars('projects', rows, 'Project');

      const ages = [['Under a week', 7], ['1–4 weeks', 28], ['1–3 months', 91], ['3–6 months', 182], ['6–12 months', 365], ['Over a year', Infinity]]
        .map(([name, max]) => ({ name, max, n: 0 }));
      ages.forEach((a, i) => { a.find = !past && [OPEN, i && `entry.before:now-${ages[i - 1].max}d`, a.max < Infinity && `entry.after:now-${a.max}d`].filter(Boolean).join(' '); });
      for (const t of open) if (t.entry) ages.find(a => (now - when(t.entry)) / DAY < a.max).n++;
      bars('ages', ages, 'Age');

      const list = [...late, ...soon], shown = list.slice(0, 12);
      $('due').replaceChildren(!list.length ? el('p', { class: 'dash-empty' }, 'Nothing overdue, and nothing due this week.') :
        el('table', {}, ...shown.map(({ t, at }) => el('tr', {},
          el('td', { class: 'nowrap' }, el('span', { class: at < now ? 'critical' : 'warning', 'aria-hidden': 'true' }, at < now ? '▲ ' : '◷ '), at < now ? 'Overdue' : 'Due soon'),
          el('td', {}, nameOf(t), t.project ? el('div', { class: 'dash-sub' }, t.project) : ''),
          el('td', { class: 'num' }, fmt(at, { month: 'short', day: 'numeric' }))))),
        list.length > shown.length ? el('p', { class: 'dash-empty' }, `and ${list.length - shown.length} more`) : '');

      const verb = t => t.status === 'completed' ? 'Completed' : t.status === 'deleted' ? 'Deleted' : t.entry === t.modified ? 'Added' : t.start ? 'Started' : 'Changed';
      const latest = mine.filter(t => t.modified && t.status !== 'recurring').sort((a, b) => b.modified < a.modified ? -1 : b.modified > a.modified ? 1 : 0).slice(0, 10);
      $('recent').replaceChildren(!latest.length ? el('p', { class: 'dash-empty' }, 'No tasks here yet.') :
        el('table', {}, ...latest.map(t => el('tr', fresh.has(t.uuid) ? { class: 'fresh' } : {},
          el('td', { class: 'nowrap' }, verb(t)), el('td', {}, nameOf(t), t.project ? el('div', { class: 'dash-sub' }, t.project) : ''),
          el('td', { class: 'num' }, ago(when(t.modified)))))));
      fresh = new Set();
      ownPanels(); nag(); comingUp();
    }

    // ── what's coming: the Calendar's layers (holidays, your events, the moon, seasons, clock changes), the ones
    // Settings → Calendar shows, for 30 days from the day on show. Not tasks: no filter applies ──
    const COMING = 8;
    let layersOn = null, comingFor = '';                  // comingFor: the day it was last drawn for
    async function comingUp() {
      const from = TW.layers.dayKey(new Date(clock())), to = TW.layers.addDays(from, 30);
      if (comingFor === from) return;
      comingFor = from;
      let found = [];
      try {
        layersOn ||= await TW.api.get('api/config');
        found = await TW.layers.fetch(from, to, layersOn);
      } catch (e) { console.warn('[dashboard] coming up:', e); }
      if (comingFor !== from) return;                    // another day is on show by now
      if (!found.length) comingFor = '';                 // none, or no answer: asked again (answers are kept)
      const starts = i => i.start < from ? from : i.start, date = k => new Date(+k.slice(0, 4), k.slice(4, 6) - 1, +k.slice(6));
      found.sort((a, b) => starts(a).localeCompare(starts(b)) || (a.at || 0) - (b.at || 0) || a.title.localeCompare(b.title));
      const name = k => !past && k === from ? 'Today' : !past && k === TW.layers.addDays(from, 1) ? 'Tomorrow' : fmt(date(k), { weekday: 'short', month: 'short', day: 'numeric' });
      const sub = text => el('span', { class: 'dash-sub' }, text);
      $('events').hidden = !found.length;
      $('coming').replaceChildren(...found.slice(0, COMING).map(i => el('li', {}, sub(name(starts(i)) + ' '),
        i.icon ? el('span', { 'aria-hidden': 'true' }, i.icon + ' ') : '',
        el('a', { href: `calendar-planner.html?date=${starts(i)}&view=day`, title: 'This day in the Calendar' }, i.title),
        i.time ? sub(' ' + i.time) : '', i.end > starts(i) ? sub(` to ${fmt(date(i.end), { month: 'short', day: 'numeric' })}`) : '')),
        ...(found.length > COMING ? [el('li', {}, sub(`and ${found.length - COMING} more in the next 30 days`))] : []));
    }

    // ── your own panels, from dashboard.rc: a title and a filter ──
    let rc = null, rcText = '', own = {};                 // own: each panel's match, or { error }
    function ownPanel(name) {
      const { title, filter, limit, open } = rc.own[name], m = own[name], box = $('own-' + name), now = clock();
      if (!box) return;
      const heading = (n) => box.querySelector('h2').replaceChildren(past || m?.error ? title : el('a', { href: listUrl(`( ${filter} )` + (open ? ' ' + OPEN : '')), title: 'Show in the List' }, title),
        n === undefined ? '' : el('span', { class: 'dash-sub' }, n.toLocaleString()));
      const body = box.lastElementChild;
      if (!m || m.error || (past && !m.versions)) { heading(); return body.replaceChildren(el('p', { class: 'dash-empty' }, m?.error ? `This panel's filter doesn't work: ${m.error}` : 'Loading…')); }
      const at = t => when(t.due) ?? Infinity;
      const list = all.filter(t => (t.v === undefined ? m.uuids.has(t.uuid) : m.versions.has(t.v)) && passes(t) && (!open || isOpen(t, now)))
        .sort((a, b) => (when(b.end) || 0) - (when(a.end) || 0) || (at(a) === at(b) ? 0 : at(a) - at(b)) || (when(b.entry) || 0) - (when(a.entry) || 0));
      heading(list.length);
      body.replaceChildren(!list.length ? el('p', { class: 'dash-empty' }, 'No tasks here.') :
        el('table', {}, ...list.slice(0, limit).map(t => {
          const late = !t.end && at(t) < now, day = when(t.end) || when(t.due);
          return el('tr', {}, el('td', {}, nameOf(t), t.project ? el('div', { class: 'dash-sub' }, t.project) : ''),
            el('td', { class: 'num' }, late ? el('span', { class: 'critical' }, '▲ ', el('span', { class: 'sr-only' }, 'overdue ')) : '', day ? fmt(day, { month: 'short', day: 'numeric' }) : ''));
        })), list.length > limit ? el('p', { class: 'dash-empty' }, `and ${list.length - limit} more`) : '');
    }
    const ownPanels = () => rc && Object.keys(rc.own).forEach(ownPanel);
    // The panels follow the file: a change to it shows at the next refresh
    async function settings() {
      const d = await get('api/dash/settings'), text = JSON.stringify(d);
      if (text === rcText) return;
      const range = rc?.range; rc = d; rcText = text; own = {};
      if (range !== d.range) $('range').value = d.range;
      $('rcnote').hidden = !d.problems.length;
      $('rcnote').replaceChildren('In dashboard.rc:', ...d.problems.map(p => el('div', {}, p)));
      arrange(false);
      grid.querySelectorAll('[data-own]').forEach(p => p.remove());
      for (const [name, p] of Object.entries(d.own))
        grid.append(el('section', { class: 'dash-card', 'data-part': name, 'data-name': p.title, 'data-own': '', id: 'dash-own-' + name }, el('h2', {}, p.title), el('div')));
      usual = d.panels;
      grid.querySelectorAll(':scope > [data-part]').forEach(p => p.classList.toggle('dash-off', !usual.includes(p.dataset.part)));
      placeSaved();
    }
    async function judgeOwn(now) {                        // now: '&now=1', or '' for the past days too
      const mine = rc;
      await Promise.all(Object.entries(rc.own).map(async ([name, p]) => {
        let m;
        try { const d = await get('api/dash/match?' + new URLSearchParams({ rawfilter: p.filter }) + now); m = { uuids: new Set(d.uuids), versions: d.versions ? new Set(d.versions) : own[name]?.versions }; }
        catch (e) { m = { error: e.message }; }
        if (rc === mine) { own[name] = m; if (!past) ownPanel(name); }
      }));
    }

    async function get(url) {
      const d = await TW.api.get(url);
      if (!d.success) throw new Error(d.error || 'No answer');
      return d;
    }
    function lost(e) { $('note').hidden = false; $('note').textContent = TW.api.networkError(e); }
    // A task's name opens it in the List, finished ones too
    const nameOf = t => el('a', { href: './?rawfilter=' + encodeURIComponent('uuid:' + t.uuid) }, t.description);

    // Two stages: today at once, then the past days, which a phone takes seconds over. The next change needn't wait
    // for those: an answer about the past counts only if nothing newer was asked (turn).
    let turn = 0, pastDays = Promise.resolve();
    async function load() {
      const mine = ++turn;
      await settings();
      const d = await get('api/dash'), next = new Map(d.tasks.map(t => [t.uuid, t.modified]));
      if (seen) fresh = new Set([...next].filter(([u, m]) => seen.get(u) !== m).map(([u]) => u));
      seen = next; live = d.tasks; if (!past) all = live;
      $('note').hidden = !d.unread;
      $('note').textContent = `${plural(d.unread, 'line')} in your task files can't be read, so the numbers here leave ${d.unread === 1 ? 'it' : 'them'} out.`;
      const p = new URLSearchParams(twNav.stateToParams()); p.delete('status');
      const filter = p.toString();
      if (filter === asked && !past) render();           // the tasks changed, the filter didn't: no need to wait
      waiting(true);
      await Promise.all([judge(filter), judgeOwn('&now=1'), nags().catch(lost)]);
      pastDays = pastDays.then(() => mine === turn && thePast(filter, mine)).catch(lost);
    }
    const waiting = on => { $('time').classList.toggle('busy', on); if (on && past) $('pastday').textContent = 'Showing the past: working it out…'; };

    // What the context or the command bar's filter matches. Asked again when it, or the tasks, change
    let asked = null, versionsPass = null;                // versionsPass: the versions of past days it matches; null: all
    async function judge(filter) {
      try {
        const m = filter ? await get('api/dash/match?now=1&' + filter) : { expr: '', uuids: null };
        match = { expr: m.expr, uuids: m.uuids && new Set(m.uuids) };
      } catch (e) { match = { expr: '', uuids: new Set() }; asked = filter; render(); throw e; }
      asked = filter;
      if (!past) render();
    }
    async function thePast(filter, mine) {
      const d = await get('api/dash/days');
      const m = filter ? await get('api/dash/match?' + filter) : { versions: null };
      if (mine !== turn) return;
      ({ days, versions } = d); $('time').hidden = !days.length;
      for (const v in versions) versions[v].v = Number(v);
      versionsPass = m.versions && new Set(m.versions);
      kept.clear();                          // the versions' numbers are this answer's
      await judgeOwn('');
      if (mine !== turn) return;
      waiting(false);
      if (past) await go(past.i); else { render(); timeline(); }
    }

    // ── the nag: smart-nag's rules, the first task that the filters pass. Today's only: "due today" means today ──
    let nagList = null, nagProblems = [], nagAt = 0, nagKey = '';
    async function nags() { ({ nags: nagList, problems: nagProblems } = await get('api/dash/nag')); nag(); }
    function nag() {
      $('nag').hidden = !nagList || !!past;
      if ($('nag').hidden) return;
      const by = new Map(live.map(t => [t.uuid, t])), list = nagList.filter(n => by.has(n.uuid) && passes(by.get(n.uuid)));
      const key = list.map(n => n.uuid).join();
      if (key !== nagKey) { nagKey = key; nagAt = 0; }    // another filter, or a change: from the top
      const n = list[nagAt], late = n && when(by.get(n.uuid).due) < Date.now() && by.get(n.uuid).due;
      const count = s => s.replaceAll('{count}', list.filter(x => x.rule === n.rule).length);
      const more = el('button', { type: 'button', title: 'The next most pressing', 'aria-label': 'The next most pressing' }, '›');
      more.onclick = () => { nagAt = (nagAt + 1) % list.length; nag(); $('nagline').querySelector('button').focus(); };
      $('nagline').replaceChildren(...(n ? [el('span', { class: late ? 'critical' : 'warning', 'aria-hidden': 'true' }, late ? '▲' : '●'),
        el('span', { class: 'rest' }, count(n.before).trim()), nameOf(by.get(n.uuid)), el('span', { class: 'rest' }, count(n.after).trim())]
        : [el('span', { class: 'dash-sub' }, 'Nothing to nag about here.')]),
        ...(nagProblems.length ? [el('span', { class: 'dash-sub problem' }, `smart-nag.rc: ${nagProblems.join('; ')}`)] : []), ...(list.length > 1 ? [more] : []));
    }

    // ── the time machine ──
    const midnight = day => { const [y, m, d] = day.split('-'); return new Date(y, m - 1, d).getTime(); };
    const nth = t => Math.round((day0(t) - midnight(days[0].day)) / DAY);      // days since the first; rounds over DST
    const dayAt = i => { const [y, m, d] = days[0].day.split('-'); return new Date(y, m - 1, +d + i).getTime(); };
    const recorded = i => days.findLast(d => nth(midnight(d.day)) <= i) || days[0];
    const openOn = d => d.open.filter(v => passes(versions[v])).length;
    const long = t => fmt(t, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

    function timeline() {
      if (!days.length) return;
      const last = Math.max(1, nth(Date.now())), at = past ? past.i : last;
      $('slider').max = last; $('slider').value = at; $('slider').setAttribute('aria-valuetext', long(dayAt(at)));
      $('earlier').disabled = at <= 0; $('later').disabled = $('today').disabled = !past;
      $('time').classList.toggle('past', !!past);
      $('timeTitle').textContent = past ? `Your tasks on ${long(dayAt(at))}` : 'Open tasks over time';

      const liveOpen = live.filter(t => isOpen(t, Date.now()) && passes(t)).length;
      const pts = days.map(d => ({ i: nth(midnight(d.day)), n: openOn(d), full: long(midnight(d.day)) })).filter(p => p.i < last);
      pts.push({ i: last, n: liveOpen, full: 'Now' });
      if (past) {
        const now = new Map(live.map(t => [t.uuid, t])), n = { completed: 0, deleted: 0, open: 0, gone: 0 };
        const then = all.filter(t => isOpen(t, past.clock) && passes(t));
        for (const t of then) { const s = now.get(t.uuid)?.status; n[s === undefined ? 'gone' : s in n ? s : 'open']++; }
        $('then').textContent = `Of the ${plural(then.length, 'task')} open then, you've since completed ${n.completed} and deleted ${n.deleted}, and ${n.open} ${n.open === 1 ? 'is' : 'are'} still open`
          + (n.gone ? `; ${n.gone} ${n.gone === 1 ? 'is' : 'are'} no longer in your files.` : '.')
          + (past.same ? '' : ` Nothing was recorded that day, so this is how things stood on ${long(midnight(past.day))}.`);
      } else $('then').textContent = 'Drag the slider or click the chart to see everything below as it was on that day.';

      const W = Math.max(280, $('timeline').clientWidth), H = 130, L = 34, R = 12, T = 10, B = 22, base = H - B;
      const max = Math.max(1, ...pts.map(p => p.n)), step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500, 1000].find(s => max / s <= 3) || max, top = Math.ceil(max / step) * step;
      const x = i => L + (W - L - R) * i / last, y = n => T + (base - T) * (1 - n / top), s = sv('svg', { viewBox: `0 0 ${W} ${H}`, height: H });
      for (let v = 0; v <= top; v += step) s.append(sv('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), class: 'gridline' }), sv('text', { x: L - 8, y: y(v) + 4, 'text-anchor': 'end' }, v));
      const first = new Date(dayAt(0)); let lastX = -99;
      for (let m = 1; ; m++) {
        const d = new Date(first.getFullYear(), first.getMonth() + m, 1), i = nth(d); if (i > last) break;
        if (x(i) - lastX > 52 && x(i) < W - 28) { s.append(sv('text', { x: x(i), y: H - 5, 'text-anchor': 'middle' }, fmt(d, { month: 'short' }))); lastX = x(i); }
      }
      const line = pts.map((p, k) => `${k ? 'L' : 'M'}${x(p.i)},${y(p.n)}`).join('');
      const shown = pts.findLast(p => p.i <= at) || pts[0], cross = sv('line', { y1: T, y2: base, class: 'cross', visibility: 'hidden' });
      s.append(sv('path', { d: `${line}L${x(last)},${base}L${x(pts[0].i)},${base}Z`, class: 'area' }), sv('path', { d: line, class: 'trend' }), cross,
               sv('line', { x1: x(at), x2: x(at), y1: T, y2: base, class: 'cross' }), sv('circle', { cx: x(at), cy: y(shown.n), r: 5, class: 'dot' }));
      const over = sv('rect', { x: L, y: 0, width: W - L - R, height: base, fill: 'transparent' }); s.append(over);
      const under = e => { const b = over.getBoundingClientRect(), i = Math.max(0, Math.min(last, (e.clientX - b.x) / b.width * last)); return pts.reduce((a, p) => Math.abs(p.i - i) < Math.abs(a.i - i) ? p : a); };
      over.addEventListener('pointermove', e => { const p = under(e); cross.setAttribute('x1', x(p.i)); cross.setAttribute('x2', x(p.i)); cross.setAttribute('visibility', 'visible'); showTip(e.clientX, e.clientY, plural(p.n, 'open task'), p.full); });
      over.addEventListener('pointerleave', () => { cross.setAttribute('visibility', 'hidden'); $('tip').hidden = true; });
      over.addEventListener('click', e => { stop(); go(under(e).i); });
      put('timeline', s); put('timeTable', asTable(pts.map(p => ({ name: p.full, n: p.n })), 'Day'));
    }

    const kept = new Map(); let want = 0;                 // the last few days fetched; only the latest request counts
    async function go(i) {
      const mine = ++want;
      if (i >= nth(Date.now())) { past = null; all = live; render(); return timeline(); }
      i = Math.max(0, i);
      const d = recorded(i), same = nth(midnight(d.day)) === i;
      if (!kept.has(d.commit)) {
        kept.set(d.commit, (await get(`api/dash?at=${d.commit}`)).tasks);
        if (kept.size > 20) kept.delete(kept.keys().next().value);
      }
      if (mine !== want) return;
      past = { i, day: d.day, same, clock: same ? d.at : dayAt(i + 1) - 1000 }; all = kept.get(d.commit);
      render(); timeline();
    }
    let playing = 0;
    const stop = () => { playing = 0; $('play').textContent = 'Play'; };
    const step = way => {                                 // to the next recorded day that way
      const at = past ? past.i : nth(Date.now()), on = days.map(d => nth(midnight(d.day)));
      return way < 0 ? on.findLast(i => i < at) ?? 0 : on.find(i => i > at) ?? nth(Date.now());
    };
    const seek = i => go(i).catch(lost);
    $('slider').oninput = e => { stop(); seek(+e.target.value); };
    $('earlier').onclick = () => { stop(); seek(step(-1)); };
    $('later').onclick = () => { stop(); seek(step(1)); };
    $('today').onclick = $('today2').onclick = () => { stop(); seek(Infinity); };
    $('play').onclick = async () => {
      if (playing) return stop();
      const run = playing = Date.now(); $('play').textContent = 'Pause';
      if (!past) await seek(0);
      while (playing === run && past) { await new Promise(r => setTimeout(r, 250)); if (playing === run) await seek(step(1)); }
      if (playing === run) stop();
    };
    let busy = Promise.resolve();
    const refresh = () => { busy = busy.then(load).catch(lost); };
    $('range').onchange = () => { render(); timeline(); };
    let timer; addEventListener('resize', () => { clearTimeout(timer); timer = setTimeout(() => { if (seen) { render(); timeline(); } }, 100); });
    setInterval(() => seen && render(), 6e4);            // "overdue" and "5 min ago" move by themselves
    // The nav bar's text, priority, project and tags need no server; anything else may have changed the tasks
    document.addEventListener('tw-filter-change', e => { if (e.detail?.clientOnly && seen) { render(); timeline(); } else refresh(); });
    document.addEventListener('tw-vtags-loaded', () => { if (seen) { render(); timeline(); } });
    document.addEventListener('tw-open-add', () => { location.href = './?add=1'; });    // the Add dialog is the List's

    // ── Arrange: the panels' order, kept on this device ──
    const ORDER_KEY = 'tw-dash-order', grid = $('grid');
    const parts = () => [...grid.querySelectorAll(':scope > [data-part]:not(.dash-off)')];
    let usual = parts().map(p => p.dataset.part);         // dashboard.rc's order, once it's read
    const keep = () => { try { localStorage.setItem(ORDER_KEY, JSON.stringify(parts().map(p => p.dataset.part))); } catch {} ends(); };
    const ends = () => parts().forEach((p, i, a) => { const [up, down] = p.querySelectorAll('.dash-handle button'); if (up) { up.disabled = !i; down.disabled = i === a.length - 1; } });
    // A panel the saved order doesn't know (a later version's) keeps its usual place, after the ones before it
    function place(order) {
      const known = Array.isArray(order) ? order.filter(x => usual.includes(x)) : [];
      usual.forEach((x, i) => { if (!known.includes(x)) known.splice(i ? known.indexOf(usual[i - 1]) + 1 : 0, 0, x); });
      for (const x of known) grid.append(grid.querySelector(`:scope > [data-part="${x}"]`));
    }
    const placeSaved = () => { try { place(JSON.parse(localStorage.getItem(ORDER_KEY))); } catch { place(); } };
    placeSaved();
    let sorter = null;
    function arrange(on) {
      grid.classList.toggle('arranging', on); $('reset').hidden = !on;
      $('arrange').textContent = on ? 'Done' : 'Arrange'; $('arrange').setAttribute('aria-pressed', on);
      grid.querySelectorAll('.dash-handle').forEach(h => h.remove());
      sorter?.destroy(); sorter = null;
      if (!on) return;
      for (const p of parts()) {
        const move = (way, label) => {
          const b = el('button', { type: 'button', 'aria-label': `Move ${p.dataset.name} ${label}` }, way < 0 ? '↑' : '↓');
          b.onclick = () => { const a = parts(), i = a.indexOf(p); way < 0 ? a[i - 1].before(p) : a[i + 1].after(p); keep(); (b.disabled ? b.parentNode.querySelector('button:not(:disabled)') : b).focus(); p.scrollIntoView({ block: 'nearest' }); };
          return b;
        };
        p.prepend(el('div', { class: 'dash-handle' }, el('span', { 'aria-hidden': 'true' }, '⠿ '), el('span', {}, p.dataset.name), move(-1, 'earlier'), move(1, 'later')));
      }
      sorter = new Sortable(grid, { handle: '.dash-handle', filter: 'button', preventOnFilter: false, draggable: '[data-part]', animation: 150, forceFallback: true, onEnd: keep });
      ends();
    }
    $('arrange').onclick = () => arrange(!grid.classList.contains('arranging'));
    $('reset').onclick = () => { place(); try { localStorage.removeItem(ORDER_KEY); } catch {} ends(); };
    refresh();
})();
