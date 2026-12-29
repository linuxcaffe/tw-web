// tw-web — the nav filter and the task sort, one copy for every view (consolidation step 2).
// Loads after tw-api.js, which declares TW. Pure functions: tests/js/tw-filter.test.cjs runs them in Node.

// ── TW.sort ───────────────────────────────────────────────────────────────────
// The priority order is task's own, uda.priority.values, highest first. An empty value places tasks
// with no priority (1,2,H,3,4,M,,5,6,L: after M); without one they go last. nav.js hands it over from
// /api/config, and it's kept in localStorage so a page's first sort has it. Until then, 2.6.2's default.
TW.sort = (() => {
    const PRI_KEY = 'tw-priority-values';
    let order = ['H', 'M', 'L', ''];

    // values: the rc value, 'H,M,L,'. Returns true when the order changed
    function setPriorities(values) {
        const next = String(values || '').split(',').map(v => v.trim());
        if (!next.some(Boolean) || next.join() === order.join()) return false;
        order = next;
        try { localStorage.setItem(PRI_KEY, next.join()); } catch {}
        return true;
    }
    try { setPriorities(localStorage.getItem(PRI_KEY)); } catch {}

    // Place in the order, 0 = highest, any case; -1 when it isn't in it
    function priIndex(p) {
        const v = String(p ?? '').toUpperCase();
        return order.findIndex(o => o.toUpperCase() === v);
    }
    // The value as the rc spells it ('h' → 'H'), '' when it isn't one
    const priValue = p => order[priIndex(p)] || '';

    // Higher rank = higher priority; one that isn't in the order ranks 0
    function priRank(p) {
        const i = priIndex(p);
        return i === -1 ? 0 : order.length - i;
    }

    // The List's sort (also the Calendar sidebar's). The server sends tasks in urgency order,
    // so 'urgency' keeps it (or reverses it). Ascending puts low priority and early dates first.
    function tasks(list, field, reverse) {
        const rev = reverse ? -1 : 1;
        if (field === 'urgency') return reverse ? [...list].reverse() : list;
        return [...list].sort((a, b) => {
            let av = a[field], bv = b[field];
            if (field === 'priority') { av = priRank(av); bv = priRank(bv); }
            else if (field === 'tags') { av = (av || []).join(','); bv = (bv || []).join(','); }
            // Dates: ISO strings sort lexicographically = chronologically
            av = av ?? '';
            bv = bv ?? '';
            if (av < bv) return -1 * rev;
            if (av > bv) return  1 * rev;
            return 0;
        });
    }

    return { setPriorities, priIndex, priValue, priRank, tasks };
})();

// ── TW.indicators ─────────────────────────────────────────────────────────────
// The symbols a task's UDAs show on its line: uda.user.djp.indicator for user:djp, else
// uda.user.indicator for any user. Plain letters and digits (R, W, K) are for task's own reports and
// don't show here. Handed over by nav.js and kept in localStorage, as the priority order is.
// tag(name) is a tag's symbol, from tag.<name>.indicator, or ''.
TW.indicators = (() => {
    const KEY = 'tw-indicators', TAG_KEY = 'tw-tag-indicators';
    let map = {}, tags = {};

    // next: {uda: {value: symbol, '': symbol}}. Returns true when it changed
    function set(next) {
        const json = JSON.stringify(next || {});
        if (json === JSON.stringify(map)) return false;
        map = JSON.parse(json);
        try { localStorage.setItem(KEY, json); } catch {}
        return true;
    }
    try { set(JSON.parse(localStorage.getItem(KEY))); } catch {}

    // next: {tag: symbol}. Returns true when it changed
    function setTags(next) {
        const json = JSON.stringify(next || {});
        if (json === JSON.stringify(tags)) return false;
        tags = JSON.parse(json);
        try { localStorage.setItem(TAG_KEY, json); } catch {}
        return true;
    }
    try { setTags(JSON.parse(localStorage.getItem(TAG_KEY))); } catch {}

    const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined;

    const shows = symbol => !!symbol && !/^[\p{L}\p{N}]+$/u.test(symbol);
    const tag = name => shows(own(tags, name)) ? own(tags, name) : '';

    // [{ name, value, symbol }], by attribute name
    function of(task) {
        return Object.keys(map).sort().flatMap(name => {
            const value = String(own(task, name) ?? '');
            if (!value) return [];
            const symbol = own(map[name], value) ?? own(map[name], '');
            return shows(symbol) ? [{ name, value, symbol }] : [];
        });
    }

    return { set, setTags, of, tag };
})();

