// Menu → History: what changed, when and by whom, from /api/history (answered here: the scratch server has no
// gittw repo). A layer over the view you came from, as Help is; task text is shown as text, never parsed.
const { check, expect, B, sleep } = require('./lib.cjs');

const U = n => `ce3d578${n}-0000-4000-8000-000000000001`;
const day = (back, time) => { const d = new Date(); d.setDate(d.getDate() - back);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T${time}:00-05:00`; };
const ALL = [
    { date: day(1, '17:30'), user: 'djp', station: 'yoga', commit: 'a', uuid: U(1), description: 'fix the gutter', changes: ['due 2026-12-20', '+roof'] },
    { date: day(0, '08:02'), user: 'sam', station: 's5', commit: 'b', uuid: U(2), description: '<img src=x onerror=window.pwned=1>', changes: ['completed'] },
    { date: day(0, '09:40'), user: '', station: 's5', commit: '', uuid: U(1), description: 'fix the gutter', changes: ['annotated "<b>hi</b>"'] },
];

check(async pg => {
    const asked = [], errors = [];
    let fail = null, many = false;
    pg.on('pageerror', e => errors.push(e.message));
    await pg.route('**/api/history*', route => {
        const q = new URL(route.request().url()).searchParams;
        asked.push(Object.fromEntries(q));
        if (fail) return route.fulfill({ status: 400, json: { success: false, error: fail } });
        let changes = ALL.filter(e => !q.get('by') || e.user === q.get('by') || e.station === q.get('by'));
        if (q.get('filter')) changes = changes.filter(e => e.description.includes('gutter'));
        if (many) changes = Array.from({ length: Number(q.get('n')) }, () => ALL[0]);
        return route.fulfill({ json: { success: true, changes } });
    });

    // from the menu, over the Kanban
    await pg.goto(B + '/kanban.html'); await pg.waitForSelector('#tw-nav-bar');
    await pg.click('#tw-logo-btn'); await pg.click('[data-menu="history"]');
    await pg.waitForURL(/history\.html/);
    await pg.waitForSelector('.hist-row');
    expect(await pg.$eval('.tw-nav-link.active', a => a.textContent) === 'Kanban', 'the nav marks the view it returns to');

    // newest first, by day, text as text
    const rows = () => pg.$$eval('.hist-row', r => r.map(x => x.querySelector('.hist-desc').textContent));
    expect((await rows()).join('|') === 'fix the gutter|<img src=x onerror=window.pwned=1>|fix the gutter', 'rows: ' + await rows());
    const days = await pg.$$eval('.hist-day', d => d.map(x => x.textContent));
    expect(days.length === 2 && /Today/.test(days[0]) && /Yesterday/.test(days[1]), 'days: ' + days);
    const first = await pg.textContent('.hist-row');
    expect(/09:40/.test(first) && /s5/.test(first) && first.includes('annotated "<b>hi</b>"') && /not committed yet/.test(first), 'first row: ' + first);
    expect(!(await pg.evaluate(() => window.pwned)) && !(await pg.$('#hist-list img, #hist-list b')), 'task text was parsed as HTML');

    // who
    const who = await pg.$$eval('#hist-by option', o => o.map(x => x.textContent));
    expect(who.join() === 'Anyone,djp,sam,s5,yoga', 'who: ' + who);
    await pg.selectOption('#hist-by', 'sam');
    await pg.waitForFunction(() => document.querySelectorAll('.hist-row').length === 1);
    expect((await pg.$$('#hist-by option')).length === 5, 'choosing one keeps the others to choose from');
    await pg.selectOption('#hist-by', '');

    // the filter, kept in the address; Back undoes it
    await pg.waitForFunction(() => document.querySelectorAll('.hist-row').length === 3);
    await pg.fill('#hist-filter', 'project:home -roof'); await pg.keyboard.press('Enter');
    await pg.waitForFunction(() => document.querySelectorAll('.hist-row').length === 2);
    expect(asked.at(-1).filter === 'project:home -roof', 'asked: ' + JSON.stringify(asked.at(-1)));
    await pg.reload(); await pg.waitForSelector('.hist-row');
    expect(await pg.inputValue('#hist-filter') === 'project:home -roof', 'a reload keeps the filter');
    await pg.goBack();
    await pg.waitForFunction(() => document.querySelectorAll('.hist-row').length === 3);

    // a task's name: its own history, and a way to it in the List
    await pg.click('.hist-row .hist-desc');
    await pg.waitForFunction(u => document.getElementById('hist-filter').value === u, U(1));
    await pg.waitForSelector('#hist-open:not([hidden])');
    expect((await pg.getAttribute('#hist-open', 'href')).endsWith('?rawfilter=uuid%3A' + U(1)), 'open in List');
    await pg.click('#hist-clear');
    await pg.waitForFunction(() => document.querySelectorAll('.hist-row').length === 3);
    expect(await pg.$eval('#hist-open', a => a.hidden), 'no task, no link');
    expect(await pg.$eval('#hist-more', b => b.hidden), 'fewer than asked: there is no more');

    // more
    many = true; await pg.click('#hist-refresh');
    await pg.waitForFunction(() => document.querySelectorAll('.hist-row').length === 50);
    await pg.click('#hist-more');
    await pg.waitForFunction(() => document.querySelectorAll('.hist-row').length === 100);
    many = false;

    // a purge: one line for many tasks, nothing to click
    ALL.push({ date: day(0, '10:00'), user: 'djp', station: 'yoga', commit: 'd', uuid: '', description: '726 tasks', tasks: 726, changes: ['removed from the data files'] });
    await pg.click('#hist-refresh');
    await pg.waitForFunction(() => document.querySelectorAll('.hist-row').length === 4);
    const purge = await pg.$eval('.hist-row', r => [r.textContent, r.querySelectorAll('button').length]);
    expect(/726 tasks/.test(purge[0]) && /removed/.test(purge[0]) && purge[1] === 0, 'purge row: ' + purge);
    ALL.pop(); await pg.click('#hist-refresh');
    await pg.waitForFunction(() => document.querySelectorAll('.hist-row').length === 3);

    // an error is said, and cleared by the next good answer
    fail = "task can't use that filter: Mismatched parentheses";
    await pg.fill('#hist-filter', '('); await pg.keyboard.press('Enter');
    await pg.waitForFunction(() => /Mismatched/.test(document.getElementById('hist-note').textContent));
    fail = null; await pg.click('#hist-clear');
    await pg.waitForSelector('.hist-row');
    expect(!/Mismatched/.test(await pg.textContent('#hist-note')), 'the error stays');

    // a card's own link, where the station is named (the seed's is)
    await pg.click('.tw-nav-link:text-is("List")'); await pg.waitForSelector('#tasks-container .task-card');
    await pg.waitForFunction(() => document.documentElement.classList.contains('tw-station'));
    const link = pg.locator('.task-card .card-history').first();
    if (!(await link.isVisible())) await pg.click('.task-card .card-desc');
    const href = await link.getAttribute('href');
    await link.click(); await pg.waitForURL(/history\.html\?filter=/);
    await pg.waitForSelector('#hist-note');
    expect(/^history\.html\?filter=[0-9a-f-]{36}$/.test(href), 'card link: ' + href);
    await pg.goto(B + '/kanban.html'); await pg.waitForSelector('#tw-nav-bar');
    await pg.goto(B + '/history.html'); await pg.waitForSelector('.hist-row');

    // a phone: nothing wider than the screen
    await pg.setViewportSize({ width: 360, height: 700 }); await sleep(100);
    const over = await pg.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(over <= 0, `scrolls sideways by ${over}px at 360`);

    // a layer: ? goes to Help, Escape back to the view
    await pg.focus('body'); await pg.evaluate(() => document.activeElement.blur());
    await pg.keyboard.press('Escape'); await pg.waitForURL(/kanban\.html/, { timeout: 5000 });
    await pg.goto(B + '/history.html'); await pg.waitForSelector('.hist-row');
    await pg.keyboard.press('?'); await pg.waitForURL(/help\.html/, { timeout: 5000 });
    expect(!errors.length, 'page errors: ' + errors.join(' | '));
});
