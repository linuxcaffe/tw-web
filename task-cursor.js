/**
 * TW.cursor: the task the keys act on. One task card is lit (.tw-cursor) from the start, the top one, on the
 * List, the Agenda, the Calendar's Unscheduled list and in Kanban's focused lane. ↑ ↓ move it, Enter opens and
 * closes it, S e d x press its own buttons, i shows its info in the console; the mouse, moving over a card, moves the same cursor, so what's lit
 * is always what the keys act on.
 *
 * The pages know nothing of it: they draw their cards, and it finds its task again in the new ones, open or
 * closed as it was. When its task has gone (done, deleted), the next one takes over. A new filter, context or
 * status starts from the top.
 *
 * The Calendar has a second place for it, the grid: u hops between the two, and with no column (a narrow
 * window) the grid has it. calendar-planner.js says what's there (gridCursor); its blocks carry data-task-id.
 *
 *   TW.cursor.settle()   find the task again and light it (kanban.js, when the focused lane changes)
 *   TW.cursor.addGrid({ el, key, tasks, first, band, act })   the Calendar's grid
 */
TW.cursor = (() => {
    const ACTIONS = { S: '[data-task-action="start"], [data-task-action="stop"]', e: '[data-task-action="edit"]',
                      d: '[data-task-action="done"]', x: '[data-task-action="delete"]' };
    const memory = new Map();       // Kanban's lane ('' elsewhere) → {el, uuid, order, i}
    let root = null;                // the element the page draws its cards in
    let kanban = false;
    let grid   = null;              // the Calendar's grid (addGrid)
    let atGrid = false;             // the cursor is there, not in the column
    let gridTask = null;            // its task there, whichever week or view
    let boxed  = false;             // the cards scroll in a box of their own, not with the page (Kanban, the Calendar)
    let filters = '';
    let last = null;                // where the mouse was
    let acted = 0;                  // when a key last acted on the task: the page then draws again, and the view follows it
    let pointer = false, heldByMouse = false;   // the last input; what gave the focused button its focus
    let keyed = false;              // the last input was a key: not so on a page just opened, nor after a swipe
    // A touch screen with no pointer: nothing is lit until a key says there's a keyboard
    let shown = matchMedia('(any-hover: hover)').matches;

    // While the keys drive, a mouse at rest lights nothing (html.tw-keys, styles.css)
    const keysDrive = on => document.documentElement.classList.toggle('tw-keys', on);
    const keysDriving = () => document.documentElement.classList.contains('tw-keys');

    const seen   = () => root.getClientRects().length > 0;      // the Calendar hides its column on a narrow window
    const onGrid = () => !!grid && (atGrid || !seen());
    const lane  = () => kanban ? root.querySelector('.kb-col--focused') : onGrid() ? grid.el : root;
    const keyOf = el => grid?.el.contains(el) ? grid.key() : (kanban && el?.closest('.kb-col')?.dataset.col) || '';
    const cards = () => onGrid() ? grid.tasks() : seen() ? [...(lane()?.querySelectorAll('.task-card') || [])] : [];
    const boxOf = el => kanban ? el.closest('.kb-col-body') : root;

    function remember(el, list) {
        if (onGrid()) gridTask = el.dataset.taskId;
        memory.set(keyOf(el), { el, uuid: el.dataset.taskId, i: list.indexOf(el), order: list.map(c => c.dataset.taskId) });
    }

    // The same task in a list drawn anew (the nearest, when it's also there as a dependency), else its neighbours
    function find(list, was) {
        const same = list.filter(c => c.dataset.taskId === was.uuid)
            .sort((a, b) => Math.abs(list.indexOf(a) - was.i) - Math.abs(list.indexOf(b) - was.i))[0];
        if (same) {
            if (!onGrid()) for (const c of ['expanded', 'collapsed']) same.classList.toggle(c, was.el.classList.contains(c));
            return same;
        }
        for (const uuid of [...was.order.slice(was.i + 1), ...was.order.slice(0, was.i).reverse()]) {
            const next = list.find(c => c.dataset.taskId === uuid);
            if (next) return next;
        }
        return null;
    }

    function settle() {
        if (!root) return null;
        const list = cards();
        const was  = memory.get(keyOf(lane()));
        let el = null;
        if (list.length) {              // an empty one may be loading: its memory stays
            el = (onGrid() && list.find(c => c.dataset.taskId === gridTask))
                || was && (list.includes(was.el) ? was.el : find(list, was)) || (onGrid() ? grid.first(list) : list[0]);
            remember(el, list);
        }
        // On the grid a task past midnight has a block in each day. Only real changes: the grid's observer sees them
        const lit = !shown || !el ? [] : onGrid() ? [...grid.el.querySelectorAll(`[data-task-id="${el.dataset.taskId}"]`)] : [el];
        document.querySelectorAll('.tw-cursor').forEach(c => { if (!lit.includes(c)) c.classList.remove('tw-cursor'); });
        lit.forEach(c => { if (!c.classList.contains('tw-cursor')) c.classList.add('tw-cursor'); });
        return el;
    }

    // The page drew its cards again
    function redrawn() {
        const el = settle();
        if (!el || !acted) return;
        if (Date.now() - acted < 15000 && !inSight(el)) show(el);       // as long as a write may take
        acted = 0;
    }

    function inSight(el, whole = false) {
        const r   = el.getBoundingClientRect();
        if (onGrid()) {
            const { top, bottom } = grid.band(el);
            return whole ? r.top >= top - 1 && r.bottom <= bottom + 1 : r.bottom > top + 4 && r.top < bottom - 4;
        }
        const box = boxed ? boxOf(el).getBoundingClientRect() : { top: 0, bottom: innerHeight };
        const top = Math.max(box.top, document.getElementById('tw-nav-bar')?.getBoundingClientRect().bottom || 0);
        const end = Math.min(box.bottom, innerHeight);
        return whole ? r.top >= top - 1 && r.bottom <= end + 1 : r.bottom > top && r.top < end;
    }

    function show(el) {
        if (onGrid()) { showOnGrid(el); return; }
        if (el === cards()[0]) (boxed ? boxOf(el) : window).scrollTo(0, 0);     // the heading too
        el.scrollIntoView({ block: 'nearest' });                // clear of the nav bar: scroll-margin, styles.css
    }

    // Clear of the "↑ 2 earlier" markers at the edges, the block's top first
    function showOnGrid(el) {
        for (let i = 0; i < 3; i++) {   // the day names stick only once the page has scrolled: measure again
            const r = el.getBoundingClientRect(), { top, bottom, scroller } = grid.band(el);
            const by = r.top < top ? r.top - top - 34
                     : r.bottom > bottom ? Math.min(r.bottom - bottom + 34, r.top - top - 34) : 0;
            if (Math.abs(by) < 1) return;
            scroller ? scroller.scrollBy(0, by) : window.scrollBy(0, by);
        }
    }

    // To the grid, or back to the column. Never to a place with no task in it
    function hop() {
        if (!seen()) return settle();
        const was = atGrid;
        atGrid = !was;
        if (!cards().length) atGrid = was;
        return settle();
    }

    function move(by) {
        const list = cards();
        const el   = settle();
        if (!el) return;
        let next;
        if (inSight(el)) next = list[list.indexOf(el) + by];
        else {                          // scrolled away from it: go on from what's in sight
            const near = list.filter(c => inSight(c, true));
            next = (by > 0 ? near[0] : near[near.length - 1]) || el;
        }
        if (next) { remember(next, list); settle(); }
        show(next || el);
    }

    function onKey(e) {
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        const by = { ArrowDown: 1, ArrowUp: -1 }[e.key];
        const over = grid && e.key === 'u';
        if (!by && !over && e.key !== 'Enter' && e.key !== 'i' && !Object.hasOwn(ACTIONS, e.key)) return;
        if (e.shiftKey && by) return;
        if (e.target.isContentEditable || e.target.closest?.('input, textarea, select, .modal, [role="dialog"], #tw-side-menu')) return;
        if (window.twNav?.keysTaken()) return;
        // Enter belongs to a button the keyboard went to; one the mouse merely left focused doesn't get it
        const held = document.activeElement;
        if (e.key === 'Enter' && held !== document.body && !heldByMouse) return;
        let el = settle();
        // Nothing here (all planned, an empty week): the arrows go where there is a task, the action keys don't
        const hopped = grid && (over || (by && !el));
        if (hopped) el = hop();
        if (!el) return;
        e.preventDefault();
        held?.blur?.();
        keysDrive(true);
        if (!shown) { shown = true; settle(); show(el); return; }
        acted = 0;
        if (hopped) { show(el); return; }
        if (by) { move(by); return; }
        if (e.repeat) return;
        if (!inSight(el)) { show(el); return; }     // never act on a task out of sight
        if (e.key === 'i') { window.twNav.openPty(`${el.dataset.taskId} info`, { autoClose: false }); return; }
        if (e.key === 'Enter' && !onGrid()) { el.click(); show(el); return; }
        if (e.key !== 'Enter') acted = Date.now();
        if (onGrid()) { grid.act(e.key, el); return; }
        // the card's own button: start or stop, whichever it offers
        [...el.querySelectorAll(ACTIONS[e.key])].find(b => b.style.display !== 'none')?.click();
    }

    function onMouse(e) {
        const moved = last && (last.x !== e.screenX || last.y !== e.screenY);
        last = { x: e.screenX, y: e.screenY };
        // A page scrolled by the keys also sends mousemove, under a mouse at rest
        if (e.buttons || (keysDriving() && !moved)) return;
        keysDrive(false);
        keyed = false;
        acted = 0;
        const el = e.target.closest?.('.task-card, [data-task-id]');
        // Kanban: in the focused lane only (a click focuses another)
        if (el && !el.classList.contains('tw-cursor') && (grid || lane()?.contains(el))) pick(el);
    }

    // The mouse's or a finger's choice, in the column or on the grid
    function pick(el) {
        if (grid) atGrid = grid.el.contains(el);
        const list = kanban ? [...el.closest('.kb-col').querySelectorAll('.task-card')] : cards();
        const mine = list.includes(el) ? el : list.find(c => c.dataset.taskId === el.dataset.taskId);
        if (mine) remember(mine, list);
        settle();
    }

    function addGrid(g) {
        grid = g;
        // FullCalendar draws its blocks again, or rewrites a block's classes, whenever it likes
        let at = g.key();
        new MutationObserver(() => {
            if (!onGrid()) return;
            redrawn();
            if (at === g.key()) return;
            at = g.key();               // another week or view, by the keys: its task may be hours away from what shows
            if (keyed && shown) requestAnimationFrame(() => requestAnimationFrame(() => {    // after the view's own scroll
                const el = settle();
                if (el && onGrid() && !inSight(el)) show(el);
            }));
        })
            .observe(g.el, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
        settle();
    }

    document.addEventListener('DOMContentLoaded', () => {
        root   = document.getElementById('kb-board') || document.getElementById('tasks-container') ||
                 document.getElementById('unplanned-tasks');
        if (!root) return;
        kanban = root.id === 'kb-board';
        boxed  = kanban || root.id === 'unplanned-tasks';
        keysDrive(true);                // until the mouse moves: where it happens to rest is no choice
        const state = () => JSON.stringify(window.twNav?.getState() || {});
        filters = state();
        document.addEventListener('tw-filter-change', () => {
            if (filters !== state()) { filters = state(); memory.clear(); }     // before the page draws again
        }, { capture: true });
        new MutationObserver(() => { if (!onGrid()) redrawn(); }).observe(root, { childList: true, subtree: true });
        document.addEventListener('pointerdown', () => { pointer = true; keyed = false; }, { capture: true });
        document.addEventListener('keydown', () => { pointer = false; keyed = true; }, { capture: true });
        document.addEventListener('focusin', () => { heldByMouse = pointer; });
        document.addEventListener('keydown', onKey);
        window.addEventListener('resize', settle);      // the Calendar's column comes and goes
        document.addEventListener('mousemove', onMouse);
        document.addEventListener('click', e => {       // a tap, or a card in another lane
            const el = e.isTrusted && e.target.closest('.task-card, [data-task-id]');
            if (el && (root.contains(el) || grid?.el.contains(el))) pick(el);
        });
        settle();
    });

    return { settle, addGrid };
})();