// ── TW.filter ─────────────────────────────────────────────────────────────────
// The nav bar's filter, priority, project and tags inputs, applied client-side.
TW.filter = (() => {
    // Recognised modifiers for text/ordered fields
    const TEXT_MODS = new Set(['is','isnt','not','contains','startswith','endswith','any','none']);
    const ORD_MODS  = new Set(['is','isnt','any','none']);

    // Parse a leading modifier prefix from input: ".mod:val" → {mod, val}
    // or "< val" / "> val" → {mod:'lt'/'gt', val}. Returns null if no prefix.
    function parseModifier(input) {
        const m = input.match(/^\.([a-z]+):(.*)/i);
        if (m) return { mod: m[1].toLowerCase(), val: m[2] };
        const c = input.match(/^([<>])\s+(.*)/);
        if (c) return { mod: c[1] === '<' ? 'lt' : 'gt', val: c[2] };
        return null;
    }

    // Compare a scalar field value against a filter string, with optional modifier.
    // type: 'text' (case-insensitive string ops) | 'ord' (priority order: "> M" = higher than M)
    function matchAttr(fieldVal, input, type) {
        const p = parseModifier(input);
        const fv = String(fieldVal);

        if (!p) {
            // default: contains (text) or is (ord)
            return type === 'ord'
                ? fv.toLowerCase() === input.toLowerCase()
                : fv.toLowerCase().includes(input.toLowerCase());
        }

        const { mod, val } = p;
        const fvl = fv.toLowerCase();
        const vl  = val.toLowerCase();

        if (mod === 'lt' || mod === 'gt') {
            const ai = TW.sort.priIndex(fv);
            const bi = TW.sort.priIndex(val);
            if (ai === -1 || bi === -1) {
                // fall back to numeric if both parse as numbers
                const an = parseFloat(fv), bn = parseFloat(val);
                if (isNaN(an) || isNaN(bn)) return false;
                return mod === 'lt' ? an < bn : an > bn;
            }
            // The order runs highest first, so "> M" (higher than M) means an earlier index
            return mod === 'gt' ? ai < bi : ai > bi;
        }

        const allowed = type === 'ord' ? ORD_MODS : TEXT_MODS;
        if (!allowed.has(mod)) return false;  // unrecognised modifier → no match

        switch (mod) {
            case 'any':        return fv !== '';
            case 'none':       return fv === '';
            case 'is':         return fvl === vl;
            case 'isnt':
            case 'not':        return fvl !== vl;
            case 'contains':   return fvl.includes(vl);
            case 'startswith': return fvl.startsWith(vl);
            case 'endswith':   return fvl.endsWith(vl);
            default:           return false;
        }
    }

    // Virtual tags (+DUE, +OVERDUE, -BLOCKED…) aren't in the export: task decides which tasks
    // have them. nav.js asks /api/vtags and hands the answer here: names, the virtual tags
    // 2.6.2 knows, and sets, {TAG: [uuid…]} for the ones the tags input uses.
    let _virtual = { names: [], sets: {} };
    function setVirtual(v) {
        _virtual = { names: v.names || [], sets: v.sets || {} };
    }
    function getVirtual() { return _virtual; }

    // The terms of a tags input without a modifier: "a, +b -c" → [['+','a'], ['+','b'], ['-','c']]
    function _terms(input) {
        return input.split(/[\s,]+/).filter(Boolean).map(t =>
            t[0] === '+' || t[0] === '-' ? [t[0], t.slice(1)] : ['+', t]).filter(([, tag]) => tag);
    }

    // The tags a filter asks for (not those it excludes): the sidebar's highlight
    function tagTerms(input) {
        input = (input || '').trim();
        const p = parseModifier(input);
        if (p) return p.mod === 'has' && p.val ? [p.val.trim()] : [];
        return _terms(input).filter(([sign]) => sign === '+').map(([, tag]) => tag);
    }

    // The virtual tags an input uses, so nav.js knows which to fetch
    function virtualTerms(input, v = _virtual) {
        input = (input || '').trim();
        const p = parseModifier(input);
        const tags = p ? (p.val ? [p.val.trim()] : []) : _terms(input).map(([, tag]) => tag);
        return [...new Set(tags.filter(t => v.names.includes(t)))];
    }

    // Match a task's tags against a tags filter string. Terms, all of which must hold, are
    // separated by commas or spaces: "x" or "+x" has x, "-x" hasn't. Or one modifier for the
    // whole input: .has:x .hasnt:x .any: .none:. A virtual tag (upper case, one of v.names)
    // matches the tasks task said have it; one not fetched yet matches nothing.
    function matchTags(taskTags, input, task = {}, v = _virtual) {
        const has = tag => v.names.includes(tag)
            ? (v.sets[tag] || []).includes(task.uuid)
            : taskTags.includes(tag);
        const p = parseModifier(input);

        if (!p) return _terms(input).every(([sign, tag]) => (sign === '+') === has(tag));

        const { mod, val } = p;
        switch (mod) {
            case 'has':    return has(val);
            case 'hasnt':  return !has(val);
            case 'any':    return taskTags.length > 0;
            case 'none':   return taskTags.length === 0;
            default:       return false;
        }
    }

    // Does a task pass the nav state's filter/priority/project/tags inputs? (twNav.getState())
    function matchesNav(task, state, v = _virtual) {
        const filter   = (state.filter   || '').trim();
        const priority = (state.priority || '').trim();
        const project  = (state.project  || '').trim();
        const tags     = (state.tags     || '').trim();
        if (filter   && !matchAttr(task.description || '', filter,   'text')) return false;
        if (priority && !matchAttr(task.priority    || '', priority, 'ord'))  return false;
        if (project  && !matchAttr(task.project     || '', project,  'text')) return false;
        if (tags     && !matchTags(task.tags        || [], tags, task, v))    return false;
        return true;
    }

    // The tasks that pass the current nav state (all of them on a page without twNav)
    function navTasks(list) {
        if (!window.twNav) return list;
        const state = window.twNav.getState();
        return list.filter(t => matchesNav(t, state));
    }

    // Defaults for a new task from the nav state: the project, priority and tags it names, so a
    // run of related tasks needs no retyping. A plain value or .is:/.has: names one value;
    // ranges, negatives and other modifiers name none; "+x -y" gives x. The description search is never one.
    function addDefaults(state) {
        const out = {};
        const one = (input, mod) => {
            input = (input || '').trim();
            const p = parseModifier(input);
            if (!p) return input;
            return p.mod === mod ? p.val.trim() : '';
        };
        const project = one(state.project, 'is');
        if (project) out.project = project;
        const pri = TW.sort.priValue(one(state.priority, 'is'));
        if (pri) out.priority = pri;
        // Tags: the ones asked for, less virtual ones (task won't add those)
        const tags = tagTerms(state.tags).filter(t => !_virtual.names.includes(t));
        if (tags.length) out.tags = tags;
        return out;
    }

    return { parseModifier, matchAttr, matchTags, matchesNav, navTasks, addDefaults,
             setVirtual, getVirtual, tagTerms, virtualTerms };
})();

// ── TW.recur ──────────────────────────────────────────────────────────────────
// A recurring task's part, for the ring round its priority dot (cards and calendar events).
// recurrence-overhaul: the template is status:recurring, an instance carries rtemplate.
// Built-in 2.6.2 recurrence: the same status for the parent, and `parent` on each child.
TW.recur = (() => {
    function kind(task) {
        if (!task) return '';
        if (task.status === 'recurring') return 'template';
        if (task.rtemplate || task.parent) return 'instance';
        return '';
    }

    // A template keeps wait, until and the other date relative to its anchor (rwait:due-604800s).
    // The anchor's name in those: ranchor is 'due' or 'sched'.
    function anchorName(template) {
        return template && template.ranchor === 'sched' ? 'sched' : 'due';
    }

    // anchor (a Date) moved by a relative date like 'due-604800s', 'sched-3d' or 'due-1mo', as the
    // hook reads them: months and years by the calendar (clamped to the month's end), the rest by
    // the clock. null when expr isn't one.
    const OFFSET = /^(due|sched|wait)\s*([+-])\s*(\d+)(seconds?|s|minutes?|min|months?|mo|m|hours?|h|days?|d|weeks?|w|years?|y)\s*$/;
    function offsetDate(anchor, expr) {
        const m = OFFSET.exec(String(expr || '').toLowerCase());
        if (!m || !anchor) return null;
        const n = (m[2] === '-' ? -1 : 1) * Number(m[3]), unit = m[4];
        const d = new Date(anchor.getTime());
        if (unit.startsWith('mo') || unit.startsWith('y')) {
            const months = unit.startsWith('mo') ? n : 12 * n;
            const day = d.getDate();
            d.setDate(1);
            d.setMonth(d.getMonth() + months);
            const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
            d.setDate(Math.min(day, last));
            return d;
        }
        const secs = unit.startsWith('min') || unit === 'm' ? 60 : unit.startsWith('s') ? 1
                   : unit.startsWith('h') ? 3600 : unit.startsWith('d') ? 86400 : 604800;
        d.setSeconds(d.getSeconds() + n * secs);
        return d;
    }

    // date as an offset from the anchor, the way the hook writes one: 'due-604800s'
    function offsetExpr(name, anchor, date) {
        const secs = Math.round((date.getTime() - anchor.getTime()) / 1000);
        return `${name}${secs < 0 ? '-' : '+'}${Math.abs(secs)}s`;
    }

    // Whether the hook keeps text as an offset (rwait:due-1mo) rather than a date to convert
    function isOffset(expr) {
        return OFFSET.test(String(expr || '').toLowerCase());
    }

    // The hook's seconds ('due-604800s') in the largest whole unit ('due-1w'); anything else as it is
    const UNITS = [['w', 604800], ['d', 86400], ['h', 3600], ['min', 60]];
    function prettyOffset(expr) {
        const m = /^(due|sched|wait)([+-])(\d+)s$/.exec(String(expr || ''));
        if (!m || m[3] === '0') return String(expr || '');
        const secs = Number(m[3]);
        const [u, n] = UNITS.find(([, n]) => secs % n === 0) || ['s', 1];
        return `${m[1]}${m[2]}${secs / n}${u}`;
    }

    return { kind, anchorName, offsetDate, offsetExpr, isOffset, prettyOffset };
})();

// ── TW.edate ──────────────────────────────────────────────────────────────────
// The effective date: the one date a task shows at in the Agenda and the Calendar, which answer
// "what's coming up?" (tw:docs/tw-web-edate-plan.md, djp 2026-11-23). The earlier of scheduled and
// due (a tie is the due date, the deadline); without either, the earlier of wait and until. Waiting
// isn't hidden there. Pure: {field, at} (a Date) or null. The agenda-edate hook's own `edate` UDA
// (sched first) is never read.
TW.edate = (() => {
    // TW's compact UTC (20261205T140000Z) or an ISO date; null for anything else
    const COMPACT = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/;
    function parse(v) {
        if (!v || typeof v !== 'string') return null;
        const m = COMPACT.exec(v);
        if (m) return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]));
        if (!/^\d{4}-\d{2}-\d{2}/.test(v)) return null;
        const d = new Date(v);
        return isNaN(d) ? null : d;
    }
    // The earliest of fields that hold a date; on a tie the later-listed field wins
    function earliest(task, fields) {
        let best = null;
        for (const field of fields) {
            const at = parse(task[field]);
            if (at && (!best || at <= best.at)) best = { field, at };
        }
        return best;
    }
    return function edate(task) {
        if (!task) return null;
        return earliest(task, ['scheduled', 'due']) || earliest(task, ['wait', 'until']);
    };
})();
